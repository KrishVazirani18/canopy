// When Canopy may restart (src/restart-gate.mjs): one decision, from ChatHost's own state, for the menu, the Update
// ready card, Settings and a required update. Nothing is cut off (a turn, an answer you owe, a helper, a queued
// follow-up), nothing is answered for you, and each answer to the menu's question does exactly what it says.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock, test } from 'node:test';
import { ChatHost } from '../../../chats.mjs';
import { RestartGate, pendingWork } from '../../../restart-gate.mjs';

class Stub extends EventEmitter {
  constructor(opts) { super(); this.cwd = opts.cwd; this.sessionId = null; this.busy = false; this.closed = false; this.pending = new Map(); this.lifecycle = 'ready'; this.sentTo = []; }
  reportedBusy() { return this.busy; }
  send(text, images) { this.sentTo.push({ text, images }); this.busy = true; this.emit('event', { kind: 'busy', busy: true }); return { ok: true }; }
  start() { this.busy = true; this.emit('event', { kind: 'busy', busy: true }); }
  finish() { this.busy = false; this.emit('event', { kind: 'turn-end' }); this.emit('event', { kind: 'busy', busy: false }); }
  ask(id) { this.pending.set(id, { ev: { kind: 'permission', id, tool: 'Bash', input: { command: 'echo hi' } } }); this.emit('event', { kind: 'permission', id, tool: 'Bash', input: { command: 'echo hi' } }); }
  answer(id) { this.pending.delete(id); this.emit('event', { kind: 'permission-resolved', id }); }
  async dispose() {}
  close() { this.closed = true; }
}

/** Two open chats (a on screen, b in the background) and a gate over them; relaunches and questions are recorded. */
async function world(t) {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const sessions = [];
  const h = new ChatHost({ create: (o) => { const s = new Stub(o); sessions.push(s); return s; }, send: () => {}, maxIdle: 8 });
  const b = await h.open('/p/b', null);
  const a = await h.open('/p/a', null);
  const relaunched = [], asked = [];
  let answer = null;
  const gate = new RestartGate({
    pending: () => pendingWork(h, h.current), relaunch: () => relaunched.push(Date.now()),
    ask: (kind) => new Promise((resolve) => { asked.push(kind); answer = resolve; }),
  });
  // The host's hooks, as main wires them: every event and status change looks again.
  h.onEvent = () => gate.soon();
  h.onStatus = () => gate.soon();
  const later = (ms) => mock.timers.tick(ms);
  return { h, a, b, sA: sessions[1], sB: sessions[0], gate, relaunched, asked, answer: (c) => answer(c), later };
}
const settle = () => new Promise((r) => setImmediate(r));

test('pending work counts working turns, approvals in any chat, helpers and queued follow-ups', async (t) => {
  const { h, a, b, sA, sB } = await world(t);
  assert.equal(pendingWork(h, h.current).count, 0);
  sA.start();
  sB.ask(1); // a background chat waits for an approval
  let p = pendingWork(h, h.current);
  assert.deepEqual([p.working, p.waiting, p.count], [1, 1, 2]);
  assert.equal(p.chats.find((c) => c.sid === b.sid).state, 'waiting');
  h.queueAdd(a.sid, 'then this', []);
  assert.equal(pendingWork(h, h.current).queued, 1);
  sB.answer(1); sB.busy = false; sB.emit('event', { kind: 'busy', busy: false });
  sA.emit('event', { kind: 'tasks', tasks: [{ taskId: 'x', status: 'running' }] });
  p = pendingWork(h, h.current);
  assert.deepEqual([p.waiting, p.helpers], [0, 1]);
  // An approval still pending on the session counts even before its chat's status says so.
  sB.pending.set(9, { ev: { kind: 'permission', id: 9 } });
  assert.equal(pendingWork(h, h.current).waiting, 1);
});

