// The Antigravity host smoke check: what main does for an Antigravity chat (src/agy-chats.mjs, src/handoffs.mjs,
// src/chat-forks.mjs, the side question asker), wired the way src/main.mjs wires it, against the real `agy` on this
// Mac, with no window. Run by hand, never by `npm test`. B's scripts/agy-smoke.mjs checks the session itself.
//
//   node scripts/agy-host-smoke.mjs           the live run, only when `agy login --status` says agy is signed in:
//                                             open, send, reopen, move to Codex and back, fork, side question, in
//                                             /tmp/agy-host-smoke on the cheapest model agy lists, lowest thinking
//   node scripts/agy-host-smoke.mjs --fake    the same steps against the scripted stand-ins (fake-agy, fake-codex)
//   --model <id>      the Antigravity model (default: the cheapest-looking one agy lists)
//   --no-move         leave out the move to Codex and back (it uses the user's own Codex, signed in)
//
// Contract:
//  - Live turns use the user's own quotas, so each is a one-line prompt on the cheapest model at its lowest thinking.
//  - Signed out, nothing is started that could sign in: the run is reported BLOCKED. It never runs `agy login` (only
//    `agy login --status`), never `agy -p`, never reads anything under ~/.gemini.
//  - It works in /tmp/agy-host-smoke and removes it. Every agy and Codex process it starts is gone when it ends, also
//    after a failure (checked).
//  - One line per check: PASS, FAIL, SKIP or BLOCKED. The exit code is 1 when anything failed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AgySession, agyHistory } from '../src/core/agy-session.mjs';
import { AgyService, agyCli, agyEnv, findAgy } from '../src/core/agy-host.mjs';
import { cheapestModel, forkAgySession, lowestEffort } from '../src/core/agy-ask.mjs';
import { CodexSession } from '../src/core/codex-session.mjs';
import { findCodex } from '../src/core/codex-host.mjs';
import { AgyChats } from '../src/agy-chats.mjs';
import { Handoffs } from '../src/handoffs.mjs';
import { forkAgyChat } from '../src/chat-forks.mjs';
import { agyAsker, createSideQuestions } from '../src/core/side-questions.mjs';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); if (i === -1) return false; argv.splice(i, 1); return true; };
const option = (name) => { const i = argv.indexOf(name); if (i === -1) return null; const [, v] = argv.splice(i, 2); return v ?? null; };
const FAKE = flag('--fake');
const NO_MOVE = flag('--no-move');
const MODEL = option('--model');
if (argv.length) { console.error(`unknown argument: ${argv.join(' ')}`); process.exit(2); }

const WORK = '/tmp/agy-host-smoke';
const DATA = path.join(WORK, '.canopy'); // Canopy's own files for this run (the handoff folders)
let failed = 0;
const say = (status, what, detail = '') => { if (status === 'FAIL') failed += 1; console.log(`${status.padEnd(7)} ${what}${detail ? ` — ${detail}` : ''}`); };
const check = (ok, what, detail) => say(ok ? 'PASS' : 'FAIL', what, detail);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const texts = (events, kind = 'user-text') => (events ?? []).filter((e) => e?.kind === kind).map((e) => e.text);

