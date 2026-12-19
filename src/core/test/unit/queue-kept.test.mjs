// A message accepted into a chat's queue is never lost (B04): a chat with one waiting is never let go of, and every
// accepted message is kept on disk (src/kept-queue.mjs) until it has surely gone out, so a quit, a restart or a
// closed chat brings it back once, as words in the chat's message box: exactly one delivery or one draft.
// Stop means stop (L01): the queue behind a stopped reply does not go out, it comes back to the message box.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { ChatHost } from '../../../chats.mjs';
import { createKeptQueue } from '../../../kept-queue.mjs';

class Stub extends EventEmitter {
  constructor(opts) { super(); this.cwd = opts.cwd; this.sessionId = opts.resume ?? null; this.busy = false; this.closed = false; this.pending = new Map(); this.sentTo = []; this.stops = 0; }
  reportedBusy() { return this.busy; }
  send(text, images, opts) { this.sentTo.push({ text, images, id: opts?.id }); this.busy = true; this.emit('event', { kind: 'busy', busy: true }); return { ok: true, id: opts?.id }; }
  start(sessionId) { this.sessionId = sessionId; this.emit('event', { kind: 'init', sessionId }); }
  work() { this.busy = true; this.emit('event', { kind: 'busy', busy: true }); }
  finish(extra = {}) { this.busy = false; this.emit('event', { kind: 'turn-end', ...extra }); this.emit('event', { kind: 'busy', busy: false }); }
  async interrupt() { this.stops++; this.finish({ interrupted: true }); return { ok: true }; }
  async dispose() { this.closed = true; }
  close() { this.closed = true; }
}
const IMAGE = { mediaType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRkUAAAAASUVORK5CYII=' };

function setup(t, { maxIdle = 8 } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'canopy-kept-'));
  t.after(() => { mock.timers.reset(); rmSync(dir, { recursive: true, force: true }); });
  mock.timers.enable({ apis: ['setTimeout'] });
  const make = () => {
    const sessions = [];
    const sent = [];
    const h = new ChatHost({ create: (o) => { const s = new Stub(o); sessions.push(s); return s; }, send: (c, p) => sent.push([c, p]), kept: createKeptQueue(dir), maxIdle });
    return { h, sessions, sent };
  };
  return { dir, make };
}
const tick = () => mock.timers.tick(120);

test('a follow-up accepted behind a turn survives a quit before it went out, and comes back once as a draft', async (t) => {
  const { make } = setup(t);
  const one = make();
  const { sid, session } = await one.h.open('/p', null);
  session.start('S1'); session.work();
  assert.equal(one.h.queueAdd(sid, 'follow-up', [IMAGE]).ok, true);
  assert.equal(one.h.hasPendingWork(sid), true, 'restart and eviction checks can see it');
  assert.deepEqual(one.h.pendingWork(), { messages: 1, chats: 1 });
  // The turn ends and Canopy quits within the queue's short wait: nothing was handed to the engine.
  session.finish();
  await one.h.closeAll();
  assert.equal(session.sentTo.length, 0);

  const two = make();
  const r = await two.h.open('/p', 'S1');
  assert.deepEqual(two.h.takeKept(r.sid, 'S1', []), [{ text: 'follow-up', images: [IMAGE] }]);
  assert.deepEqual(two.h.takeKept(r.sid, 'S1', []), [], 'handed back once');
  tick();
  assert.equal(two.sessions[0].sentTo.length, 0, 'never sent on its own after the restart');
});

test('one handed to the engine whose turn never ended: dropped if the conversation has it, a draft if it does not', async (t) => {
  const { make } = setup(t);
  for (const [history, back] of [[(key) => [{ kind: 'user-text', text: 'go on', uuid: key }], []], [() => [], [{ text: 'go on', images: [] }]]]) {
    const one = make();
    const { sid, session } = await one.h.open('/p', 'S2');
    session.work();
    one.h.queueAdd(sid, 'go on', []);
    session.finish(); tick();
    assert.equal(session.sentTo.length, 1, 'handed over');
    const key = session.sentTo[0].id;
    assert.match(key, /^[0-9a-f-]{36}$/, 'sent under the id it is kept by');
    await one.h.closeAll(); // quit mid-turn: did it arrive?
    const two = make();
    const r = await two.h.open('/p', 'S2');
    assert.deepEqual(two.h.takeKept(r.sid, 'S2', history(key)), back);
    await two.h.closeAll();
  }
});

