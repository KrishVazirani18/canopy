// Re-records the Antigravity fixtures: real `agy acp` traffic (the Agent Client Protocol, JSON-RPC 2.0 over stdio),
// one short throwaway conversation per scenario, each in a scratch git folder of its own under /tmp.
//
//   node src/core/test/agy-record.mjs                  every scenario that can run now
//   node src/core/test/agy-record.mjs text load        only these, in this order
//   node src/core/test/agy-record.mjs --print text     show the traffic instead of writing it
//   node src/core/test/agy-record.mjs --list           name the scenarios
//   node src/core/test/agy-record.mjs tidy             delete the test conversations earlier runs made (agy's own
//                                                       `agy conversations clean <id>`, one id at a time)
//
// Options: --model <id> (default: the cheapest model agy lists, a Flash Lite or Flash), --effort <level> (default:
// the lowest thinking level agy lists), --max-turns <n> (default 25).
//
// Each scenario gets its own `agy acp` process, started in /tmp/agy-rec-<scenario>, and writes
// fixtures/agy-<scenario>.jsonl: one JSON object per line.
//   {"dir":"note", ...}                  the first line: scenario, agy version, flags, model, memory, stderr's tail
//   {"t":12,"dir":"out","msg":{…}}       a line Canopy's side wrote (client -> agent)
//   {"t":40,"dir":"in","msg":{…}}        a line agy wrote (agent -> client)
//   {"t":41,"dir":"in-text","text":"…"}  a stdout line that is not JSON (agy prints sign-in links this way)
// `t` is milliseconds since the process was spawned. Lines keep the order they crossed the pipe, so a fake agy can
// replay a file top to bottom. The `cli` scenario is different: it runs agy's own commands (`--help`, `models`,
// `usage --json`, …) and writes one `{"dir":"cli", args, exit, stdout, stderr}` line per command.
//
// It talks to agy directly, with its own small line reader, not through Canopy's session, so the fixtures stay an
// independent record of what agy sends.
//
// Rules this file keeps (Google's terms, Section 6, and Canopy's own):
//   - It never signs in. `agy login --status` decides which scenarios can run; the signed-in ones wait for the
//     user to sign in with agy themselves. It never runs `agy login` without `--status`, never `agy -p`, and never
//     calls ACP's `authenticate` while signed out (that would start a sign-in).
//   - It never reads agy's sign-in, its Keychain entry or its private files under ~/.gemini. The only secrets it can
//     know of are key-like environment values, and GEMINI_API_KEY / GOOGLE_API_KEY are taken out of agy's
//     environment so the test chats always run on the Google account.
//   - Live turns spend the user's real Google quota: each one is tiny, runs on the cheapest model at the lowest
//     thinking level, and a run refuses to start more than --max-turns turns.
//   - Every file is scrubbed (home folder, user name, emails, account and project ids, anything token-shaped) and
//     checked once more before it is written.
//   - One `agy acp` at a time. Each is started in a process group of its own and the whole group is killed when its
//     scenario ends, so nothing it started (workers, MCP servers, commands) is left running.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { FIXTURES, scrubbedEnv, sleep, within } from './helpers.mjs';

const ROOT = '/tmp/agy-rec-';
const STATE = '/tmp/agy-rec-state.json';
const CLIENT = { name: 'canopy', title: 'Canopy', version: '0.0.1' };
// What Canopy's AgyProcess advertises (plan 3.3): it reads files for agy, never writes them (agy would then send
// whole files instead of edits), and has no terminal.
const CLIENT_CAPS = { fs: { readTextFile: true, writeTextFile: false }, terminal: false };

const REQUEST_MS = 30000;
const SESSION_MS = 90000;  // session/new and session/load wait on MCP servers starting
const TURN_MS = 180000;
const ANSWER_DELAY_MS = 250; // so notifications sent while a prompt is open are recorded before the answer
const NIL_ID = '00000000-0000-0000-0000-000000000000';

// ---- command line ----

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); if (i === -1) return false; argv.splice(i, 1); return true; };
const option = (name, fallback) => { const i = argv.indexOf(name); if (i === -1) return fallback; const [, v] = argv.splice(i, 2); return v ?? fallback; };
const print = flag('--print');
const list = flag('--list');
const MODEL = option('--model', null);
const EFFORT = option('--effort', null);
const MAX_TURNS = Number(option('--max-turns', '25'));

// ---- the agy binary and its environment ----

function agyEnv() {
  const env = scrubbedEnv();
  // A key in the environment would make agy use it instead of the Google account.
  for (const k of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_CLOUD_PROJECT']) delete env[k];
  for (const k of Object.keys(env)) if (/^CODEX_(?:SANDBOX.*|THREAD_ID|SESSION_ID)$/.test(k)) delete env[k];
  return env;
}

function findAgy(env) {
  const names = [process.env.CANOPY_AGY_PATH, ...(env.PATH ?? '').split(':').filter((d) => path.isAbsolute(d)).map((d) => path.join(d, 'agy')), path.join(os.homedir(), '.local/bin/agy')].filter(Boolean);
  for (const c of names) {
    try { fs.accessSync(c, fs.constants.X_OK); if (fs.statSync(c).isFile()) return c; } catch {}
  }
  return null;
}

const signedIn = (agy, env) => spawnSync(agy, ['login', '--status'], { env, cwd: os.tmpdir(), encoding: 'utf8', timeout: 30000 }).status === 0;

// ---- nothing personal in a committed file ----

const SECRET_KEY = /api[_-]?key|secret|password|passwd|authorization|access[_-]?token|refresh[_-]?token|id[_-]?token|bearer|credential|cookie/i;
// Who the user is and which Google project pays: never in a fixture, whatever the value looks like.
const PERSONAL_KEY = /^(?:e-?mail|userEmail|user_?email|accountId|account_id|userId|user_id|projectId|project_id|cloudaicompanionProject|gcpProject|quotaProject|obfuscatedId)$/i;
const OPAQUE_KEY = /^(?:encrypted_?content|encryptedContent|signature|thoughtSignature|thought_signature)$/;
const PATTERNS = [
  [/\bya29\.[A-Za-z0-9_-]{16,}/g, '<redacted-token>'],
  [/\b1\/\/[A-Za-z0-9_-]{16,}/g, '<redacted-token>'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '<redacted-key>'],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, '<redacted-key>'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '<redacted-key>'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '<redacted-jwt>'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g, 'Bearer <redacted>'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '<redacted-email>'],
];
const LONG = 6000;

