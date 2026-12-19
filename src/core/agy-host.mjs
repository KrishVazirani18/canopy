// The `agy acp` process, and the calls Canopy makes to Antigravity outside a chat.
//
//   findAgy(env)              the user's own `agy` (never a copy of ours), or null
//   agyVersion(path, env)     what `agy --version` says, or null
//   AGY_MIN_VERSION           the oldest agy Canopy drives (1.5.22: `agy usage`, and a second prompt that steers)
//   versionAtLeast(v, min)    is `v` at least `min`? (null when either cannot be read)
//   agyEnv(base, account)     the environment an agy child gets
//   agyCli(path, args, opts)  one of agy's own documented commands, run to its end under a time limit
//   parseUsage(text)          what `agy usage --json` printed, as data
//   agyLimits(usage)          that as Canopy's limit rows (limits.mjs's shape)
//   modelsOf(result)          the models a `session/new` answer offers, as the model picker's rows
//   configOf(result, cat)     one of its config options (`model`, `thought_level`, `mode`), with its choices flat
//   acpServer(name, server)   a stdio MCP server ({ command, args, env }) as ACP's mcpServers entry
//   cleanDirs(list)           the folders a session is given besides its own (`additionalDirectories`), checked
//   forkParams(o)             `session/fork`'s params, at a message when one is named
//   cheapestModel, lowestEffort, replyOf   what a throwaway question runs on, and what it answered
//   AgyProcess                one `agy acp` child: spawn, handshake, requests, reading files for it, exit
//   AgyService                one shared helper process for what is not a chat: the models, the saved sessions,
//                             a saved session's history, a throwaway question (ask), a copy of a chat (fork); and
//                             agy's own commands: signed in?, usage, sign out
//
// Contract:
//  - Nothing exported from this file throws. AgyProcess.request() rejects with a coded Error (see acp-rpc.mjs);
//    every AgyService method resolves to { ok: true, ... } or { ok: false, code, message }.
//  - A chat owns its own AgyProcess (agy-session.mjs), so stopping or losing one chat never touches another.
//    AgyService shares one process between its callers, counts the calls in flight, and lets the process go a
//    minute after the last one. close() resolves only once that process is gone.
//  - The sign-in is agy's own. Canopy never reads agy's credential files, its Keychain entry or its private files
//    under ~/.gemini, never runs `agy login` (only `agy login --status`), never `agy -p`, and never changes the
//    environment to change where agy keeps its login. ACP's `authenticate` is sent only through
//    AgyProcess.authenticate(), with a method agy itself offered; a sign-in link agy prints is never logged.
//  - History is always read through ACP (`session/load` replays it), never from agy's files.
//  - A pasted Gemini key reaches only the `agy acp` process of a chat or helper on that key. agy's own commands never
//    get it: agyCli takes every key variable out of the environment it is handed, whoever hands it.
//  - A file agy asks Canopy to read (`fs/read_text_file`) is read only inside the chat's folder and the folders added
//    to it, never inside agy's own folder, and never a link that leads out of those. A path outside them, or on
//    another computer, is refused before anything on disk is asked about it.
import { execFile, spawn } from 'node:child_process';
import { constants as FS, mkdirSync } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ACP_CODES, AcpPeer, rpcError } from './acp-rpc.mjs';
import { forkPoint, savedHistory } from './agy-adapter.mjs';
import { isInside } from './path-keys.mjs';
import { envSet, findTool, windowsInstallPlaces } from './processes.mjs';
import { mayTouch } from './remote-path.mjs';
import { sleep } from './supervisor.mjs';

const soft = async (f) => { try { return await import(f); } catch (err) { return { __missing: String(err?.message ?? err) }; } };
const envMod = await soft('./env.mjs');
const redactMod = await soft('./redact.mjs');

/** The oldest agy Canopy drives: `agy usage` and steering by a second prompt both came in 1.5.22. */
export const AGY_MIN_VERSION = '1.5.22';
/** The version of the Agent Client Protocol Canopy speaks. agy 1.5 answers v1 even when asked for more. */
export const ACP_PROTOCOL = 1;
/** What Canopy offers agy: it reads files for it (inside the chat's folders), never writes them (agy would then send
 *  whole files instead of edits), and has no terminal. */
export const CLIENT_CAPABILITIES = Object.freeze({ fs: Object.freeze({ readTextFile: true, writeTextFile: false }), terminal: false });

// `init`: initialize (a first start in a home unpacks agy's runtime). `session`: session/new and session/load (MCP
// servers start meanwhile; agy gives them about 10 s). `load`: session/load of a long chat, replayed line by line, and
// session/fork. `ask`: the whole answer to a throwaway question.
export const AGY_TIMEOUTS = Object.freeze({ init: 60000, request: 30000, session: 90000, load: 90000, list: 20000, linger: 60000, cli: 20000, version: 5000, ask: 90000 });

const STDERR_KEEP = 8000;
const TEXT_LINES_KEPT = 20;
const MAX_READ = 8 * 1024 * 1024; // a file larger than this is not read for agy
const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const errText = (err) => String(err?.message ?? err);
// agy refusing a session it is still closing: "Session <id> was closed while loading" / "…while it was being reopened".
const CLOSING = /was closed while (?:loading|it was being reopened)/i;
const isAbs = (p) => typeof p === 'string' && p.length > 0 && p.length < 4096 && !p.includes('\0') && path.isAbsolute(p);
const str = (v) => (typeof v === 'string' && v ? v : null);
// An error a caller hands back as it is ({ ok: false, code, message }: see `failure`).
const coded = (code, message) => Object.assign(new Error(message), { canopy: { code, message } });
// Addresses without what follows their `?` or `#`: a sign-in page's address carries one-time values.
export const bareUrls = (text) => String(text ?? '').replace(/\b(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, '$1?…');
const SIGN_IN_LINE = /https?:\/\/\S+/i;

// ---------- versions ----------

const triple = (v) => { const m = String(v ?? '').match(/(\d+)\.(\d+)\.(\d+)/); return m ? m.slice(1, 4).map(Number) : null; };

/** Is version `v` at least `min`? Null when either cannot be read. */
export function versionAtLeast(v, min = AGY_MIN_VERSION) {
  const a = triple(v), b = triple(min);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

// ---------- finding agy ----------

async function vetExecutable(p) {
  try {
    if (!isAbs(p)) return null;
    const real = await realpath(p);
    const st = await stat(real);
    if (!st.isFile() || (st.mode & 0o002)) return null;
    await access(p, FS.X_OK);
    return real;
  } catch { return null; }
}

async function worldWritable(p) { try { return ((await stat(p)).mode & 0o002) !== 0; } catch { return false; } }

/**
 * Path of the user's `agy`, or null when Antigravity's CLI is not installed: an explicit override (CANOPY_AGY_PATH),
 * then PATH (absolute entries in folders nobody else can write to, as the terminal would resolve it), then where
 * Google's installer puts it and the usual install locations. On Windows the program is agy.exe, found on PATH
 * (however Path is spelled) and then where Google's installer (install.ps1 / install.cmd) puts it,
 * %LOCALAPPDATA%\agy\bin (processes.mjs findTool, windowsInstallPlaces). Only agy.exe is taken there, never a .cmd
 * or .bat of the same name: those need a shell to start, and Canopy starts agy without one.
 */
export async function findAgy(env, platform = process.platform) {
  try {
    const e = isPlain(env) ? env : process.env;
    if (platform === 'win32') {
      const exeOnly = { ...e, PATHEXT: '.EXE' }; // what findTool tries for each candidate: agy.exe alone
      const override = /\.exe$/i.test(String(e.CANOPY_AGY_PATH ?? '')) ? e.CANOPY_AGY_PATH : null;
      return (await findTool('agy', { env: exeOnly, override, extra: windowsInstallPlaces('agy', e), platform }))?.path ?? null;
    }
    const tried = new Set();
    const attempt = async (p) => { if (tried.has(p)) return null; tried.add(p); return (await vetExecutable(p)) ? p : null; };
    if (isAbs(e.CANOPY_AGY_PATH)) { const hit = await attempt(e.CANOPY_AGY_PATH); if (hit) return hit; }
    for (const dir of String(e.PATH ?? '').split(path.delimiter)) {
      if (!isAbs(dir) || (await worldWritable(dir))) continue;
      const hit = await attempt(path.join(dir, 'agy'));
      if (hit) return hit;
    }
    const home = isAbs(e.HOME) ? e.HOME : os.homedir();
    for (const p of [path.join(home, '.local/bin/agy'), '/opt/homebrew/bin/agy', '/usr/local/bin/agy']) {
      const hit = await attempt(p);
      if (hit) return hit;
    }
  } catch { /* not found */ }
  return null;
}

// ---------- environment ----------

// The same host variables the Claude path drops, for a build where env.mjs has not landed.
const HOST_VARS = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|CHILD_SESSION|SESSION_ATTENDED|EXECPATH|SSE_PORT|MESSAGING_.*)|NODE_OPTIONS|ELECTRON_.*|npm_.*)$/;
// A Codex session Canopy was launched from: a child that inherits these believes it is sandboxed.
const CODEX_SESSION_VARS = /^CODEX_(THREAD_ID|SESSION_ID|SANDBOX.*|PERMISSION_PROFILE|INTERNAL_ORIGINATOR_OVERRIDE|NON_INTERACTIVE|MANAGED_PACKAGE_ROOT)$/;
// What makes agy bill a key or a Google Cloud project instead of the Google account it signed in with. Kept only for
// an account that is a key: a stray export in the user's shell profile must not move a plan chat onto a key.
const KEY_VARS = /^(GEMINI_API_KEY|GOOGLE_.+)$/;
// On Windows a variable's name has no case (Gemini_Api_Key is GEMINI_API_KEY): there both lists match any spelling.
const named = (re, k, platform) => re.test(platform === 'win32' ? k.toUpperCase() : k);