for (const delay of [16, 200]) {
  test(`Restart when done never goes with a follow-up still queued (asked ${delay} ms after the turn ends)`, async (t) => {
    const { h, a, sA, gate, relaunched, later } = await world(t);
    sA.start();
    h.queueAdd(a.sid, 'follow-up', []);
    sA.finish();
    later(delay);
    gate.request(); // the Update ready card's Restart, pressed as the window saw the chat go idle
    later(1000); await settle();
    assert.deepEqual(relaunched, [], 'not while the follow-up waits or its reply runs');
    assert.deepEqual(sA.sentTo.map((m) => m.text), ['follow-up'], 'the follow-up went out first');
    sA.finish();
    later(1000); await settle();
    assert.equal(relaunched.length, 1, 'then exactly one restart');
    assert.equal(h.queueOf(a.sid).queue.length, 0);
  });
}

test('menu restart: nothing happens before the answer, Cancel does nothing ever', async (t) => {
  const { sA, gate, relaunched, asked, answer, later } = await world(t);
  sA.start();
  const asking = gate.fromMenu();
  assert.deepEqual(asked, ['restart']);
  sA.finish(); // the chat finishes while the question is still open
  later(1000); await settle();
  assert.deepEqual(relaunched, [], 'the question is open: the answer decides');
  answer('cancel'); await asking;
  sA.start(); sA.finish(); later(1000); await settle();
  assert.deepEqual(relaunched, []);
  assert.equal(gate.armed, false);
});

test('menu restart: Restart now goes at once, once', async (t) => {
  const { sA, gate, relaunched, answer, later } = await world(t);
  sA.start();
  const asking = gate.fromMenu();
  answer('now'); await asking;
  assert.equal(relaunched.length, 1);
  sA.finish(); later(1000); await settle();
  assert.equal(relaunched.length, 1);
});

test('menu restart: Restart when done waits for helpers that outlive the turn, and goes when the last one ends', async (t) => {
  const { sA, gate, relaunched, answer, later } = await world(t);
  sA.start();
  const asking = gate.fromMenu();
  answer('wait'); await asking;
  sA.emit('event', { kind: 'tasks', tasks: [{ taskId: 'h', status: 'running' }] });
  sA.finish(); later(1000); await settle();
  assert.deepEqual(relaunched, [], 'a helper is still running');
  sA.emit('event', { kind: 'tasks', tasks: [{ taskId: 'h', status: 'completed' }] });
  later(1000); await settle();
  assert.equal(relaunched.length, 1, 'the helper ending is the transition that restarts');
});

test('menu restart with a chat finished while the question was open: Restart when done goes right away', async (t) => {
  const { sA, gate, relaunched, answer, later } = await world(t);
  sA.start();
  const asking = gate.fromMenu();
  sA.finish(); later(1000);
  answer('wait'); await asking;
  assert.equal(relaunched.length, 1);
});

test('a required update waits for an approval in the foreground or background, and never answers it', async (t) => {
  for (const which of ['sA', 'sB']) {
    const w = await world(t);
    const s = w[which];
    s.start(); s.ask(7);
    w.gate.arm('required');
    w.later(5000); await settle();
    assert.deepEqual(w.relaunched, [], `${which}: waiting for the answer`);
    assert.equal(s.pending.size, 1, 'nothing answered it');
    s.answer(7); // the person answers (or declines) it
    w.later(1000); await settle();
    assert.deepEqual(w.relaunched, [], 'its turn is still going');
    s.finish();
    w.later(1000); await settle();
    assert.equal(w.relaunched.length, 1);
    mock.timers.reset();
  }
});

test('"Not now" on a required update stands it down; nothing else armed means no restart', async (t) => {
  const { sA, gate, relaunched, later } = await world(t);
  sA.start();
  gate.arm('required');
  gate.disarm('required');
  sA.finish(); later(1000); await settle();
  assert.deepEqual(relaunched, []);
});