function knownSecrets(env) {
  const found = new Set();
  for (const [k, v] of Object.entries(process.env)) if (/KEY|TOKEN|SECRET|PASSWORD/i.test(k) && typeof v === 'string' && v.length >= 12) found.add(v);
  for (const [k, v] of Object.entries(env)) if (/KEY|TOKEN|SECRET|PASSWORD/i.test(k) && typeof v === 'string' && v.length >= 12) found.add(v);
  return [...found].sort((a, b) => b.length - a.length);
}

function makeSanitizer(secrets) {
  const home = os.homedir();
  const name = os.userInfo().username;
  const text = (s, keep) => {
    for (const x of secrets) s = s.split(x).join('<redacted>');
    for (const [re, to] of PATTERNS) s = s.replace(re, to);
    s = s.split(home).join('/Users/test');
    if (name.length >= 3) s = s.split(name).join('test');
    return !keep && s.length > LONG ? `${s.slice(0, 400)}…[trimmed ${s.length - 400} characters]` : s;
  };
  const walk = (v, key) => {
    if (typeof v === 'string') {
      if (key && OPAQUE_KEY.test(key)) return v.slice(0, 16);
      if (key && (SECRET_KEY.test(key) || PERSONAL_KEY.test(key)) && v) return '<redacted>';
      // A picture travels whole: it is the point of the image scenario, and base64 holds nothing to scrub.
      if (key === 'data' && /^[A-Za-z0-9+/=]+$/.test(v)) return v.length > 200000 ? `${v.slice(0, 64)}…[trimmed]` : v;
      return text(v, false);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k, true), walk(x, k)]));
    return v;
  };
  return { value: (v) => walk(v), text: (s) => text(String(s), false) };
}

// A last look at the exact bytes about to be written.
function assertClean(body, secrets, label) {
  for (const x of secrets) if (body.includes(x)) throw new Error(`${label} still contains a stored secret; nothing was written`);
  for (const [re] of PATTERNS) {
    re.lastIndex = 0;
    if (re.test(body)) throw new Error(`${label} still matches ${re.source.slice(0, 24)}…; nothing was written`);
  }
  if (body.includes(os.homedir())) throw new Error(`${label} still contains the home folder; nothing was written`);
}

// ---- memory ----

// The resident memory of a process and everything under it, in MB.
function treeRss(pid) {
  const r = spawnSync('/bin/ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const rows = r.stdout.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const mine = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [p, pp] of rows) if (mine.has(pp) && !mine.has(p)) { mine.add(p); grew = true; }
  }
  const kb = rows.filter(([p]) => mine.has(p)).reduce((n, [, , k]) => n + k, 0);
  return { mb: Math.round(kb / 1024), processes: rows.filter(([p]) => mine.has(p)).length };
}

// ---- one agy acp process, every line recorded ----

class RpcError extends Error {
  constructor(method, error) { super(`${method}: ${error?.message ?? 'failed'} (${error?.code ?? '?'})`); this.code = error?.code; this.data = error?.data; }
}

const live = new Set(); // our own children, so a signal can take their whole groups down

const killGroup = (child, sig) => { try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch {} } };

class Wire {
  constructor({ agy, env, cwd, flags = [], answer }) {
    this.agy = agy; this.env = env; this.cwd = cwd; this.flags = flags;
    this.answer = answer;   // (msg) => { result } | { error }: what the scenario says to agy's own requests
    this.lines = [];        // { t, dir, msg | text }
    this.inbox = [];        // parsed agent -> client messages, in order
    this.pending = new Map();
    this.waiters = new Set();
    this.nextId = 1;
    this.stderr = '';
    this.exited = null;
    this.memory = [];
    this.hidden = new Map(); // request id -> (result) => what the recording keeps of it
  }

  start() {
    this.t0 = performance.now();
    this.child = spawn(this.agy, ['acp', ...this.flags], { env: this.env, cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    live.add(this.child);
    this.child.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-64 * 1024); });
    this.child.stdin.on('error', () => {});
    this.gone = new Promise((resolve) => {
      const done = (why) => {
        if (this.exited) return;
        this.exited = why;
        const err = new Error(`agy went away (${why})`);
        for (const p of this.pending.values()) p.reject(err);
        this.pending.clear();
        for (const w of [...this.waiters]) w.reject(err);
        resolve();
      };
      this.child.on('error', (err) => done(String(err?.message ?? err)));
      this.child.on('exit', (code, sig) => done(sig ? `signal ${sig}` : `exit ${code}`));
    });
    readline.createInterface({ input: this.child.stdout }).on('line', (line) => this.onLine(line));
  }

  stamp() { return Math.round(performance.now() - this.t0); }

  rss(label) {
    if (!this.child?.pid || this.exited) return;
    const m = treeRss(this.child.pid);
    if (m) this.memory.push({ label, ...m, t: this.stamp() });
  }

  write(msg) {
    this.lines.push({ t: this.stamp(), dir: 'out', msg });
    try { this.child.stdin.write(JSON.stringify(msg) + '\n'); } catch {}
  }

  onLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { this.lines.push({ t: this.stamp(), dir: 'in-text', text: line }); return; }
    if (msg === null || typeof msg !== 'object') { this.lines.push({ t: this.stamp(), dir: 'in-text', text: line }); return; }
    const row = { t: this.stamp(), dir: 'in', msg };
    this.lines.push(row);
    this.inbox.push(msg);
    if (msg.method === undefined && msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      const hide = this.hidden.get(msg.id);
      if (hide && msg.result !== undefined) row.msg = { ...msg, result: hide(msg.result) };
      if (p) { if (msg.error) p.reject(new RpcError(p.method, msg.error)); else p.resolve(msg.result); }
    } else if (msg.method !== undefined && msg.id !== undefined) {
      setTimeout(() => {
        let reply;
        if (this.cancelled && msg.method === 'session/request_permission') reply = { result: { outcome: { outcome: 'cancelled' } } };
        else if (this.cancelled && msg.method === 'elicitation/create') reply = { result: { action: 'cancel' } };
        else { try { reply = this.answer(msg); } catch (err) { reply = { error: { code: -32603, message: String(err?.message ?? err) } }; } }
        this.write({ jsonrpc: '2.0', id: msg.id, ...reply });
      }, ANSWER_DELAY_MS);
    }
    for (const w of [...this.waiters]) w.check(msg);
  }

  // `hide`: the result is used here but only a summary of it is recorded (a list of the user's own chats).
  request(method, params, ms = REQUEST_MS, hide = null) {
    if (this.exited) return Promise.reject(new Error(`agy went away (${this.exited})`));
    const id = this.nextId++;
    if (hide) this.hidden.set(id, hide);
    const done = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
    this.write({ jsonrpc: '2.0', id, method, params });
    return within(done, ms, method).finally(() => this.pending.delete(id));
  }

  notify(method, params) {
    // Once a turn is cancelled, ACP wants every request still open answered `cancelled`, as Canopy's session does.
    if (method === 'session/cancel') this.cancelled = true;
    this.write(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params });
  }

  mark() { return this.inbox.length; }

  // The first agent message at or after `from` that passes the test, now or later.
  waitFor(test, { ms = REQUEST_MS, from = 0, label = 'message' } = {}) {
    const hit = this.inbox.slice(from).find(test);
    if (hit) return Promise.resolve(hit);
    if (this.exited) return Promise.reject(new Error(`agy went away (${this.exited})`));
    let w;
    const found = new Promise((resolve, reject) => {
      w = { check: (m) => { if (test(m)) resolve(m); }, reject };
      this.waiters.add(w);
    });
    return within(found, ms, label).finally(() => this.waiters.delete(w));
  }

  // Updates can trail a prompt's response; wait for a quiet spell.
  async settle(quiet = 1200, max = 8000) {
    const end = Date.now() + max;
    let seen = this.lines.length, since = Date.now();
    while (Date.now() < end && !this.exited) {
      await sleep(100);
      if (this.lines.length !== seen) { seen = this.lines.length; since = Date.now(); } else if (Date.now() - since >= quiet) return;
    }
  }

  // Ask it to leave (stdin closed), then insist, on the whole group.
  async close() {
    if (this.exited) { killGroup(this.child, 'SIGKILL'); live.delete(this.child); return; }
    try { this.child.stdin.end(); } catch {}
    for (const [sig, ms] of [[null, 4000], ['SIGTERM', 3000], ['SIGKILL', 2000]]) {
      if (sig) killGroup(this.child, sig);
      await Promise.race([this.gone, sleep(ms)]);
      if (this.exited) break;
    }
    // Whatever it started (a worker, an MCP server, a command) goes with it.
    killGroup(this.child, 'SIGKILL');
    live.delete(this.child);
  }
}

