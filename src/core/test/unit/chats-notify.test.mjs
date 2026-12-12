// ChatHost notifications and the completion-sound signal: a chat that needs you notifies whenever Canopy isn't the app
// in front; a chat that is done only while Canopy is hidden or minimized. The sound plays for normal finishes only.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { ChatHost } from '../../../chats.mjs';

class Stub extends EventEmitter {
  constructor(opts) { super(); this.cwd = opts.cwd; this.sessionId = opts.resume ?? null; this.busy = false; this.pending = new Map(); this.lifecycle = 'ready'; }
  async dispose() {}
  close() {}
}
async function host(focused, onScreen = focused) {
  const sent = [], notes = [], sessions = [];
  const state = { focused, onScreen };
  const h = new ChatHost({
    create: (o) => { const s = new Stub(o); sessions.push(s); return s; },
    send: (channel, payload) => sent.push([channel, payload]), notify: (n) => notes.push(n), isFocused: () => state.focused, isOnScreen: () => state.onScreen, maxIdle: 8,
  });
  await h.open('/p/a', null); // active chat
  await h.open('/p/b', null); // the first one is now in the background
  sessions.forEach((s, i) => s.emit('event', { kind: 'init', sessionId: `S${i}` }));
  return { h, sessions, sent, notes, state, done: () => sent.filter(([c]) => c === 'chats:done') };
}

test('the sidebar gets the last send time before the chat replies', async () => {
  const { h, sent } = await host(true);
  const { sid, session } = await h.open('/p/a', 'S0');
  const row = () => h.statusList().find((c) => c.sid === sid);
  h.noteSentTo(sid, 'A refused send', false);
  assert.equal(row().lastSentAt, undefined);

  h.noteSent('Continue the chat');
  const at = row().lastSentAt;
  assert.ok(Number.isFinite(at));
  assert.equal(sent.filter(([channel]) => channel === 'chats:status').at(-1)[1].find((c) => c.sid === sid).lastSentAt, at);
  session.emit('event', { kind: 'turn-end', text: 'Done.' });
  assert.equal(row().lastSentAt, at);
});

test('an agent finishing in the background cannot replace the chat preview', async () => {
  const { h, sessions } = await host(true);
  sessions[0].emit('event', { kind: 'turn-end', text: 'The report is ready.' });
  sessions[0].emit('event', { kind: 'assistant-text', parent: 'agent-call', text: 'Internal check complete.' });
  assert.equal(h.home().find((chat) => chat.sessionId === 'S0').last, 'The report is ready.');
});

test('Home reports rejected stops and still attempts the other selected tasks once', async () => {
  const { h, sessions } = await host(true);
  const sid = h.home().find((c) => c.sessionId === 'S0').sid;
  const tried = [];
  sessions[0].stopTask = async (id) => {
    tried.push(id);
    if (id === 'failed') return { ok: false, message: 'Engine timed out.' };
    if (id === 'gone') throw new Error('Connection lost.');
    return { ok: true };
  };
  const result = await h.stopTasks(sid, ['failed', 'gone', 'ok', 'failed']);
  assert.deepEqual(tried, ['failed', 'gone', 'ok']);
  assert.equal(result.ok, false);
  assert.match(result.message, /2 of 3/);
  assert.match(result.message, /Engine timed out/);
  assert.deepEqual(await h.stopTasks(sid, ['ok']), { ok: true });
  assert.equal((await h.stopTasks('missing', ['ok'])).ok, false);
  assert.equal((await h.stop('missing')).ok, false);
  sessions[0].interrupt = async () => ({ ok: false, message: 'Engine busy.' });
  assert.equal((await h.stop(sid)).message, 'Engine busy.');
});

test('overlapping approvals stay in Needs You until both are answered, in either order', async () => {
  for (const first of [1, 2]) {
    const { h, sessions, sent } = await host(true);
    const s = sessions[0];
    s.busy = true;
    const row = () => h.home().find((c) => c.sessionId === 'S0');
    for (const id of [1, 2]) {
      const ev = { kind: 'permission', id, title: 'Request ' + id };
      s.pending.set(id, { ev });
      s.emit('event', ev);
    }
    sent.length = 0;
    s.pending.delete(first);
    s.emit('event', { kind: 'permission-resolved', id: first });
    const remaining = 3 - first;
    assert.deepEqual([row().state, row().ask?.id], ['needs-you', remaining]);
    assert.equal(sent.filter(([c]) => c === 'chats:status').at(-1)?.[1].find((c) => c.sessionId === 'S0').state, 'needs-you');
    s.pending.delete(remaining);
    s.emit('event', { kind: 'permission-resolved', id: remaining });
    assert.deepEqual([row().state, row().ask], ['working', null]);
  }
});