/**
 * The environment for an agy child: the user's, without what the host app or a parent agent session put there.
 * `account` is the host's word for what the chat runs on: { kind: 'key', key? } keeps the Gemini and Google Cloud
 * variables (and sets GEMINI_API_KEY to `key` when one is given); anything else (a plan account, or none: agy as it
 * finds itself) has them taken out. Nothing is added to say where agy keeps its login. `platform` is for the tests.
 */
export function agyEnv(base, account, platform = process.platform) {
  const src = isPlain(base) ? base : process.env;
  let env = null;
  try { env = envMod.scrubEnv?.(src) ?? null; } catch { env = null; }
  if (!isPlain(env)) {
    env = {};
    for (const [k, v] of Object.entries(src)) if (typeof v === 'string' && k && !HOST_VARS.test(k) && !k.startsWith('CANOPY_')) env[k] = v;
  }
  for (const k of Object.keys(env)) if (named(CODEX_SESSION_VARS, k, platform)) delete env[k];
  const key = isPlain(account) && account.kind === 'key';
  if (!key) for (const k of Object.keys(env)) if (named(KEY_VARS, k, platform)) delete env[k];
  if (key && typeof account.key === 'string' && account.key) envSet(env, 'GEMINI_API_KEY', account.key, platform);
  if (!env.HOME) env.HOME = os.homedir();
  return env;
}

/** The environment without a key: what agy's own commands run with, whatever they were handed. */
export function withoutKey(env, platform = process.platform) {
  const out = {};
  for (const [k, v] of Object.entries(isPlain(env) ? env : {})) if (!named(KEY_VARS, k, platform)) out[k] = v;
  return out;
}

const DIRS_MAX = 16;
/** The folders a session is given besides its own: absolute, each once, at most DIRS_MAX. */
export function cleanDirs(list) {
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    if (!isAbs(d)) continue;
    const p = path.resolve(d);
    if (!out.includes(p)) out.push(p);
    if (out.length >= DIRS_MAX) break;
  }
  return out;
}

// ---------- agy's own commands ----------

// Every one of agy's own commands Canopy runs, as its exact arguments. A list of what is allowed, not of what is
// forbidden: `agy -p` (print mode) and `agy login` (a sign-in) can never be run from here. None of them takes a key:
// they are about agy itself and its Google sign-in, so a pasted key never goes with them.
const CLI_ALLOWED = Object.freeze([
  ['--version'], ['login', '--status'], ['usage', '--json'], ['logout'], ['models'], ['update'],
]);
const allowedCli = (args) => Array.isArray(args) && CLI_ALLOWED.some((a) => a.length === args.length && a.every((x, i) => x === args[i]));

/** A folder of Canopy's own for agy to run in when no chat's folder is in question (agy makes folders where a session starts). */
export function scratchDir(base = os.tmpdir()) {
  const dir = path.join(base, 'canopy-agy');
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { /* the command says why */ }
  return dir;
}

/**
 * Run one of agy's own commands to its end: { ok, exit, signal, stdout, stderr, timedOut, code?, message? }.
 * `ok` is "it ran" (any exit), not "it said yes". Only the commands in CLI_ALLOWED are run; anything else is
 * { ok: false, code: 'not-allowed' } and starts nothing. The environment goes without its key variables. Never rejects.
 */
export function agyCli(agyPath, args, { env, cwd, timeoutMs = AGY_TIMEOUTS.cli, execFn = execFile } = {}) {
  return new Promise((resolve) => {
    if (!allowedCli(args)) return resolve({ ok: false, code: 'not-allowed', message: 'Canopy does not run that agy command.' });
    if (!isAbs(agyPath)) return resolve({ ok: false, code: 'not-installed', message: 'Antigravity was not found.' });
    try {
      const child = execFn(agyPath, [...args], {
        env: withoutKey(isPlain(env) ? env : agyEnv(process.env)), cwd: isAbs(cwd) ? cwd : scratchDir(), timeout: timeoutMs, killSignal: 'SIGKILL',
        windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
      }, (err, stdout, stderr) => {
        const exit = typeof err?.code === 'number' ? err.code : err ? null : 0;
        const timedOut = !!err?.killed && err?.signal === 'SIGKILL';
        if (err && exit === null && !timedOut && err.code === 'ENOENT') return resolve({ ok: false, code: 'not-installed', message: 'Antigravity was not found.' });
        if (err && exit === null && !timedOut && !err.signal) return resolve({ ok: false, code: 'launch-failed', message: `agy could not be run: ${errText(err)}`, exit: null, signal: null, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut: false });
        resolve({ ok: !timedOut && (exit !== null || !!err?.signal), exit, signal: err?.signal ?? null, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut, ...(timedOut && { code: 'timeout', message: `agy ${args.join(' ')} did not finish in time.` }) });
      });
      child.stdin?.on('error', () => {});
      child.stdin?.end();
    } catch (err) { resolve({ ok: false, code: 'launch-failed', message: errText(err) }); }
  });
}

/** "1.5.29" → "1.5.29", or null when it cannot be asked. */
export async function agyVersion(agyPath, env, { timeoutMs = AGY_TIMEOUTS.version, execFn } = {}) {
  const r = await agyCli(agyPath, ['--version'], { env: agyEnv(env), timeoutMs, execFn });
  if (!r.ok || r.exit !== 0) return null;
  const line = r.stdout.trim().split('\n')[0] ?? '';
  return line.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? (line.slice(0, 120) || null);
}

const SIGNED_OUT = /please sign in|not signed in|sign in to view|run 'agy login'/i;
// A Google Cloud project is billed pay as you go: agy has no quota to summarise, and says so on stderr (exit 1, no stdout).
const NO_QUOTA = /no quota summary|no quota (?:is )?available|quota summary is not available/i;

/**
 * What `agy usage --json` printed: { ok: true, data } with the command's `data` ({ groups: [{ name, buckets }] }),
 * { ok: false, code: 'signed-out' }, { ok: false, code: 'no-limits' } (the account has no quota to read: a Google Cloud
 * project, billed pay as you go; not an error), or { ok: false, code: 'unreadable' }. Signed out, agy says so in words with
 * exit 0, so the words are what is read.
 */
export function parseUsage(stdout, stderr = '') {
  const text = String(stdout ?? '');
  let doc = null;
  try { doc = JSON.parse(text); } catch {
    for (const l of text.split('\n').reverse()) { const t = l.trim(); if (!t.startsWith('{')) continue; try { doc = JSON.parse(t); break; } catch { /* next */ } }
  }
  const data = isPlain(doc?.command?.data) ? doc.command.data : isPlain(doc?.data) ? doc.data : Array.isArray(doc?.groups) ? doc : null;
  if (data && Array.isArray(data.groups)) return { ok: true, data };
  if (SIGNED_OUT.test(text) || SIGNED_OUT.test(String(stderr ?? ''))) return { ok: false, code: 'signed-out', message: 'Antigravity is not signed in.' };
  if (NO_QUOTA.test(text) || NO_QUOTA.test(String(stderr ?? ''))) return { ok: false, code: 'no-limits', message: 'This account has no usage limits.' };
  return { ok: false, code: 'unreadable', message: 'agy usage said nothing Canopy could read.' };
}

