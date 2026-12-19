// The host side of Antigravity chats: Canopy's own list of them (sidebar rows, names, history, edits that carry a chat
// on under a new id, the Google half of the model picker, what is noted about each turn), the chats agy lists that
// Canopy did not start, and one question to agy outside any chat. The last group runs the real AgySession and
// AgyService on the scripted stand-in for `agy acp` (fake-agy.mjs), wired the way src/main.mjs wires them. No agy is
// started.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFakeAgy } from '../fake-agy.mjs';
import { sleep, watch, within } from '../helpers.mjs';
import { AgyChats, AgyTurns, agyPickerRow } from '../../../agy-chats.mjs';
import { AgyListed, listAll } from '../../../agy-listed.mjs';
import { AgyTitler, firstExchange } from '../../../agy-titles.mjs';
import { askAgy, cheapestModel, forkAgySession, lowestEffort, replyOf } from '../../agy-ask.mjs';
import { AgyService } from '../../agy-host.mjs';
import { AgySession } from '../../agy-session.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-agy-chats-')));
const home = path.join(root, 'home');
const work = path.join(root, 'work');
const other = path.join(root, 'other');
const scratch = path.join(root, 'scratch');
for (const d of [home, work, other, scratch]) fs.mkdirSync(d, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const signedIn = { 'login --status': { exit: 0, stdout: 'Signed in\n', stderr: '' } };
const fakes = [];
const services = [];
const sessions = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) { try { await within(s.dispose({ graceMs: 50 }), 4000, 'dispose'); } catch { /* the test says */ } }
  for (const s of services.splice(0)) await within(s.close({ graceMs: 20 }), 4000, 'service close');
  const left = fakes.splice(0).flatMap((f) => f.alive());
  assert.equal(left.length, 0, 'every agy process started is gone');
});

function fakeOf(script = {}) { const f = createFakeAgy({ cli: { ...signedIn }, ...script }); fakes.push(f); return f; }
function service(fake, opts = {}) {
  const s = new AgyService({ agyPath: '/fake/agy', env: { HOME: home, PATH: '/usr/bin' }, spawnFn: fake.spawnFn, execFn: fake.execFn, scratch, lingerMs: 20, ...opts });
  services.push(s);
  return s;
}
function session(fake, opts = {}) {
  const s = new AgySession({ cwd: work, agyPath: () => '/fake/agy', env: () => ({ PATH: '/usr/bin', HOME: home }), spawnFn: fake.spawnFn, execFn: fake.execFn, ...opts, timeouts: { restart: 15, secondPress: 0, limitsEvery: 1e9 } });
  sessions.push(s);
  return s;
}
const until = async (cond, ms = 3000, label = 'condition') => {
  const end = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > end) assert.fail(`timed out waiting for ${label}`); await sleep(5); }
};

// A list over a state object, as main keeps it, and a clock the test moves.
function registry(opts = {}) {
  const state = { agyChats: opts.saved, agyTurns: opts.turns };
  let changes = 0;
  let clock = opts.at ?? 1_800_000_000_000;
  const chats = new AgyChats({
    load: () => state.agyChats, save: (list) => { state.agyChats = JSON.parse(JSON.stringify(list)); },
    turns: { load: () => state.agyTurns, save: (all) => { state.agyTurns = JSON.parse(JSON.stringify(all)); } },
    service: opts.service ?? null, onChange: () => { changes += 1; }, now: () => clock, ...opts.extra,
  });
  return { chats, state, changes: () => changes, tick: (ms) => { clock += ms; } };
}

const ID = 'agy-chat-1';
const ID2 = 'agy-chat-2';
const update = (sessionId, sessionUpdate, text) => ({ sessionId, update: { sessionUpdate, content: { type: 'text', text } } });

// ---------- the list ----------

test('a chat is recorded when agy keeps it (its meta names the session), and listed under its folder by its first message', () => {
  const { chats, state } = registry();
  assert.equal(chats.has(ID), false);
  chats.onEvent({ kind: 'meta', sessionId: null, model: 'gemini-3-flash' }, { cwd: work, title: 'fix the header' }, { model: 'gemini-3-flash' });
  assert.equal(chats.size, 0, 'no id yet: nothing is saved');
  chats.onEvent({ kind: 'meta', sessionId: ID, previousSessionId: null }, { cwd: work, title: 'fix the header' }, { model: 'gemini-3-flash', accountId: 'antigravity-default' });
  assert.equal(chats.has(ID), true);
  assert.equal(state.agyChats[ID].cwd, work);
  assert.equal(state.agyChats[ID].account, 'antigravity-default');
  const rows = chats.rows([work]);
  assert.deepEqual(rows.map((r) => [r.id, r.title, r.engine, r.named, r.cwd]), [[ID, 'fix the header', 'antigravity', false, work]]);
  assert.deepEqual(chats.rows([other]), []);
});