test('focused window: no notifications for any chat, turn-end or needs-you', async () => {
  const { sessions, notes } = await host(true);
  sessions[0].emit('event', { kind: 'permission', title: 'Run ls' }); // a chat in the background
  sessions[0].emit('event', { kind: 'turn-end', text: 'done' });
  sessions[1].emit('event', { kind: 'turn-end', text: 'done' }); // the one on screen
  assert.equal(notes.length, 0);
});

test('a reply ending with four agents still running finishes the chat only when the last one stops', async () => {
  const { h, sessions, notes, done } = await host(false);
  const emit = (ev) => sessions[0].emit('event', ev);
  const row = () => h.home().find(s => s.sessionId === 'S0');
  const tasks = Array.from({ length: 4 }, (_, i) => ({ taskId: String(i), status: i ? 'running' : 'pending' }));
  emit({ kind: 'busy', busy: true });
  emit({ kind: 'tasks', tasks });
  emit({ kind: 'turn-end', text: 'The agents are checking.' });
  emit({ kind: 'busy', busy: false });
  assert.equal(row().state, 'working');
  assert.equal(row().replying, false);
  assert.equal(row().doneAt, null);
  assert.equal(row().unread, false);
  assert.equal(h.statusList().find(s => s.sessionId === 'S0').state, 'working');
  assert.equal(h.liveCounts().chats_working, 1);
  emit({ kind: 'tasks', tasks: tasks.slice(0, 1) });
  assert.equal(notes.length, 0);
  assert.equal(done().length, 0);
  emit({ kind: 'tasks', tasks: [] });
  emit({ kind: 'tasks', tasks: [] });
  assert.equal(row().state, 'done');
  assert.ok(row().doneAt);
  assert.equal(row().unread, true);
  assert.equal(notes.length, 1);
  assert.equal(done().length, 1);
});

test('engine failures and synthetic endings never announce a successful finish', async () => {
  const { sessions, notes, done } = await host(false);
  sessions[0].emit('event', { kind: 'turn-end', isError: true, text: 'The engine failed.' });
  assert.equal(notes.length, 1);
  assert.match(notes[0].title, /couldn’t finish/);
  assert.equal(notes[0].body, 'The engine failed.');
  sessions[0].emit('event', { kind: 'turn-end', synthetic: true });
  assert.equal(notes.length, 1);
  assert.equal(done().length, 0);
});

test('a deferred finish reflects what happened to its own background tasks', async () => {
  for (const status of ['failed', 'stopped', 'completed']) {
    const { h, sessions, notes, done } = await host(false);
    const emit = ev => sessions[0].emit('event', ev);
    const old = { taskId: 'previous', status: 'failed' };
    const a = { taskId: 'a', status: 'running' }, b = { taskId: 'b', status: 'running' };
    emit({ kind: 'tasks', tasks: [old, a, b] });
    emit({ kind: 'turn-end', text: 'The checks are running.' });
    emit({ kind: 'tasks', tasks: [old, { ...a, status }, b] });
    assert.equal(notes.length, 0);
    emit({ kind: 'tasks', tasks: [old, { ...a, status }, { ...b, status: 'completed' }] });
    assert.equal(done().length, status === 'completed' ? 1 : 0);
    assert.equal(notes.some(n => n.title.endsWith('is done')), status === 'completed');
    assert.equal(h.statusList()[0].failed, status === 'failed');
    assert.equal(h.home()[0].stopped, status === 'stopped');
    assert.equal(h.home()[0].failed, status === 'failed' ? 'A background task failed.' : null);
    assert.deepEqual(h.statusList()[0].backgroundFinish, {
      status: { failed: 'Failed', stopped: 'Stopped', completed: 'Done' }[status], at: h.home()[0].doneAt,
    });
    emit({ kind: 'busy', busy: true });
    assert.equal(h.statusList()[0].backgroundFinish, undefined);
  }
});

test('a background task can recover before the last task finishes', async () => {
  const { sessions, notes, done } = await host(false);
  const emit = (ev) => sessions[0].emit('event', ev);
  const tasks = (first, second) => emit({ kind: 'tasks', tasks: [
    { taskId: 'a', status: first }, { taskId: 'b', status: second },
  ] });
  tasks('running', 'running');
  emit({ kind: 'turn-end' });
  tasks('failed', 'running');
  tasks('running', 'running');
  tasks('completed', 'completed');
  assert.equal(done().length, 1);
  assert.match(notes[0].title, /is done$/);
});