const GROUP_IDS = [[/^gemini/i, 'gemini', 'Gemini'], [/claude|gpt|third|3p/i, 'other', 'Claude and GPT']];
const windowWords = (w) => {
  const s = String(w ?? '').toLowerCase();
  const h = s.match(/^(\d+)\s*h/);
  if (h) return { id: `${h[1]}h`, name: `${h[1]}-hour limit` };
  if (/week|7d/.test(s)) return { id: 'weekly', name: 'weekly limit' };
  if (/day|24h|1d/.test(s)) return { id: 'daily', name: 'daily limit' };
  return { id: s.replace(/[^a-z0-9]+/g, '_') || 'limit', name: 'limit' };
};

/**
 * Antigravity's quota windows as Canopy's limit rows ({ id, name, usedPercent, resetsAt }, limits.mjs). A window
 * whose reset time is the Unix epoch has not started: it is shown unused, with no reset time. [] for anything else.
 */
export function agyLimits(usage) {
  try {
    const data = isPlain(usage?.data) ? usage.data : isPlain(usage) ? usage : null;
    const out = [];
    for (const g of Array.isArray(data?.groups) ? data.groups : []) {
      if (!isPlain(g)) continue;
      const [, gid, gname] = GROUP_IDS.find(([re]) => re.test(String(g.name ?? ''))) ?? [null, String(g.name ?? 'other').toLowerCase().replace(/[^a-z0-9]+/g, '_'), str(g.name) ?? 'Other'];
      for (const b of Array.isArray(g.buckets) ? g.buckets : []) {
        if (!isPlain(b) || typeof b.remaining_fraction !== 'number' || !Number.isFinite(b.remaining_fraction)) continue;
        const w = windowWords(b.window ?? b.id);
        const id = `${gid}_${w.id}`;
        if (out.some((l) => l.id === id)) continue;
        const at = typeof b.reset_time === 'number' ? (b.reset_time < 1e12 ? b.reset_time * 1000 : b.reset_time) : Date.parse(String(b.reset_time ?? ''));
        const used = Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 100)));
        out.push({ id, name: `${gname} ${w.name}`, usedPercent: used, resetsAt: Number.isFinite(at) && at > 0 ? at : null });
      }
    }
    return out.slice(0, 8);
  } catch { return []; }
}

// ---------- models and settings, as agy reports them ----------

/** A config option's choices, flat: ACP allows them grouped ({ group, name, options }). */
function choicesOf(opt) {
  const out = [];
  for (const c of Array.isArray(opt?.options) ? opt.options : []) {
    if (!isPlain(c)) continue;
    if (Array.isArray(c.options)) { for (const x of c.options) if (isPlain(x) && str(x.value)) out.push(x); }
    else if (str(c.value)) out.push(c);
  }
  return out;
}

/**
 * One of a session's config options by its category (`model`, `thought_level`, `mode`, or agy's own), with its
 * choices flat: { id, name, category, current, choices: [{ value, name, description }] }, or null.
 */
export function configOf(source, category) {
  const opts = Array.isArray(source) ? source : Array.isArray(source?.configOptions) ? source.configOptions : [];
  const opt = opts.find((o) => isPlain(o) && o.category === category) ?? opts.find((o) => isPlain(o) && o.id === category) ?? null;
  if (!opt || !str(opt.id)) return null;
  return {
    id: opt.id, name: str(opt.name) ?? opt.id, category: str(opt.category) ?? category, current: str(opt.currentValue),
    choices: choicesOf(opt).map((c) => ({ value: c.value, name: str(c.name) ?? c.value, description: str(c.description) ?? '' })),
  };
}

/**
 * The models a `session/new` (or `session/load`) answer offers, as the model picker's rows (codexModelInfo's
 * shape, `maker: 'google'`). From the config option with category `model`, else from `models.availableModels`.
 * agy reports thinking levels for the model in use only, so only its row has them (`effortsKnown`).
 */
export function modelsOf(result) {
  const r = isPlain(result) ? result : {};
  const opt = configOf(r, 'model');
  const listed = opt?.choices.length ? opt.choices.map((c) => ({ value: c.value, name: c.name, description: c.description }))
    : (Array.isArray(r.models?.availableModels) ? r.models.availableModels : []).filter((m) => isPlain(m) && str(m.modelId)).map((m) => ({ value: m.modelId, name: str(m.name) ?? m.modelId, description: str(m.description) ?? '' }));
  const current = opt?.current ?? str(r.models?.currentModelId);
  const effort = configOf(r, 'thought_level');
  return listed.map((m) => {
    const mine = m.value === current && !!effort;
    const efforts = mine ? effort.choices.map((c) => ({ value: c.value, description: c.description })) : [];
    return {
      value: m.value, displayName: m.name, description: m.description,
      supportsEffort: efforts.length > 0, supportedEffortLevels: efforts.map((e) => e.value), efforts, effortsKnown: mine,
      defaultEffort: mine ? effort.current : null, supportsFastMode: false, serviceTiers: [],
      isDefault: m.value === current, hidden: false, maker: 'google', engine: 'antigravity',
    };
  });
}

/** A stdio MCP server ({ command, args, env } with env as an object) as an entry of ACP's `mcpServers`. */
export function acpServer(name, server) {
  if (!str(name) || !isPlain(server) || !str(server.command)) return null;
  const env = isPlain(server.env) ? Object.entries(server.env).filter(([k, v]) => k && v != null).map(([k, v]) => ({ name: k, value: String(v) })) : [];
  return { name, command: server.command, args: Array.isArray(server.args) ? server.args.map(String) : [], env };
}

/**
 * `session/fork`'s params. With `messageId` (an id agy gave one of its replies: agy-adapter.mjs forkPoint) the copy
 * ends after the turn that holds it (`_meta.jetbrains.air.fork`, the way agy 1.5.29 takes a fork point); without, it
 * holds the whole chat. `meta` is the `_meta` a new session would get (Canopy's standing note as agy's system prompt).
 */
export function forkParams({ sessionId, cwd, mcpServers = [], additionalDirectories = [], messageId = null, meta = null } = {}) {
  const _meta = isPlain(meta) ? { ...meta } : {};
  if (str(messageId)) _meta.jetbrains = { ...(isPlain(_meta.jetbrains) ? _meta.jetbrains : {}), air: { fork: { messageId } } };
  const dirs = cleanDirs(additionalDirectories);
  return { sessionId, cwd, mcpServers: Array.isArray(mcpServers) ? mcpServers : [], ...(dirs.length && { additionalDirectories: dirs }), ...(Object.keys(_meta).length && { _meta }) };
}

/**
 * The cheapest model in a list of picker rows (modelsOf): a Flash Lite, then a Flash, then anything with a word lite,
 * mini, nano or haiku in its name (not "gemini"), then agy's default. Null for an empty list.
 */
export function cheapestModel(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((m) => isPlain(m) && str(m.value) && m.hidden !== true);
  const named = (re) => list.find((m) => re.test(m.value) || re.test(m.displayName ?? ''));
  return (named(/flash[\s-]?lite/i) ?? named(/flash/i) ?? named(/(?:^|[-_\s])(?:lite|mini|nano|haiku)(?:$|[-_\s])/i) ?? list.find((m) => m.isDefault) ?? list[0] ?? null)?.value ?? null;
}

/** The lowest of a thinking level option's choices, by name (none, minimal, low, …), else the first one. */
export function lowestEffort(choices) {
  const values = (Array.isArray(choices) ? choices : []).map((c) => (isPlain(c) ? c.value : c)).filter((v) => typeof v === 'string' && v);
  const order = ['none', 'off', 'minimal', 'min', 'lowest', 'low', 'medium'];
  for (const want of order) { const hit = values.find((v) => v.toLowerCase() === want); if (hit) return hit; }
  return values[0] ?? null;
}

/** What agy said in a turn, from its `session/update` params: the text after its last tool call (or all of it). */
export function replyOf(updates) {
  let text = '';
  for (const p of Array.isArray(updates) ? updates : []) {
    const u = p?.update;
    if (!isPlain(u)) continue;
    if (u.sessionUpdate === 'tool_call') text = '';
    else if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && typeof u.content.text === 'string') text += u.content.text;
  }
  return text.trim();
}

// ---------- reading a file for agy ----------

const within = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/**
 * The text of `file` for agy's `fs/read_text_file`, when it is inside one of `roots` and inside none of `deny`
 * (both followed through links). `line` (1-based) and `limit` take part of it. Throws a coded Error otherwise:
 * `refused` (outside), `not-found`, `too-large`, `not-a-file`.
 *
 * The path is judged as written before the disk is asked anything about it. On Windows merely resolving
 * \\host\share\x.md connects to that server and offers it the user's Windows sign-in (remote-path.mjs), so a path on
 * another computer is refused unless it is inside a root that is itself there, and a path outside every root (as
 * written, or as the roots really are) is refused before realpath follows it. `platform` is for the tests.
 */