test('agy\'s own name for a chat wins over Canopy\'s and the first message, never over yours', async () => {
  const { chats } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'fix the header' }, {});
  assert.deepEqual(chats.onEvent({ kind: 'meta', engine: 'antigravity', title: 'Fixing the site header' }, { sessionId: ID, cwd: work }, {}), { title: 'Fixing the site header' });
  assert.equal(chats.get(ID).named, 'antigravity');
  assert.equal(chats.rows([work])[0].named, undefined, 'a named row is shown as a name');
  await chats.rename(ID, 'My header work', null);
  assert.equal(chats.get(ID).named, 'you');
  assert.equal(chats.onEvent({ kind: 'meta', title: 'Something else' }, { sessionId: ID }, {}), null);
  assert.equal(chats.titleOf(ID), 'My header work');
});

test('rename is Canopy\'s own (ACP has no call for it): the list takes it, nothing is asked of agy', async () => {
  const asked = [];
  const svc = { listSessions: async () => { asked.push('list'); return { ok: true, sessions: [] }; } };
  const { chats } = registry({ service: svc });
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'x' }, {});
  assert.deepEqual(await chats.rename(ID, '  Plan   the move ', null, { by: 'canopy' }), { ok: true, via: 'local' });
  assert.deepEqual([chats.titleOf(ID), chats.get(ID).named], ['Plan the move', 'canopy']);
  assert.equal((await chats.rename(ID, '', null)).ok, false);
  assert.equal((await chats.rename('nope', 'Name', null)).code, 'not-found');
});

test('an edit carries the chat on under a new id: the name, folder, model and account go with it; the old row goes', () => {
  const { chats, state } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'first words' }, { model: 'gemini-3-pro', accountId: 'acc-1' });
  chats.onEvent({ kind: 'meta', title: 'Agy named it' }, { sessionId: ID }, {});
  chats.onEvent({ kind: 'meta', sessionId: ID2, previousSessionId: ID, supersedes: ID }, { cwd: work, title: 'edited words' }, { model: 'gemini-3-pro' });
  assert.equal(state.agyChats[ID].gone, true);
  assert.equal(state.agyChats[ID].next, ID2);
  const e = chats.get(ID2);
  assert.deepEqual([e.title, e.named, e.cwd, e.model, e.account], ['Agy named it', 'antigravity', work, 'gemini-3-pro', 'acc-1']);
  assert.deepEqual(chats.rows().map((r) => r.id), [ID2]);
  assert.equal(chats.latest(ID), ID2);
});

test('the first message edited: an unnamed chat goes by the new one, a name of Canopy\'s is made again, yours stays', () => {
  const { chats } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'old words' }, {});
  assert.equal(chats.firstMessageEdited(ID, 'old words', 'new words'), true);
  assert.equal(chats.titleOf(ID), 'new words');
  chats.markNamed(ID, 'canopy');
  assert.equal(chats.firstMessageEdited(ID, 'new words', 'newer'), true);
  assert.equal(chats.get(ID).retitle, true, 'Canopy names it again after the next turn');
  chats.markNamed(ID, 'you');
  assert.equal(chats.get(ID).retitle, undefined);
  assert.equal(chats.firstMessageEdited(ID, 'newer', 'newest'), false);
});

test('a chat agy no longer has leaves the rows (notice, or a history read that says so), never because a list missed it', async () => {
  const svc = { loadSession: async () => ({ ok: false, code: 'not-found', message: 'gone' }), listSessions: async () => ({ ok: true, sessions: [] }) };
  const { chats } = registry({ service: svc });
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'a' }, {});
  chats.onEvent({ kind: 'meta', sessionId: ID2 }, { cwd: work, title: 'b' }, {});
  await chats.refresh();
  assert.equal(chats.rows().length, 2, 'not listed is not gone');
  const read = await chats.history(ID);
  assert.deepEqual(read, [{ kind: 'notice', level: 'warn', text: 'That chat is no longer saved in Antigravity.', code: 'history-gone' }]);
  chats.onEvent({ kind: 'notice', code: 'resume-missing' }, { sessionId: ID2 }, {});
  assert.deepEqual(chats.rows(), []);
});

