// The Antigravity smoke check: Canopy's real AgySession and helper against the real `agy` on this Mac, with no
// window. Run by hand, never by `npm test`.
//
//   node scripts/agy-smoke.mjs            the free part only: find agy, its version, `agy login --status`, and an
//                                         `initialize` handshake. No session, no model call.
//   node scripts/agy-smoke.mjs --live     plus ONE tiny chat in /tmp/agy-smoke, only when `agy login --status` says
//                                         agy is signed in: a reply, a command approval (answered Allow once), a
//                                         stopped reply, the chat reopened with its history, then its last message
//                                         edited (agy's copy of the chat up to the message before). Five small turns.
//   node scripts/agy-smoke.mjs --fake [--live]    the same steps against the scripted stand-in: checks this script
//   --model <id>     default: the cheapest-looking model agy lists (flash, lite, mini), else its first
//
// Contract:
//  - Live turns use the user's own Google quota, so each one is tiny, on the cheapest model, at the lowest thinking
//    level. Nothing else is asked of the model.
//  - Signed out, nothing is started that could sign in: the live part is reported BLOCKED. It never runs `agy login`
//    (only `agy login --status`), never `agy -p`, never reads anything under ~/.gemini, and never changes where agy
//    keeps its login.
//  - It never answers "always" to an approval (agy would remember it). It works in /tmp/agy-smoke and removes it.
//  - Every agy process it starts is gone when it ends, also after a failure (checked: none of them is left).
//  - One line per check, PASS, FAIL, SKIP or BLOCKED. The exit code is 1 when anything failed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AgySession } from '../src/core/agy-session.mjs';
import { AGY_MIN_VERSION, AgyProcess, agyCli, agyEnv, agyVersion, findAgy, versionAtLeast } from '../src/core/agy-host.mjs';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); if (i === -1) return false; argv.splice(i, 1); return true; };
const option = (name) => { const i = argv.indexOf(name); if (i === -1) return null; const [, v] = argv.splice(i, 2); return v ?? null; };
const LIVE = flag('--live');
const FAKE = flag('--fake');
const MODEL = option('--model');
if (argv.length) { console.error(`unknown argument: ${argv.join(' ')}`); process.exit(2); }

const WORK = '/tmp/agy-smoke';
let failed = 0;
const say = (status, what, detail = '') => { if (status === 'FAIL') failed += 1; console.log(`${status.padEnd(7)} ${what}${detail ? ` — ${detail}` : ''}`); };
const check = (ok, what, detail) => say(ok ? 'PASS' : 'FAIL', what, detail);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Every child this script starts, so none outlives it.
const started = [];
let seams = {};
if (FAKE) {
  const { createFakeAgy } = await import('../src/core/test/fake-agy.mjs');
  const fake = createFakeAgy({ cli: { '--version': { exit: 0, stdout: '1.5.29\n', stderr: '' }, 'login --status': { exit: 0, stdout: 'Signed in\n', stderr: '' } }, script: (child) => {
    const text = JSON.stringify(child.turn?.params?.prompt ?? '');
    if (/touch/.test(text)) {
      child.askCommand({ command: 'touch smoke.txt' }).answer.then(() => { child.toolDone('call-1'); child.playText('Done.'); });
    } else if (/count/i.test(text)) child.say('1, 2, 3');
    else child.playText('OK');
  } });
  seams = { spawnFn: fake.spawnFn, execFn: fake.execFn };
}
const spawnFn = (...a) => { const c = (seams.spawnFn ?? spawn)(...a); started.push(c); return c; };
const running = (c) => (FAKE ? !c.exited : c.exitCode === null && c.signalCode === null);

const sessions = [];
async function cleanUp() {
  for (const s of sessions.splice(0)) { try { await s.dispose({ graceMs: 2000 }); } catch { /* checked below */ } }
  await sleep(100);
  const left = started.filter(running);
  for (const c of left) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
  check(left.length === 0, 'every agy process this script started is gone', left.length ? `${left.length} had to be killed` : '');
  try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ }
}

