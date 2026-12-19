// AgySession's state machine, driven by a scripted stand-in for `agy acp` (fake-agy.mjs) through the real adapter
// (agy-adapter.mjs): starting, sending, steering, approvals, questions, modes and settings on the wire, stopping, crash
// recovery, reopening a saved chat, editing, notes, a moved chat's digest, accounts. No agy is started.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFakeAgy } from '../fake-agy.mjs';
import { UUID_RE, sleep, watch, within } from '../helpers.mjs';
import { AgySession, agyHistory, createLiveCap, stripInstructions } from '../../agy-session.mjs';
import { MemoryStore } from '../../memory-store.mjs';
import { CANOPY_FACTS_NEUTRAL } from '../../facts.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-agy-session-')));
const home = path.join(root, 'home');
const work = path.join(root, 'work');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(work, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const BYPASS_NOTICE = 'Full Access is off. Turn on bypass permissions in Claude Code settings first.';
const SAVED = 'saved-chat-1';
const baseEnv = () => ({ PATH: '/usr/bin:/bin', HOME: home });
const signedIn = { 'login --status': { exit: 0, stdout: 'Signed in\n', stderr: '' } };

const open = [];
const fakes = [];
afterEach(async () => {
  for (const s of open.splice(0)) { try { await within(s.dispose({ graceMs: 50 }), 4000, 'dispose'); } catch { /* reported by the test itself */ } }
  const left = fakes.splice(0).flatMap((f) => f.alive());
  assert.equal(left.length, 0, 'every process a session started is gone once it is disposed');
});

function make(opts = {}, script = {}) {
  const fake = createFakeAgy({ cli: { ...signedIn }, ...script });
  fakes.push(fake);
  const logs = [];
  const s = new AgySession({
    cwd: work, agyPath: '/fake/agy', env: baseEnv(), spawnFn: fake.spawnFn, execFn: fake.execFn, log: (level, msg, data) => logs.push({ level, msg, data }),
    ...opts, timeouts: { restart: 15, secondPress: 0, limitsEvery: 1e9, ...opts.timeouts },
  });
  open.push(s);
  return { s, fake, w: watch(s), logs };
}

const until = async (cond, ms = 3000, label = 'condition') => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) assert.fail(`timed out waiting for ${label}`); await sleep(5); }
};
const idle = (w, from = 0) => w.waitFor((e) => e.kind === 'busy' && e.busy === false, { ms: 4000, from, label: 'busy:false' });
const turnEnd = (w, from = 0) => w.waitFor('turn-end', { ms: 4000, from });
const kinds = (w, from = 0) => w.events.slice(from).map((e) => e.kind);
const sendStates = (w, id) => w.all((e) => e.kind === 'send-state' && e.id === id).map((e) => e.state);
const promptText = (m) => m.params.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('');
const relay = () => {
  const r = { connects: [], closed: 0 };
  r.connect = async ({ tools, call }) => { r.connects.push({ tools, call }); return { server: { command: '/relay/helper', args: ['--x'], env: { CANOPY_RELAY: 'tok' } }, close: () => { r.closed += 1; } }; };
  return r;
};
const screen = () => ({ appName: 'Canopy', screenAccess: () => 'granted', page: async () => null, ownWindows: () => [], otherWindows: () => [] });

// ---- a turn, end to end ----

test('one send, one turn: the order of events, rising seq, and what went over the wire', async () => {
  const { s, fake, w } = make({ extended: ['send-state'] });
  assert.equal(s.engine, 'antigravity');
  assert.equal(s.lifecycle, 'new');
  const r = s.send('hello');
  assert.equal(r.ok, true);
  assert.match(r.id, UUID_RE);
  assert.equal(s.busy, true);
  await idle(w);
  const order = kinds(w).filter((k) => !['send-state', 'notice', 'context'].includes(k));
  assert.deepEqual(order, ['busy', 'meta', 'init', 'busy', 'message-start', 'text-delta', 'assistant-text', 'turn-end', 'busy']);
  assert.deepEqual(w.of('busy').map((e) => [e.busy, e.state]), [[true, 'starting'], [true, 'running'], [false, 'idle']]);
  for (let i = 1; i < w.events.length; i++) assert.ok(w.events[i].seq > w.events[i - 1].seq);
  assert.deepEqual(sendStates(w, r.id), ['pending', 'written', 'started', 'completed']);
  const end = w.find('turn-end');
  assert.equal(end.subtype, 'success');
  assert.equal(end.text, 'OK');
  assert.equal(end.sessionId, s.sessionId);
  assert.deepEqual(end.userUuids, [r.id]);
  assert.equal(w.find('init').sessionId, s.sessionId);
  assert.equal(w.find('init').engine, 'antigravity');

  const created = fake.sent('session/new')[0].params;
  assert.equal(created.cwd, work);
  assert.deepEqual(created.mcpServers, []);
  assert.ok(created._meta.antigravity.systemPrompt.append.startsWith(CANOPY_FACTS_NEUTRAL), 'the standing note as an addition to agy\'s system prompt');
  const prompt = fake.sent('session/prompt')[0];
  assert.equal(prompt.jsonrpc, '2.0');
  assert.deepEqual(prompt.params, { sessionId: s.sessionId, prompt: [{ type: 'text', text: 'hello' }] });
  assert.deepEqual(fake.spawns[0].args, ['acp']);
  assert.equal(fake.spawns[0].options.cwd, work);
  assert.equal(fake.sent('authenticate').length, 0, 'signed in: agy is not told to sign in');
});

test('a new chat has no sessionId until its first prompt; warm() starts agy without one', async () => {
  const { s, w } = make();
  const r = await s.warm();
  assert.equal(r.ok, true);
  assert.equal(s.sessionId, null);
  assert.equal(w.find('init'), null, 'no init before the first prompt');
  assert.equal(w.find('meta').engine, 'antigravity');
  s.send('hi');
  await idle(w);
  assert.ok(s.sessionId);
  assert.deepEqual(s.startedWith, { memory: false });
});

test('images go as ACP image blocks; bad input is refused', async () => {
  const { s, fake, w } = make();
  const png = Buffer.from('png').toString('base64');
  s.send('look', [{ mediaType: 'image/png', data: png }]);
  await idle(w);
  assert.deepEqual(fake.sent('session/prompt')[0].params.prompt, [{ type: 'text', text: 'look' }, { type: 'image', mimeType: 'image/png', data: png }]);
  assert.equal(s.send('').code, 'invalid-input');
  assert.equal(s.send('x', [{ mediaType: 'image/bmp', data: png }]).code, 'invalid-input');
  assert.equal(s.send('x', [], { id: 'nope' }).code, 'invalid-input');
});

