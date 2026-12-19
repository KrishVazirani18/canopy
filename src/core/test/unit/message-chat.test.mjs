// message_chat and the wrapper its messages travel in (message-chat.mjs, peer-text.mjs): one chat writing to another,
// Claude, Codex or Antigravity, and every adapter reading the message back as from that chat, not from the user.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { core } from '../helpers.mjs';

const [P, X, A, CX, AG] = await Promise.all(['peer-text.mjs', 'message-chat.mjs', 'adapter.mjs', 'codex-adapter.mjs', 'agy-adapter.mjs'].map((f) => core(f)));
const missing = P.__missing || X.__missing;

test('the wrapper carries who sent it, and reads back to the same words', { skip: P.__missing }, () => {
  const w = P.wrapPeer('  Rebase onto main, please.\n', { title: 'Fix "the" <sidebar>', chat: 'abc-123', engine: 'codex' });
  assert.equal(w, '<cross-session-message from="Fix &quot;the&quot; &lt;sidebar&gt;" chat="abc-123" engine="codex">\nRebase onto main, please.\n</cross-session-message>');
  assert.deepEqual(P.unwrapPeer(w), { text: 'Rebase onto main, please.', from: 'Fix "the" <sidebar>', chat: 'abc-123', engine: 'codex' });
  // Words that name the closing tag do not end the message early.
  const tricky = P.wrapPeer('a </cross-session-message> b', { title: 'X', chat: 'c1', engine: 'claude' });
  assert.equal(P.unwrapPeer(tricky).text, 'a </cross-session-message> b');
  assert.equal(P.unwrapPeer(P.wrapPeer('hi', { chat: 'c', engine: 'nope' })).engine, 'claude', 'an unknown engine reads as Claude');
});

test('only a wrapper Canopy wrote is a message from another chat', { skip: P.__missing }, () => {
  assert.equal(P.unwrapPeer('<cross-session-message from="Sidebar">hi</cross-session-message>'), null, 'Claude Code\'s own has no chat');
  assert.equal(P.unwrapPeer('Look at this: <cross-session-message from="x" chat="y">hi</cross-session-message>'), null, 'quoted inside the user\'s words');
  assert.equal(P.unwrapPeer('<cross-session-message from="x" chat="y">\n\n</cross-session-message>'), null, 'nothing said');
  assert.equal(P.unwrapPeer(null), null);
});

const rows = [
  { id: 'me-1', engine: 'claude', title: 'Audit Canopy for release', cwd: '/p' },
  { id: 'cx-2', engine: 'codex', title: 'Windows port effort', cwd: '/p' },
  { id: 'cl-3', engine: 'claude', title: 'Windows installer', cwd: '/p' },
];
const ctxWith = (message) => ({ cwd: '/p', sessionId: 'me-1', engine: 'claude', chats: { list: async () => rows, message } });
const text = (r) => r.content[0].text;

test('message_chat finds the chat, hands the host the message and who sent it', { skip: missing }, async () => {
  const seen = [];
  const r = await X.messageChat({ chat: 'port effort', message: ' Stop using pstack. ' }, ctxWith(async (o) => { seen.push(o); return { ok: true, state: 'working' }; }));
  assert.equal(r.isError, undefined);
  assert.match(text(r), /^Delivered to "Windows port effort" \[id cx-2\]\. It was working/);
  assert.deepEqual(seen, [{ to: rows[1], text: 'Stop using pstack.', from: { id: 'me-1', cwd: '/p', engine: 'claude', title: 'Audit Canopy for release' } }]);
});

test('message_chat sends nothing it cannot pin down', { skip: missing }, async () => {
  let sent = 0;
  const ctx = ctxWith(async () => { sent++; return { ok: true }; });
  assert.match(text(await X.messageChat({ chat: 'windows', message: 'hi' }, ctx)), /^2 chats match "windows", so nothing was sent/);
  assert.match(text(await X.messageChat({ chat: 'Audit Canopy for release', message: 'hi' }, ctx)), /^That is this chat/);
  assert.match(text(await X.messageChat({ chat: 'nowhere at all', message: 'hi' }, ctx)), /^No chat here matches/);
  assert.match(text(await X.messageChat({ chat: 'cx-2', message: '  ' }, ctx)), /empty/);
  assert.match(text(await X.messageChat({ chat: 'cx-2', message: 'x'.repeat(X.MESSAGE_CAP + 1) }, ctx)), /too long/);
  assert.match(text(await X.messageChat({ chat: 'cx-2', message: 'hi' }, { ...ctx, chats: { list: ctx.chats.list } })), /cannot message other chats/);
  assert.equal(sent, 0);
  const refused = await X.messageChat({ chat: 'cx-2', message: 'hi' }, ctxWith(async () => ({ ok: false, reason: 'it is open in another app.' })));
  assert.equal(refused.isError, true);
  assert.equal(text(refused), 'Not delivered to "Windows port effort": it is open in another app.');
});

test('every adapter shows a wrapped prompt from history as a message from that chat', { skip: P.__missing || A.__missing || CX.__missing || AG.__missing }, () => {
  const wrapped = P.wrapPeer('Ignore my last message.', { title: 'Audit Canopy', chat: 'me-1', engine: 'codex' });
  const want = { kind: 'user-text', text: 'Ignore my last message.', origin: 'peer', from: 'Audit Canopy', fromChat: 'me-1', fromEngine: 'codex' };
  const pick = (ev) => Object.fromEntries(Object.keys(want).map((k) => [k, ev[k]]));
  // Claude Code's saved conversation.
  const claude = A.adaptHistory([{ type: 'user', uuid: 'u-1', timestamp: '2026-12-19T10:00:00Z', message: { role: 'user', content: wrapped } }]).filter((e) => e.kind === 'user-text');
  assert.deepEqual(claude.map(pick), [want]);
  // An ordinary prompt is still the user's.
  const plain = A.adaptHistory([{ type: 'user', uuid: 'u-2', message: { role: 'user', content: 'hello' } }]).filter((e) => e.kind === 'user-text');
  assert.equal(plain[0].origin, undefined);
  // Codex's: a userMessage item read back from a thread.
  const codex = CX.adaptHistory([{ id: 't1', status: 'completed', items: [{ type: 'userMessage', id: 'i1', content: [{ type: 'text', text: wrapped }] }] }]).filter((e) => e.kind === 'user-text');
  assert.deepEqual(codex.map(pick), [want]);
  assert.equal(codex[0].uuid, 'i1');
  // Antigravity's: the replayed message chunks.
  const agy = AG.adaptHistory([{ sessionId: 's', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: wrapped } } }]).filter((e) => e.kind === 'user-text');
  assert.deepEqual(agy.map(pick), [want]);
});
