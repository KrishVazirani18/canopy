// AcpPeer: RpcPeer with the JSON-RPC 2.0 field, for `agy acp`. Driven with strings and buffers only: the field on
// every line written, plain lines agy prints for a person (a sign-in link), ids the two sides share, time limits,
// answers too long to read, a closing pipe. And Codex's own peer is checked unchanged next to it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACP_CODES, AcpPeer, TEXT_KEEP, rpcError } from '../../acp-rpc.mjs';
import { RpcPeer } from '../../codex-rpc.mjs';

function peer(opts = {}) {
  const out = [];
  const seen = { notes: [], requests: [], garbage: [], texts: [] };
  const p = new AcpPeer({
    write: (line) => { out.push(line); return opts.write ? opts.write(line) : true; },
    onNotification: (method, params, msg) => seen.notes.push({ method, params, msg }),
    onRequest: (id, method, params, msg) => seen.requests.push({ id, method, params, msg }),
    onGarbage: (text, why) => seen.garbage.push({ text, why }),
    ...(opts.noText ? {} : { onText: (text) => { seen.texts.push(text); if (opts.textThrows) throw new Error('bug'); } }),
    timeoutMs: opts.timeoutMs ?? 2000,
  });
  return { p, out, seen, sent: () => out.map((l) => JSON.parse(l)) };
}
const line = (o) => `${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`;
const rejected = async (promise) => { try { await promise; } catch (err) { return err; } assert.fail('expected a rejection'); };

test('every line written carries "jsonrpc":"2.0" first: requests, notifications, answers and refusals', async () => {
  const { p, out, sent } = peer();
  const asked = p.request('initialize', { protocolVersion: 1 });
  p.notify('session/cancel', { sessionId: 's' });
  p.respond(0, { outcome: { outcome: 'cancelled' } });
  p.respondError('x', ACP_CODES.methodNotFound, 'no');
  p.notify('bare');
  const lines = sent();
  assert.deepEqual(lines, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } },
    { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's' } },
    { jsonrpc: '2.0', id: 0, result: { outcome: { outcome: 'cancelled' } } },
    { jsonrpc: '2.0', id: 'x', error: { code: -32601, message: 'no' } },
    { jsonrpc: '2.0', method: 'bare' },
  ]);
  assert.ok(out.every((l) => l.startsWith('{"jsonrpc":"2.0",') && l.endsWith('\n')));
  p.feed(line({ id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }));
  assert.deepEqual(await asked, { protocolVersion: 1, agentCapabilities: {} });
});

test('Codex\'s RpcPeer is untouched: still no jsonrpc field', () => {
  const out = [];
  const p = new RpcPeer({ write: (l) => { out.push(l); return true; } });
  p.notify('initialized');
  p.respond(3, { ok: true });
  assert.deepEqual(out.map((l) => JSON.parse(l)), [{ method: 'initialized' }, { id: 3, result: { ok: true } }]);
});