test('a send while a turn runs is a second prompt folded into it: one turn, both sends completed', async () => {
  const { s, fake, w } = make({ extended: ['send-state'] }, { holdTurns: true });
  const a = s.send('first');
  await until(() => fake.sent('session/prompt').length === 1);
  fake.last.say('Working');
  const b = s.send('also this');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(promptText(fake.sent('session/prompt')[1]), 'also this');
  fake.last.playText('Done');
  await idle(w);
  assert.equal(w.of('turn-end').length, 1, 'the first prompt\'s end_turn is not a turn of its own');
  const end = w.find('turn-end');
  assert.deepEqual(end.userUuids, [a.id, b.id]);
  assert.deepEqual(sendStates(w, b.id).at(-1), 'completed');
});

test('a second prompt agy will not take starts the next turn', async () => {
  const { s, fake, w } = make({}, { holdTurns: true, steer: 'refuse' });
  s.send('first');
  await until(() => fake.sent('session/prompt').length === 1);
  s.send('second');
  await until(() => fake.sent('session/prompt').length === 2);
  await sleep(20);
  fake.last.playText('one');
  await until(() => fake.sent('session/prompt').length === 3);
  assert.equal(promptText(fake.sent('session/prompt')[2]), 'second');
  fake.last.playText('two');
  await idle(w);
  assert.equal(w.of('turn-end').length, 2);
});

// ---- stopping ----

test('Stop sends session/cancel; the turn ends interrupted and queued sends are cancelled', async () => {
  const { s, fake, w } = make({}, { holdTurns: true });
  s.send('go');
  await until(() => fake.sent('session/prompt').length === 1);
  fake.last.say('Partial');
  const r = await s.interrupt();
  assert.equal(r.ok, true);
  await idle(w);
  assert.equal(fake.sent('session/cancel').length, 1);
  assert.equal(fake.sent('session/cancel')[0].params.sessionId, s.sessionId);
  const end = w.find('turn-end');
  assert.equal(end.subtype, 'interrupted');
  assert.equal(end.interrupted, true);
  assert.equal(fake.alive().length, 1, 'the process stays');
});

test('Stop that agy ignores ends the process after the stop watch; a second press at once', async () => {
  const { s, fake, w } = make({ timeouts: { stopWatch: 60 } }, { holdTurns: true, ignoreCancel: true });
  s.send('go');
  await until(() => fake.sent('session/prompt').length === 1);
  await s.interrupt();
  const stopped = await w.waitFor((e) => e.kind === 'stopped' && e.reason === 'force-stop', { ms: 3000 });
  assert.equal(stopped.willRestart, true);
  assert.equal(w.find((e) => e.kind === 'notice' && e.code === 'force-stop').text, 'Antigravity did not respond to Stop, so it was restarted.');
  assert.equal(w.find('turn-end').subtype, 'interrupted');
  await until(() => fake.alive().length === 0);
  const before = fake.spawns.length;
  s.send('again');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(fake.spawns.length, before + 1, 'a new process for the next send');
  assert.equal(fake.sent('session/load').length, 1, 'the same chat, reopened');
  const second = await s.interrupt();
  const third = await s.interrupt();
  assert.equal(third.forced, true, 'a second press ends it');
  assert.equal(second.forced, undefined);
});

test('stop() ends the process and keeps the conversation; the next send reopens it with session/load', async () => {
  const { s, fake, w } = make();
  s.send('one');
  await idle(w);
  const id = s.sessionId;
  const r = await s.stop();
  assert.deepEqual(r, { ok: true, exited: true });
  assert.equal(w.find((e) => e.kind === 'stopped').reason, 'stop');
  assert.equal(fake.alive().length, 0);
  s.send('two');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(fake.sent('session/load')[0].params.sessionId, id);
  assert.equal(s.sessionId, id);
});

// ---- approvals and questions ----

test('a command approval: the card, then allow goes back as agy\'s own option', async () => {
  const { s, fake, w } = make({}, { holdTurns: true });
  s.send('touch a file');
  await until(() => fake.sent('session/prompt').length === 1);
  const asked = fake.last.askCommand();
  const card = await w.waitFor('permission', { ms: 2000 });
  assert.equal(card.type, 'tool');
  assert.equal(card.toolName, 'Bash');
  assert.equal(card.engine, 'antigravity');
  assert.equal(s.state, 'requires_action');
  assert.equal(s.respond(card.id, { action: 'allow' }).ok, true);
  const reply = await asked.answer;
  assert.deepEqual(reply.result, { outcome: { outcome: 'selected', optionId: 'allow' } });
  assert.equal(s.respond(card.id, { action: 'allow' }).code, 'stale');
  fake.last.toolDone('call-1', { rawOutput: { output: 'ok', exit_code: 0 } });
  fake.last.playText('Done');
  await idle(w);
});

test('a deny picks agy\'s reject option; Stop answers an open card cancelled', async () => {
  const { s, fake, w } = make({}, { holdTurns: true });
  s.send('x');
  await until(() => fake.sent('session/prompt').length === 1);
  const one = fake.last.askCommand();
  const card = await w.waitFor('permission');
  s.respond(card.id, { action: 'deny' });
  assert.deepEqual((await one.answer).result, { outcome: { outcome: 'selected', optionId: 'deny' } });
  const two = fake.last.askCommand({ toolCallId: 'call-2' });
  await w.waitFor((e) => e.kind === 'permission' && e.id !== card.id);
  await s.interrupt();
  assert.deepEqual((await two.answer).result, { outcome: { outcome: 'cancelled' } });
  await idle(w);
});

test('a form from agy (never seen from agy 1.5.29, which asks with ask_question): the question card, and the answer as agy\'s form content', async () => {
  const { s, fake, w } = make({ extended: ['elicitation'] }, { holdTurns: true });
  s.send('ask me');
  await until(() => fake.sent('session/prompt').length === 1);
  const asked = fake.last.askForm({ question: 'Which one?', choices: ['A', 'B'] });
  const card = await w.waitFor('permission');
  assert.equal(card.type, 'question');
  s.respond(card.id, { action: 'answers', answers: { 'Which one?': 'B' } });
  assert.deepEqual((await asked.answer).result, { action: 'accept', content: { q1: 'B' } });
  fake.last.playText();
  await idle(w);
});