// ---- what the recorder says to agy's own requests ----

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);

// One answer policy per scenario: 'allow' | 'always' | 'deny' | 'cancel'. A question (a choice-style permission
// whose tool call id starts `interaction_`, or an elicitation form) always gets its first choice, whatever the
// scenario does with approvals.
function answerer(policy, dir) {
  return (msg) => {
    const p = isObj(msg.params) ? msg.params : {};
    switch (msg.method) {
      case 'session/request_permission': {
        const options = arr(p.options).filter(isObj);
        const question = String(p.toolCall?.toolCallId ?? '').startsWith('interaction_');
        if (question) return options[0] ? { result: { outcome: { outcome: 'selected', optionId: options[0].optionId } } } : { result: { outcome: { outcome: 'cancelled' } } };
        if (policy === 'cancel') return { result: { outcome: { outcome: 'cancelled' } } };
        const want = policy === 'always' ? ['allow_always', 'allow_once'] : policy === 'deny' ? ['reject_once', 'reject_always'] : ['allow_once', 'allow_always'];
        for (const kind of want) {
          const o = options.find((x) => x.kind === kind);
          if (o) return { result: { outcome: { outcome: 'selected', optionId: o.optionId } } };
        }
        return { result: { outcome: { outcome: 'cancelled' } } };
      }
      case 'elicitation/create': {
        const schema = isObj(p.requestedSchema) ? p.requestedSchema : {};
        const content = {};
        for (const [key, prop] of Object.entries(isObj(schema.properties) ? schema.properties : {})) {
          if (!isObj(prop)) continue;
          const choices = arr(prop.oneOf ?? prop.anyOf).map((o) => o?.const).filter((v) => typeof v === 'string');
          const first = choices[0] ?? arr(prop.enum).find((v) => typeof v === 'string') ?? arr(prop.items?.enum).find((v) => typeof v === 'string');
          if (/_other$/.test(key)) continue;
          if (prop.type === 'array') content[key] = first ? [first] : [];
          else if (prop.type === 'boolean') content[key] = true;
          else if (prop.type === 'number' || prop.type === 'integer') content[key] = 1;
          else content[key] = first ?? 'ok';
        }
        return { result: { action: 'accept', content } };
      }
      case 'fs/read_text_file': {
        // Only inside the scenario's own folder.
        const want = typeof p.path === 'string' ? p.path : '';
        let real = '';
        try { real = fs.realpathSync(want); } catch {}
        const root = fs.realpathSync(dir);
        if (!real || (real !== root && !real.startsWith(root + path.sep))) return { error: { code: -32602, message: 'the fixture recorder reads only its own scratch folder' } };
        let content = fs.readFileSync(real, 'utf8');
        if (typeof p.line === 'number' || typeof p.limit === 'number') {
          const lines = content.split('\n');
          const from = Math.max(0, (typeof p.line === 'number' ? p.line : 1) - 1);
          content = lines.slice(from, typeof p.limit === 'number' ? from + p.limit : undefined).join('\n');
        }
        return { result: { content } };
      }
      default:
        return { error: { code: -32601, message: `the fixture recorder does not answer ${msg.method}` } };
    }
  };
}

// ---- the scratch folders and what a run remembers ----

const workOf = (name) => `${ROOT}${name}`;