// Every child this script starts, so none outlives it.
const started = [];
let agySeams = {};
let codexSeams = {};
let fakeAgy = null;
if (FAKE) {
  const { createFakeAgy } = await import('../src/core/test/fake-agy.mjs');
  const { createFakeCodex } = await import('../src/core/test/fake-codex.mjs');
  fakeAgy = createFakeAgy({ cli: { 'login --status': { exit: 0, stdout: 'Signed in\n', stderr: '' } } });
  // agy's copy of a chat, as agy 1.5.29 advertises it (`session/fork`): the stand-in copies the saved conversation.
  fakeAgy.handlers['session/fork'] = (params) => {
    const id = `copy-${params.sessionId}`;
    fakeAgy.known.add?.(id);
    if (Array.isArray(fakeAgy.known)) fakeAgy.known.push(id);
    fakeAgy.historyOf[id] = (fakeAgy.historyOf[params.sessionId] ?? []).map((u) => ({ ...u, sessionId: id }));
    return { sessionId: id };
  };
  const fakeCodex = createFakeCodex();
  agySeams = { spawnFn: fakeAgy.spawnFn, execFn: fakeAgy.execFn };
  codexSeams = { spawnFn: fakeCodex.spawnFn };
}
const tracked = (fn) => (...a) => { const c = fn(...a); started.push(c); return c; };
const agySpawn = tracked(agySeams.spawnFn ?? spawn);
const codexSpawn = tracked(codexSeams.spawnFn ?? spawn);
const running = (c) => (FAKE ? !c.exited : c.exitCode === null && c.signalCode === null);

const sessions = [];
let service = null;
async function cleanUp() {
  for (const s of sessions.splice(0)) { try { await s.dispose({ graceMs: 2000 }); } catch { /* checked below */ } }
  try { await service?.close({ graceMs: 2000 }); } catch { /* checked below */ }
  await sleep(150);
  const left = started.filter(running);
  for (const c of left) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
  check(left.length === 0, 'every process this script started is gone', left.length ? `${left.length} had to be killed` : `${started.length} started`);
  try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* best effort */ }
}