test('ask_question as agy 1.5.29 does it: no card, the question is the reply, the turn ends, and your next message answers it', async () => {
  const { s, fake, w } = make({}, { holdTurns: true, real: true });
  s.send('ask me');
  await until(() => fake.sent('session/prompt').length === 1);
  fake.last.askQuestion({ question: 'Which word?', choices: ['world', 'there'] });
  const end = await turnEnd(w);
  assert.equal(w.all('permission').length, 0, 'agy sent nothing to answer');
  assert.deepEqual([end.subtype, end.interrupted, end.isError], ['success', false, false]);
  const row = w.find((e) => e.kind === 'tool-start' && e.name === 'AskUserQuestion');
  assert.deepEqual(row.input.questions.map((q) => [q.question, q.options.map((o) => o.label), q.multiSelect]), [['Which word?', ['world', 'there'], false]]);
  const result = w.find((e) => e.kind === 'tool-result' && e.id === row.id);
  assert.deepEqual([result.isError, result.interrupted ?? false, result.content], [false, false, ''], 'asked, not stopped and not failed');
  assert.match(w.all('assistant-text').at(-1).text, /Which word\?\n- \[1\] world\n- \[2\] there/);
  await idle(w);
  // Answering is an ordinary message: the same chat, the next turn.
  fake.holdTurns = false;
  s.send('world');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(promptText(fake.sent('session/prompt')[1]), 'world');
  await until(() => !s.busy);
});

// ---- modes, model, thinking, speed ----

test('modes: agy\'s own where it takes them, Canopy\'s answers where it refuses them', async () => {
  const { s, fake, w } = make({ permissionMode: 'plan', allowBypass: true }, { holdTurns: true, refuseModes: ['accept-edits'] });
  s.send('plan it');
  await until(() => fake.sent('session/prompt').length === 1);
  const set = fake.sent('session/set_config_option');
  assert.deepEqual(set.map((m) => [m.params.configId, m.params.value]), [['mode', 'plan']]);
  fake.last.playText('1. Do it');
  await idle(w);

  // Accept Edits: this agy lists accept-edits and then refuses it, so agy stays in default and edits are said yes to here.
  await s.set('permissionMode', 'acceptEdits');
  await until(() => fake.sent('session/set_config_option').some((m) => m.params.value === 'accept-edits'));
  await until(() => fake.last.sessions.get(s.sessionId).mode === 'default');
  s.send('edit it');
  await until(() => fake.sent('session/prompt').length === 2);
  const edit = await fake.last.askEdit({ file: path.join(work, 'a.txt') }).answer;
  assert.deepEqual(edit.result, { outcome: { outcome: 'selected', optionId: 'allow' } });
  const cmd = fake.last.askCommand();
  const card = await w.waitFor((e) => e.kind === 'permission' && e.toolName === 'Bash');
  s.respond(card.id, { action: 'allow' });
  await cmd.answer;
  fake.last.playText();
  await idle(w);
  const refusedOnce = fake.sent('session/set_config_option').filter((m) => m.params.value === 'accept-edits').length;

  // Full Access: agy has no mode for it (it lists none of yolo, bypass…), so every approval is a yes from here.
  await s.set('permissionMode', 'bypassPermissions');
  s.send('run it');
  await until(() => fake.sent('session/prompt').length === 3);
  assert.deepEqual((await fake.last.askCommand({ toolCallId: 'c9' }).answer).result.outcome.optionId, 'allow');
  fake.last.playText();
  await idle(w);
  assert.equal(w.all((e) => e.kind === 'permission' && e.toolName === 'Bash').length, 1, 'no card in Full Access');
  await s.set('permissionMode', 'acceptEdits');
  await sleep(20);
  assert.equal(fake.sent('session/set_config_option').filter((m) => m.params.value === 'accept-edits').length, refusedOnce, 'a refused mode is not asked again');
});

test('Plan falls back to saying no to edits where agy has no plan mode; Full Access needs allowBypass', async () => {
  const { s, fake, w } = make({ permissionMode: 'plan' }, { holdTurns: true, modeIds: ['default', 'auto'] });
  s.send('plan');
  await until(() => fake.sent('session/prompt').length === 1);
  const edit = await fake.last.askEdit().answer;
  assert.deepEqual(edit.result, { outcome: { outcome: 'selected', optionId: 'deny' } });
  fake.last.playText();
  await idle(w);
  const r = await s.set('permissionMode', 'bypassPermissions');
  assert.equal(r.code, 'not-allowed');
  assert.equal(w.find('notice', w.events.length - 2)?.text ?? w.all('notice').at(-1).text, BYPASS_NOTICE);
  assert.equal(w.all('setting-failed').at(-1).key, 'permissionMode');
});

test('a plan-mode turn that ends with a plan raises the plan card; Build it leaves Plan and says go', async () => {
  const plan = '# Plan\n\n1. Add the button.\n2. Wire it up.\n3. Test it.';
  const { s, fake, w } = make({ permissionMode: 'plan' }, { reply: plan });
  s.send('plan a button');
  const card = await w.waitFor((e) => e.kind === 'permission' && e.type === 'plan', { ms: 3000 });
  assert.equal(card.passive, true);
  assert.equal(w.find('turn-end').plan, true);
  s.respond(card.id, { action: 'plan-approve', mode: 'acceptEdits' });
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(promptText(fake.sent('session/prompt')[1]), 'Implement the plan.');
  assert.equal(s.mode, 'acceptEdits');
  await idle(w, w.events.length - 1);
});

test('model and thinking level: set before the next prompt, checked against what agy offers', async () => {
  const { s, fake, w } = make({ model: 'gemini-3-pro' });
  s.send('hi');
  await idle(w);
  const sets = () => fake.sent('session/set_config_option').map((m) => [m.params.configId, m.params.value]);
  assert.deepEqual(sets(), [['model', 'gemini-3-pro']]);
  assert.equal(s.model, 'gemini-3-pro');
  assert.equal(w.find('init').model, 'gemini-3-pro');
  const bad = await s.set('model', 'gpt-9');
  assert.equal(bad.code, 'invalid-input');
  assert.match(w.all('notice').at(-1).text, /does not offer "gpt-9"/);
  assert.equal((await s.set('effort', 'ultra')).code, 'invalid-input');
  assert.equal((await s.set('effort', 'high')).ok, true);
  await until(() => sets().some(([k, v]) => k === 'thought_level' && v === 'high'));
  assert.equal(s.effortNow(), 'high');
  assert.equal((await s.set('fast', true)).code, 'invalid-input', 'agy offers no faster tier here');
  // A model with no thinking levels: the chosen level goes.
  await s.set('model', 'claude-sonnet-4-6');
  await until(() => s.agy.model === 'claude-sonnet-4-6');
  await until(() => s.settings.effort === undefined);
  assert.equal(w.all((e) => e.kind === 'setting' && e.key === 'effort').at(-1).value, '');
  assert.equal((await s.set('thinking', 'x')).applied, 'ignored');
});

test('a speed option where agy reports one: Fast sets it, off sets it back', async () => {
  const { s, fake, w } = make({ fast: true }, { tier: true });
  s.send('hi');
  await idle(w);
  assert.deepEqual(fake.sent('session/set_config_option').map((m) => [m.params.configId, m.params.value]), [['tier', 'fast']]);
  assert.equal(s.fastState(), 'on');
  await s.set('fast', false);
  await until(() => fake.sent('session/set_config_option').some((m) => m.params.value === 'standard'));
});