test('a resumed reply or a pending question supersedes a deferred finish', async () => {
  const { h, sessions, notes, done } = await host(false);
  const emit = ev => sessions[0].emit('event', ev);
  const running = () => emit({ kind: 'tasks', tasks: [{ taskId: 'cmd', status: 'running', taskType: 'local_bash' }] });
  const status = () => h.statusList().find(s => s.sessionId === 'S0').state;
  running();
  emit({ kind: 'turn-end' });
  emit({ kind: 'busy', busy: true });
  emit({ kind: 'tasks', tasks: [] });
  assert.equal(status(), 'working');
  assert.equal(done().length, 0);
  running();
  emit({ kind: 'turn-end' });
  emit({ kind: 'permission', id: 1, title: 'Run command?' });
  emit({ kind: 'tasks', tasks: [] });
  assert.equal(status(), 'needs-you');
  assert.equal(done().length, 0);
  assert.equal(notes.filter(n => n.title.endsWith('is done')).length, 0);
});

test('the last task can hand back to the engine before its busy event reaches the host', async () => {
  const { h, sessions, done } = await host(false);
  const s = sessions[0];
  const emit = ev => s.emit('event', ev);
  emit({ kind: 'tasks', tasks: [{ taskId: 'review', status: 'running' }] });
  emit({ kind: 'turn-end' });
  s.reportedBusy = () => true;
  emit({ kind: 'tasks', tasks: [] });
  assert.equal(h.home()[0].state, 'working');
  assert.equal(done().length, 0);
  emit({ kind: 'busy', busy: true });
  emit({ kind: 'turn-end', text: 'Review complete' });
  emit({ kind: 'busy', busy: false });
  assert.equal(h.home()[0].state, 'done');
  assert.equal(done().length, 1);
});

test('window open behind another app: a chat that needs you notifies, a finished one does not', async () => {
  const { sessions, notes } = await host(false, true);
  sessions[0].emit('event', { kind: 'permission', title: 'Run ls' });
  sessions[0].emit('event', { kind: 'permission-resolved', id: undefined });
  sessions[0].emit('event', { kind: 'turn-end', text: 'done' });
  sessions[1].emit('event', { kind: 'turn-end', text: 'done' });
  assert.deepEqual(notes.map((n) => n.title.replace(/^.*? (is done|needs you)$/, '$1')), ['needs you']);
  assert.match(notes[0].body, /Run ls/);
});

test('question notifications show the question, including when the engine supplies a tool title', async () => {
  const { sessions, notes } = await host(false);
  sessions[0].emit('event', { kind: 'permission', toolName: 'AskUserQuestion', title: 'AskUserQuestion',
    input: { questions: [{ question: 'Which project should I open?' }] } });
  sessions[1].emit('event', { kind: 'permission', type: 'question', input: { questions: [] } });
  assert.deepEqual(notes.map((n) => n.body), ['Which project should I open?', 'Claude has a question for you.']);
});

test('window hidden or minimized: notifications (turn-end and needs-you)', async () => {
  const { sessions, notes } = await host(false);
  sessions[1].emit('event', { kind: 'permission', title: 'Run ls' });
  sessions[1].emit('event', { kind: 'permission-resolved', id: undefined });
  sessions[0].emit('event', { kind: 'turn-end', text: 'all set' });
  assert.deepEqual(notes.map((n) => n.title.replace(/^.*? (is done|needs you)$/, '$1')), ['needs you', 'is done']);
});

test('clicking a notification opens its chat and is counted as a use, by name only; a counter that fails changes nothing', async () => {
  const used = [];
  const sent = [], notes = [], sessions = [];
  const make = (onUsed) => new ChatHost({
    create: (o) => { const s = new Stub(o); sessions.push(s); return s; },
    send: (channel, payload) => sent.push([channel, payload]), notify: (n) => notes.push(n), isFocused: () => false, isOnScreen: () => false, onUsed, maxIdle: 8,
  });
  const h = make((name, ...more) => used.push([name, ...more]));
  await h.open('/p/a', null);
  sessions[0].emit('event', { kind: 'init', sessionId: 'S0' });
  sessions[0].emit('event', { kind: 'turn-end', text: 'all set' });
  sessions[0].emit('event', { kind: 'permission', title: 'Run ls' });
  assert.equal(notes.length, 2);
  assert.deepEqual(used, [], 'showing one is not a click');
  notes[0].onClick();
  notes[1].onClick();
  assert.deepEqual(used, [['notification_clicked'], ['notification_clicked']], 'the name and nothing about the chat');
  assert.deepEqual(sent.filter(([c]) => c === 'chats:focus'), [['chats:focus', { sessionId: 'S0', cwd: '/p/a' }], ['chats:focus', { sessionId: 'S0', cwd: '/p/a' }]]);

  // No counter, or one that throws: the click still opens the chat.
  for (const onUsed of [undefined, () => { throw new Error('counting failed'); }]) {
    sent.length = 0; notes.length = 0; sessions.length = 0;
    const plain = make(onUsed);
    await plain.open('/p/b', null);
    sessions[0].emit('event', { kind: 'init', sessionId: 'S1' });
    sessions[0].emit('event', { kind: 'turn-end', text: 'done' });
    notes[0].onClick();
    assert.deepEqual(sent.filter(([c]) => c === 'chats:focus'), [['chats:focus', { sessionId: 'S1', cwd: '/p/b' }]]);
  }
});