async function main() {
  const agyPath = FAKE ? '/fake/agy' : await findAgy(process.env);
  if (!agyPath) { say('BLOCKED', 'the live run', 'agy was not found on this Mac'); return; }
  const status = await agyCli(agyPath, ['login', '--status'], { env: agyEnv(process.env), execFn: agySeams.execFn });
  if (!(status.ok && status.exit === 0)) { say('BLOCKED', 'the live run', 'agy is not signed in. Sign in with `agy` in Terminal, then run this again.'); return; }
  say('PASS', 'agy is signed in', agyPath);

  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });

  // ---- the host, as main.mjs builds it ----
  const state = {};
  const log = (level, msg) => { if (level === 'error') console.log(`        (${msg})`); };
  service = new AgyService({ agyPath, env: process.env, appVersion: 'smoke', ...agySeams, spawnFn: agySpawn, log });
  const chats = new AgyChats({
    load: () => state.agyChats, save: (l) => { state.agyChats = l; }, service,
    turns: { load: () => state.agyTurns, save: (t) => { state.agyTurns = t; } }, installed: () => true,
  });
  const live = new Map(); // session id -> its live session
  const sessionOf = (id) => live.get(id) ?? null;
  const handoffs = new Handoffs({
    load: () => state.handoffs, save: (l) => { state.handoffs = l; }, dir: path.join(DATA, 'handoffs'),
    historyOf: async (id) => (chats.has(id) ? chats.history(id, { session: sessionOf(id) }) : (await sessionOf(id)?.history?.())?.events ?? []),
    chatOf: async (id) => (chats.has(id) ? { engine: 'antigravity', title: chats.titleOf(id) ?? '' } : { engine: 'codex', title: '' }),
  });
  const events = [];
  let sids = 0;
  const wire = (s) => {
    const entry = { sid: `sid-${++sids}`, engine: s.engine ?? 'claude', sessionId: null, cwd: WORK, title: null };
    s.on('event', (raw) => {
      const ev = { ...raw, sid: entry.sid };
      if (ev.sessionId) { entry.sessionId = ev.sessionId; live.set(ev.sessionId, s); }
      if (ev.kind === 'message-start' && !entry.title) entry.title = s.lastText ?? null;
      if (entry.engine === 'antigravity') {
        chats.onEvent(ev, entry, s);
        if (ev.kind === 'turn-end' && entry.sessionId) { service.changed(entry.sessionId); chats.noteTurn(entry.sessionId, ev, s); }
      }
      handoffs.onEvent(ev, entry);
      events.push(ev);
    });
    sessions.push(s);
    return entry;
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
  const turn = async (s, entry, text, ms = 120000) => {
    const at = events.length;
    s.send(text);
    return wait((e) => e.sid === entry.sid && e.kind === 'turn-end', ms, at);
  };

  // ---- the model ----
  const listed = await service.models();
  const pick = MODEL ?? cheapestModel(listed?.models ?? []);
  check(listed?.ok === true && !!pick, 'agy lists its models on the helper', pick ?? listed?.message ?? '');
  const agyChat = (opts = {}) => {
    const s = new AgySession({ cwd: WORK, agyPath, env: process.env, ...agySeams, spawnFn: agySpawn, model: pick ?? undefined, extended: ['elicitation'], ...opts });
    return { s, entry: wire(s) };
  };
  const cheapest = async (s) => { const low = lowestEffort(s.agy?.efforts ?? []); if (low) await s.set('effort', low); };

  // ---- 1. open and send ----
  const a = agyChat();
  const warmed = await a.s.warm();
  check(warmed.ok, 'a new Antigravity chat opens', warmed.message ?? '');
  if (!warmed.ok) return;
  await cheapest(a.s);
  const end1 = await turn(a.s, a.entry, 'Reply with exactly: ONE');
  check(end1?.subtype === 'success', 'a reply', end1 ? `${end1.subtype}: ${JSON.stringify((end1.text ?? '').slice(0, 40))}` : 'no turn-end');
  const id = a.s.sessionId;
  check(!!id && chats.has(id), 'the chat is in Canopy\'s list once agy keeps it', id ?? '');
  check(chats.rows([WORK]).some((r) => r.id === id && r.engine === 'antigravity'), 'it is a sidebar row under its folder');
  await sleep(50);
  check(!!state.agyTurns?.[id]?.turns?.length, 'its turn\'s model and time are noted', JSON.stringify(state.agyTurns?.[id]?.turns ?? []));

  // ---- 2. reopen ----
  await a.s.dispose({ graceMs: 2000 });
  live.delete(id);
  const read = await chats.history(id);
  check(texts(read).length === 1 && texts(read)[0].includes('ONE'), 'reopened, its history is read on the helper', `${texts(read).length} message(s)`);
  check(read.some((e) => e.kind === 'user-text' && Number.isFinite(e.at)) && read.some((e) => e.kind === 'turn-end' && e.model), 'the history has its message times and turn models back');

  // ---- 3. move to Codex and back ----
  const codexPath = FAKE ? '/fake/codex' : NO_MOVE ? null : await findCodex(process.env).catch(() => null);
  if (!codexPath) say('SKIP', 'move to Codex and back', NO_MOVE ? '--no-move' : 'Codex was not found');
  else {
    const prepared = await handoffs.prepare({ from: id, fromModel: pick, toModel: 'codex' }, { cwd: WORK, toEngine: 'codex' });
    check(prepared.ok, 'the chat is ready to move to Codex', prepared.message ?? '');
    if (prepared.ok) {
      const c = new CodexSession({ cwd: WORK, codexPath, env: process.env, ...codexSeams, spawnFn: codexSpawn, ...handoffs.sessionOpts({ handoffKey: prepared.key }) });
      const cEntry = wire(c);
      handoffs.bind(prepared.key, cEntry.sid);
      const cw = await c.warm();
      if (!cw.ok) say('SKIP', 'move to Codex and back', `Codex did not start: ${cw.message ?? ''}`);
      else {
        if (!FAKE) { const m = cheapestModel(c.models ?? []); if (m) await c.set('model', m); const low = lowestEffort(c.efforts ?? ['low']); if (low) await c.set('effort', low).catch(() => {}); }
        const cEnd = await turn(c, cEntry, 'Reply with exactly: TWO');
        check(cEnd?.subtype === 'success', 'the moved chat replies on Codex', cEnd?.subtype ?? 'no turn-end');
        const codexId = c.sessionId;
        check(!!handoffs.thread(codexId)?.ids.has(id), 'the two make one thread');
        const back = await handoffs.back({ from: codexId, to: id, fromModel: 'codex', toModel: pick }, { cwd: WORK });
        // (The Codex stand-in stamps its events with recorded times, older than the move: nothing reads as said since.)
        if (FAKE && back.ok && back.text === null) say('SKIP', 'going back carries what happened on Codex', 'fake-codex replays recorded times');
        else check(back.ok && typeof back.text === 'string' && back.text.includes('TWO'), 'going back carries what happened on Codex', back.message ?? '');
        await c.dispose({ graceMs: 2000 });
        live.delete(codexId);
        const b = agyChat({ resume: id, handoff: back.text ? { text: back.text, back: true } : undefined });
        const bw = await b.s.warm();
        check(bw.ok, 'the Antigravity chat reopens', bw.message ?? '');
        await cheapest(b.s);
        const bEnd = await turn(b.s, b.entry, 'Reply with exactly: THREE');
        check(bEnd?.subtype === 'success', 'it replies again on Antigravity', bEnd?.subtype ?? 'no turn-end');
        const mine = await chats.history(id, { session: b.s });
        check(!texts(mine).some((t) => t.includes('<canopy_handoff')), 'the digest it carried is not shown as your message');
        await b.s.dispose({ graceMs: 2000 });
        live.delete(id);
      }
    }
  }

  // ---- 4. fork ----
  const before = await chats.history(id);
  const own = await chats.ownCount(id);
  const forked = await forkAgyChat({ events: before, cwd: WORK, model: pick }, {
    copy: () => forkAgySession(service, id, { cwd: WORK }),
    verify: async (copy) => (await chats.ownCount(copy, { cwd: WORK })) === own,
  });
  if (forked.copied) {
    check(true, 'a fork from the last reply is agy\'s own copy of the chat', forked.id);
    const loaded = await service.loadSession(forked.id, { cwd: WORK });
    check(loaded.ok && texts(agyHistory(loaded.updates ?? [], forked.id)).length === own, 'the copy holds the whole chat', `${own} message(s)`);
  } else check(typeof forked.handoff === 'string' && forked.handoff.length > 0, 'a fork from the last reply is a draft with a digest', 'agy did not copy the chat');
  const first = before.find((e) => e.kind === 'user-text');
  const fromFirst = await forkAgyChat({ events: before, before: first?.uuid, cwd: WORK, model: pick });
  check(fromFirst.id === null && !!fromFirst.draft?.text, 'a fork from the first message is a draft of it');

  // ---- 5. side question ----
  const q = agyChat({ resume: id });
  await q.s.warm();
  const views = [];
  const ask = createSideQuestions((e) => views.push(e), { antigravity: agyAsker({ read: (s) => chats.history(s.sessionId, { session: s }), helperFor: () => service }) });
  ask(q.s, { engine: 'antigravity', sessionId: id, action: 'ask', question: 'In one word: what did the first reply say?' });
  const answered = await (async () => { for (let i = 0; i < 2400; i++) { const v = views.at(-1)?.view; if (v && !v.pending) return v; await sleep(50); } return null; })();
  check(!!answered?.history?.length, 'a side question is answered beside the chat', answered?.error?.message ?? JSON.stringify(answered?.history?.at(-1)?.response ?? '').slice(0, 60));
  const after = await chats.history(id, { session: q.s });
  check(texts(after).length === texts(before).length, 'the side question is not part of the chat');
}

try { await main(); }
catch (err) { say('FAIL', 'the smoke check ran to the end', String(err?.stack ?? err).slice(0, 400)); }
finally { await cleanUp(); }
process.exit(failed ? 1 : 0);