export async function readInside(file, { roots = [], deny = [], line, limit, platform = process.platform } = {}) {
  if (!isAbs(file)) throw rpcError('refused', 'Only a full path can be read.');
  const outside = () => rpcError('refused', 'That file is outside this chat\'s folders.');
  const given = (Array.isArray(roots) ? roots : []).filter((p) => isAbs(p));
  if (!mayTouch(file, given, platform)) throw outside();
  const resolveAll = async (list) => (await Promise.all((Array.isArray(list) ? list : []).filter((p) => isAbs(p)).map((p) => realpath(p).catch(() => path.resolve(p)))));
  const [okRoots, noRoots] = await Promise.all([resolveAll(given), resolveAll(deny)]);
  if (![...given, ...okRoots].some((r) => isInside(file, r, { platform }))) throw outside();
  let real;
  try { real = await realpath(file); } catch { throw rpcError('not-found', `No such file: ${file}`); }
  if (!okRoots.some((r) => within(real, r)) || noRoots.some((d) => within(real, d))) throw outside();
  const st = await stat(real);
  if (!st.isFile()) throw rpcError('not-a-file', 'That is not a file.');
  if (st.size > MAX_READ) throw rpcError('too-large', 'That file is too large to read.');
  let text = await readFile(real, 'utf8');
  const from = Number.isInteger(line) && line > 1 ? line - 1 : 0;
  const count = Number.isInteger(limit) && limit > 0 ? limit : null;
  if (from || count) { const lines = text.split('\n'); text = lines.slice(from, count ? from + count : undefined).join('\n'); }
  return text;
}

// ---------- one `agy acp` process ----------

// Calls that change who agy is signed in as. ACP's `authenticate` goes only through authenticate(), with a method agy
// offered; signing out is the user's own act in Settings (`agy logout`), never a chat's.
const LOGIN_CALL = /^(authenticate|logout|auth\/.*|session\/logout)$/i;

export class AgyProcess {
  /**
   * @param {{
   *   agyPath: string, env?: object, cwd?: string,
   *   geminiDir?: string,           a second Google account's folder: `--gemini-dir`
   *   flags?: string[],             extra flags after `acp` (the smoke script's seam; none in the app)
   *   appVersion?: string,
   *   spawnFn?: typeof spawn,       the test seam
   *   initTimeoutMs?: number, requestTimeoutMs?: number,
   *   roots?: string[] | (() => string[]),   the folders agy may have files read from (the chat's, and added ones)
   *   deny?: string[] | (() => string[]),    folders never read for agy (its own; default ~/.gemini and `geminiDir`)
   *   onNotification?: (method: string, params: any, msg: object) => void,
   *   onRequest?: (id: string | number, method: string, params: any, msg: object) => void,   anything but a file read
   *   onText?: (text: string) => void,       a plain line agy printed (never logged: it can be a sign-in link)
   *   onGarbage?: (text: string, why: string) => void,
   * }} opts
   */
  constructor({ agyPath, env, cwd, geminiDir, flags, appVersion = '0.0.1', spawnFn = spawn, initTimeoutMs = AGY_TIMEOUTS.init, requestTimeoutMs = AGY_TIMEOUTS.request, roots, deny, onNotification, onRequest, onText, onGarbage } = {}) {
    this.agyPath = agyPath;
    this.env = env;
    this.cwd = cwd;
    this.geminiDir = isAbs(geminiDir) ? geminiDir : null;
    this.args = ['acp', ...(this.geminiDir ? ['--gemini-dir', this.geminiDir] : []), ...(Array.isArray(flags) ? flags.filter((f) => typeof f === 'string') : [])];
    this.appVersion = String(appVersion);
    this.spawnFn = spawnFn;
    this.initTimeoutMs = initTimeoutMs;
    this.roots = roots ?? (() => (isAbs(cwd) ? [cwd] : []));
    this.deny = deny ?? (() => [path.join(isAbs(env?.HOME) ? env.HOME : os.homedir(), '.gemini'), ...(this.geminiDir ? [this.geminiDir] : [])]);
    this.onRequestFn = typeof onRequest === 'function' ? onRequest : null;
    this.onTextFn = typeof onText === 'function' ? onText : null;
    this.child = null;
    this.pid = null;
    this.exit = null;       // { code, signal, failed?, error? } once the process is gone
    this.stderr = '';
    this.texts = [];        // the last plain lines it printed (kept to tell "it wants a sign-in", never logged)
    this.signInAsked = false;
    this.onSignIn = null;   // an authenticate() waiting: told the moment agy prints a link
    this.info = null;       // what initialize answered: protocolVersion, agentCapabilities, agentInfo, authMethods
    this.startedAt = 0;
    this.rpc = new AcpPeer({
      write: (line) => this.write(line),
      onNotification, onGarbage, timeoutMs: requestTimeoutMs,
      onRequest: (id, method, params, msg) => this.served(id, method, params, msg),
      onText: (text) => this.heard(text),
    });
    this.gone = null;
    this.exited = new Promise((resolve) => { this.gone = resolve; });
    this.ready = null;
  }

  get alive() { return !!this.child && !this.exit; }
  get capabilities() { return isPlain(this.info?.agentCapabilities) ? this.info.agentCapabilities : {}; }
  get version() { return str(this.info?.agentInfo?.version); }
  /** The sign-in methods agy offered: ['oauth-personal', 'gemini-api-key', …]. */
  get authMethods() { return (Array.isArray(this.info?.authMethods) ? this.info.authMethods : []).map((m) => str(m?.id)).filter(Boolean); }
  /** agy takes Canopy's instructions as an addition to its own system prompt (`_meta.antigravity.systemPrompt.append`). */
  get appendsSystemPrompt() { return this.capabilities?._meta?.antigravity?.systemPrompt?.append === true; }
  /** agy can replay a saved session (`session/load`). */
  get canLoad() { const c = this.capabilities; return c.loadSession === true || isPlain(c.sessionCapabilities?.load); }
  can(name) { return isPlain(this.capabilities.sessionCapabilities?.[name]) || this.capabilities.sessionCapabilities?.[name] === true; }
  /** `{ additionalDirectories }` for session/new, load and fork when agy takes folders besides the session's own. */
  dirsParam(dirs) {
    const list = cleanDirs(dirs);
    return list.length && this.can('additionalDirectories') ? { additionalDirectories: list } : {};
  }