test('the catch-up takes agy\'s names for unnamed chats, waits five minutes between runs, and never runs signed out', async () => {
  let lists = 0;
  const svc = { listSessions: async () => { lists += 1; return { ok: true, sessions: [{ id: ID, cwd: work, title: 'Agy title', updatedAt: 5 }] }; } };
  const { chats, tick } = registry({ service: svc });
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'first words' }, {});
  chats.rows();
  await until(() => !chats.refreshing, 1000, 'catch-up');
  assert.equal(lists, 1);
  assert.deepEqual([chats.titleOf(ID), chats.get(ID).named], ['Agy title', 'antigravity']);
  chats.rows();
  assert.equal(lists, 1, 'not again within five minutes');
  tick(5 * 60_000 + 1);
  chats.signedIn = false;
  chats.rows();
  assert.equal(lists, 1, 'signed out: agy is not asked');
});

test('history: the live session first; else agy replays it on the helper, with ids an edit can find', async () => {
  const fake = fakeOf({ known: [ID], historyOf: { [ID]: [update(ID, 'user_message_chunk', 'hello'), update(ID, 'agent_message_chunk', 'hi there')] } });
  const svc = service(fake);
  const { chats } = registry({ service: svc });
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'hello' }, {});
  const live = await chats.history(ID, { session: { history: async () => ({ ok: true, events: [{ kind: 'user-text', text: 'live', uuid: 'u1' }] }) } });
  assert.deepEqual(live.map((e) => e.text), ['live']);
  const read = await chats.history(ID, { session: { history: async () => ({ ok: false, code: 'not-running' }) } });
  assert.deepEqual(read.filter((e) => e.kind === 'user-text').map((e) => [e.text, e.uuid]), [['hello', `${ID}#1`]]);
  assert.ok(read.some((e) => e.kind === 'assistant-text' && e.text === 'hi there'));
  const load = fake.sent('session/load')[0];
  assert.equal(load.params.cwd, work, 'loaded in the chat\'s own folder');
  assert.deepEqual(load.params.mcpServers, []);
  assert.deepEqual(await chats.earlier(ID, {}), { events: [] });
});

test('each turn\'s model and start are noted by the place of its message, and put back on a chat read again', async () => {
  const { chats, state } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'a' }, {});
  const live = { model: 'gemini-3-pro', history: async () => ({ ok: true, events: [{ kind: 'user-text', uuid: 'send-1' }, { kind: 'turn-end' }, { kind: 'user-text', uuid: 'send-2' }, { kind: 'turn-end' }] }) };
  assert.equal(await chats.noteTurn(ID, { kind: 'turn-end', model: 'gemini-3-flash', userUuids: ['send-1'], at: 1000, durationMs: 400 }, live), true);
  assert.equal(await chats.noteTurn(ID, { kind: 'turn-end', userUuids: ['send-2'], at: 5000, durationMs: 1000 }, live), true);
  assert.deepEqual(state.agyTurns[ID].turns, [[1, 'gemini-3-flash', 600], [2, 'gemini-3-pro', 4000]]);
  // Reopened: agy's replay has no ids or times.
  const replay = [{ kind: 'user-text', uuid: `${ID}#1`, at: null }, { kind: 'assistant-text' }, { kind: 'turn-end', model: null },
    { kind: 'user-text', uuid: `${ID}#2`, at: null }, { kind: 'turn-end', model: null }];
  const stamped = chats.stamp(ID, replay);
  assert.deepEqual(stamped.filter((e) => e.kind === 'turn-end').map((e) => e.model), ['gemini-3-flash', 'gemini-3-pro']);
  assert.deepEqual(stamped.filter((e) => e.kind === 'user-text').map((e) => e.at), [600, 4000]);
  assert.equal(chats.stamp(ID2, replay), replay, 'a chat with nothing noted comes back as it was');
});

test('AgyTurns keeps the newest turns of the newest chats, and drops what is not a place', () => {
  let saved = null;
  let t = 0;
  const turns = new AgyTurns({ load: () => ({ a: { at: 1, turns: [[1, 'm', 5], ['x', 'm', 1], [0, 'm', 1]] } }), save: (all) => { saved = all; }, now: () => ++t });
  assert.deepEqual(turns.read().a.turns, [[1, 'm', 5]]);
  for (let i = 1; i <= 305; i++) turns.note('b', i, { model: 'gemini-3-flash', at: i });
  assert.equal(saved.b.turns.length, 300);
  assert.equal(saved.b.turns[0][0], 6);
  assert.equal(turns.note('b', 0, { model: 'x' }), false);
  assert.equal(turns.note('b', 305, { model: 'gemini-3-flash', at: 305 }), false, 'nothing new');
});