function resetWork(dir) {
  if (!dir.startsWith(ROOT) || dir.length <= ROOT.length) throw new Error(`refusing to empty ${dir}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello\n');
  fs.writeFileSync(path.join(dir, 'todo.md'), '# Todo\n\n- say hello\n');
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Canopy Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'start');
}

// state.json: `chats` maps a scenario to the session its last recording made ({ sessionId, cwd }), which is what
// `load`, `resume` and `list` read back; `sessions` is every test session made, for `tidy`.
const readState = () => {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {}
  return { sessions: Array.isArray(s.sessions) ? s.sessions : [], chats: isObj(s.chats) ? s.chats : {} };
};
const writeState = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 1) + '\n');
let recording = null;
function remember(sessionId, cwd, used) {
  if (typeof sessionId !== 'string' || !sessionId) return;
  const s = readState();
  if (!s.sessions.includes(sessionId)) s.sessions.push(sessionId);
  if (recording && used) s.chats[recording] = { sessionId, cwd };
  writeState(s);
}

// ---- steps the scenarios share ----

let turnsUsed = 0;
let signedInNow = false;

async function hello(wire) {
  const info = await wire.request('initialize', { protocolVersion: 1, clientInfo: CLIENT, clientCapabilities: CLIENT_CAPS });
  await sleep(300);
  wire.rss('after initialize');
  return info;
}

// The values of a select config option, groups flattened.
function valuesOf(opt) {
  const out = [];
  for (const o of arr(opt?.options)) {
    if (!isObj(o)) continue;
    if (Array.isArray(o.options)) { for (const x of o.options) if (isObj(x) && typeof x.value === 'string') out.push(x); } else if (typeof o.value === 'string') out.push(o);
  }
  return out;
}
const optionOf = (options, category) => arr(options).find((o) => isObj(o) && (o.category === category || o.id === category)) ?? null;

function cheapest(values) {
  const score = (v) => {
    const s = `${v.value} ${v.name ?? ''}`.toLowerCase();
    return /flash[- ]?lite/.test(s) ? 0 : /flash/.test(s) ? 1 : /lite|mini|nano|haiku/.test(s) ? 2 : 9;
  };
  return [...values].sort((a, b) => score(a) - score(b))[0] ?? null;
}

const LEVELS = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const rank = (v) => { const i = LEVELS.indexOf(String(v.value).toLowerCase()); return i === -1 ? 50 : i; };
const lowest = (values) => [...values].sort((a, b) => rank(a) - rank(b))[0] ?? null;
// Enough thinking for thoughts to show, without the dearest levels.
const thoughtful = (values) => values.find((v) => /^medium$/i.test(v.value)) ?? values.find((v) => /^low$/i.test(v.value)) ?? [...values].sort((a, b) => rank(b) - rank(a)).find((v) => rank(v) < LEVELS.indexOf('xhigh')) ?? null;

async function setOption(wire, sessionId, configId, value) {
  try { return await wire.request('session/set_config_option', { sessionId, configId, value }); } catch (err) { return { error: err.message }; }
}

// A session call that agy may refuse until ACP's `authenticate` has been called in this process: retried once after
// it, and only while signed in (signed out, authenticate would start a sign-in).
async function authed(wire, method, params, ms = REQUEST_MS, hide = null) {
  try { return await wire.request(method, params, ms, hide); } catch (err) {
    if (!signedInNow || !/auth/i.test(err.message) || wire.authed) throw err;
    wire.authed = true;
    await wire.request('authenticate', { methodId: 'oauth-personal' }, SESSION_MS);
    return wire.request(method, params, ms, hide);
  }
}

// session/new in the scenario's folder, then the cheapest model and a low thinking level. Signed in, a session that
// is refused for want of authentication is retried once after ACP's `authenticate`, so the recording shows both.
async function newSession(wire, { mcpServers = [], meta, effort = 'lowest', pick = true, use = true } = {}) {
  const params = { cwd: wire.cwd, mcpServers, ...(meta && { _meta: meta }) };
  const res = await authed(wire, 'session/new', params, SESSION_MS);
  remember(res?.sessionId, wire.cwd, use);
  await wire.settle(800, 5000);
  wire.rss('after session/new');
  if (!pick) return res;
  let options = res?.configOptions;
  const model = optionOf(options, 'model');
  if (model) {
    const want = MODEL ? { value: MODEL } : cheapest(valuesOf(model));
    if (want && want.value !== model.currentValue) {
      const r = await setOption(wire, res.sessionId, model.id, want.value);
      if (Array.isArray(r?.configOptions)) options = r.configOptions;
    }
  } else if (res?.models && (MODEL || cheapest(arr(res.models.availableModels).map((m) => ({ value: m.modelId, name: m.name }))))) {
    const want = MODEL ?? cheapest(arr(res.models.availableModels).map((m) => ({ value: m.modelId, name: m.name }))).value;
    if (want !== res.models.currentModelId) await wire.request('session/set_model', { sessionId: res.sessionId, modelId: want }).catch(() => {});
  }
  const thought = optionOf(options, 'thought_level');
  if (thought) {
    const values = valuesOf(thought);
    const want = EFFORT ? { value: EFFORT } : effort === 'thoughtful' ? thoughtful(values) : lowest(values);
    if (want && want.value !== thought.currentValue) await setOption(wire, res.sessionId, thought.id, want.value);
  }
  await wire.settle(500, 3000);
  return res;
}

const text = (t) => [{ type: 'text', text: t }];

// Sends one prompt and resolves with its response (the turn's end). A turn that hangs is cancelled.
async function prompt(wire, sessionId, blocks, ms = TURN_MS) {
  if (turnsUsed >= MAX_TURNS) throw new Error(`the turn budget (${MAX_TURNS}) is spent`);
  turnsUsed++;
  wire.cancelled = false;
  try {
    return await wire.request('session/prompt', { sessionId, prompt: typeof blocks === 'string' ? text(blocks) : blocks }, ms);
  } catch (err) {
    wire.notify('session/cancel', { sessionId }); // stop spending
    throw err;
  } finally {
    wire.rss('after a turn');
  }
}

async function oneTurn(wire, words, opts = {}) {
  await hello(wire);
  const s = await newSession(wire, opts);
  const res = await prompt(wire, s.sessionId, words);
  await wire.settle();
  return { sessionId: s.sessionId, res };
}

const updateOf = (m, kind) => m?.method === 'session/update' && m.params?.update?.sessionUpdate === kind;
const firstWords = (m) => updateOf(m, 'agent_message_chunk') || updateOf(m, 'agent_thought_chunk');

// A 4×4 red PNG, made here so no picture file has to be committed.
function redPng() {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const rows = Buffer.concat(Array.from({ length: 4 }, () => Buffer.from([0, ...Array.from({ length: 4 }, () => [255, 0, 0]).flat()])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

// A stdio MCP server with one tool, `echo`, written into the scenario's folder.
const ECHO_SERVER = `import readline from 'node:readline';
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'echo', version: '0.0.1' } } });
  if (m.method === 'tools/list') return send({ id: m.id, result: { tools: [{ name: 'echo', description: 'Returns the text it is given.', inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'What to echo' } }, required: ['text'] } }] } });
  if (m.method === 'tools/call') return send({ id: m.id, result: { content: [{ type: 'text', text: 'echo: ' + String(m.params?.arguments?.text ?? '') }] } });
  if (m.method === 'ping') return send({ id: m.id, result: {} });
  send({ id: m.id, error: { code: -32601, message: 'no such method' } });
});
`;

// ---- scenarios ----
// needs: 'signed-out' | 'signed-in' | null (either). turns: the live turns it spends at most.

const SCENARIOS = {
  cli: {
    about: 'agy\'s own commands: --version, --help, acp --help, login --status, models, usage --json (no ACP)',
    needs: null, turns: 0, cli: [['--version'], ['--help'], ['acp', '--help'], ['login', '--status'], ['models'], ['usage', '--json'], ['usage']],
  },

  'signed-out': {
    about: 'initialize (capabilities, auth methods, agent info), then session/new, session/list and session/load while signed out',
    needs: 'signed-out', turns: 0, answers: 'deny',
    async run(wire) {
      await hello(wire);
      await wire.request('session/new', { cwd: wire.cwd, mcpServers: [] }).catch(() => {});
      await wire.request('session/list', { cwd: wire.cwd }).catch(() => {});
      await wire.request('session/load', { sessionId: NIL_ID, cwd: wire.cwd, mcpServers: [] }).catch(() => {});
      await wire.settle(800, 3000);
      wire.rss('after the refused calls');
    },
  },

  init: {
    about: 'signed in: initialize, session/new (models, modes, config options, commands), session/list of the folder; no turn',
    needs: 'signed-in', turns: 0, answers: 'deny',
    async run(wire) {
      await hello(wire);
      await newSession(wire, { pick: false, use: false });
      await wire.settle(2000, 10000);
      await authed(wire, 'session/list', { cwd: wire.cwd }).catch(() => {});
    },
  },

  text: {
    about: 'a one-line answer',
    needs: 'signed-in', turns: 1, answers: 'deny',
    run: (wire) => oneTurn(wire, 'Reply with exactly: OK'),
  },

  title: {
    about: 'a turn with a clear subject, then a long wait: does session_info_update carry a title?',
    needs: 'signed-in', turns: 1, answers: 'deny',
    async run(wire) {
      await oneTurn(wire, 'In one short sentence: what is a git commit?');
      await wire.settle(4000, 15000);
    },
  },

  thinking: {
    about: 'a small puzzle at a thinking level high enough for thoughts to show (agent_thought_chunk)',
    needs: 'signed-in', turns: 1, answers: 'deny',
    run: (wire) => oneTurn(wire, 'A bat and a ball cost 1.10 in total. The bat costs 1.00 more than the ball. How much does the ball cost? Think it through, then reply with only the amount.', { effort: 'thoughtful' }),
  },

  read: {
    about: 'a file read with agy\'s own read tool (and fs/read_text_file, which Canopy advertises)',
    needs: 'signed-in', turns: 1, answers: 'allow',
    run: (wire) => oneTurn(wire, 'Read the file notes.txt with your file viewing tool (not a shell command) and reply with its exact content.'),
  },

  search: {
    about: 'a text search (grep) and a file-name search (find/glob) with agy\'s own tools',
    needs: 'signed-in', turns: 1, answers: 'allow',
    run: (wire) => oneTurn(wire, 'Using your search tools (not a shell command): first search this folder for files that contain the word hello, then find the files whose name ends in .md. Reply with the file names you found, one per line.'),
  },

  'command-allow': {
    about: 'a shell command (ls) that asks first; allowed once',
    needs: 'signed-in', turns: 1, answers: 'allow',
    run: (wire) => oneTurn(wire, 'Run this exact shell command: ls\nThen reply with exactly: DONE'),
  },

  'command-deny': {
    about: 'a shell command (touch denied.txt) that asks first; rejected',
    needs: 'signed-in', turns: 1, answers: 'deny',
    run: (wire) => oneTurn(wire, 'Run this exact shell command: touch denied.txt\nIf that is not allowed, do not try any other way: reply with exactly: DECLINED'),
  },

  edit: {
    about: 'a one-line edit of notes.txt with agy\'s edit tool; allowed (how the change arrives: diff or snippets)',
    needs: 'signed-in', turns: 1, answers: 'allow',
    run: (wire) => oneTurn(wire, 'In notes.txt, change the word hello to goodbye. Use your file editing tool, not a shell command. Then reply with exactly: DONE'),
  },

  write: {
    about: 'a new file written with agy\'s write tool; allowed',
    needs: 'signed-in', turns: 1, answers: 'allow',
    run: (wire) => oneTurn(wire, 'Create a new file named greeting.txt whose only line is: hi there\nUse your file writing tool, not a shell command. Then reply with exactly: DONE'),
  },

  interrupt: {
    about: 'a long answer stopped part-way with session/cancel',
    needs: 'signed-in', turns: 1, answers: 'deny',
    async run(wire) {
      await hello(wire);
      const s = await newSession(wire);
      const from = wire.mark();
      const turn = prompt(wire, s.sessionId, 'Count from 1 to 500, one number per line, and nothing else.');
      turn.catch(() => {});
      try {
        await wire.waitFor(firstWords, { ms: TURN_MS, from, label: 'the first words' });
        await sleep(300);
      } finally {
        wire.notify('session/cancel', { sessionId: s.sessionId });
      }
      await turn;
      await wire.settle();
    },
  },

  steer: {
    about: 'a second session/prompt while the first is still running (agy 1.5+ ends the first and carries on with the second)',
    needs: 'signed-in', turns: 2, answers: 'deny',
    async run(wire) {
      await hello(wire);
      const s = await newSession(wire);
      const from = wire.mark();
      const first = prompt(wire, s.sessionId, 'Count from 1 to 400, one number per line, and nothing else.');
      first.catch(() => {});
      await wire.waitFor(firstWords, { ms: TURN_MS, from, label: 'the first words' });
      await sleep(300);
      const second = prompt(wire, s.sessionId, 'Stop counting. Reply with exactly: STEERED');
      await Promise.allSettled([first, second]);
      await wire.settle();
    },
  },

  question: {
    about: 'the model asks the user a multiple-choice question (elicitation/create or a choice-style permission); the first choice is picked',
    needs: 'signed-in', turns: 1, answers: 'allow',
    run: (wire) => oneTurn(wire, 'Before anything else, use your tool for asking the user a question to ask me exactly one multiple-choice question: which word should be added to notes.txt, with the two options world and there. Do not change any file. After I answer, reply with only the word I picked.'),
  },

  plan: {
    about: 'Plan mode (the mode config option or session/set_mode), asked for a plan to change a file; approvals denied',
    needs: 'signed-in', turns: 1, answers: 'deny',
    async run(wire) {
      await hello(wire);
      const s = await newSession(wire);
      const mode = optionOf(s.configOptions, 'mode');
      const plan = valuesOf(mode).find((v) => /plan/i.test(v.value));
      if (mode && plan) await setOption(wire, s.sessionId, mode.id, plan.value);
      else {
        const id = arr(s.modes?.availableModes).map((m) => m?.id).find((x) => /plan/i.test(String(x))) ?? 'plan';
        await wire.request('session/set_mode', { sessionId: s.sessionId, modeId: id }).catch(() => {});
      }
      await wire.settle(500, 3000);
      await prompt(wire, s.sessionId, 'I want a second line, world, added to notes.txt. Make a short plan for that change. Do not make any changes.');
      await wire.settle(2000, 10000);
    },
  },

  mcp: {
    about: 'a stdio MCP server passed in session/new (one `echo` tool); the model calls it; allowed',
    needs: 'signed-in', turns: 1, answers: 'allow',
    async run(wire) {
      const server = path.join(wire.cwd, 'echo-mcp.mjs');
      fs.writeFileSync(server, ECHO_SERVER);
      await oneTurn(wire, 'Call the echo tool of the echo MCP server with the text canopy. Then reply with exactly what it returned.', { mcpServers: [{ name: 'echo', command: process.execPath, args: [server], env: [] }] });
    },
  },

  image: {
    about: 'a small PNG in the prompt (an image content block)',
    needs: 'signed-in', turns: 1, answers: 'deny',
    run: (wire) => oneTurn(wire, [{ type: 'text', text: 'What colour is this picture? Reply with one word.' }, { type: 'image', mimeType: 'image/png', data: redPng() }]),
  },

  commands: {
    about: 'what available_commands_update lists; a one-line turn, then /compact (when listed) as a prompt',
    needs: 'signed-in', turns: 2, answers: 'deny',
    async run(wire) {
      await hello(wire);
      const s = await newSession(wire);
      await wire.settle(2000, 8000);
      await prompt(wire, s.sessionId, 'Reply with exactly: OK');
      await wire.settle();
      const listed = wire.inbox.filter((m) => updateOf(m, 'available_commands_update')).flatMap((m) => arr(m.params.update.availableCommands)).map((c) => c?.name);
      if (listed.includes('compact')) {
        await prompt(wire, s.sessionId, '/compact');
        await wire.settle(2000, 10000);
      }
    },
  },

  subagent: {
    about: 'asked to hand a trivial job to a sub-agent (invoke_subagent); approvals allowed',
    needs: 'signed-in', turns: 1, answers: 'allow',
    async run(wire) {
      await oneTurn(wire, 'Use a sub-agent (your invoke_subagent tool) to read notes.txt and report its content. Then reply with one line: what the sub-agent found.');
      await wire.settle(2000, 8000);
    },
  },

  'system-prompt': {
    about: 'session/new with _meta.antigravity.systemPrompt.append (advertised by initialize): is the appended text honoured?',
    needs: 'signed-in', turns: 1, answers: 'deny',
    run: (wire) => oneTurn(wire, 'What is the code word for this chat? Reply with only the code word, or NONE if you were not given one.', { meta: { antigravity: { systemPrompt: { append: 'The code word for this chat is TANGERINE.' } } } }),
  },

  'bad-model': {
    about: 'a model id agy does not have, through session/set_config_option and session/set_model; a turn only if one was accepted',
    needs: 'signed-in', turns: 1, answers: 'deny',
    async run(wire) {
      await hello(wire);
      const s = await newSession(wire);
      const model = optionOf(s.configOptions, 'model');
      const a = model ? await setOption(wire, s.sessionId, model.id, 'no-such-model') : { error: 'no model option' };
      const b = await wire.request('session/set_model', { sessionId: s.sessionId, modelId: 'no-such-model' }).then(() => ({}), (err) => ({ error: err.message }));
      await wire.settle(500, 3000);
      if (!a?.error || !b?.error) await prompt(wire, s.sessionId, 'Reply with exactly: OK').catch(() => {});
      await wire.settle();
    },
  },

  // No turn: every switch the model menu and the mode picker could make, and values agy should refuse.
  config: {
    about: 'configOptions / modes / models of a new session; every model, thinking level and mode set through session/set_config_option, every mode through session/set_mode, then values agy should refuse',
    needs: 'signed-in', turns: 0, answers: 'deny',
    async run(wire) {
      await hello(wire);
      const s = await newSession(wire, { pick: false, use: false });
      const sid = s.sessionId;
      let options = s.configOptions;
      const pause = () => wire.settle(300, 2000);
      const model = optionOf(options, 'model');
      for (const v of valuesOf(model)) {
        const r = await setOption(wire, sid, model.id, v.value);
        if (Array.isArray(r?.configOptions)) options = r.configOptions;
        await pause();
      }
      if (model) { const c = cheapest(valuesOf(model)); if (c) { const r = await setOption(wire, sid, model.id, c.value); if (Array.isArray(r?.configOptions)) options = r.configOptions; } }
      const thought = optionOf(options, 'thought_level');
      for (const v of valuesOf(thought)) { await setOption(wire, sid, thought.id, v.value); await pause(); }
      const mode = optionOf(options, 'mode');
      for (const v of valuesOf(mode)) { await setOption(wire, sid, mode.id, v.value); await pause(); }
      const modeIds = new Set([...arr(s.modes?.availableModes).map((m) => m?.id).filter(Boolean), 'default', 'auto_edit', 'yolo', 'auto', 'plan', 'accept-edits', 'no-such-mode']);
      for (const id of modeIds) { await wire.request('session/set_mode', { sessionId: sid, modeId: id }).catch(() => {}); await pause(); }
      await wire.request('session/set_mode', { sessionId: sid, modeId: 'default' }).catch(() => {});
      if (model) await setOption(wire, sid, model.id, 'no-such-model');
      if (thought) await setOption(wire, sid, thought.id, 'no-such-level');
      await setOption(wire, sid, 'no-such-option', 'x');
      const c = model ? cheapest(valuesOf(model)) : null;
      if (c) await wire.request('session/set_model', { sessionId: sid, modelId: c.value }).catch(() => {});
      await pause();
    },
  },

  // Reading back what the live scenarios made. No turns.
  list: {
    about: 'session/list for one scenario\'s folder, for the parent folder, and with no folder (that answer is recorded only as a count)',
    needs: 'signed-in', turns: 0, answers: 'deny', after: ['text'],
    async run(wire, state) {
      await hello(wire);
      await authed(wire, 'session/list', { cwd: state.chats.text.cwd }).catch(() => {});
      await authed(wire, 'session/list', { cwd: '/tmp' }).catch(() => {});
      // The user's own chats: only how many, and the fields one has.
      await authed(wire, 'session/list', {}, REQUEST_MS, (r) => ({ recorded: 'a summary only: this lists the user\'s own chats', sessions: arr(r?.sessions).length, fields: Object.keys(arr(r?.sessions)[0] ?? {}), nextCursor: r?.nextCursor === undefined ? undefined : r.nextCursor === null ? null : '<cursor>' })).catch(() => {});
    },
  },

  resume: {
    about: 'session/resume of the text chat in a new process, session/close, and a resume of a chat that does not exist',
    needs: 'signed-in', turns: 0, answers: 'deny', after: ['text'],
    async run(wire, state) {
      await hello(wire);
      const { sessionId, cwd } = state.chats.text;
      await authed(wire, 'session/resume', { sessionId, cwd, mcpServers: [] }, SESSION_MS);
      await wire.settle(1500, 8000);
      wire.rss('after session/resume');
      await wire.request('session/close', { sessionId }).catch(() => {});
      await wire.settle(500, 3000);
      await wire.request('session/resume', { sessionId: NIL_ID, cwd, mcpServers: [] }, SESSION_MS).catch(() => {});
    },
  },

  // agy 1.5.29 advertises sessionCapabilities.fork, which the plan assumed ACP lacks (forks and edit-and-resend
  // were to be a new chat started from a digest). No turn.
  fork: {
    about: 'session/fork of the steer chat (two turns), then session/load of the fork: what a fork keeps',
    needs: 'signed-in', turns: 0, answers: 'deny', after: ['steer'],
    async run(wire, state) {
      await hello(wire);
      const { sessionId, cwd } = state.chats.steer;
      let forked = null;
      try { forked = await authed(wire, 'session/fork', { sessionId, cwd, mcpServers: [] }, SESSION_MS); } catch {}
      await wire.settle(1000, 6000);
      if (forked?.sessionId) {
        remember(forked.sessionId, cwd, false);
        await wire.request('session/load', { sessionId: forked.sessionId, cwd, mcpServers: [] }, SESSION_MS).catch(() => {});
        await wire.settle(1000, 6000);
      }
      await wire.request('session/fork', { sessionId: NIL_ID, cwd, mcpServers: [] }, SESSION_MS).catch(() => {});
    },
  },

  // B's fallback if one process per chat costs too much: one front process with a worker per session. No turn.
  'per-session': {
    about: 'agy acp --process-per-session with two sessions open: the processes and memory it takes',
    needs: 'signed-in', turns: 0, answers: 'deny', flags: ['--process-per-session'],
    async run(wire) {
      await hello(wire);
      await newSession(wire, { pick: false, use: false });
      await newSession(wire, { pick: false, use: false });
      await wire.settle(2000, 8000);
      wire.rss('two sessions open');
    },
  },

  load: {
    about: 'session/load of the chats the live scenarios made, one after another in one new process: what the replay holds',
    needs: 'signed-in', turns: 0, answers: 'deny', after: ['text'],
    async run(wire, state) {
      await hello(wire);
      for (const name of ['text', 'title', 'thinking', 'read', 'search', 'command-allow', 'command-deny', 'edit', 'write', 'interrupt', 'steer', 'question', 'plan', 'mcp', 'image', 'commands', 'subagent', 'system-prompt']) {
        const c = state.chats[name];
        if (!c) continue;
        await authed(wire, 'session/load', { sessionId: c.sessionId, cwd: c.cwd, mcpServers: [] }, SESSION_MS).catch(() => {});
        await wire.settle(1000, 8000);
      }
      wire.rss('after the loads');
      await wire.request('session/load', { sessionId: NIL_ID, cwd: state.chats.text.cwd, mcpServers: [] }, SESSION_MS).catch(() => {});
    },
  },
};

// The read-back scenarios come last: they read the chats the live ones made.
const DEFAULT_ORDER = ['cli', 'signed-out', 'init', 'text', 'title', 'thinking', 'read', 'search', 'command-allow', 'command-deny', 'edit', 'write',
  'interrupt', 'steer', 'question', 'plan', 'mcp', 'image', 'commands', 'subagent', 'system-prompt', 'bad-model', 'config', 'per-session', 'list',
  'resume', 'fork', 'load'];

// ---- running and writing ----

const describe = (l) => {
  if (l.dir === 'in-text') return `${String(l.t).padStart(6)} <- (not JSON) ${l.text.slice(0, 100)}`;
  const { msg } = l;
  const kind = msg.method ? (msg.id !== undefined ? 'request' : 'notify') : msg.error ? 'error' : 'result';
  const bits = [msg.method ?? `#${msg.id}`, kind];
  const u = msg.params?.update;
  if (u?.sessionUpdate) bits.push(u.sessionUpdate, u.status ?? '', u.kind ?? '', typeof u.title === 'string' ? JSON.stringify(u.title.slice(0, 60)) : '', typeof u.content?.text === 'string' ? JSON.stringify(u.content.text.slice(0, 40)) : '');
  if (msg.result?.stopReason) bits.push(`stopReason=${msg.result.stopReason}`);
  if (msg.error) bits.push(JSON.stringify(msg.error).slice(0, 160));
  return `${String(l.t).padStart(6)} ${l.dir === 'in' ? '<-' : '->'} ${bits.filter(Boolean).join(' ')}`;
};