// ---- saved chats ----

test('reopening a saved chat: session/load replays it, history() reads the replay, and init comes at once', async () => {
  const historyOf = { [SAVED]: [
    { sessionId: SAVED, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'make a file' } } },
    { sessionId: SAVED, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Made it.' } } },
  ] };
  const { s, fake, w } = make({ resume: SAVED }, { known: [SAVED], historyOf });
  assert.equal(s.sessionId, SAVED);
  await s.warm();
  assert.equal(w.find('init').sessionId, SAVED);
  const load = fake.sent('session/load')[0].params;
  assert.equal(load.sessionId, SAVED);
  assert.ok(load._meta.antigravity.systemPrompt.append);
  const h = await s.history();
  assert.equal(h.ok, true);
  assert.deepEqual(h.events.filter((e) => ['user-text', 'assistant-text', 'turn-end'].includes(e.kind)).map((e) => [e.kind, e.text]), [
    ['user-text', 'make a file'], ['assistant-text', 'Made it.'], ['turn-end', 'Made it.'],
  ]);
  assert.equal(h.events.find((e) => e.kind === 'user-text').uuid, `${SAVED}#1`);
  s.send('and another');
  await idle(w);
  const after = await s.history();
  assert.deepEqual(after.events.filter((e) => e.kind === 'user-text').map((e) => e.text), ['make a file', 'and another']);
  assert.equal(w.find('assistant-text').text, 'OK', 'the replay is not drawn as new');
});

test('a saved chat agy no longer has: a new one, said once, and the old id handed on', async () => {
  const { s, fake, w } = make({ resume: 'gone-1' });
  s.send('hello');
  await idle(w);
  assert.equal(w.find((e) => e.kind === 'notice' && e.code === 'resume-missing').text, 'That chat is no longer saved in Antigravity, so Canopy started a new one.');
  assert.deepEqual(w.find((e) => e.kind === 'meta' && e.previousSessionId === 'gone-1' && e.sessionId === null) && true, true);
  const linked = w.find((e) => e.kind === 'meta' && e.previousSessionId === 'gone-1' && e.sessionId);
  assert.equal(linked.sessionId, s.sessionId);
  assert.notEqual(s.sessionId, 'gone-1');
  assert.equal(fake.sent('session/new').length, 1);
});

test('agy carrying on a turn by itself after a load is stopped and not drawn', async () => {
  const { s, fake, w } = make({ resume: SAVED }, { known: [SAVED], historyOf: { [SAVED]: [] }, autoResume: true });
  await s.warm();
  await until(() => fake.sent('session/cancel').length === 1);
  assert.equal(w.find('message-start'), null);
  assert.equal(s.busy, false);
});

test('agyHistory: a closed chat\'s replay as events, the standing note taken out, ids by place', () => {
  const updates = [
    { sessionId: 's', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '<canopy_instructions>\nfacts\n</canopy_instructions>\n\nhello' } } },
    { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } },
  ];
  const events = agyHistory(updates, 's');
  assert.deepEqual(events.filter((e) => e.kind === 'user-text').map((e) => [e.text, e.uuid]), [['hello', 's#1']]);
  assert.equal(stripInstructions('plain'), 'plain');
});

// ---- crashes ----

test('agy dies mid-turn: the turn is lost, never run again; the next send starts a new process on the same chat', async () => {
  const { s, fake, w } = make({ extended: ['send-state'] }, { holdTurns: true });
  const r = s.send('go');
  await until(() => fake.sent('session/prompt').length === 1);
  fake.last.say('Part');
  fake.last.die(1);
  const stopped = await w.waitFor('stopped');
  assert.equal(stopped.reason, 'crash');
  assert.equal(stopped.willRestart, false);
  const end = w.find('turn-end');
  assert.equal(end.isError, true);
  assert.equal(end.synthetic, true);
  assert.equal(sendStates(w, r.id).at(-1), 'lost');
  await idle(w);
  assert.equal(fake.sent('session/prompt').length, 1, 'never sent again');
  fake.holdTurns = false;
  s.send('next');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(fake.sent('session/load').length, 1);
});

test('agy dies before it had the message: the message goes again on a new process', async () => {
  const { s, fake, w } = make({}, { hang: new Set(['session/new']) });
  s.send('go');
  await until(() => fake.sent('session/new').length === 1);
  fake.hang.clear();
  fake.last.die(1);
  await idle(w);
  assert.equal(fake.sent('session/prompt').length, 1);
  assert.equal(w.find('turn-end').text, 'OK');
});

test('agy refusing to start: the waiting message is handed back with the reason', async () => {
  const { s, w } = make({}, { errors: { initialize: { code: -32603, message: 'boom' } } });
  s.send('go');
  const err = await w.waitFor('error', { ms: 4000 });
  assert.match(err.message, /Antigravity could not start/);
  assert.equal(err.prompts.length, 1);
  await idle(w);
});

test('agy that keeps dying while it starts is a crash loop, said once, with the waiting messages handed back', async () => {
  const { s, fake, w } = make({}, { handlers: { 'session/new': (_p, child) => { child.die(1); return undefined; } } });
  s.send('go');
  const err = await w.waitFor((e) => e.kind === 'error' && e.code === 'crashed', { ms: 4000 });
  assert.equal(err.prompts.length, 1);
  assert.equal(w.all((e) => e.kind === 'error' && e.code === 'crashed').length, 1);
  assert.equal(w.find((e) => e.kind === 'stopped' && e.reason === 'failed').willRestart, false);
  assert.ok(fake.spawns.length >= 3 && fake.spawns.length <= 4, `tried a few times (${fake.spawns.length})`);
  await idle(w);
});

test('a prompt agy refuses at once is handed back, with nothing of a turn drawn', async () => {
  const { s, w } = make({ extended: ['send-state'] }, { errors: { 'session/prompt': { code: -32603, message: 'model unavailable', once: true } } });
  const r = s.send('hi');
  const err = await w.waitFor('error');
  assert.equal(err.code, 'send-failed');
  assert.match(err.message, /model unavailable/);
  assert.deepEqual(err.prompt, { id: r.id, text: 'hi' });
  assert.equal(sendStates(w, r.id).at(-1), 'failed');
  assert.equal(w.find('turn-end'), null);
  await idle(w);
});

test('Stop while the chat is still starting cancels the message before agy has it', async () => {
  const { s, fake, w } = make({}, { hang: new Set(['session/new']) });
  s.send('go');
  await until(() => fake.sent('session/new').length === 1);
  const r = await s.interrupt();
  assert.equal(r.cancelled.length, 1);
  fake.hang.clear();
  await idle(w);
  assert.equal(fake.sent('session/prompt').length, 0);
});