test('an edit is read with what it kept: the old session\'s messages before the edited one, then the new session\'s', async () => {
  const fake = fakeOf({
    known: [ID, ID2, 'agy-copy'],
    historyOf: {
      [ID]: [update(ID, 'user_message_chunk', 'one'), update(ID, 'agent_message_chunk', 'reply one'), update(ID, 'user_message_chunk', 'two'), update(ID, 'agent_message_chunk', 'reply two'), update(ID, 'user_message_chunk', 'three'), update(ID, 'agent_message_chunk', 'reply three')],
      [ID2]: [update(ID2, 'user_message_chunk', 'two, edited'), update(ID2, 'agent_message_chunk', 'reply edited')],
      'agy-copy': [update('agy-copy', 'user_message_chunk', 'a'), update('agy-copy', 'agent_message_chunk', 'b')],
    },
  });
  const svc = service(fake);
  const { chats } = registry({ service: svc });
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'one' }, {});
  const live = { history: async () => ({ ok: true, events: [{ kind: 'user-text', uuid: 's1' }, { kind: 'user-text', uuid: 's2' }, { kind: 'user-text', uuid: 's3' }] }) };
  assert.equal(await chats.willEdit(ID, 's2', live), true);
  chats.onEvent({ kind: 'meta', sessionId: ID2, previousSessionId: ID, supersedes: ID }, { cwd: work }, {});
  assert.deepEqual([chats.get(ID2).prev, chats.get(ID2).keep], [ID, 1]);
  const read = await chats.history(ID2);
  assert.deepEqual(read.filter((e) => e.kind === 'user-text').map((e) => e.text), ['one', 'two, edited']);
  assert.deepEqual(read.filter((e) => e.kind === 'assistant-text').map((e) => e.text), ['reply one', 'reply edited']);
  // Read again: the session left behind is not replayed a second time.
  const loads = fake.sent('session/load').length;
  await chats.history(ID2);
  assert.equal(fake.sent('session/load').length, loads + 1);
  // A fork from the edited chat's second message reads from the new session; from its first, from the old one.
  assert.deepEqual(await chats.stitchAt(ID2, 2), { prev: ID2, keep: 1 });
  assert.deepEqual(await chats.stitchAt(ID2, 1), { prev: ID, keep: 1 });
  assert.equal(await chats.stitchAt(ID2, 0), null);
  assert.deepEqual(chats.stitchOf(ID2), { prev: ID, keep: 1 });
  // A draft forked from the edited chat's second reply shows its two messages before it has a session of its own.
  const kept = await chats.keptFor(await chats.stitchAt(ID2, 2));
  assert.deepEqual(kept.filter((e) => e.kind === 'user-text').map((e) => e.text), ['one', 'two, edited']);
  assert.deepEqual(await chats.keptFor(null), []);
  // agy's own count of a session's messages, read in the folder given for a session Canopy has no record of.
  assert.equal(await chats.ownCount(ID2), 1);
  assert.equal(await chats.ownCount('agy-copy', { cwd: other }), 1);
  assert.equal(fake.sent('session/load').at(-1).params.cwd, other);
});

test('an edit agy copied the chat for holds that session\'s own messages; what the session was read with from before it still is', () => {
  const { chats } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'one' }, {});
  // The copy holds what came before the edited message: nothing is read from the session it left behind.
  chats.onEvent({ kind: 'meta', sessionId: ID2, previousSessionId: ID, supersedes: ID, forked: true }, { cwd: work }, {});
  assert.deepEqual([chats.get(ID2).prev, chats.get(ID2).keep], [undefined, undefined]);
  // A chat read with an earlier edit's kept part, edited again by a copy: the copy is read with that part still.
  chats.rememberFork('agy-a', { runCwd: work, cwd: work, title: 'x', at: 1, settings: {}, stitch: { prev: ID, keep: 2 } });
  chats.onEvent({ kind: 'meta', sessionId: 'agy-b', previousSessionId: 'agy-a', supersedes: 'agy-a', forked: true }, { cwd: work }, {});
  assert.deepEqual([chats.get('agy-b').prev, chats.get('agy-b').keep], [ID, 2]);
});