test('a plain line goes whole to onText (a sign-in link is long), not to garbage, and the lines around it arrive', () => {
  const { p, seen } = peer();
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${'state=abc&'.repeat(60)}x=1`;
  p.feed(`${line({ method: 'before' }).trim()}\nOpen the following link to authenticate the ACP server: ${url}\n${line({ method: 'after' })}`);
  assert.deepEqual(seen.notes.map((n) => n.method), ['before', 'after']);
  assert.equal(seen.texts.length, 1);
  assert.ok(seen.texts[0].endsWith(url), 'the whole address, not 200 characters of it');
  assert.ok(seen.texts[0].length > 200);
  assert.equal(seen.garbage.length, 0);
  assert.equal(p.texts, 1);
});

test('a plain line has its colour codes taken out and is kept to TEXT_KEEP characters', () => {
  const { p, seen } = peer();
  p.feed(`\x1b[1;32mSigned in\x1b[0m\n${'w'.repeat(TEXT_KEEP + 500)}\n`);
  assert.equal(seen.texts[0], 'Signed in');
  assert.equal(seen.texts[1].length, TEXT_KEEP);
});

test('without onText a plain line is garbage, as in RpcPeer; JSON that is not a message is garbage either way', () => {
  const a = peer({ noText: true });
  a.p.feed('Open the following link: https://example.com\n');
  assert.equal(a.seen.garbage[0].why, 'not JSON');
  const b = peer();
  b.p.feed('{not json\n[1,2]\n{"neither":"nor"}\n');
  assert.deepEqual(b.seen.garbage.map((g) => g.why), ['not JSON', 'not a message', 'neither a request nor an answer']);
  assert.equal(b.seen.texts.length, 0);
});

test('an onText that throws never stops the reader', () => {
  const { p, seen } = peer({ textThrows: true });
  p.feed(`hello\n${line({ method: 'next' })}`);
  assert.deepEqual(seen.notes.map((n) => n.method), ['next']);
});

test('the server\'s request ids overlap ours: a line with a method is its request, one without is our answer', async () => {
  const { p, seen } = peer();
  const ours = p.request('session/new', { cwd: '/tmp' });
  p.feed(line({ id: 1, method: 'session/request_permission', params: { sessionId: 's' } }));
  p.feed(line({ id: 'str-7', method: 'fs/read_text_file', params: { path: '/tmp/a' } }));
  assert.deepEqual(seen.requests.map((r) => [r.id, r.method]), [[1, 'session/request_permission'], ['str-7', 'fs/read_text_file']]);
  assert.equal(p.inFlight, 1, 'our request is still waiting');
  p.feed(line({ id: 1, result: { sessionId: 's' } }));
  assert.deepEqual(await ours, { sessionId: 's' });
});

test('a refusal rejects with code rpc and the server\'s code; a null result resolves', async () => {
  const { p } = peer();
  const a = p.request('session/new', {});
  const b = p.request('session/set_mode', {});
  p.feed(line({ id: 1, error: { code: -32000, message: 'Authentication required', data: { methods: ['oauth-personal'] } } }));
  p.feed(line({ id: 2, result: null }));
  const err = await rejected(a);
  assert.equal(err.code, 'rpc');
  assert.equal(err.rpcCode, ACP_CODES.authRequired);
  assert.deepEqual(err.data, { methods: ['oauth-personal'] });
  assert.equal(err.method, 'session/new');
  assert.equal(await b, null);
});

test('a request with no answer in time rejects with timeout', async () => {
  const { p } = peer({ timeoutMs: 30 });
  const err = await rejected(p.request('session/prompt', {}));
  assert.equal(err.code, 'timeout');
  assert.equal(p.inFlight, 0);
});

test('an answer too long to read rejects its request at once, also when it opens with the jsonrpc field', async () => {
  const { p, seen } = peer({ timeoutMs: 60000 });
  const big = p.request('session/load', { sessionId: 's' });
  const small = p.request('session/list', {});
  p.feed(`{"jsonrpc":"2.0","id":1,"result":{"x":"`);
  const chunk = 'z'.repeat(1024 * 1024);
  for (let i = 0; i < 65; i++) p.feed(chunk);
  const err = await rejected(big);
  assert.equal(err.code, 'too-large');
  assert.equal(err.method, 'session/load');
  assert.equal(seen.garbage.at(-1).why, 'a line was too long to be a message');
  p.feed(`"}}\n${line({ id: 2, result: { sessions: [] } })}`);
  assert.deepEqual(await small, { sessions: [] });
});

test('close() rejects everything waiting, and nothing is written after it', async () => {
  const { p, out } = peer();
  const a = p.request('session/prompt', {});
  p.close('agy stopped.');
  const err = await rejected(a);
  assert.equal(err.code, 'closed');
  assert.equal(err.message, 'agy stopped.');
  const before = out.length;
  assert.equal(p.notify('session/cancel', {}), false);
  assert.equal(out.length, before);
  assert.equal((await rejected(p.request('x', {}))).code, 'closed');
});

test('a write that fails rejects at once; a value that is not an object is not written', async () => {
  const { p, out } = peer({ write: () => false });
  assert.equal((await rejected(p.request('initialize', {}))).code, 'closed');
  const q = peer();
  assert.equal(q.p.send('not an object'), false);
  assert.equal(q.p.send([1]), false);
  assert.equal(q.out.length, 0);
  assert.ok(out.length >= 1);
});

test('rpcError is re-exported for callers that build their own refusals', () => {
  const e = rpcError('closed', 'gone', { method: 'm' });
  assert.equal(e.code, 'closed');
  assert.equal(e.method, 'm');
});