async function main() {
  // ---- the free part ----
  const env = agyEnv(process.env);
  const agyPath = FAKE ? '/fake/agy' : await findAgy(process.env);
  if (!agyPath) { say('FAIL', 'agy is installed', 'not found on PATH, ~/.local/bin, /opt/homebrew/bin or /usr/local/bin'); return; }
  say('PASS', 'agy is installed', agyPath);
  const version = await agyVersion(agyPath, process.env, { execFn: seams.execFn });
  check(versionAtLeast(version) === true, `agy is at least ${AGY_MIN_VERSION}`, version ?? 'unreadable');
  const status = await agyCli(agyPath, ['login', '--status'], { env, execFn: seams.execFn });
  const signedIn = status.ok && status.exit === 0;
  say(status.ok ? 'PASS' : 'FAIL', '`agy login --status` answers', signedIn ? 'signed in' : status.ok ? 'signed out' : status.message);

  const proc = new AgyProcess({ agyPath, env, cwd: '/tmp', spawnFn });
  proc.start();
  try {
    const info = await proc.ready;
    check(info?.protocolVersion === 1, 'initialize answers ACP v1', `${info?.agentInfo?.name ?? '?'} ${info?.agentInfo?.version ?? '?'}`);
    check(proc.canLoad, 'agy can replay a saved session (session/load)');
    say(proc.appendsSystemPrompt ? 'PASS' : 'SKIP', 'agy takes Canopy\'s note as a system prompt addition', proc.appendsSystemPrompt ? '' : 'it goes ahead of the first prompt instead');
    say(proc.can('fork') ? 'PASS' : 'SKIP', 'agy can copy a chat (session/fork)', proc.can('fork') ? '' : 'an edit starts a new chat with a digest instead');
    say(proc.can('additionalDirectories') ? 'PASS' : 'SKIP', 'agy takes more folders than the chat\'s own', proc.can('additionalDirectories') ? '' : 'a moved chat cannot read its transcript file');
  } catch (err) { say('FAIL', 'initialize answers', String(err?.message ?? err)); }
  finally { await proc.shutdown(2000); }

  if (!LIVE) return;
  if (!signedIn) { say('BLOCKED', 'the live chat', 'agy is not signed in. Run `agy` in Terminal to sign in, then run this again.'); return; }

  // ---- the live chat ----
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  const events = [];
  const make = (opts = {}) => {
    const s = new AgySession({ cwd: WORK, agyPath, env: process.env, ...seams, spawnFn, extended: ['send-state', 'elicitation'], ...opts });
    s.on('event', (ev) => events.push(ev));
    sessions.push(s);
    return s;
  };
  const wait = async (pred, ms, from = 0) => {
    const end = Date.now() + ms;
    for (;;) {
      const hit = events.slice(from).find(pred);
      if (hit) return hit;
      if (Date.now() > end) return null;
      await sleep(25);
    }
  };
  const idle = (from, ms = 120000) => wait((e) => e.kind === 'busy' && e.busy === false, ms, from);

  const s = make();
  const warmed = await s.warm();
  check(warmed.ok, 'a new chat opens', warmed.message ?? `${warmed.startupMs} ms`);
  if (!warmed.ok) return;
  const rows = s.models ?? [];
  const pick = MODEL ?? rows.find((m) => /flash|lite|mini/i.test(`${m.value} ${m.displayName}`))?.value ?? rows[0]?.value ?? null;
  if (pick) await s.set('model', pick);
  const lowest = s.agy.efforts[0];
  if (lowest) await s.set('effort', lowest);
  say('PASS', 'model chosen', `${pick ?? 'agy\'s own'}${lowest ? `, thinking ${lowest}` : ''}`);

  // 1. A reply.
  let at = events.length;
  s.send('Reply with exactly: OK');
  await idle(at);
  const end1 = events.slice(at).find((e) => e.kind === 'turn-end');
  check(end1?.subtype === 'success' && /OK/.test(end1.text ?? ''), 'a reply', end1 ? `${end1.subtype}: ${JSON.stringify((end1.text ?? '').slice(0, 40))}` : 'no turn-end');
  check(!!s.sessionId, 'the chat has an id once it was used', s.sessionId ?? '');

  // 2. A command approval, answered Allow once.
  at = events.length;
  s.send('Run the shell command `touch smoke.txt` in this folder, then reply with exactly: DONE');
  const card = await wait((e) => e.kind === 'permission' && !e.passive, 90000, at);
  if (card) {
    say('PASS', 'agy asked before running a command', `${card.toolName}: ${JSON.stringify(card.input?.command ?? card.input).slice(0, 60)}`);
    s.respond(card.id, { action: 'allow' });
  } else say('FAIL', 'agy asked before running a command', 'no card');
  await idle(at);
  check(fs.existsSync(path.join(WORK, 'smoke.txt')) || FAKE, 'the command ran after Allow');

  // 3. A stopped reply.
  at = events.length;
  s.send('Count slowly from 1 to 200, one number per line.');
  await wait((e) => e.kind === 'text-delta' || e.kind === 'message-start', 60000, at);
  await s.interrupt();
  await idle(at, 30000);
  const end3 = events.slice(at).find((e) => e.kind === 'turn-end');
  check(end3?.interrupted === true, 'Stop ends the reply', end3 ? end3.subtype : 'no turn-end');

  // 4. Reopened, with its history.
  const id = s.sessionId;
  await s.dispose({ graceMs: 2000 });
  const again = make({ resume: id });
  const w2 = await again.warm();
  check(w2.ok, 'the chat reopens', w2.message ?? '');
  const h = await again.history();
  const said = (h.events ?? []).filter((e) => e.kind === 'user-text').map((e) => e.text);
  check(h.ok && said.length >= 3 && said[0] === 'Reply with exactly: OK', 'its history comes back', `${said.length} messages`);

  // 5. Its last message edited: agy copies the chat up to the message before, and the reply comes in the copy.
  const last = (h.events ?? []).filter((e) => e.kind === 'user-text').at(-1);
  if (!last?.uuid) { say('FAIL', 'an edit', 'the last message has no id'); return; }
  at = events.length;
  const edited = await again.edit({ messageId: last.uuid, text: 'Reply with exactly: AGAIN' });
  await idle(at);
  const end5 = events.slice(at).find((e) => e.kind === 'turn-end');
  check(edited.ok && end5?.subtype === 'success', 'an edit is answered', edited.ok ? `${end5?.subtype ?? 'no turn-end'}` : edited.message);
  say(edited.ok && edited.fresh === false ? 'PASS' : 'SKIP', 'the edit went on in agy\'s copy of the chat', edited.fresh === false ? '' : 'a new chat with a digest instead');
  const h5 = await again.history();
  const said5 = (h5.events ?? []).filter((e) => e.kind === 'user-text').map((e) => e.text);
  check(h5.ok && said5.at(-1) === 'Reply with exactly: AGAIN' && said5.length === said.length, 'the edited chat reads as kept messages plus the edit', said5.map((t) => JSON.stringify(t.slice(0, 20))).join(', '));
}

try { await main(); }
catch (err) { say('FAIL', 'the smoke check ran to the end', String(err?.stack ?? err).slice(0, 400)); }
finally { await cleanUp(); }
process.exit(failed ? 1 : 0);