test('a fork is remembered as one of Canopy\'s chats, named by you, read with what it was forked with', () => {
  const { chats } = registry();
  chats.rememberFork(ID2, { runCwd: work, cwd: work, title: 'Fork of x', at: 5, settings: { model: 'gemini-3-pro' }, account: 'acc', stitch: { prev: ID, keep: 2 } });
  const e = chats.get(ID2);
  assert.deepEqual([e.title, e.named, e.model, e.account, e.prev, e.keep], ['Fork of x', 'you', 'gemini-3-pro', 'acc', ID, 2]);
});

// ---------- the model picker ----------

test('models: Google\'s rows from the helper, signed in; none, and signed out, when agy says so', async () => {
  const fake = fakeOf();
  const svc = service(fake);
  const { chats } = registry({ service: svc });
  const m = await chats.models();
  assert.deepEqual(m.google.map((r) => [r.value, r.engine, r.maker]), [['gemini-3-flash', 'antigravity', 'google'], ['gemini-3-pro', 'antigravity', 'google'], ['claude-sonnet-4-6', 'antigravity', 'google']]);
  assert.deepEqual(m.antigravity, { installed: true, signedIn: true });
  assert.equal(m.google[0].effortsKnown, true);
  assert.equal(m.google[1].effortsKnown, false, 'agy says which thinking levels only the model in use has');
  assert.equal(chats.canStart, true);

  const out = fakeOf({ signedIn: false });
  const { chats: c2 } = registry({ service: service(out) });
  const m2 = await c2.models();
  assert.deepEqual([m2.google, m2.antigravity.signedIn], [[], false]);
  const { chats: c3 } = registry({ service: service(fakeOf()), extra: { installed: () => false } });
  assert.deepEqual(await c3.models(), { google: [], antigravity: { installed: false, signedIn: null } });
});

test('agyPickerRow keeps what the picker needs and drops hidden rows', () => {
  assert.equal(agyPickerRow({ value: 'x', hidden: true }), null);
  assert.equal(agyPickerRow(null), null);
  assert.deepEqual(agyPickerRow({ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', supportedEffortLevels: ['low', 1], supportsEffort: true, effortsKnown: true, defaultEffort: 'low', isDefault: true }), {
    value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '', engine: 'antigravity', maker: 'google', supportsEffort: true,
    supportedEffortLevels: ['low'], effortsKnown: true, defaultEffort: 'low', supportsFastMode: false, isDefault: true,
  });
});

// ---------- the chats agy lists ----------

test('AgyListed: agy\'s chats in your project folders, never Canopy\'s scratch sessions; Canopy\'s own row wins', async () => {
  const state = {};
  const svc = { listSessions: async ({ cursor } = {}) => (cursor
    ? { ok: true, sessions: [{ id: 'p2', cwd: other, title: 'Other project', updatedAt: 3 }], nextCursor: null }
    : { ok: true, sessions: [{ id: 'p1', cwd: work, title: 'Terminal chat', updatedAt: 2 }, { id: 'tmp', cwd: path.join(scratch, 'x'), title: 'scratch' }, { id: 'far', cwd: '/nowhere', title: 'far' }, { id: ID, cwd: work }], nextCursor: 'c2' }) };
  const listed = new AgyListed({ load: () => state.agyListed, save: (l) => { state.agyListed = l; }, service: svc, folders: () => [work, other], scratch: () => scratch, realpath: async (p) => p });
  assert.equal(await listed.refresh(), true);
  assert.deepEqual(Object.keys(state.agyListed).sort(), [ID, 'p1', 'p2']);
  const { chats } = registry({ extra: { listed } });
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'mine' }, {});
  const rows = chats.rows([work]);
  assert.deepEqual(rows.map((r) => [r.id, r.title]), [[ID, 'mine'], ['p1', 'Terminal chat']]);
  assert.equal(chats.has('p2'), true);
  assert.equal(chats.titleOf('p1'), 'Terminal chat');
  // Opened here for the first time: it becomes Canopy's own, keeping agy's name.
  chats.onEvent({ kind: 'init', sessionId: 'p1' }, { cwd: work }, {});
  assert.deepEqual([chats.get('p1').title, chats.get('p1').named], ['Terminal chat', 'antigravity']);
  assert.equal(await listed.refresh(), false, 'nothing changed');
  assert.deepEqual(await listAll({ listSessions: async () => ({ ok: false }) }), null);
});