// ---- signing in ----

test('signed out: the chat says so and never starts a sign-in', async () => {
  const { s, fake, w } = make({}, { signedIn: false, cli: { 'login --status': { exit: 1, stdout: '', stderr: "Error: not signed in; run 'agy login' to sign in\n" } } });
  s.send('hi');
  const err = await w.waitFor('error');
  assert.equal(err.code, 'signed-out');
  assert.match(err.message, /not signed in/);
  assert.equal(fake.sent('authenticate').length, 0);
  assert.deepEqual(fake.execs.map((e) => e.args.join(' ')).filter((a) => a.startsWith('login')), ['login --status']);
  await idle(w);
});

test('agy wants authenticate while signed in: its own sign-in is used, then the chat opens', async () => {
  const { s, fake, w } = make({}, { needsAuth: true });
  s.send('hi');
  await idle(w);
  assert.deepEqual(fake.sent('authenticate').map((m) => m.params.methodId), ['oauth-personal']);
  assert.equal(w.find('turn-end').text, 'OK');
});

test('accounts: the launch decides the environment, the folder and the sign-in method', async () => {
  const second = path.join(root, 'second-google');
  const launched = [];
  const { s, fake, w } = make({
    account: 'key-1', env: { ...baseEnv(), GEMINI_API_KEY: 'stray', CLAUDECODE: '1' },
    launch: (base, account) => { launched.push({ base, account }); return { env: { ...base, GEMINI_API_KEY: 'mine' }, method: 'gemini-api-key', geminiDir: second }; },
  });
  s.send('hi');
  await idle(w);
  assert.equal(launched[0].account, 'key-1');
  assert.equal(launched[0].base.GEMINI_API_KEY, undefined, 'a stray key never reaches the account\'s launch');
  assert.equal(launched[0].base.CLAUDECODE, undefined);
  assert.equal(fake.spawns[0].options.env.GEMINI_API_KEY, 'mine');
  assert.deepEqual(fake.spawns[0].args, ['acp', '--gemini-dir', second]);
  assert.deepEqual(fake.sent('authenticate').map((m) => m.params.methodId), ['gemini-api-key']);
  assert.equal(w.find((e) => e.kind === 'notice' && e.code === 'api-key-billing')?.text ?? 'shown before', w.find((e) => e.kind === 'notice' && e.code === 'api-key-billing') ? 'This conversation is billed to a Gemini API key, not your Google plan.' : 'shown before');
  assert.equal(s.moveAccount('other'), true, 'a used chat goes on with the account chosen too');
});

test('a chat nobody used moves to another account and restarts on it', async () => {
  const accounts = [];
  const { s, fake } = make({ launch: (base, account) => { accounts.push(account); return { env: base }; } });
  await s.warm();
  assert.equal(s.moveAccount('acct-2'), true);
  await until(() => fake.spawns.length === 2 && s.lifecycle === 'ready');
  assert.deepEqual(accounts, [null, 'acct-2']);
});

// ---- Canopy's own tools, notes, a moved chat's digest ----

test('Canopy\'s tools: one MCP server named canopy; agy\'s ask about them is a yes; Canopy\'s own ask is a card', async () => {
  const r = relay();
  const { s, fake, w } = make({ tools: r, look: screen() }, { holdTurns: true });
  s.send('look');
  await until(() => fake.sent('session/prompt').length === 1);
  const servers = fake.sent('session/new')[0].params.mcpServers;
  assert.deepEqual(servers.find((x) => x.name === 'canopy'), { name: 'canopy', command: '/relay/helper', args: ['--x'], env: [{ name: 'CANOPY_RELAY', value: 'tok' }] });
  const names = r.connects[0].tools.map((t) => t.name);
  assert.ok(names.includes('look'));
  const asked = await fake.last.askMcp({ server: 'canopy', tool: 'look', args: { url: 'https://example.com' } }).answer;
  assert.deepEqual(asked.result, { outcome: { outcome: 'selected', optionId: 'allow' } });
  // Chrome's tools, read from a bare title, are not Canopy's own: those are asked about.
  fake.last.toolCall({ toolCallId: 'chr-1', title: 'Run mcp_canopy_chrome_click', kind: 'other' });
  const chrome = fake.last.ask('session/request_permission', { sessionId: s.sessionId, toolCall: { toolCallId: 'chr-1', title: 'Run mcp_canopy_chrome_click' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] });
  const card = await w.waitFor('permission');
  s.respond(card.id, { action: 'deny' });
  assert.equal((await chrome.answer).result.outcome.optionId, 'reject');
  // A call of Canopy's that needs a yes.
  const mark = w.mark();
  const yes = s.askTool({ name: 'look' }, { url: 'https://example.com' }, {});
  const own = await w.waitFor('permission', { from: mark });
  assert.equal(own.mcpServer, 'canopy');
  assert.equal(own.engine, 'antigravity');
  s.respond(own.id, { action: 'always' });
  assert.equal(await yes, 'always');
  fake.last.playText();
  await idle(w);
  await s.dispose({ graceMs: 20 });
  assert.equal(r.closed, 1, 'the link goes with the process');
});

test('Chrome\'s tools go in as canopy_chrome', async () => {
  const { s, fake, w } = make({ chrome: () => ({ type: 'stdio', command: '/chrome/node', args: ['srv.mjs', '/tmp/sock'], env: { A: '1' }, timeout: 300000 }) });
  s.send('hi');
  await idle(w);
  assert.deepEqual(fake.sent('session/new')[0].params.mcpServers, [{ name: 'canopy_chrome', command: '/chrome/node', args: ['srv.mjs', '/tmp/sock'], env: [{ name: 'A', value: '1' }] }]);
});

test('a note goes ahead of the next message once, and the bubble shows only the message', async () => {
  const { s, fake, w } = make();
  s.send('one');
  await idle(w);
  assert.equal(s.note({ kind: 'text', text: 'The user renamed a file.' }).ok, true);
  s.send('two');
  await idle(w, w.events.length - 1);
  await until(() => fake.sent('session/prompt').length === 2);
  const second = promptText(fake.sent('session/prompt')[1]);
  assert.match(second, /^<canopy_note>[\s\S]*renamed a file[\s\S]*<\/canopy_note>\n\ntwo$/);
  await until(() => !s.busy);
  s.send('three');
  await until(() => fake.sent('session/prompt').length === 3);
  assert.equal(promptText(fake.sent('session/prompt')[2]), 'three');
  await until(() => !s.busy);
  const h = await s.history();
  assert.deepEqual(h.events.filter((e) => e.kind === 'user-text').map((e) => e.text), ['one', 'two', 'three']);
});

