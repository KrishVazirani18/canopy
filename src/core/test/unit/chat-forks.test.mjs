import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forkClaudeChat, forkCodexChat } from '../../../chat-forks.mjs';

const image = { mediaType: 'image/png', data: 'YWJj' };
const row = (type, uuid, content) => ({ type, uuid, message: { role: type, content, ...(type === 'assistant' && { model: 'opus' }) } });
const rows = [row('user', 'one', 'First'), row('assistant', 'reply1', 'One'),
  row('user', 'two', [{ type: 'text', text: 'Next' }, { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }]),
  row('assistant', 'reply2', 'Two')];
function claude(opts = {}, input = rows) {
  const calls = [];
  const result = forkClaudeChat({ id: 'source', cwd: '/p', title: 'Fork of A', ...opts }, {
    read: async () => input, copy: async (id, dir, { upToMessageId }) => { calls.push([id, dir, upToMessageId]); return { ok: true, sessionId: 'child' }; },
  });
  return { result, calls };
}
test('Claude menu forks through a fixed saved message and excludes a running reply', async () => {
  for (const [session, cutoff] of [[undefined, 'reply2'], [{ outbox: { all: () => [{ id: 'two' }] }, turnInFlight: () => true }, 'reply1']]) {
    const f = claude({ session });
    assert.equal((await f.result).id, 'child');
    assert.deepEqual(f.calls, [['source','/p',cutoff]]);
  }
});
test('Claude hover restores the selected prompt once, including its images', async () => {
  const f = claude({ before: 'two' });
  assert.deepEqual((await f.result).draft, { text: 'Next', images: [image] });
  assert.equal(f.calls[0][2], 'reply1');
  const first = claude({ before: 'one' });
  assert.deepEqual(await first.result, { id: null, draft: { text: 'First', images: [] } });
  assert.equal(first.calls.length, 0);
  await assert.rejects(claude({ before: 'missing' }).result, /found/);
  await assert.rejects(claude({}, []).result, /finished reply/);
});
const user = (id, text) => ({ id, type: 'userMessage', content: [{ type: 'text', text }] });
const turn = (id, ...items) => ({ id, items, status: 'completed' });
const turns = [turn('t3', user('u3', 'Three')), turn('t2', user('u2', 'Two'), user('steer', 'While busy')), turn('t1', user('u1', 'One'))];
turns[0].status = 'inProgress';
turns[1].items[0].content.push({ type: 'image', url: 'data:image/png;base64,YWJj' });
function codex(opts = {}, transcript = turns) {
  const calls = [];
  const result = forkCodexChat({ id: 'parent', cwd: '/p', title: 'Fork of A', ...opts }, async (method, params) => {
    if (method === 'thread/turns/list') {
      if (params.threadId === 'child') return { data: [turns.find(t => t.id === calls[0][1].lastTurnId)], nextCursor: null };
      const i = Number(params.cursor ?? 0);
      return { data: transcript.slice(i,i+1), nextCursor: i+1 < transcript.length ? String(i+1) : null };
    }
    calls.push([method, params]);
    return { thread: { id: 'child' }, model: 'gpt' };
  });
  return { result, calls };
}
test('Codex sidebar forks the latest finished turn and writes only to the child', async () => {
  const f = codex();
  assert.equal((await f.result).id, 'child');
  assert.deepEqual(f.calls, [['thread/fork', { threadId: 'parent', lastTurnId: 't2', cwd: '/p', excludeTurns: true }], ['thread/name/set', { threadId: 'child', name: 'Fork of A' }]]);
});
test('Codex resolves saved and live prompt ids across pages and preserves their draft', async () => {
  for (const opts of [{ before: 'u2' }, { before: 'canopy-uuid', session: { sendTurns: new Map([['canopy-uuid', { first: true, turnId: 't2' }]]) } }]) {
    const f = codex(opts);
    assert.deepEqual((await f.result).draft, { text: 'Two', images: [image] });
    assert.equal(f.calls[0][1].lastTurnId, 't1');
  }
  assert.equal((await codex({ before: 'u1' }).result).id, null);
  await assert.rejects(codex({ before: 'steer' }).result, /started this reply/);
  await assert.rejects(codex({ before: 'unknown' }).result, /found/);
});
test('Codex reads a message\'s picture back from its file only when that file is on this computer, or in the chat\'s folders', async () => {
  const withPicture = (p) => [turn('t2', { id: 'u2', type: 'userMessage', content: [{ type: 'text', text: 'Two' }, { type: 'localImage', path: p }] }), turn('t1', user('u1', 'One'))];
  const asked = [];
  const loadImage = async (p) => { asked.push(p); return image; };
  const fork = (p, o = {}) => codex({ before: 'u2', loadImage, home: '/home/me', ...o }, withPicture(p)).result;
  assert.deepEqual((await fork('/p/shot.png')).draft, { text: 'Two', images: [image] });
  // On Windows a path on another computer is never read (reading it offers the server the user's sign-in).
  for (const p of ['\\\\attacker\\share\\x.png', '//attacker/share/x.png', '\\\\?\\UNC\\attacker\\share\\x.png']) {
    await assert.rejects(fork(p, { platform: 'win32' }), /attachment from this message is unavailable/, p);
  }
  // One inside a chat folder that is itself on a server is the user's own.
  assert.deepEqual((await fork('\\\\server\\proj\\shot.png', { cwd: '\\\\server\\proj', platform: 'win32' })).draft.images, [image]);
  assert.deepEqual(asked, ['/p/shot.png', '\\\\server\\proj\\shot.png']);
});