test('AgyListed: a list agy gave only part of keeps the chats it did not reach; a name you gave stays over agy\'s', async () => {
  const state = {};
  let failSecond = false;
  const svc = { listSessions: async ({ cursor } = {}) => (cursor
    ? (failSecond ? { ok: false } : { ok: true, sessions: [{ id: 'p2', cwd: other, title: 'Other project', updatedAt: 3 }], nextCursor: null })
    : { ok: true, sessions: [{ id: 'p1', cwd: work, title: 'Terminal chat', updatedAt: 2 }], nextCursor: 'c2' }) };
  const listed = new AgyListed({ load: () => state.agyListed, save: (l) => { state.agyListed = l; }, service: svc, folders: () => [work, other], scratch: () => scratch, realpath: async (p) => p });
  await listed.refresh();
  assert.deepEqual(Object.keys(state.agyListed).sort(), ['p1', 'p2']);
  failSecond = true;
  const part = await listAll(svc);
  assert.deepEqual([part.length, part.partial], [1, true]);
  assert.equal(await listed.refresh(), false, 'p2 is kept: agy did not say it is gone');
  assert.equal(listed.titleOf('p2'), 'Other project');
  // More pages than are read: the same.
  const many = await listAll({ listSessions: async () => ({ ok: true, sessions: [{ id: 'x', cwd: work }], nextCursor: 'more' }) }, { pages: 2 });
  assert.deepEqual([many.length, many.partial], [2, true]);
  const whole = await listAll({ listSessions: async () => ({ ok: true, sessions: [{ id: 'x', cwd: work }], nextCursor: null }) });
  assert.equal(whole.partial, undefined);
  // Renamed here: agy's list still has its old name, and yours stays.
  failSecond = false;
  assert.equal(listed.setTitle('p1', 'Auth bug'), true);
  await listed.refresh();
  assert.equal(listed.titleOf('p1'), 'Auth bug');
  assert.equal(state.agyListed.p1.named, 'you');
  const again = new AgyListed({ load: () => state.agyListed, save: () => {}, service: svc, folders: () => [work, other], scratch: () => scratch, realpath: async (p) => p });
  await again.refresh();
  assert.equal(again.titleOf('p1'), 'Auth bug', 'kept through a restart of Canopy too');
});

// ---------- one question to agy ----------

test('askAgy: a throwaway session in the scratch folder, on the cheapest model at its lowest thinking, closed after', async () => {
  const fake = fakeOf({ reply: 'Fix header layout' });
  const svc = service(fake);
  const r = await askAgy(svc, { text: 'Name this chat' });
  assert.deepEqual(r, { ok: true, text: 'Fix header layout', model: 'gemini-3-flash' });
  const made = fake.sent('session/new')[0];
  assert.equal(made.params.cwd, scratch);
  assert.deepEqual(made.params.mcpServers, []);
  assert.equal(fake.sent('session/prompt')[0].params.prompt[0].text, 'Name this chat');
  assert.deepEqual(fake.sent('session/set_config_option').map((m) => [m.params.configId, m.params.value]), [], 'already on the cheapest model at its lowest level');
  await until(() => fake.sent('session/close').length === 1, 1000, 'close');
  assert.deepEqual(fake.execs.filter((e) => e.args.includes('-p') || e.args.includes('--print')), []);

  const r2 = await askAgy(svc, { text: 'Again', model: 'gemini-3-pro' });
  assert.equal(r2.model, 'gemini-3-pro');
  // The model is set; its thinking level is already its lowest.
  assert.deepEqual(fake.sent('session/set_config_option').map((m) => [m.params.configId, m.params.value]), [['model', 'gemini-3-pro']]);
});

test('askAgy: refused input, a signed-out agy, and a stop all answer without throwing', async () => {
  assert.equal((await askAgy(null, { text: 'x' })).code, 'unavailable');
  const fake = fakeOf({ signedIn: false });
  assert.equal((await askAgy(service(fake), { text: '  ' })).code, 'invalid-input');
  assert.equal((await askAgy(service(fake), { text: 'x' })).code, 'signed-out');
  const slow = fakeOf({ holdTurns: true });
  const ctrl = new AbortController();
  const asked = askAgy(service(slow), { text: 'x', signal: ctrl.signal });
  await until(() => slow.sent('session/prompt').length === 1, 2000, 'prompt');
  ctrl.abort();
  const r = await within(asked, 3000, 'stopped ask');
  assert.equal(r.ok, false);
  assert.equal(slow.sent('session/cancel').length >= 1, true);
});

