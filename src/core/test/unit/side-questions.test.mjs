import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createSideQuestions } from '../../side-questions.mjs';

function fixture(engine, q) {
  const events = [];
  const call = createSideQuestions(e => events.push(e));
  const session = { engine, sessionId: 'original', threadId: 'thread', q, active: { id: 'running' } };
  const dispatch = (action, question) => call(session, { engine, sessionId: 'original', action, question });
  return { events, call, session, dispatch };
}

test('Claude asks the live query with its latest 20 side exchanges, and clears them', async () => {
  const asks = [];
  const f = fixture('claude', { async askSideQuestion(question, { history, signal }) {
    assert(!signal.aborted); asks.push(history); return { response: 'Answer ' + question };
  } });
  for (let i = 0; i < 22; ++i) {
    assert.equal(f.dispatch('ask', String(i)).pending, String(i));
    await tick();
  }
  assert.equal(asks.at(-1).length, 20);
  assert.deepEqual(asks.at(-1)[0], { question: '1', response: 'Answer 1' });
  assert.deepEqual(f.dispatch('read').history.at(-1), { question: '21', response: 'Answer 21' });
  assert.deepEqual(f.dispatch('clear').history, []);
  assert.throws(() => f.call(f.session, { engine: 'codex', sessionId: 'original', action: 'ask', question: 'wrong engine' }));
  assert.throws(() => f.call(f.session, { engine: 'claude', sessionId: 'switched', action: 'ask', question: 'wrong chat' }));
});

test('cancel and clear ignore late answers without touching another chat or the parent turn', async () => {
  const waiting = [];
  const f = fixture('claude', { askSideQuestion(q, { signal }) {
    return new Promise(resolve => waiting.push({ signal, resolve }));
  } });
  f.dispatch('ask', 'first');
  assert.throws(() => f.dispatch('ask', 'double'), /already running/);
  f.dispatch('cancel');
  assert(waiting[0].signal.aborted);
  f.dispatch('ask', 'second');
  waiting[0].resolve({ response: 'late' }); await tick();
  assert.equal(f.dispatch('read').pending, 'second');
  const other = { ...f.session, sessionId: 'other' };
  assert.deepEqual(f.call(other, { engine: 'claude', sessionId: 'other', action: 'read' }).history, []);
  f.dispatch('clear'); waiting[1].resolve({ response: 'later' }); await tick();
  assert.deepEqual(f.dispatch('read').history, []);
  assert.equal(f.session.active.id, 'running');
});

test('Codex samples the running turn and cancels its own RPC, including cancellation before request ID assignment', async () => {
  const calls = []; let identify, finish;
  const f = fixture('codex', { request(method, params, opts) {
    calls.push({method,params});
    if (method === 'thread/sample') {
      identify = opts.onRequestId;
      return new Promise(resolve => { finish = resolve; });
    }
    return Promise.resolve({});
  } });
  f.dispatch('ask', 'How?');
  assert.deepEqual(calls.map(c=>c.method), ['thread/sample']);
  assert.equal(calls[0].params.expectedTurnId, 'running'); assert.equal(calls[0].params.allowInProgressTurn, true);
  f.dispatch('cancel'); identify(42); await tick();
  assert.deepEqual(calls[1], { method:'thread/sample/cancel', params:{requestId:42} });
  finish({ text: 'late' }); await tick(); assert.deepEqual(f.dispatch('read').history, []);
});

test('Codex uses the latest saved turn when idle and keeps failed or unavailable answers out of side history', async () => {
  const prompts = [];
  const f = fixture('codex', { async request(method, params) {
    if (method === 'thread/turns/list') return { data: [{ id: 'saved' }] };
    assert.equal(method,'thread/sample'); assert.equal(params.expectedTurnId,'saved'); prompts.push(params.prompt);
    if (prompts.length === 3) throw Object.assign(new Error('Method not found'), {rpcCode:-32601});
    return {text:prompts.length===1?'A':null};
  } });
  f.session.active = null;
  f.dispatch('ask', 'first'); await tick();
  f.dispatch('ask', 'second'); await tick();
  assert.match(prompts[1], /"question":"first","response":"A"/);
  assert.match(f.dispatch('read').error.message, /current chat context/);
  f.dispatch('ask', 'third'); await tick();
  assert.match(f.dispatch('read').error.message,/Update Codex/);
  assert.equal(f.dispatch('read').history.length,1);
});