  /** Spawn and shake hands. Never throws: a failed spawn is an exit with `failed`, and `ready` rejects. */
  start() {
    if (this.child || this.exit) return this;
    this.startedAt = Date.now();
    let child;
    try {
      child = this.spawnFn(this.agyPath, this.args, { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      this.finish({ code: null, signal: null, failed: true, error });
      this.ready = Promise.reject(rpcError('spawn', `Antigravity could not be launched: ${errText(error)}`, { cause: error }));
      this.ready.catch(() => {});
      return this;
    }
    this.child = child;
    this.pid = child.pid ?? null;
    child.once('exit', (code, signal) => this.finish({ code, signal }));
    child.on('error', (error) => { if (child.pid == null) this.finish({ code: null, signal: null, failed: true, error }); });
    child.stdout?.on('data', (d) => this.rpc.feed(d));
    child.stdout?.on('error', () => {});
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (d) => { this.stderr = (this.stderr + d).slice(-STDERR_KEEP); });
    child.stderr?.on('error', () => {});
    child.stdin?.on('error', () => {});
    this.ready = this.handshake();
    this.ready.catch(() => {});
    return this;
  }

  async handshake() {
    const info = await this.rpc.request('initialize', {
      protocolVersion: ACP_PROTOCOL,
      clientCapabilities: { fs: { ...CLIENT_CAPABILITIES.fs }, terminal: CLIENT_CAPABILITIES.terminal },
      clientInfo: { name: 'canopy', title: 'Canopy', version: this.appVersion },
    }, { timeoutMs: this.initTimeoutMs });
    this.info = isPlain(info) ? info : {};
    return this.info;
  }

  write(line) {
    const stdin = this.child?.stdin;
    if (!stdin || this.exit || stdin.destroyed || stdin.writableEnded) return false;
    stdin.write(line);
    return true;
  }

  finish(exit) {
    if (this.exit) return;
    this.exit = exit;
    this.rpc.close(exit.failed ? 'Antigravity could not be launched.' : 'Antigravity stopped.');
    this.gone(exit);
  }

  // A plain line agy printed. A link in it is agy asking for a sign-in: noted, never logged or kept past the last few.
  heard(text) {
    if (SIGN_IN_LINE.test(text)) { this.signInAsked = true; try { this.onSignIn?.(); } catch { /* reported by authenticate */ } }
    this.texts.push(text);
    if (this.texts.length > TEXT_LINES_KEPT) this.texts.shift();
    try { this.onTextFn?.(text); } catch { /* an observer never breaks the reader */ }
  }

  /** Ask agy something once it has started. Rejects with a coded Error; never hangs. A sign-in call is refused here. */
  async request(method, params, opts) {
    if (typeof method === 'string' && LOGIN_CALL.test(method.trim())) throw rpcError('not-allowed', `Canopy does not ask agy for ${method.trim().slice(0, 80)} here.`, { method });
    return this.call(method, params, opts);
  }

  async call(method, params, opts) {
    if (!this.ready) throw rpcError('closed', 'Antigravity is not running.', { method });
    try { await this.ready; }
    catch (err) {
      if (this.exit?.failed) throw rpcError('spawn', `Antigravity could not be launched: ${errText(this.exit.error ?? err)}`, { method, cause: this.exit.error ?? null });
      throw err;
    }
    return this.rpc.request(method, params, opts);
  }

  /**
   * Have agy use its own saved sign-in of the kind `methodId` names. Only a method agy itself offered in
   * initialize. agy may print a sign-in link instead when it holds no such sign-in: the caller gives up then.
   */
  async authenticate(methodId, opts) {
    if (!str(methodId) || (this.info && !this.authMethods.includes(methodId))) throw rpcError('not-allowed', 'agy does not offer that sign-in method.', { method: 'authenticate' });
    if (this.signInAsked) throw rpcError('sign-in', 'Antigravity asked for a sign-in.', { method: 'authenticate' });
    // agy holding no such sign-in prints a link instead of answering: that ends the wait at once.
    let onAsked = null;
    const asked = new Promise((_, reject) => { onAsked = () => reject(rpcError('sign-in', 'Antigravity asked for a sign-in.', { method: 'authenticate' })); });
    asked.catch(() => {});
    this.onSignIn = onAsked;
    try { return await Promise.race([this.call('authenticate', { methodId }, opts), asked]); }
    finally { if (this.onSignIn === onAsked) this.onSignIn = null; }
  }

  notify(method, params) { return typeof method === 'string' && LOGIN_CALL.test(method.trim()) ? false : this.rpc.notify(method, params); }
  respond(id, result) { return this.rpc.respond(id, result); }
  respondError(id, code, message) { return this.rpc.respondError(id, code, message); }

  // A request agy made of Canopy. A file read is served here; everything else goes to the owner, or is refused.
  served(id, method, params, msg) {
    if (method === 'fs/read_text_file') { this.serveRead(id, params); return; }
    if (this.onRequestFn) { try { this.onRequestFn(id, method, params, msg); return; } catch { /* refused below */ } }
    this.respondError(id, ACP_CODES.methodNotFound, `Canopy does not answer ${method}.`);
  }

  async serveRead(id, params) {
    const p = isPlain(params) ? params : {};
    try {
      const roots = typeof this.roots === 'function' ? this.roots() : this.roots;
      const deny = typeof this.deny === 'function' ? this.deny() : this.deny;
      const content = await readInside(p.path, { roots, deny, line: p.line, limit: p.limit });
      this.respond(id, { content });
    } catch (err) {
      const code = err?.code === 'not-found' ? ACP_CODES.resourceNotFound : err?.code === 'refused' ? ACP_CODES.invalidParams : ACP_CODES.internal;
      this.respondError(id, code, err?.code ? err.message : 'The file could not be read.');
    }
  }

  kill(signal = 'SIGKILL') {
    if (!this.child || this.exit) return;
    try { this.child.kill(signal); } catch { /* already gone */ }
  }

  /** Make sure the process is gone: close its input, then SIGTERM, then SIGKILL. Resolves to whether it exited. */
  async shutdown(graceMs = 3000) {
    if (!this.child || this.exit) return true;
    const left = (ms) => Promise.race([this.exited.then(() => true), sleep(ms).then(() => false)]);
    if (graceMs > 0) {
      try { this.child.stdin?.end(); } catch { /* closed */ }
      if (await left(graceMs)) return true;
      this.kill('SIGTERM');
      if (await left(Math.min(500, graceMs))) return true;
    }
    this.kill('SIGKILL');
    return left(2000);
  }
}

/** Is this refusal agy saying it wants a sign-in? */
export const authRequired = (err) => err?.code === 'sign-in' || (err?.code === 'rpc' && (err.rpcCode === ACP_CODES.authRequired || /auth(entication)? required|not (signed|logged) in|sign in/i.test(errText(err))));

/** The method a plan account's agy reads its own saved Google sign-in with: the first OAuth one agy offered. */
export const oauthMethod = (proc) => proc.authMethods.find((m) => /^oauth/i.test(m)) ?? null;

/**
 * Point agy at the sign-in a chat or the helper runs on, when agy asks for one. With `method` (the account named it:
 * a key account's `gemini-api-key`, or a host that checked the folder login itself) it is sent as it is. Without, the
 * Google sign-in agy already holds is used, and only once `agy login --status` (`signedIn`) has said there is one:
 * ACP's `authenticate` with an OAuth method and no saved sign-in starts a sign-in in the browser, which a chat must
 * never do. Throws `sign-in` (agy has no sign-in to use) or what agy said.
 */
export async function useSignIn(proc, { method, signedIn, timeoutMs = AGY_TIMEOUTS.request } = {}) {
  const chosen = str(method) ?? oauthMethod(proc);
  if (!chosen) throw rpcError('sign-in', 'Antigravity offered no way to sign in.');
  if (!str(method)) {
    let yes = null;
    try { yes = typeof signedIn === 'function' ? await signedIn() : null; } catch { yes = null; }
    if (yes !== true) throw rpcError('sign-in', 'Antigravity is not signed in.');
  }
  await proc.authenticate(chosen, { timeoutMs });
  if (proc.signInAsked) throw rpcError('sign-in', 'Antigravity asked for a sign-in.');
}

// ---------- calls outside a chat ----------

const RPC_CODES = { timeout: 'timeout', closed: 'not-running', spawn: 'launch-failed', 'not-allowed': 'not-allowed', 'not-installed': 'not-installed' };

function failure(err, clean) {
  if (isPlain(err?.canopy) && typeof err.canopy.code === 'string') return { ok: false, code: err.canopy.code, message: String(err.canopy.message ?? errText(err)) };
  const message = clean(errText(err));
  if (authRequired(err)) return { ok: false, code: 'signed-out', message: 'Antigravity is not signed in.' };
  if (err?.code === 'rpc' && /not found|no such|unknown session/i.test(message)) return { ok: false, code: 'not-found', message: 'That chat is no longer saved in Antigravity.' };
  return { ok: false, code: RPC_CODES[err?.code] ?? (err?.code === 'rpc' ? 'rejected' : 'internal'), message };
}

const ms = (v) => (typeof v === 'number' && v > 0 ? (v < 1e12 ? v * 1000 : v) : typeof v === 'string' && v ? (Number.isFinite(Date.parse(v)) ? Date.parse(v) : null) : null);
const unPrivate = (p) => path.resolve(p).replace(/^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/, '');
const sameFolder = (a, b) => unPrivate(a) === unPrivate(b);

function sessionRow(s) {
  if (!isPlain(s) || !str(s.sessionId)) return null;
  return { id: s.sessionId, cwd: str(s.cwd), title: str(s.title)?.trim() || null, updatedAt: ms(s.updatedAt), engine: 'antigravity' };
}

export class AgyService {
  /**
   * @param {{ agyPath: string | (() => string | null), env?: object | (() => object),
   *   launch?: (base: object) => ({ env: object, geminiDir?: string, method?: string } | null),
   *   appVersion?: string, spawnFn?: typeof spawn, execFn?: typeof execFile, lingerMs?: number,
   *   timeouts?: Partial<typeof AGY_TIMEOUTS>, scratch?: string,
   *   redact?: (text: string) => string, log?: (level: string, msg: string, data?: object) => void }} opts
   *   `agyPath` and `env` may be getters, read at each start: agy can be installed while Canopy runs.
   *   `launch`: for a helper that runs on an account (accounts.mjs `launchFor`): given the environment an agy process
   *   would get anyway, it hands back this helper's: its environment, its account's folder (`--gemini-dir`), and the
   *   sign-in method agy is to use. When it throws, no process is started and the call fails with its reason.
   *   agy's own commands (signedIn, usage, logout) run with the same environment. They take no `--gemini-dir`, so a
   *   helper for an account in a folder of its own answers them `unsupported` rather than about the wrong account.
   */
  constructor({ agyPath, env, launch, appVersion = '0.0.1', spawnFn = spawn, execFn = execFile, lingerMs, timeouts, scratch, redact, log } = {}) {
    this.agyPath = agyPath;
    this.env = env;
    this.launch = typeof launch === 'function' ? launch : null;
    this.appVersion = appVersion;
    this.spawnFn = spawnFn;
    this.execFn = execFn;
    this.t = { ...AGY_TIMEOUTS, ...(isPlain(timeouts) ? timeouts : {}) };
    this.lingerMs = Number.isFinite(lingerMs) ? lingerMs : this.t.linger;
    this.scratch = isAbs(scratch) ? scratch : null;
    this.redact = typeof redact === 'function' ? redact : null;
    this.logFn = typeof log === 'function' ? log : null;
    this.proc = null;
    this.method = null;       // the sign-in method this helper's process was launched for
    this.authed = new WeakSet();
    this.active = 0;
    this.timer = null;
    this.closed = false;
    this.closing = new Set();
    this.scrub = null;
    this.modelCache = null;   // { at, rows, result }
    this.probe = null;        // { proc, id }: the session the models were read from, kept for this process's life
    this.collect = new Map(); // sessionId -> the session/update params a load is replaying
    this.loads = new Map();   // sessionId -> the load in flight
    this.sessionCloses = new Map();
    this.held = new WeakMap(); // process -> the chats it has read: agy keeps each in memory and never reads it again
    this.stale = null;         // the process holding a chat that changed since (changed()): replaced before its next call
    this.uses = new Map();     // process -> calls running on it
    this.draining = new Set(); // old processes let go once their own calls are done // sessionId -> its session/close in flight: agy refuses to load a session it is still closing
  }