test('the picks: cheapest model, lowest level, the reply after the last tool call', () => {
  assert.equal(cheapestModel([{ value: 'gemini-3-pro', isDefault: true }, { value: 'gemini-3-flash' }, { value: 'gemini-2.5-flash-lite' }]), 'gemini-2.5-flash-lite');
  assert.equal(cheapestModel([{ value: 'gemini-3-pro' }, { value: 'claude-haiku-4-5' }]), 'claude-haiku-4-5');
  assert.equal(cheapestModel([{ value: 'a' }, { value: 'b', isDefault: true }]), 'b');
  assert.equal(cheapestModel([]), null);
  assert.equal(lowestEffort([{ value: 'high' }, { value: 'low' }, { value: 'medium' }]), 'low');
  assert.equal(lowestEffort(['deep', 'deeper']), 'deep');
  assert.equal(replyOf([update('s', 'agent_message_chunk', 'Let me look. '), { update: { sessionUpdate: 'tool_call' } }, update('s', 'agent_message_chunk', 'Answer'), update('s', 'agent_thought_chunk', 'hmm')]), 'Answer');
});

test('forkAgySession: agy\'s copy of a chat, let go of on the helper; refused when agy cannot copy', async () => {
  const fake = fakeOf({ handlers: { 'session/fork': (params) => ({ sessionId: `${params.sessionId}-copy` }) } });
  const svc = service(fake);
  assert.deepEqual(await forkAgySession(svc, ID, { cwd: work }), { ok: true, id: `${ID}-copy` });
  assert.deepEqual(fake.sent('session/fork')[0].params, { sessionId: ID, cwd: work, mcpServers: [] });
  const none = fakeOf();
  const r = await forkAgySession(service(none), ID, { cwd: work });
  assert.equal(r.ok, false);
  assert.equal((await forkAgySession(svc, '', { cwd: work })).code, 'invalid-input');
});

// ---------- names ----------

test('firstExchange: the first message that is not small talk and the last thing said before the next one', () => {
  const ev = [
    { kind: 'user-text', text: 'hi' }, { kind: 'assistant-text', text: 'Hello!' }, { kind: 'turn-end' },
    { kind: 'user-text', text: 'Fix the login page' }, { kind: 'assistant-text', text: 'Looking' }, { kind: 'assistant-text', text: 'Fixed it.' }, { kind: 'turn-end' },
  ];
  assert.deepEqual(firstExchange(ev), { user: 'Fix the login page', reply: 'Fixed it.' });
  assert.equal(firstExchange(ev.slice(0, 5)), null, 'no reply finished yet');
});

test('AgyTitler: waits for agy\'s own name, else asks agy once, never over a name given meanwhile', async () => {
  const { chats } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'fix the login page' }, {});
  const events = [{ kind: 'user-text', text: 'fix the login page' }, { kind: 'assistant-text', text: 'Done.' }, { kind: 'turn-end' }];
  chats.history = async () => events;
  const asked = [];
  const named = [];
  const titler = new AgyTitler({
    chats, service: {}, waitMs: 5,
    ask: async (helper, { text }) => { asked.push(text); return { ok: true, text: '"Fix login page."' }; },
    rename: (id, title) => chats.rename(id, title, null, { by: 'canopy' }), onTitled: (id, t) => named.push([id, t]),
  });
  await titler.afterTurn(ID, null);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Fix the login page|fix the login page/);
  assert.deepEqual(named, [[ID, 'Fix login page']]);
  assert.equal(chats.get(ID).named, 'canopy');
  await titler.afterTurn(ID, null);
  assert.equal(asked.length, 1, 'one try per chat');

  // agy names the chat itself while Canopy waits: nothing is asked.
  chats.onEvent({ kind: 'meta', sessionId: ID2 }, { cwd: work, title: 'fix the login page' }, {});
  const late = new AgyTitler({ chats, service: {}, waitMs: 30, ask: async () => { asked.push('x'); return { ok: true, text: 'X' }; }, rename: () => {}, onTitled: () => {} });
  const going = late.afterTurn(ID2, null);
  chats.onEvent({ kind: 'meta', title: 'Agy title' }, { sessionId: ID2 }, {});
  await going;
  assert.equal(asked.length, 1);
  // A chat on an account nothing can ask about keeps its name.
  const none = new AgyTitler({ chats, helperFor: () => null, waitMs: 0, ask: async () => assert.fail('asked'), rename: () => {}, onTitled: () => {} });
  chats.onEvent({ kind: 'meta', sessionId: 'agy-3' }, { cwd: work, title: 'fix the login page' }, {});
  await none.afterTurn('agy-3', null);
});