test('nothing is kept once its turn has ended, or once it was taken back out of the queue', async (t) => {
  const { dir, make } = setup(t);
  const one = make();
  const { sid, session } = await one.h.open('/p', 'S3');
  session.work();
  one.h.queueAdd(sid, 'first', []);
  const second = one.h.queueAdd(sid, 'second', []).queue[1];
  one.h.queueRemove(sid, second.id);
  session.finish(); tick();
  session.finish(); // the queued message's turn ends: it is in the conversation
  assert.deepEqual(readdirSync(dir), [], 'nothing left on disk');
  const r = await one.h.open('/p', 'S3');
  assert.deepEqual(one.h.takeKept(r.sid, 'S3', []), []);
});

test('a chat that had no id yet when its message was queued keeps it from the moment it gets one; order follows a move', async (t) => {
  const { make } = setup(t);
  const one = make();
  const { sid, session } = await one.h.open('/p', null);
  session.work();
  one.h.queueAdd(sid, 'a', []);
  const b = one.h.queueAdd(sid, 'b', []).queue[1];
  session.start('S4');
  one.h.queueMove(sid, b.id, 0);
  await one.h.closeAll();
  const two = make();
  const r = await two.h.open('/p', 'S4');
  assert.deepEqual(two.h.takeKept(r.sid, 'S4', []).map((m) => m.text), ['b', 'a']);
});

test('a chat with a message waiting is never let go of, however many chats are opened after it', async (t) => {
  const { make } = setup(t);
  const one = make();
  const { sid, session } = await one.h.open('/p', 'S5');
  session.work();
  // The engine turns the first queued message down: it stays at the head, the image message waits behind it.
  session.send = (text, images, opts) => (text.length > 10 ? { ok: false, code: 'invalid-input', message: 'That message is too long to send.' } : Stub.prototype.send.call(session, text, images, opts));
  one.h.queueAdd(sid, 'x'.repeat(20), []);
  one.h.queueAdd(sid, 'follow-up', [IMAGE]);
  session.finish(); tick();
  for (let i = 0; i < 9; i++) await one.h.open('/p', `other-${i}`);
  tick();
  assert.equal(session.closed, false, 'not evicted');
  assert.equal(one.h.queueOf(sid).queue.length, 2, 'both messages still there');
  assert.equal(one.h.manager.get(sid), session);
});

test('Stop stops: what was queued does not start once the reply ends; it comes back for the message box', async (t) => {
  const { dir, make } = setup(t);
  const one = make();
  const { sid, session } = await one.h.open('/p', 'S6');
  session.work();
  one.h.queueAdd(sid, 'then this', [IMAGE]);
  one.h.queueAdd(sid, 'and this', []);
  const r = await one.h.stop(sid);
  tick(); tick();
  assert.equal(session.stops, 1);
  assert.equal(session.sentTo.length, 0, 'nothing went out after the stop');
  assert.deepEqual(r.returned, [{ text: 'then this', images: [IMAGE] }, { text: 'and this', images: [] }]);
  assert.deepEqual(r.queue, []);
  assert.equal(one.h.hasPendingWork(sid), false);
  assert.deepEqual(readdirSync(dir), [], 'the draft holds them now, not the kept queue: never both');
  // The window on that chat hears that the queue is empty.
  assert.deepEqual(one.sent.filter(([c, p]) => c === 'session:event' && p.kind === 'queue').at(-1)[1].queue, []);
  // Sending again is a choice made again.
  one.h.queueAdd(sid, 'deliberate', []); tick();
  assert.deepEqual(session.sentTo.map((m) => m.text), ['deliberate']);
});