test('a moved chat carries its digest with its first message only', async () => {
  const digest = '<canopy_handoff>\nEarlier: we fixed the login page.\n</canopy_handoff>';
  const { s, fake, w } = make({ handoff: { text: digest } });
  s.send('carry on');
  await idle(w);
  s.send('next');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(promptText(fake.sent('session/prompt')[0]), `${digest}\n\ncarry on`);
  assert.equal(promptText(fake.sent('session/prompt')[1]), 'next');
  await until(() => !s.busy);
});

test('without agy taking a system prompt, the standing note goes ahead of the first message and history hides it', async () => {
  const { s, fake, w } = make({}, { appends: false });
  s.send('hi');
  await idle(w);
  assert.equal(fake.sent('session/new')[0].params._meta, undefined);
  assert.match(promptText(fake.sent('session/prompt')[0]), /^<canopy_instructions>\n[\s\S]+\n<\/canopy_instructions>\n\nhi$/);
  s.send('again');
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(promptText(fake.sent('session/prompt')[1]), 'again');
  await until(() => !s.busy);
});

// ---- editing ----

test('edit, where agy cannot copy a chat: a new agy session carrying a digest of what came before, under a new id', async () => {
  const { s, fake, w } = make({}, { sessionIds: ['first-session', 'second-session'], fork: false });
  const a = s.send('make a page');
  await idle(w);
  const b = s.send('make it blue');
  await until(() => fake.sent('session/prompt').length === 2);
  await until(() => !s.busy);
  const r = await s.edit({ messageId: b.id, text: 'make it red' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.fresh, true);
  assert.equal(r.first, false);
  assert.equal(r.replaced, 'make it blue');
  await until(() => fake.sent('session/prompt').length === 3);
  await until(() => !s.busy);
  const third = fake.sent('session/prompt')[2].params;
  assert.equal(third.sessionId, 'second-session');
  assert.match(promptText(fake.sent('session/prompt')[2]), /^<canopy_handoff>[\s\S]*make a page[\s\S]*<\/canopy_handoff>\n\nmake it red$/);
  assert.doesNotMatch(promptText(fake.sent('session/prompt')[2]), /make it blue/);
  assert.equal(s.sessionId, 'second-session');
  const linked = w.find((e) => e.kind === 'meta' && e.supersedes === 'first-session');
  assert.deepEqual([linked.sessionId, linked.previousSessionId], ['second-session', 'first-session']);
  assert.equal(w.find('edit').fresh, true);
  assert.equal(fake.sent('session/close')[0].params.sessionId, 'first-session');
  assert.ok(a.id);
  const first = await s.edit({ messageId: 'nope', text: 'x' });
  assert.equal(first.code, 'not-found');
});

test('edit of the first message starts over with nothing carried; a waiting message is replaced in place', async () => {
  const { s, fake, w } = make({}, { sessionIds: ['s1', 's2'] });
  const a = s.send('first');
  await idle(w);
  const r = await s.edit({ messageId: a.id, text: 'first, better' });
  assert.equal(r.first, true);
  await until(() => fake.sent('session/prompt').length === 2);
  assert.equal(promptText(fake.sent('session/prompt')[1]), 'first, better');
  await until(() => !s.busy);
});

const userTexts = async (s) => (await s.history()).events.filter((e) => e.kind === 'user-text').map((e) => [e.text, e.uuid]);

test('edit after the chat\'s agy was started again (a rest, a crash): your messages keep the ids they were shown by', async () => {
  const { s, fake, w } = make({}, { sessionIds: ['s-a', 's-b'], fork: false });
  const a = s.send('make a page');
  await idle(w);
  const b = s.send('make it blue');
  await until(() => fake.sent('session/prompt').length === 2);
  await until(() => !s.busy);
  assert.equal(await s.rest(), true);
  // The next message opens the chat again: agy replays it, with no ids for your messages.
  const c = s.send('and bigger');
  await until(() => fake.sent('session/prompt').length === 3);
  await until(() => !s.busy);
  assert.equal(fake.sent('session/load').length, 1);
  assert.deepEqual(await userTexts(s), [['make a page', a.id], ['make it blue', b.id], ['and bigger', c.id]]);
  const r = await s.edit({ messageId: b.id, text: 'make it red' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.replaced, 'make it blue');
  await until(() => fake.sent('session/prompt').length === 4);
  await until(() => !s.busy);
});

test('edit, where agy can copy the chat: it carries on in agy\'s copy of what came before, and those messages stay editable', async () => {
  const { s, fake, w } = make({}, { sessionIds: ['s-one', 's-copy', 's-copy-2'] });
  const a = s.send('make a page');
  await idle(w);
  const b = s.send('make it blue');
  await until(() => fake.sent('session/prompt').length === 2);
  await until(() => !s.busy);
  // The reply to the third message changes a file.
  const page = path.join(work, 'page.html');
  fake.script = (child) => {
    child.toolCall({ toolCallId: 'e1', title: 'write_to_file', kind: 'edit', status: 'in_progress', locations: [{ path: page }], rawInput: { TargetFile: page, CodeContent: '<h1>big</h1>' } });
    child.toolDone('e1');
    child.playText('Bigger.');
  };
  const c = s.send('and bigger');
  await until(() => fake.sent('session/prompt').length === 3);
  await until(() => !s.busy);
  fake.script = null;

  const editId = randomUUID();
  const r = await s.edit({ messageId: c.id, text: 'and smaller', id: editId });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual([r.fresh, r.first, r.replaced], [false, false, 'and bigger']);
  const asked = fake.sent('session/fork')[0].params;
  assert.equal(asked.sessionId, 's-one');
  assert.equal(asked.cwd, work);
  assert.equal(asked._meta.jetbrains.air.fork.messageId, 'step-3', 'after the turn before the edited message');
  assert.ok(asked._meta.antigravity.systemPrompt.append.startsWith(CANOPY_FACTS_NEUTRAL), 'the copy gets the standing note too');
  await until(() => fake.sent('session/prompt').length === 4);
  await until(() => !s.busy);
  const fourth = fake.sent('session/prompt')[3];
  assert.equal(fourth.params.sessionId, 's-copy');
  // No digest: the copy holds the conversation. A note says the old replies are gone, and the file they changed is not.
  assert.match(promptText(fourth), /^<canopy_note>[\s\S]*page\.html[\s\S]*<\/canopy_note>\n\nand smaller$/);
  assert.doesNotMatch(promptText(fourth), /canopy_handoff|make a page/);
  assert.equal(s.sessionId, 's-copy');
  const linked = w.find((e) => e.kind === 'meta' && e.supersedes === 's-one');
  assert.deepEqual([linked.sessionId, linked.previousSessionId, linked.forked], ['s-copy', 's-one', true]);
  assert.equal(w.find('edit').fresh, false);
  assert.equal(fake.sent('session/close')[0].params.sessionId, 's-one');
  assert.deepEqual(await userTexts(s), [['make a page', a.id], ['make it blue', b.id], ['and smaller', editId]]);

  // A kept message, edited in turn: agy's copy of the copy.
  const again = await s.edit({ messageId: b.id, text: 'make it green' });
  assert.equal(again.ok, true, again.message);
  assert.equal(again.fresh, false);
  assert.deepEqual([fake.forks[1].from, fake.forks[1].messageId], ['s-copy', 'step-1']);
  await until(() => fake.sent('session/prompt').length === 5);
  await until(() => !s.busy);
  assert.equal(s.sessionId, 's-copy-2');
  assert.deepEqual((await userTexts(s)).map(([t]) => t), ['make a page', 'make it green']);
  assert.deepEqual(fake.historyOf['s-copy-2'].filter((p) => p.update.sessionUpdate === 'user_message_chunk').map((p) => p.update.content.text.replace(/^<canopy_note>[\s\S]*<\/canopy_note>\n\n/, '')), ['make a page', 'make it green']);
});

test('edit of a reopened chat: its replayed messages keep their ids by place through agy\'s copy', async () => {
  const say = (text, messageId) => ({ sessionId: SAVED, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId } });
  const user = (text) => ({ sessionId: SAVED, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } });
  const historyOf = { [SAVED]: [user('<canopy_instructions>\nfacts\n</canopy_instructions>\n\none'), say('1', 'm1'), user('two'), say('2', 'm2'), user('three'), say('3', 'm3')] };
  const { s, fake, w } = make({ resume: SAVED }, { known: [SAVED], historyOf, sessionIds: ['copy-a', 'copy-b'] });
  await s.warm();
  assert.deepEqual(await userTexts(s), [['one', `${SAVED}#1`], ['two', `${SAVED}#2`], ['three', `${SAVED}#3`]]);
  const r = await s.edit({ messageId: `${SAVED}#3`, text: 'three, again' });
  assert.equal(r.fresh, false, r.message);
  assert.equal(fake.forks[0].messageId, 'm2');
  await until(() => fake.sent('session/prompt').length === 1);
  await idle(w);
  assert.equal(s.sessionId, 'copy-a');
  // The window still shows the kept bubbles under the ids it read them by: they can be edited.
  const r2 = await s.edit({ messageId: `${SAVED}#2`, text: 'two, again' });
  assert.equal(r2.ok, true, r2.message);
  assert.deepEqual([fake.forks[1].from, fake.forks[1].messageId], ['copy-a', 'm1']);
  await until(() => fake.sent('session/prompt').length === 2);
  await until(() => !s.busy);
  assert.deepEqual((await userTexts(s)).map(([t]) => t), ['one', 'two, again']);
});