test('AgyTitler: a name Canopy gave is made again when the first message was edited', async () => {
  const { chats } = registry();
  chats.onEvent({ kind: 'meta', sessionId: ID }, { cwd: work, title: 'a' }, {});
  chats.markNamed(ID, 'canopy');
  chats.history = async () => [{ kind: 'user-text', text: 'refactor the parser' }, { kind: 'assistant-text', text: 'Done.' }, { kind: 'turn-end' }];
  let asks = 0;
  const titler = new AgyTitler({ chats, service: {}, waitMs: 0, ask: async () => { asks += 1; return { ok: true, text: 'Refactor parser' }; }, rename: (id, t) => chats.rename(id, t, null, { by: 'canopy' }), onTitled: () => {} });
  await titler.afterTurn(ID, null);
  assert.equal(asks, 0, 'already named');
  chats.firstMessageEdited(ID, 'x', 'refactor the parser');
  titler.again(ID);
  await titler.afterTurn(ID, null);
  assert.equal(asks, 1);
  assert.deepEqual([chats.titleOf(ID), chats.get(ID).retitle], ['Refactor parser', undefined]);
});

// ---------- end to end, as main wires it ----------

test('a chat end to end: sent, recorded, its turn noted; reopened, read on the helper with its models; edited and read whole', async () => {
  const fake = fakeOf({ sessionIds: ['sess-a', 'sess-b'] });
  const svc = service(fake);
  const { chats, state } = registry({ service: svc });
  const s = session(fake, { model: 'gemini-3-pro' });
  const w = watch(s);
  const entry = { cwd: work, title: 'first question', sessionId: null };
  s.on('event', (ev) => {
    if (ev.sessionId) entry.sessionId = ev.sessionId;
    chats.onEvent(ev, entry, s);
    if (ev.kind === 'turn-end') chats.noteTurn(entry.sessionId, ev, s);
  });
  s.send('first question');
  await w.waitFor('turn-end', { ms: 4000 });
  const mark = w.mark();
  s.send('second question');
  await w.waitFor('turn-end', { ms: 4000, from: mark });
  assert.equal(chats.has('sess-a'), true);
  await until(() => state.agyTurns?.['sess-a']?.turns?.length === 2, 2000, 'turns noted');
  assert.deepEqual(state.agyTurns['sess-a'].turns.map((t) => [t[0], t[1]]), [[1, 'gemini-3-pro'], [2, 'gemini-3-pro']]);

  // Closed, then read again from agy's replay on the helper.
  await s.dispose({ graceMs: 20 });
  const read = await chats.history('sess-a');
  assert.deepEqual(read.filter((e) => e.kind === 'user-text').map((e) => [e.text, e.uuid]), [['first question', 'sess-a#1'], ['second question', 'sess-a#2']]);
  assert.deepEqual(read.filter((e) => e.kind === 'turn-end').map((e) => e.model), ['gemini-3-pro', 'gemini-3-pro']);
  assert.ok(read.filter((e) => e.kind === 'user-text').every((e) => Number.isFinite(e.at)), 'each message has its time back');

  // Reopened and the second message edited: a new session, read with the first exchange kept.
  const again = session(fake, { resume: 'sess-a' });
  const w2 = watch(again);
  again.on('event', (ev) => { chats.onEvent(ev, { cwd: work, sessionId: again.sessionId }, again); });
  await again.warm();
  await until(async () => (await again.history())?.ok, 3000, 'reopened');
  assert.equal(await chats.willEdit('sess-a', 'sess-a#2', again), true);
  const r = await again.edit({ messageId: 'sess-a#2', text: 'second, better' });
  assert.equal(r.ok, true);
  await w2.waitFor((e) => e.kind === 'meta' && e.sessionId === 'sess-b', { ms: 4000 });
  await w2.waitFor('turn-end', { ms: 4000 });
  assert.equal(chats.get('sess-a').gone, true);
  await again.dispose({ graceMs: 20 });
  const whole = await chats.history('sess-b');
  assert.deepEqual(whole.filter((e) => e.kind === 'user-text').map((e) => e.text), ['first question', 'second, better']);
});