  log(level, msg, data) { try { this.logFn?.(level, msg, data); } catch { /* logging never breaks a call */ } }

  clean(text) {
    let t = String(text ?? '');
    try { if (this.scrub) t = this.scrub(t); if (this.redact) t = this.redact(t); } catch { /* cut below */ }
    return bareUrls(t);
  }

  resolve(v) { try { return typeof v === 'function' ? v() : v; } catch { return null; } }

  where() { return this.scratch ?? scratchDir(); }

  // What this helper is launched with: the base environment through its account (or agy as it finds itself).
  launched() {
    const base = agyEnv(this.resolve(this.env));
    const own = this.launch ? this.launch(base) : null; // throws when the account cannot be launched
    return { env: isPlain(own?.env) ? own.env : base, geminiDir: isAbs(own?.geminiDir) ? own.geminiDir : null, method: str(own?.method) };
  }

  acquire() {
    if (this.closed) throw rpcError('closed', 'Antigravity is shutting down.');
    clearTimeout(this.timer); this.timer = null;
    // A process holding an old copy of a chat takes no more calls: a new one starts, and the old one goes once the
    // calls already on it are answered.
    if (this.proc && this.proc === this.stale) {
      const old = this.proc;
      this.proc = null; this.probe = null; this.stale = null;
      this.draining.add(old);
      if (!this.uses.get(old)) this.letGo(old);
    }
    if (!this.proc || this.proc.exit) {
      const agyPath = this.resolve(this.agyPath);
      if (!isAbs(agyPath)) throw rpcError('not-installed', 'Antigravity was not found. Install it, or check that `agy` is on your PATH.');
      const { env, geminiDir, method } = this.launched();
      try { this.scrub = redactMod.makeRedactor?.(env) ?? null; } catch { this.scrub = null; }
      const cwd = this.where();
      const proc = new AgyProcess({
        agyPath, env, cwd, geminiDir, appVersion: this.appVersion, spawnFn: this.spawnFn,
        initTimeoutMs: this.t.init, requestTimeoutMs: this.t.request,
        roots: () => [], // nothing is read for the helper
        // Nothing here runs a turn, so nothing is approved: a turn agy carried on by itself after a load is stopped.
        onRequest: (id, method, params) => this.answerNo(proc, id, method, params),
        onNotification: (method, params) => this.heard(proc, method, params),
      });
      this.method = method;
      this.probe = null;
      this.proc = proc.start();
    }
    this.active += 1;
    this.uses.set(this.proc, (this.uses.get(this.proc) ?? 0) + 1);
    return this.proc;
  }

  answerNo(proc, id, method, params) {
    if (method === 'session/request_permission') {
      proc.respond(id, { outcome: { outcome: 'cancelled' } });
      if (str(params?.sessionId)) proc.notify('session/cancel', { sessionId: params.sessionId });
      return;
    }
    if (method === 'elicitation/create') { proc.respond(id, { action: 'cancel' }); return; }
    proc.respondError(id, ACP_CODES.methodNotFound, `Canopy does not answer ${method} here.`);
  }

  heard(proc, method, params) {
    if (proc !== this.proc || method !== 'session/update' || !isPlain(params)) return;
    const into = this.collect.get(params.sessionId);
    if (into) into.push(params);
  }