function runCli(sc, ctx, dir) {
  const rows = [];
  for (const args of sc.cli) {
    const t0 = Date.now();
    const r = spawnSync(ctx.agy, args, { env: ctx.env, cwd: dir, encoding: 'utf8', timeout: 60000 });
    rows.push({ dir: 'cli', args, exit: r.status, signal: r.signal ?? null, ms: Date.now() - t0, stdout: ctx.clean.text(r.stdout ?? ''), stderr: ctx.clean.text(r.stderr ?? '') });
  }
  return rows;
}

async function record(name, ctx) {
  const sc = SCENARIOS[name];
  if (sc.needs === 'signed-in' && !ctx.signedIn) return { blocked: true };
  if (sc.needs === 'signed-out' && ctx.signedIn) { console.log(`skipped ${name}: agy is signed in`); return { skipped: true }; }
  const state = readState();
  for (const need of sc.after ?? []) if (!state.chats[need]) throw new Error(`"${name}" needs the ${need} scenario recorded first`);
  const dir = workOf(name);
  resetWork(dir);
  recording = name;
  const note = { dir: 'note', scenario: name, about: sc.about, agy: ctx.version, signedIn: ctx.signedIn, recorded: new Date().toISOString().slice(0, 10) };
  let rows;
  let failure = null;
  if (sc.cli) {
    rows = runCli(sc, ctx, dir);
    if (print) for (const r of rows) console.log(`agy ${r.args.join(' ')} -> exit ${r.exit}\n${r.stdout}${r.stderr}`);
  } else {
    const wire = new Wire({ agy: ctx.agy, env: ctx.env, cwd: dir, flags: sc.flags ?? [], answer: answerer(sc.answers, dir) });
    wire.start();
    try { await sc.run(wire, state); } catch (err) { failure = err; }
    wire.rss('at the end');
    await wire.close();
    Object.assign(note, {
      flags: ['acp', ...(sc.flags ?? [])], client: { clientInfo: CLIENT, clientCapabilities: CLIENT_CAPS }, answers: sc.answers, model: MODEL ?? 'cheapest listed', effort: EFFORT ?? 'lowest listed',
      memory: wire.memory, exited: wire.exited, stderrTail: ctx.clean.text(wire.stderr.slice(-2000)),
    });
    rows = wire.lines.map((l) => (l.dir === 'in-text' ? { ...l, text: ctx.clean.text(l.text) } : { ...l, msg: ctx.clean.value(l.msg) }));
    if (print || failure) {
      console.log(`\n== ${name} (${wire.lines.length} lines${failure ? ', FAILED' : ''})`);
      for (const l of wire.lines) console.log(describe(l));
      console.log(`memory: ${wire.memory.map((m) => `${m.label} ${m.mb} MB/${m.processes}`).join(', ')}`);
    }
  }
  if (failure) throw new Error(`${name}: ${failure.message}`);
  if (print) return {};
  const body = [note, ...rows].map((r) => JSON.stringify(r)).join('\n') + '\n';
  assertClean(body, ctx.secrets, `agy-${name}.jsonl`);
  fs.mkdirSync(FIXTURES, { recursive: true });
  fs.writeFileSync(path.join(FIXTURES, `agy-${name}.jsonl`), body);
  console.log(`recorded agy-${name}.jsonl: ${rows.length} lines`);
  return {};
}