test('edit falls back to a digest when agy refuses the point, gives its replies no ids, or the message was folded into a reply', async () => {
  // agy refuses the point.
  const refused = make({}, { sessionIds: ['r1', 'r2'], errors: { 'session/fork': { code: -32602, message: 'fork point message "x" is not a message of this agent' } } });
  refused.s.send('one');
  await idle(refused.w);
  const two = refused.s.send('two');
  await until(() => refused.fake.sent('session/prompt').length === 2);
  await until(() => !refused.s.busy);
  const r = await refused.s.edit({ messageId: two.id, text: 'two, again' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.fresh, true);
  assert.equal(refused.fake.sent('session/fork').length, 1);
  await until(() => refused.fake.sent('session/prompt').length === 3);
  assert.match(promptText(refused.fake.sent('session/prompt')[2]), /^<canopy_handoff>[\s\S]*one[\s\S]*<\/canopy_handoff>\n\ntwo, again$/);
  assert.equal(refused.fake.sent('session/prompt')[2].params.sessionId, 'r2');

  // No ids on agy's replies: no copy is asked for.
  const bare = make({}, { messageIds: false });
  bare.s.send('one');
  await idle(bare.w);
  const b2 = bare.s.send('two');
  await until(() => bare.fake.sent('session/prompt').length === 2);
  await until(() => !bare.s.busy);
  assert.equal((await bare.s.edit({ messageId: b2.id, text: 'two, again' })).fresh, true);
  assert.equal(bare.fake.sent('session/fork').length, 0);

  // A message sent while a reply ran is part of that reply's turn in agy: a copy would keep it.
  const steered = make({}, { holdTurns: true });
  steered.s.send('one');
  await until(() => steered.fake.sent('session/prompt').length === 1);
  steered.fake.last.say('Working');
  const late = steered.s.send('also this');
  await until(() => steered.fake.sent('session/prompt').length === 2);
  steered.fake.last.playText('Done');
  await until(() => !steered.s.busy);
  steered.fake.holdTurns = false;
  const r3 = await steered.s.edit({ messageId: late.id, text: 'instead this' });
  assert.equal(r3.ok, true, r3.message);
  assert.equal(r3.fresh, true);
  assert.equal(steered.fake.sent('session/fork').length, 0);
});

test('a moved chat\'s handoff folder goes to agy as additionalDirectories, and files there can be read for agy', async () => {
  const moved = path.join(root, 'handoff-1');
  fs.mkdirSync(moved, { recursive: true });
  fs.writeFileSync(path.join(moved, 'transcript.md'), 'the old chat');
  fs.writeFileSync(path.join(root, 'elsewhere.txt'), 'private');
  const { s, fake, w } = make({ additionalDirectories: [moved, 'relative/dir', moved, work] });
  s.send('hi');
  await idle(w);
  assert.deepEqual(fake.sent('session/new')[0].params.additionalDirectories, [moved]);
  const read = fake.last.readFile(path.join(moved, 'transcript.md'));
  assert.deepEqual((await read.answer).result, { content: 'the old chat' });
  const outside = fake.last.readFile(path.join(root, 'elsewhere.txt'));
  assert.ok((await outside.answer).error, 'outside the chat\'s folders: refused');

  // Reopened, and on an agy that does not take them.
  const again = make({ resume: SAVED, additionalDirectories: [moved] }, { known: [SAVED], historyOf: { [SAVED]: [] } });
  await again.s.warm();
  assert.deepEqual(again.fake.sent('session/load')[0].params.additionalDirectories, [moved]);
  const older = make({ additionalDirectories: [moved] }, { dirs: false });
  older.s.send('hi');
  await idle(older.w);
  assert.equal('additionalDirectories' in older.fake.sent('session/new')[0].params, false);
});

test('with the host\'s usage reader, limits are asked for after every turn and read from its answer; a key stops asking', async () => {
  const usage = { groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.75, reset_time: '2026-12-12T00:00:00Z' }] }] };
  const asked = [];
  const { s, fake, w } = make({ account: 'agy-default', usage: async (account) => { asked.push(account); return { ok: true, usage, plan: 'pro', at: Date.now() }; } });
  s.send('one');
  await idle(w);
  const mark = w.mark();
  s.send('two');
  await idle(w, mark);
  await until(() => asked.length >= 2, 2000, 'asked after each turn');
  assert.ok(asked.every((a) => a === 'agy-default'));
  assert.deepEqual(s.limits().map((l) => [l.id, l.usedPercent]), [['gemini_5h', 25]]);
  assert.equal(fake.execs.filter((e) => e.args[0] === 'usage').length, 0, 'the reader decides: no agy usage of the chat\'s own');

  const keyAsked = [];
  const key = make({ usage: async (a) => { keyAsked.push(a); return { ok: false, code: 'unsupported' }; } });
  key.s.send('one');
  await idle(key.w);
  const m2 = key.w.mark();
  key.s.send('two');
  await idle(key.w, m2);
  await sleep(20);
  assert.equal(keyAsked.length, 1, 'an account with no limits is not asked again');

  // A Google Cloud project, billed pay as you go: `agy usage` says there is no quota summary. Not an error: the chat
  // backs off the way a key's does, and nothing is shown as unreadable.
  const cloudAsked = [];
  const cloud = make({ usage: async (a) => { cloudAsked.push(a); return { ok: false, code: 'no-limits' }; } });
  cloud.s.send('one');
  await idle(cloud.w);
  const m3 = cloud.w.mark();
  cloud.s.send('two');
  await idle(cloud.w, m3);
  await sleep(20);
  assert.equal(cloudAsked.length, 1, 'no limits to read: not asked every turn');
  assert.deepEqual(cloud.s.limits(), []);
  assert.deepEqual(await cloud.s.rateLimits(), { ok: false, code: 'no-limits' });
  assert.equal(cloud.logs.filter((l) => l.level === 'warn' || l.level === 'error').length, 0, 'and nothing is logged as a problem');
});