test('completion sound: a chat you are not looking at, or any chat while Canopy is not in front; never interrupted, errored or synthetic', async () => {
  // Window in the background: every normal finish plays.
  const away = await host(false);
  away.sessions[0].emit('event', { kind: 'turn-end', text: 'ok', sid: 'a' });
  away.sessions[1].emit('event', { kind: 'turn-end', text: 'ok', sid: 'b' });
  assert.equal(away.done().length, 2);
  away.sessions[0].emit('event', { kind: 'turn-end', interrupted: true });
  away.sessions[0].emit('event', { kind: 'turn-end', isError: true });
  away.sessions[0].emit('event', { kind: 'turn-end', synthetic: true });
  assert.equal(away.done().length, 2);

  // Window in front: only the chat that is off screen plays; the one on screen (sessions[1]) does not.
  const front = await host(true);
  front.sessions[1].emit('event', { kind: 'turn-end', text: 'ok', sid: 'b' });
  assert.equal(front.done().length, 0);
  front.sessions[0].emit('event', { kind: 'turn-end', text: 'ok', sid: 'a' });
  assert.equal(front.done().length, 1);
  front.sessions[0].emit('event', { kind: 'turn-end', interrupted: true });
  assert.equal(front.done().length, 1);
});

test('completion sound: a chat shown in a pane counts as on screen while Canopy is in front', async () => {
  const { h, sessions, state, done } = await host(true);
  const sid = h.manager.list().find((e) => e.cwd === '/p/a').sid;
  h.shown.add(sid);
  sessions[0].emit('event', { kind: 'turn-end', text: 'ok' });
  assert.equal(done().length, 0);
  state.focused = false; // you switched away: now it plays
  sessions[0].emit('event', { kind: 'turn-end', text: 'ok' });
  assert.equal(done().length, 1);
});

test('a waiting approval says what it is about: one file by its name, a change to several files by their number', async () => {
  const { h, sessions } = await host(true);
  const line = (i) => h.statusList().find((s) => s.sessionId === `S${i}`).line;
  sessions[0].emit('event', { kind: 'permission', id: 1, toolName: 'Edit', input: { file_path: '/p/a/one.ts' } });
  assert.equal(line(0), 'Wants your OK: /p/a/one.ts');
  // An OpenAI change to several files is one approval for all of them.
  sessions[1].emit('event', {
    kind: 'permission', id: 2, toolName: 'Edit', title: 'Change 3 files?', input: { file_path: '/p/b/a.ts', files: ['/p/b/a.ts', '/p/b/b.ts', '/p/b/.env'] },
    changes: [{ id: 'fc', name: 'Edit', input: {} }, { id: 'fc#1', name: 'Write', input: {} }, { id: 'fc#2', name: 'Edit', input: { deleted: true } }], changeCount: 3,
  });
  assert.equal(line(1), 'Wants your OK: changes to 3 files');
  assert.equal(h.home().find((s) => s.sessionId === 'S1').ask.title, 'Change 3 files?');
});

test('a chat waiting on an answer to its question says so, so the sidebar marks it with a "?"; an OK it waits on does not', async () => {
  const { h, sessions } = await host(true);
  const row = (i) => h.statusList().find((s) => s.sessionId === `S${i}`);
  sessions[0].emit('event', { kind: 'permission', id: 1, toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which picture?', options: [] }] } });
  assert.equal(row(0).line, 'Asked you: Which picture?');
  assert.equal(row(0).asking, true);
  sessions[1].emit('event', { kind: 'permission', id: 2, toolName: 'Bash', input: { command: 'npm install' } });
  assert.equal(row(1).asking, false);
});

test('liveCounts (telemetry\'s live heartbeat): chats open, working, waiting, and what runs in the background by kind', async () => {
  const { h, sessions } = await host(true);
  assert.deepEqual(h.liveCounts(), { chats_open: 2, chats_working: 0, chats_waiting: 0, agents: 0, workflows: 0, commands: 0 });
  sessions[0].emit('event', { kind: 'permission', title: 'Run ls' }); // waits on you
  sessions[1].emit('event', { kind: 'tasks', tasks: [
    { taskId: 'a', status: 'running', taskType: 'local_agent', description: 'x' },
    { taskId: 'b', status: 'pending', taskType: 'local_workflow', workflow: 'w' },
    { taskId: 'c', status: 'running', taskType: 'local_bash', description: 'y' },
    { taskId: 'd', status: 'completed', taskType: 'local_agent', description: 'z' },
  ] });
  const c = h.liveCounts();
  assert.equal(c.chats_waiting, 1);
  assert.deepEqual([c.agents, c.workflows, c.commands], [1, 1, 1]);
});