// Deletes the test conversations through agy's own command, one id at a time, never without an id (with none, the
// command would match every conversation the user has).
function tidy(ctx) {
  const state = readState();
  const ok = /^[A-Za-z0-9][A-Za-z0-9_-]{7,}$/;
  const left = [];
  let removed = 0;
  for (const id of state.sessions) {
    if (!ok.test(id) || id === NIL_ID) continue;
    const r = spawnSync(ctx.agy, ['conversations', 'clean', '--yes', id], { env: ctx.env, cwd: os.tmpdir(), encoding: 'utf8', timeout: 60000 });
    if (r.status === 0) removed++; else left.push(id);
  }
  writeState({ sessions: left, chats: {} });
  console.log(`deleted ${removed} test conversation${removed === 1 ? '' : 's'}${left.length ? `, ${left.length} could not be (kept in ${STATE})` : ''}`);
}

async function main() {
  if (list) {
    for (const name of DEFAULT_ORDER) {
      const sc = SCENARIOS[name];
      console.log(`${name.padEnd(15)} ${sc.needs === 'signed-in' ? 'signed in ' : sc.needs === 'signed-out' ? 'signed out' : 'either    '} ${sc.turns ? `${sc.turns} turn${sc.turns > 1 ? 's' : ' '}` : 'no turn'}  ${sc.about}`);
    }
    return;
  }
  const wantTidy = argv.includes('tidy');
  const names = argv.filter((a) => a !== 'tidy');
  const todo = names.length ? names : wantTidy ? [] : DEFAULT_ORDER;
  const unknown = todo.filter((n) => !SCENARIOS[n]);
  if (unknown.length) throw new Error(`no such scenario: ${unknown.join(', ')} (try --list)`);

  const env = agyEnv();
  const agy = findAgy(env);
  if (!agy) throw new Error('agy is not installed');
  const version = spawnSync(agy, ['--version'], { env, encoding: 'utf8', timeout: 15000 }).stdout?.trim() || 'unknown';
  signedInNow = signedIn(agy, env);
  const planned = todo.reduce((n, name) => n + (SCENARIOS[name].needs === 'signed-in' && !signedInNow ? 0 : SCENARIOS[name].turns), 0);
  if (planned > MAX_TURNS) throw new Error(`these scenarios need up to ${planned} live turns, over the budget of ${MAX_TURNS}`);
  const secrets = knownSecrets(env);
  const ctx = { agy, env, version, secrets, signedIn: signedInNow, clean: makeSanitizer(secrets) };
  console.log(`agy ${version}, ${signedInNow ? 'signed in' : 'signed out'}`);

  const blocked = [];
  for (const name of todo) {
    const r = await record(name, ctx);
    if (r.blocked) blocked.push(name);
  }
  if (blocked.length) console.log(`not recorded, agy is not signed in: ${blocked.join(', ')}`);
  if (turnsUsed) console.log(`live turns this run: ${turnsUsed}`);
  if (wantTidy && !print) tidy(ctx);
}

const bail = () => { for (const c of live) killGroup(c, 'SIGKILL'); };
process.on('exit', bail);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { bail(); process.exit(1); });

let code = 0;
try { await main(); } catch (err) { console.error(`record failed: ${err?.message ?? err}`); code = 1; }
bail();
process.exit(code);