// ---- the rest of the surface ----

test('rateLimits from `agy usage --json`, and the limits ride on contextUsage', async () => {
  const usage = { status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.6, reset_time: '2026-12-12T00:00:00Z' }] }] } } };
  const seen = [];
  const { s, w } = make({ onRateLimits: (u) => seen.push(u) }, { cli: { ...signedIn, 'usage --json': { exit: 0, stdout: JSON.stringify(usage), stderr: '' } } });
  s.send('hi');
  await idle(w);
  const r = await s.rateLimits();
  assert.equal(r.ok, true);
  assert.deepEqual(r.limits, [{ id: 'gemini_5h', name: 'Gemini 5-hour limit', usedPercent: 40, resetsAt: Date.parse('2026-12-12T00:00:00Z') }]);
  assert.ok(seen.length >= 1);
  const ctx = await s.contextUsage();
  assert.equal(ctx.maxTokens, 1048576);
  assert.equal(ctx.limits[0].id, 'gemini_5h');
});

test('what an Antigravity chat cannot do answers as a Codex chat does', async () => {
  const { s } = make();
  assert.deepEqual(await s.background(), { ok: false, code: 'unsupported', message: 'Not available in this chat yet.' });
  assert.equal((await s.mcp()).code, 'unsupported');
  assert.equal((await s.reload()).code, 'unsupported');
  assert.equal((await s.branch()).code, 'unsupported');
  assert.deepEqual(await s.rewindFiles(), { canRewind: false, error: 'Not available in this chat yet.' });
  assert.equal(await s.generateTitle(), null);
  assert.equal(await s.rename('x'), false);
  assert.deepEqual(await s.mcpStatus(), []);
  assert.equal(await s.agentSteps('x'), null);
  assert.equal((await s.stopTask('x')).ok, false);
  assert.equal((await s.history()).code, 'not-running');
  const snap = s.snapshot();
  assert.equal(snap.engine, 'antigravity');
  assert.equal(snap.mode, 'default');
});

test('the live cap lets the longest-idle chat\'s process go, and its next send opens it again', async () => {
  const cap = createLiveCap({ max: 1 });
  const one = make({ liveCap: cap });
  const two = make({ liveCap: cap });
  one.s.send('a');
  await idle(one.w);
  two.s.send('b');
  await idle(two.w);
  const rested = await one.w.waitFor((e) => e.kind === 'stopped' && e.reason === 'idle', { ms: 2000 });
  assert.equal(rested.willRestart, false);
  await until(() => one.fake.alive().length === 0);
  assert.equal(two.fake.alive().length, 1);
  one.s.send('again');
  await until(() => one.fake.sent('session/prompt').length === 2);
  assert.equal(one.fake.sent('session/load').length, 1);
  await until(() => two.fake.alive().length === 0);
});

test('the live cap never counts out a chat it cannot stop: one opening or editing keeps its process and its place', () => {
  const cap = createLiveCap({ max: 1 });
  const chat = (o = {}) => ({ rested: 0, fire() {}, rest() { this.rested += 1; return Promise.resolve(true); }, ...o });
  const a = chat({ editing: true });
  const b = chat({ opening: true });
  cap.touch(a);
  cap.touch(b);
  cap.touch(chat());
  assert.deepEqual([a.rested, b.rested, cap.size()], [0, 0, 3], 'still counted, so the next chat sees the cap is over');
  a.editing = false; b.opening = false;
  cap.touch(chat());
  assert.deepEqual([a.rested, b.rested, cap.size()], [1, 1, 1]);
});

test('dispose ends the process and says nothing more', async () => {
  const { s, fake, w } = make({}, { holdTurns: true });
  s.send('go');
  await until(() => fake.sent('session/prompt').length === 1);
  const n = w.events.length;
  await s.dispose({ graceMs: 50 });
  assert.equal(fake.alive().length, 0);
  assert.equal(fake.sent('session/cancel').length, 1, 'the running turn is cancelled first');
  assert.equal(w.events.length, n);
  assert.equal(s.send('x').ok, false);
});

test('Antigravity sees relevant rules saved by another engine on demand, without changing the user message', async () => {
  const memory = new MemoryStore({ dir: path.join(root, 'memory') });
  memory.save({ scope: 'project', project: work, text: 'Always use vitest for unit tests.', title: 'Unit tests', engine: 'codex', source: 'user-said' });
  const { s, w, fake } = make({ memory });
  s.send('Check the unit tests.');
  await idle(w);
  const prefix = fake.sent('session/new')[0].params._meta.antigravity.systemPrompt.append;
  assert.match(prefix, /Canopy memory/);
  assert.doesNotMatch(prefix, /vitest/);
  assert.match(promptText(fake.sent('session/prompt')[0]), /<canopy_note>.*Always use vitest.*<\/canopy_note>\s+Check the unit tests\.$/s);
  assert.deepEqual(s.turnMemory.heard, ['Check the unit tests.']);
});