  release(proc = null) {
    this.active = Math.max(0, this.active - 1);
    if (proc) {
      const n = (this.uses.get(proc) ?? 1) - 1;
      if (n > 0) this.uses.set(proc, n); else this.uses.delete(proc);
      if (n <= 0 && this.draining.has(proc)) this.letGo(proc);
    }
    if (this.active || this.closed || !this.proc) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; if (!this.active) this.retire(); }, this.lingerMs);
    this.timer.unref?.();
  }

  retire(graceMs = 2000) {
    const proc = this.proc;
    this.proc = null;
    if (this.stale === proc) this.stale = null;
    this.probe = null;
    if (!proc) return Promise.resolve(true);
    return this.letGo(proc, graceMs);
  }

  // Shut a process down, remembered until it is gone (close() waits for it).
  letGo(proc, graceMs = 2000) {
    this.draining.delete(proc);
    this.uses.delete(proc);
    const done = proc.shutdown(graceMs).catch(() => false).finally(() => this.closing.delete(done));
    this.closing.add(done);
    return done;
  }

  /** What this helper is launched with changed (another account, a sign-out): its process goes, the cache with it. */
  reset() {
    this.modelCache = null;
    clearTimeout(this.timer); this.timer = null;
    return this.retire();
  }

  // The process up, shaken hands with, and pointed at its sign-in (useSignIn): at once when the account names a
  // method, else only when agy refuses a call for want of one (`force`). A process that printed a sign-in link, or
  // never answered, goes: nothing waits on a browser nobody opened.
  async ensureAuth(proc, { force = false } = {}) {
    await proc.ready;
    if (this.authed.has(proc) || (!this.method && !force)) return;
    try { await useSignIn(proc, { method: this.method, signedIn: async () => (await this.signedIn()).signedIn === true, timeoutMs: this.t.request }); }
    catch (err) {
      if (authRequired(err) || err?.code === 'timeout') { if (proc === this.proc) this.retire(0); else proc.kill(); throw rpcError('sign-in', 'Antigravity is not signed in.'); }
      throw err;
    }
    this.authed.add(proc);
  }

  // `fn(proc)` on the helper's process. A process that died under it is replaced once: every call here only reads.
  // A call agy refuses for want of a sign-in is tried once more after `authenticate`.
  async withProc(fn) {
    for (let attempt = 0, authTried = false; ; attempt++) {
      const proc = this.acquire();
      try {
        await this.ensureAuth(proc);
        return await fn(proc);
      } catch (err) {
        if (err?.code === 'timeout' && proc === this.proc && !proc.info) this.retire(0);
        if (attempt === 0 && err?.code === 'closed' && !this.closed && !proc.exit?.failed) { if (proc === this.proc) this.proc = null; continue; }
        if (!authTried && authRequired(err) && err?.code !== 'sign-in' && !this.method && proc.alive && !proc.signInAsked) {
          authTried = true;
          await this.ensureAuth(proc, { force: true });
          attempt = -1; // the call is asked again on the same process
          continue;
        }
        if (err?.code !== 'rpc' && !err?.canopy) this.log('warn', 'agy call failed', { code: err?.code ?? null, stderr: this.clean(proc.stderr.slice(-400)) });
        throw err;
      } finally { this.release(proc); }
    }
  }

  /** One ACP call on the helper's process, as it is: rejects as AgyProcess.request() does. */
  call(method, params, { timeoutMs } = {}) { return this.withProc((proc) => proc.request(method, params, { timeoutMs })); }

  /**
   * One question to agy outside any chat, in a throwaway session of its own, never with `agy -p`: what names a chat
   * (agy-titles.mjs) and answers a side question (side-questions.mjs). Resolves to { ok: true, text, model } or
   * { ok: false, code, message }.
   *   session/new in `cwd` (default: Canopy's own scratch folder; a project's folder lists the question among that
   *   project's chats in agy's own list), with no MCP servers and `additionalDirectories` when agy takes them
   *   the model asked for when agy offers it, else the cheapest; the thinking level (`effort`: 'lowest', a level, or
   *   null for the model's own); the mode when one is named ('plan', 'default')
   *   one session/prompt; the answer is what agy wrote back after its last tool call
   *   session/close, so nothing of it stays open
   * Nothing it does can change a file: every permission agy asks for is answered "cancelled" and the turn stopped,
   * so a question that needs a tool ends with what agy had said by then. `signal` stops it (code 'aborted').
   * @param {{ prompt: string, cwd?: string, mode?: string | null, additionalDirectories?: string[], model?: string | null,
   *   effort?: string | null, timeoutMs?: number, signal?: AbortSignal }} opts
   */
  async ask({ prompt, cwd, mode = null, additionalDirectories, model = null, effort = 'lowest', timeoutMs = this.t.ask, signal } = {}) {
    if (typeof prompt !== 'string' || !prompt.trim()) return { ok: false, code: 'invalid-input', message: 'There is nothing to ask.' };
    if (signal?.aborted) return { ok: false, code: 'aborted', message: 'Stopped.' };
    const where = isAbs(cwd) ? cwd : this.where();
    const r = await this.run(() => this.withProc(async (proc) => {
      const into = [];
      let id = null;
      const stop = () => { if (id) { try { proc.notify('session/cancel', { sessionId: id }); } catch { /* the process is gone */ } } };
      signal?.addEventListener?.('abort', stop, { once: true });
      try {
        const made = await proc.request('session/new', { cwd: where, mcpServers: [], ...proc.dirsParam(additionalDirectories) }, { timeoutMs: this.t.session });
        id = str(made?.sessionId);
        if (!id) throw coded('failed', 'agy did not open a session.');
        this.collect.set(id, into);
        if (signal?.aborted) throw coded('aborted', 'Stopped.');
        const used = await this.tune(proc, id, made, { model, effort, mode });
        if (signal?.aborted) throw coded('aborted', 'Stopped.');
        const answer = await proc.request('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: prompt }] }, { timeoutMs });
        if (signal?.aborted) throw coded('aborted', 'Stopped.');
        const reply = replyOf(into);
        if (!reply) throw coded('empty', answer?.stopReason === 'refusal' ? 'Antigravity would not answer that.' : 'Antigravity gave no answer.');
        return { text: reply, model: used };
      } catch (err) {
        if (err?.code === 'timeout') stop();
        throw err;
      } finally {
        signal?.removeEventListener?.('abort', stop);
        if (id) {
          if (this.collect.get(id) === into) this.collect.delete(id);
          this.closeSession(proc, id);
        }
      }
    }));
    return r.ok ? { ok: true, text: r.text, model: r.model ?? null } : { ok: false, code: r.code ?? 'failed', message: r.message ?? 'Antigravity did not answer.' };
  }

  // A throwaway session set to the model, thinking level and mode asked for, as far as agy takes them (whatever it
  // refuses, its own choice answers instead). Resolves to the model it runs.
  async tune(proc, id, made, { model, effort, mode }) {
    const rows = modelsOf(made);
    const want = str(model) && rows.some((m) => m.value === model) ? model : cheapestModel(rows);
    const modelOpt = configOf(made, 'model');
    const now = modelOpt?.current ?? str(made?.models?.currentModelId);
    let options = Array.isArray(made?.configOptions) ? made.configOptions : [];
    if (want && want !== now) {
      try {
        if (modelOpt) {
          const set = await proc.request('session/set_config_option', { sessionId: id, configId: modelOpt.id, value: want }, { timeoutMs: this.t.request });
          if (Array.isArray(set?.configOptions)) options = set.configOptions;
        } else await proc.request('session/set_model', { sessionId: id, modelId: want }, { timeoutMs: this.t.request });
      } catch { /* agy's own default answers instead */ }
    }
    const level = configOf(options, 'thought_level');
    const goal = effort === 'lowest' ? lowestEffort(level?.choices) : str(effort);
    if (level && goal && goal !== level.current && level.choices.some((c) => c.value === goal)) {
      try { await proc.request('session/set_config_option', { sessionId: id, configId: level.id, value: goal }, { timeoutMs: this.t.request }); }
      catch { /* the model's own level answers instead */ }
    }
    const modeNow = configOf(options, 'mode')?.current ?? str(made?.modes?.currentModeId);
    if (str(mode) && mode !== modeNow) {
      try { await proc.request('session/set_mode', { sessionId: id, modeId: mode }, { timeoutMs: this.t.request }); }
      catch { /* still safe: nothing is approved on the helper */ }
    }
    return want ?? now ?? null;
  }

  /**
   * agy's own copy of a saved chat (ACP `session/fork`): { ok: true, id } with the copy's id, or { ok: false, code,
   * message }. The copy is let go of on the helper at once (the chat that opens it loads it in its own process), and
   * nothing is prompted. Without a point it holds the whole chat. A point is either `messageId` (an id agy gave one
   * of its replies: the copy ends after the turn holding it), `before` (a user message as the chat shows it,
   * savedHistory's uuid: the copy holds everything before it) or `keep` (how many of the user's messages, as agy
   * replays the chat, the copy holds: all of them is the whole chat). For `before` and `keep` the chat is read once
   * to find where that is.
   * Codes: 'unsupported' (this agy cannot copy a chat, or cannot cut this one there: copy it some other way),
   * 'nothing-kept' (`before` is the first message, `keep` is 0), 'fork-point' (agy refused the point), 'not-found'
   * (no such chat or message, or `keep` is more than the chat holds), 'signed-out'.
   * @param {string} sessionId
   * @param {{ cwd: string, messageId?: string, before?: string, keep?: number, additionalDirectories?: string[] }} opts
   */
  async fork(sessionId, { cwd, messageId, before, keep, additionalDirectories } = {}) {
    const id = str(sessionId);
    if (!id || !isAbs(cwd)) return { ok: false, code: 'invalid-input', message: 'Which chat?' };
    if (keep != null && (!Number.isInteger(keep) || keep < 0)) return { ok: false, code: 'invalid-input', message: 'How much of the chat?' };
    if (keep === 0) return { ok: false, code: 'nothing-kept', message: 'Nothing comes before that message.' };
    let point = str(messageId);
    if (!point && (str(before) || keep != null)) {
      const saved = await this.loadSession(id, { cwd });
      if (!saved.ok) return saved;
      const events = savedHistory(saved.updates, id);
      const users = events.flatMap((ev, i) => (ev?.kind === 'user-text' ? [i] : []));
      const missing = { ok: false, code: 'not-found', message: 'That message is not in the saved chat.' };
      let at;
      if (str(before)) at = events.findIndex((ev) => ev?.kind === 'user-text' && ev.uuid === before);
      else if (keep > users.length) return missing;
      else at = keep === users.length ? null : users[keep];
      if (at != null) {
        if (at < 0) return missing;
        if (at === users[0]) return { ok: false, code: 'nothing-kept', message: 'Nothing comes before that message.' };
        point = forkPoint(saved.updates, events, at)?.messageId ?? null;
        if (!point) return { ok: false, code: 'unsupported', message: 'Antigravity cannot copy this chat from that message.' };
      }
    }
    const r = await this.run(() => this.withProc(async (proc) => {
      if (!proc.can('fork')) throw coded('unsupported', 'This version of Antigravity cannot copy a chat.');
      await this.closeDone(id);
      this.hold(proc, id);
      let answer;
      try {
        answer = await proc.request('session/fork', forkParams({ sessionId: id, cwd, mcpServers: [], additionalDirectories: proc.dirsParam(additionalDirectories).additionalDirectories, messageId: point }), { timeoutMs: this.t.load });
      } catch (err) {
        if (point && err?.code === 'rpc' && err.rpcCode === ACP_CODES.invalidParams) throw coded('fork-point', 'Antigravity could not copy the chat from that message.');
        throw err;
      }
      const copy = str(answer?.sessionId);
      if (!copy || copy === id) throw coded('failed', 'Antigravity did not return a new chat.');
      // A turn agy carries on by itself in the copy is stopped, and the copy is closed here.
      try { proc.notify('session/cancel', { sessionId: copy }); } catch { /* gone */ }
      this.hold(proc, id, copy);
      this.closeSession(proc, copy);
      return { id: copy };
    }));
    return r.ok ? { ok: true, id: r.id } : { ok: false, code: r.code ?? 'failed', message: r.message ?? 'Antigravity could not copy the chat.' };
  }

  async run(fn) {
    try { return { ok: true, ...(await fn()) }; }
    catch (err) {
      if (err?.code === 'not-installed') return { ok: false, code: 'not-installed', message: err.message };
      return failure(err, (text) => this.clean(text));
    }
  }

  /** Which agy the helper is, and what it can do: { version, protocolVersion, capabilities, authMethods }. */
  info() {
    return this.run(() => this.withProc(async (proc) => ({
      version: proc.version, protocolVersion: proc.info?.protocolVersion ?? null, capabilities: proc.capabilities, authMethods: proc.authMethods,
    })));
  }

  /**
   * The models agy offers this account, as picker rows (modelsOf), and its modes and config options as agy reported
   * them: { models, modes, configOptions }. ACP lists models only in a session's answer, so one session is opened
   * for it in Canopy's own scratch folder, once per helper process, and never prompted. Cached for five minutes.
   */
  models({ fresh = false } = {}) {
    const c = this.modelCache;
    if (!fresh && c && Date.now() - c.at < 300000) return Promise.resolve({ ok: true, models: c.rows.map((m) => ({ ...m })), modes: c.modes, configOptions: c.configOptions });
    return this.run(() => this.withProc(async (proc) => {
      const r = await proc.request('session/new', { cwd: this.where(), mcpServers: [] }, { timeoutMs: this.t.session });
      if (proc === this.proc && str(r?.sessionId)) this.probe = { proc, id: r.sessionId };
      const rows = modelsOf(r);
      const modes = isPlain(r?.modes) ? r.modes : null;
      const configOptions = Array.isArray(r?.configOptions) ? r.configOptions : [];
      this.modelCache = { at: Date.now(), rows, modes, configOptions };
      return { models: rows.map((m) => ({ ...m })), modes, configOptions };
    }));
  }

  /**
   * agy's saved sessions, newest first as agy gives them: { sessions: [{ id, cwd, title, updatedAt }], nextCursor }.
   * agy 1.5.29 lists every saved session whatever `cwd` it is given, so `cwd` is also checked here: only that folder's
   * sessions come back (agy spells a folder its own way, `/private/tmp` for `/tmp`: either spelling matches).
   */
  listSessions({ cwd, cursor } = {}) {
    return this.run(() => this.withProc(async (proc) => {
      const r = await proc.request('session/list', { ...(isAbs(cwd) && { cwd }), ...(str(cursor) && { cursor }) }, { timeoutMs: this.t.list });
      let sessions = (Array.isArray(r?.sessions) ? r.sessions : []).map(sessionRow).filter(Boolean);
      if (isAbs(cwd)) sessions = sessions.filter((s) => s.cwd && sameFolder(s.cwd, cwd));
      return { sessions, nextCursor: str(r?.nextCursor) };
    }));
  }

  hold(proc, ...ids) {
    let set = this.held.get(proc);
    if (!set) this.held.set(proc, (set = new Set()));
    for (const id of ids) if (str(id)) set.add(id);
  }

  /**
   * Chat `sessionId` changed in another of agy's processes (a turn ended in its own session). agy keeps a chat it has
   * read in memory and never reads it again, even after session/close, so a helper that read this one is replaced
   * before its next call: a reopened chat, or a copy of it, then has its latest turns.
   */
  changed(sessionId) {
    const id = str(sessionId);
    if (id && this.proc && this.held.get(this.proc)?.has(id)) this.stale = this.proc;
  }

  // Close a session the helper opened, remembered until agy answers: a load or copy of it waits for that.
  closeSession(proc, id) {
    if (!proc.can('close')) return;
    const p = proc.request('session/close', { sessionId: id }, { timeoutMs: this.t.request })
      .catch(() => {})
      .then(() => { if (this.sessionCloses.get(id) === p) this.sessionCloses.delete(id); });
    this.sessionCloses.set(id, p);
  }
  async closeDone(id) { const p = this.sessionCloses.get(id); if (p) await p; }

  /**
   * A saved session's history: { updates, result }. `updates` are the `session/update` params agy replayed for it,
   * in order (agy-adapter.mjs adaptHistory reads them). `cwd` is the chat's folder. A turn agy carries on by itself
   * after the load is stopped at once: nothing runs on the helper. One load of a session at a time; a second ask
   * while one is in flight shares it.
   */
  loadSession(sessionId, { cwd } = {}) {
    const id = str(sessionId);
    if (!id) return Promise.resolve({ ok: false, code: 'invalid-input', message: 'Which chat?' });
    const going = this.loads.get(id);
    if (going) return going;
    const p = this.run(() => this.withProc(async (proc) => {
      const into = [];
      this.collect.set(id, into);
      try {
        const params = { sessionId: id, cwd: isAbs(cwd) ? cwd : this.where(), mcpServers: [] };
        await this.closeDone(id);
        this.hold(proc, id); // from the moment it is asked for: a turn that ends meanwhile makes this copy old
        let result;
        try { result = await proc.request('session/load', params, { timeoutMs: this.t.load }); }
        catch (err) {
          // agy was still closing it (here, or in another of its processes): once more, after a moment, from the start.
          if (!(err?.code === 'rpc' && CLOSING.test(errText(err)))) throw err;
          into.length = 0;
          await sleep(this.t.reload ?? 250);
          result = await proc.request('session/load', params, { timeoutMs: this.t.load });
        }
        // Notifications written before the answer have been read by now (one pipe, in order).
        proc.notify('session/cancel', { sessionId: id });
        this.hold(proc, id);
        this.closeSession(proc, id);
        return { updates: into.slice(), result: isPlain(result) ? result : {} };
      } finally { if (this.collect.get(id) === into) this.collect.delete(id); }
    })).finally(() => this.loads.delete(id));
    this.loads.set(id, p);
    return p;
  }

  // One of agy's own commands, with this helper's environment. A helper for an account in a folder of its own cannot
  // point them at it (they take no --gemini-dir), so they are not run for it.
  async cli(args, timeoutMs = this.t.cli) {
    const agyPath = this.resolve(this.agyPath);
    if (!isAbs(agyPath)) return { ok: false, code: 'not-installed', message: 'Antigravity was not found. Install it, or check that `agy` is on your PATH.' };
    let launched;
    try { launched = this.launched(); } catch (err) { return failure(err, (t) => this.clean(t)); }
    if (launched.geminiDir) return { ok: false, code: 'unsupported', message: 'agy cannot be asked that about an account in a folder of its own.' };
    // A key has no plan, and agy's own commands never get one (agyCli takes it out).
    if (args[0] === 'usage' && launched.method === 'gemini-api-key') return { ok: false, code: 'unsupported', message: 'An API key has no plan limits.' };
    return agyCli(agyPath, args, { env: launched.env, cwd: this.where(), timeoutMs, execFn: this.execFn });
  }

  /** Is agy signed in? { ok: true, signedIn } from `agy login --status` (exit 0: yes, 1: no). */
  async signedIn() {
    const r = await this.cli(['login', '--status']);
    if (!r.ok) return { ok: false, code: r.code ?? 'failed', message: r.message ?? 'agy could not be asked.' };
    if (r.exit === 0) return { ok: true, signedIn: true };
    if (r.exit === 1) return { ok: true, signedIn: false };
    return { ok: false, code: 'failed', message: `agy login --status ended with ${r.exit ?? r.signal}.` };
  }

  /** The account's quota windows: { ok: true, usage, limits } (agyLimits), or { ok: false, code: 'signed-out' | … }. */
  async usage() {
    const r = await this.cli(['usage', '--json']);
    if (!r.ok) return { ok: false, code: r.code ?? 'failed', message: r.message ?? 'agy could not be asked.' };
    const u = parseUsage(r.stdout, r.stderr);
    if (!u.ok) return u;
    return { ok: true, usage: u.data, limits: agyLimits(u.data) };
  }

  /**
   * Sign agy out on this Mac: { ok: true }. agy is one sign-in for the terminal and Canopy, so this is only ever
   * called for a user who asked for exactly that. The helper's process goes with the old sign-in.
   */
  async logout() {
    const r = await this.cli(['logout']);
    await this.reset();
    if (!r.ok) return { ok: false, code: r.code ?? 'failed', message: r.message ?? 'agy could not be asked.' };
    return r.exit === 0 ? { ok: true } : { ok: false, code: 'failed', message: this.clean(r.stderr.trim().slice(0, 300)) || 'agy logout did not finish.' };
  }

  /** Let the process go. Resolves once it has exited or been killed. */
  async close({ graceMs = 1500 } = {}) {
    this.closed = true;
    clearTimeout(this.timer); this.timer = null;
    this.retire(graceMs);
    for (const proc of [...this.draining]) this.letGo(proc, graceMs);
    await Promise.allSettled([...this.closing]);
  }
}
