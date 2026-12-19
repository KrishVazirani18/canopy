// What a move carries is read whole, or the move waits (src/handoffs.mjs): a long Codex chat is paged back to its
// first turn through the real reader (codex-chats.mjs over codex-host.mjs readTurns), a page that fails or times out
// stops the move without changing a link, and only a session read whole and found empty is unwound on a move back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Handoffs, MOVE_RETRY } from '../../../handoffs.mjs';
import { CodexChats } from '../../../codex-chats.mjs';
import { readTurns } from '../../codex-host.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-handoffs-read-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const folder = () => { const d = path.join(root, `d${++n}`); fs.mkdirSync(d); return d; };

const FIRST = 'Keep the project offline.';
const T0 = 1755110000;
// A Codex chat of `count` turns as Codex's app-server pages them (newest first), and a CodexChats reading it.
function codexChat(count, { failPage = null } = {}) {
  const data = Array.from({ length: count }, (_, i) => ({ id: `turn-${i}`, startedAt: T0 + i, status: 'completed', items: [{ type: 'userMessage', id: `item-${i}`, content: [{ type: 'text', text: i ? `followup ${i}` : FIRST }] }] })).reverse();
  let pages = 0;
  const ask = async (_, p) => {
    pages += 1;
    const start = Number(p.cursor || 0);
    if (failPage !== null && start >= failPage) { const err = new Error('Codex did not answer thread/turns/list in time.'); err.code = 'timeout'; throw err; }
    return { data: data.slice(start, start + p.limit), nextCursor: start + p.limit < count ? String(start + p.limit) : null };
  };
  const service = { turns: async (id, o) => { try { return { ok: true, ...(await readTurns(ask, id, o)) }; } catch (err) { return { ok: false, code: err.code, message: err.message }; } } };
  const chats = new CodexChats({ load: () => ({ 'codex-b': { cwd: root, title: 'long' } }), service });
  return { chats, pages: () => pages };
}

for (const count of [400, 401, 1234]) {
  test(`a ${count}-turn Codex chat moved to Claude carries its first request`, async () => {
    const { chats } = codexChat(count);
    const dir = folder();
    const h = new Handoffs({ load: () => ({}), dir, historyOf: (id) => chats.history(id), earlierOf: (id, cursor) => chats.earlier(id, { cursor }), chatOf: () => ({ engine: 'codex' }) });
    const r = await h.prepare({ from: 'codex-b', fromModel: 'GPT', toModel: 'Opus' }, { cwd: root, toEngine: 'claude' });
    assert.equal(r.ok, true);
    const digest = fs.readFileSync(path.join(dir, r.key, 'digest.md'), 'utf8');
    const transcript = fs.readFileSync(path.join(dir, r.key, 'transcript.md'), 'utf8');
    assert.ok(digest.includes(FIRST), 'the digest');
    assert.ok(transcript.includes(FIRST), 'the transcript');
    assert.ok(transcript.includes(`followup ${count - 1}`));
  });
}

test('a page that times out stops the move: said to try again, and nothing is written', async () => {
  const { chats } = codexChat(401, { failPage: 400 });
  const dir = folder();
  const h = new Handoffs({ load: () => ({}), dir, historyOf: (id) => chats.history(id), earlierOf: (id, cursor) => chats.earlier(id, { cursor }), chatOf: () => ({ engine: 'codex' }) });
  assert.deepEqual(await h.prepare({ from: 'codex-b', fromModel: 'GPT', toModel: 'Opus' }, { cwd: root, toEngine: 'claude' }), { ok: false, message: MOVE_RETRY });
  assert.deepEqual(fs.readdirSync(dir), []);
  // With no way to page at all, a long chat is not moved on part of it either.
  const blind = new Handoffs({ load: () => ({}), dir, historyOf: (id) => codexChat(401).chats.history(id), chatOf: () => ({ engine: 'codex' }) });
  assert.deepEqual(await blind.prepare({ from: 'codex-b', fromModel: 'GPT', toModel: 'Opus' }, { cwd: root, toEngine: 'claude' }), { ok: false, message: MOVE_RETRY });
});

test('where a long chat goes back to is found from the saved links, not its first page', async () => {
  const { chats } = codexChat(401);
  const links = { 'codex-b': { from: { id: 'claude-a', engine: 'claude' }, to: { engine: 'codex' }, cwd: root, at: (T0 - 1) * 1000 } };
  const h = new Handoffs({ load: () => links, dir: folder(), historyOf: (id) => (id === 'codex-b' ? chats.history(id) : [{ kind: 'user-text', at: (T0 - 2) * 1000, text: 'initial' }]) });
  const shown = await h.notes({ sessionId: 'codex-b' }, await chats.history('codex-b'));
  assert.equal(shown.some((e) => e.kind === 'handoff'), false, 'the switch is in turns not shown yet');
  assert.equal(h.target('codex-b', 'claude', (id) => (id === 'codex-b' ? 'codex' : 'claude')), 'claude-a');
});

// ---- a move back, when the history of the session left is not there just now ----

const A = 'claude-a', B = 'codex-b';
const ORIG = [{ kind: 'user-text', text: 'We named the feature Raincloud42', at: 100 }];
const FOLLOW = [{ kind: 'user-text', text: 'Please keep the build offline.', at: 300 }, { kind: 'assistant-text', text: 'OK', at: 301 }];
const UNAVAILABLE = [{ kind: 'notice', level: 'warn', text: 'Could not load history: Codex is not available.', code: 'history-unavailable' }];
const GONE = [{ kind: 'notice', level: 'warn', text: 'That chat is no longer on disk.', code: 'history-gone' }];

function thread(of) {
  let saved = { [B]: { from: { id: A, engine: 'claude', title: '', model: 'Opus' }, to: { engine: 'codex', model: 'GPT' }, cwd: root, at: 200, key: 'k' } };
  const h = new Handoffs({ load: () => saved, save: (l) => { saved = structuredClone(l); }, dir: folder(), now: () => 400, historyOf: async (id) => (id === A ? ORIG : of()) });
  return { h, links: () => saved };
}
const goBack = (h) => h.back({ from: B, to: A, fromModel: 'GPT', toModel: 'Opus' }, { cwd: root });

test('Codex unavailable on the way back: the move waits, the thread keeps its links, and it goes through once Codex is back', async () => {
  let codex = UNAVAILABLE;
  const { h, links } = thread(() => codex);
  const before = structuredClone(links());
  assert.deepEqual(await goBack(h), { ok: false, message: MOVE_RETRY });
  assert.deepEqual(links(), before, 'no link changed');
  assert.equal(h.thread(B).head, B);
  codex = FOLLOW; // back
  const r = await goBack(h);
  assert.equal(r.ok, true);
  assert.match(r.text, /keep the build offline/);
  assert.equal(h.thread(A).head, A);
  const notes = await h.notes({ sessionId: A }, ORIG);
  assert.ok(notes.some((e) => e.text === 'Please keep the build offline.'), 'the Codex part is still in the thread');
});

test('a session read whole and found empty is still unwound; one gone from disk is switched from, not unwound', async () => {
  const empty = thread(() => []);
  assert.deepEqual(await goBack(empty.h), { ok: true, text: null });
  assert.deepEqual(empty.links(), {}, 'nothing was said there: the switch is taken back');
  const gone = thread(() => GONE);
  assert.deepEqual(await goBack(gone.h), { ok: true, text: null });
  assert.equal(Object.keys(gone.links()).length, 2, 'the switch stays, and the switch back is saved');
  assert.equal(gone.h.thread(A).head, A);
});
