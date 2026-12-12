// What the host does for an Antigravity chat beside the chat list (agy-chats.test.mjs): forking it, a side question
// about it, importing agy's own chats, moving a chat to and from it, read_chat, and what telemetry may say about it.
// No agy is started.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { forkAgyChat } from '../../../chat-forks.mjs';
import { ChatImport, agyImportRows, withImportedRows } from '../../../chat-import.mjs';
import { Handoffs } from '../../../handoffs.mjs';
import { agyAsker, createSideQuestions, sideQuestionPrompt } from '../../side-questions.mjs';
import { chatSources } from '../../read-chat.mjs';
import { forAntigravity, forCodex, isHandoffText } from '../../handoff.mjs';
import { noteForAntigravity, noteForCodex } from '../../notes.mjs';
import { ENGINES, MILESTONES, SETTINGS_PAGES, SETTING_VALUES, clean } from '../../../telemetry/schema.mjs';
import { createEngineTracker } from '../../../telemetry/engine.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-agy-pieces-')));
const work = path.join(root, 'work');
const scratch = path.join(root, 'scratch');
fs.mkdirSync(work, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));

// A chat as Canopy shows it: three exchanges, the second with a picture.
const chat = () => [
  { kind: 'user-text', text: 'Make the header sticky', uuid: 'a#1', images: 0 },
  { kind: 'assistant-text', text: 'Done: the header sticks.' },
  { kind: 'turn-end', subtype: 'success' },
  { kind: 'user-text', text: 'Now this one', uuid: 'a#2', images: 1, imageData: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }] },
  { kind: 'assistant-text', text: 'Matched the picture.' },
  { kind: 'turn-end', subtype: 'success' },
  { kind: 'user-text', text: 'Ship it', uuid: 'a#3', images: 0 },
  { kind: 'assistant-text', text: 'Shipped.' },
  { kind: 'turn-end', subtype: 'success' },
];

// ---------- forks ----------

test('a fork from one of your messages is agy\'s copy of what came before it, with that message back in the composer', async () => {
  const asked = [];
  const r = await forkAgyChat({ events: chat(), before: 'a#3', cwd: work, model: 'gemini-3-pro' }, {
    copy: async (cut) => { asked.push(['copy', cut]); return { ok: true, id: 'copy-3' }; },
    verify: async (id, cut) => { asked.push(['verify', id, cut]); return true; },
  });
  assert.deepEqual(asked, [['copy', { keep: 2 }], ['verify', 'copy-3', { keep: 2 }]], 'cut after your second message, and checked at the same cut');
  assert.deepEqual([r.id, r.copied, r.handoff], ['copy-3', true, undefined]);
  assert.deepEqual(r.draft, { text: 'Ship it', images: [] });
  // A copy agy refuses, or one that does not hold the part before the cut, is not opened: the digest is used.
  for (const opts of [{ copy: async () => ({ ok: false, code: 'nothing-kept' }) }, { copy: async () => ({ ok: true, id: 'x' }), verify: async () => false }]) {
    const d = await forkAgyChat({ events: chat(), before: 'a#3', cwd: work }, opts);
    assert.deepEqual([d.id, d.draft.text, d.kept], [null, 'Ship it', 2]);
    assert.match(d.handoff, /Now this one/);
  }
  // Mid-turn, agy is not asked.
  const busy = await forkAgyChat({ events: chat(), before: 'a#3', cwd: work, session: { busy: true } }, { copy: () => assert.fail('not mid-turn') });
  assert.equal(busy.id, null);
});

test('a fork from one of your messages agy cannot copy: a draft with that message, carrying a digest of what came before it', async () => {
  const r = await forkAgyChat({ events: chat(), before: 'a#2', cwd: work, mode: 'default', model: 'gemini-3-pro' });
  assert.equal(r.id, null);
  assert.deepEqual(r.draft, { text: 'Now this one', images: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }] });
  assert.ok(isHandoffText(r.handoff), 'the digest is the usual handoff block');
  assert.match(r.handoff, /Make the header sticky/);
  assert.doesNotMatch(r.handoff, /Now this one|Ship it/, 'nothing from the cut on');
  assert.equal(r.model, 'gemini-3-pro');
  assert.equal(r.kept, 1, 'it is shown with the one message before the cut');
});

test('a fork from the first message is a plain draft: there is nothing before it to carry', async () => {
  const r = await forkAgyChat({ events: chat(), before: 'a#1', cwd: work });
  assert.deepEqual([r.id, r.draft.text, r.handoff], [null, 'Make the header sticky', undefined]);
  await assert.rejects(forkAgyChat({ events: chat(), before: 'nope', cwd: work }), /could not be found/);
  await assert.rejects(forkAgyChat({ events: [{ kind: 'user-text', text: 'x', uuid: 'u' }], cwd: work }), /finished reply/);
});

test('a fork from the last reply is agy\'s own copy when agy makes one that holds the whole chat; else a digest', async () => {
  const copied = await forkAgyChat({ events: chat(), cwd: work }, { copy: async () => ({ ok: true, id: 'copy-1' }), verify: async (id) => id === 'copy-1' });
  assert.deepEqual([copied.id, copied.draft, copied.copied], ['copy-1', null, true]);
  const bad = await forkAgyChat({ events: chat(), cwd: work }, { copy: async () => ({ ok: true, id: 'copy-2' }), verify: async () => false });
  assert.equal(bad.id, null);
  assert.match(bad.handoff, /Ship it/);
  assert.deepEqual([bad.draft, bad.kept], [null, 3]);
  const none = await forkAgyChat({ events: chat(), cwd: work }, { copy: async () => ({ ok: false, code: 'unsupported' }) });
  assert.equal(none.id, null);
  // A reply still running is left out, and agy is not asked to copy a chat mid-turn.
  const running = [...chat(), { kind: 'user-text', text: 'One more', uuid: 'a#4' }, { kind: 'assistant-text', text: 'Work' }];
  const r = await forkAgyChat({ events: running, cwd: work, session: { busy: true } }, { copy: () => assert.fail('not mid-turn') });
  assert.doesNotMatch(r.handoff, /One more/);
});

// ---------- side questions ----------

test('a side question about an Antigravity chat is asked on the helper with the finished exchanges, never in the chat', async () => {
  const events = [];
  const asked = [];
  const asker = agyAsker({
    read: async () => [...chat(), { kind: 'user-text', text: 'still going', uuid: 'a#4' }],
    helperFor: () => ({ helper: true }),
    ask: async (helper, o) => { asked.push({ helper, ...o }); return { ok: true, text: 'It sticks with position: sticky.' }; },
  });
  const call = createSideQuestions((e) => events.push(e), { antigravity: asker });
  const session = { engine: 'antigravity', sessionId: 'agy-1', cwd: work, mode: 'default', model: 'gemini-3-pro', q: null, warm: () => assert.fail('the chat is not started for it') };
  call(session, { engine: 'antigravity', sessionId: 'agy-1', action: 'ask', question: 'How does it stick?' });
  await tick(); await tick();
  const view = call(session, { engine: 'antigravity', sessionId: 'agy-1', action: 'read' });
  assert.deepEqual(view.history, [{ question: 'How does it stick?', response: 'It sticks with position: sticky.' }]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].model, 'gemini-3-pro');
  assert.equal(asked[0].effort, 'lowest');
  assert.match(asked[0].text, /Ship it/);
  assert.doesNotMatch(asked[0].text, /still going/, 'a reply still running is not part of it');
  assert.match(asked[0].text, /Side question:\nHow does it stick\?$/);
});

test('a side question with nothing finished yet, or on an account nothing can ask about, says so', async () => {
  const events = [];
  const none = createSideQuestions((e) => events.push(e), { antigravity: agyAsker({ read: async () => [], helperFor: () => ({}), ask: async () => assert.fail('asked') }) });
  const session = { engine: 'antigravity', sessionId: 's', cwd: work };
  none(session, { engine: 'antigravity', sessionId: 's', action: 'ask', question: 'q' });
  await tick(); await tick();
  assert.match(none(session, { engine: 'antigravity', sessionId: 's', action: 'read' }).error.message, /Send a message first/);
  const off = createSideQuestions(() => {}, { antigravity: agyAsker({ read: async () => chat(), helperFor: () => null }) });
  off(session, { engine: 'antigravity', sessionId: 's', action: 'ask', question: 'q' });
  await tick(); await tick();
  assert.match(off(session, { engine: 'antigravity', sessionId: 's', action: 'read' }).error.message, /not available for a chat on this account/);
  assert.match(sideQuestionPrompt('REC', [{ question: 'a', response: 'b' }], 'c'), /REC[\s\S]*Earlier side questions[\s\S]*Side question:\nc$/);
});

// ---------- import ----------

test('agy\'s own chats since a day can be imported; Canopy\'s scratch sessions never are', async () => {
  const service = { listSessions: async () => ({ ok: true, sessions: [
    { id: 'agy-new', cwd: work, title: 'Terminal chat', updatedAt: 2_000 },
    { id: 'agy-old', cwd: work, title: 'Old', updatedAt: 10 },
    { id: 'agy-tmp', cwd: path.join(scratch, 'q'), title: 'Name this chat', updatedAt: 3_000 },
    { id: 'agy-rel', cwd: 'relative', updatedAt: 3_000 },
  ] }) };
  const rows = await agyImportRows(1_000, service, { scratch });
  assert.deepEqual(rows, [{ id: 'agy-new', cwd: work, updated: 2_000, title: 'Terminal chat', branch: null, engine: 'antigravity' }]);
  await assert.rejects(agyImportRows(0, { listSessions: async () => ({ ok: false }) }), /could not read/);

  const saved = {};
  const imp = new ChatImport({ claude: async () => [], codex: async () => [], antigravity: async () => rows, known: async () => new Set(), load: () => saved, save: async (e) => Object.assign(saved, e) });
  const preview = await imp.preview(new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA')); // yesterday, local (any time zone)
  assert.deepEqual(preview.counts, { claude: 0, codex: 0, antigravity: 1, existing: 0 });
  assert.deepEqual(await imp.commit(preview.token), { added: 1 });
  assert.equal(saved['agy-new'].engine, 'antigravity');
  // Listed with the engine's own entry: gone in Canopy's list, gone from Recents.
  const listed = withImportedRows([], saved, { cwd: null, chatsDir: '/chats', hidden: new Set(), agyEntry: (id) => (id === 'agy-new' ? { title: 'Renamed here', lastPromptAt: 9 } : null) });
  assert.deepEqual(listed.map((r) => [r.id, r.title, r.updated, r.imported]), [['agy-new', 'Renamed here', 9, true]]);
  assert.deepEqual(withImportedRows([], saved, { cwd: null, hidden: new Set(), agyEntry: () => ({ gone: true }) }), []);
});

// ---------- moving a chat ----------

test('a moved chat that agy carries on under a new id (any edit) keeps its links', () => {
  let links = { 'agy-1': { from: { id: 'claude-1', engine: 'claude' }, to: { engine: 'antigravity' }, at: 1, cwd: work } };
  const h = new Handoffs({ load: () => links, save: (l) => { links = l; }, dir: root });
  // An edit: supersedes names the old id.
  h.onEvent({ kind: 'meta', sessionId: 'agy-2', previousSessionId: 'agy-1', supersedes: 'agy-1' }, { engine: 'antigravity' });
  assert.deepEqual(Object.keys(links), ['agy-2']);
  // A chat agy no longer had: no supersedes, still the same chat.
  h.onEvent({ kind: 'meta', sessionId: 'agy-3', previousSessionId: 'agy-2' }, { engine: 'antigravity' });
  assert.deepEqual(Object.keys(links), ['agy-3']);
  // A Claude chat's meta without supersedes is left alone, as before.
  links = { c2: { from: { id: 'c1', engine: 'claude' }, to: { engine: 'claude' }, at: 1 } };
  h.onEvent({ kind: 'meta', sessionId: 'c3', previousSessionId: 'c2' }, { engine: 'claude' });
  assert.deepEqual(Object.keys(links), ['c2']);
  assert.equal(h.thread('agy-3'), null);
});

test('a digest and a note reach agy as plain text, as Codex\'s do', () => {
  assert.equal(forAntigravity('<canopy_handoff>x</canopy_handoff>'), forCodex('<canopy_handoff>x</canopy_handoff>'));
  assert.equal(noteForAntigravity('<canopy_note>y</canopy_note>'), noteForCodex('<canopy_note>y</canopy_note>'));
});

// ---------- read_chat ----------

test('read_chat lists and reads an Antigravity chat through Canopy\'s list of them', async () => {
  const sources = chatSources({
    listClaude: async () => [],
    antigravity: { rows: () => [{ id: 'agy-1', title: 'Header work', cwd: work, updated: 5 }], events: async () => chat() },
  });
  const [row] = await sources.list(work);
  assert.deepEqual([row.id, row.engine, row.title], ['agy-1', 'antigravity', 'Header work']);
  const digest = await sources.load(row);
  assert.ok(digest.msgs.length >= 3);
  const slow = chatSources({ listClaude: async () => [], antigravity: { rows: () => [], events: async () => [{ kind: 'notice', level: 'warn', text: 'That chat is no longer saved in Antigravity.' }] } });
  assert.match((await slow.load({ id: 'x', engine: 'antigravity', cwd: work })).note, /no longer saved/);
});

// ---------- telemetry ----------

test('telemetry knows Antigravity: its engine, setup steps, app_opened fields and Settings page', () => {
  assert.deepEqual(ENGINES, ['claude', 'codex', 'antigravity']);
  assert.ok(MILESTONES.includes('agy_found') && MILESTONES.includes('agy_signed_in'));
  assert.ok(SETTINGS_PAGES.includes('antigravity'));
  assert.ok(SETTING_VALUES.default_engine.includes('antigravity'));
  assert.deepEqual(clean('app_opened', { agy_version: '1.5.29', agy_found: true, agy_signed_in: false, codex_found: false }), { agy_version: '1.5.29', agy_found: true, agy_signed_in: false, codex_found: false });
  assert.deepEqual(clean('app_opened', { agy_version: '/Users/jane/.local/bin/agy 1.5', agy_found: 'yes' }), {});
  assert.deepEqual(clean('chat_started', { engine: 'antigravity', model: 'gemini-3-pro', mode: 'plan', effort: 'low', kind: 'new' }), { engine: 'antigravity', model: 'gemini-3-pro', mode: 'plan', effort: 'low', kind: 'new' });
  assert.deepEqual(clean('milestone', { step: 'agy_found' }), { step: 'agy_found' });
  assert.deepEqual(clean('setting_changed', { key: 'default_engine', value: 'antigravity' }), { key: 'default_engine', value: 'antigravity' });
});

test('the tracker counts an Antigravity chat\'s turns, and never lists its conversations for the daily summary', () => {
  const tracked = [];
  const notes = [];
  let t = 0;
  const tracker = createEngineTracker({
    track: (e, p) => tracked.push([e, p]), milestone: () => {}, error: () => {}, noteSession: (engine, id) => notes.push([engine, id]),
    describe: () => ({ engine: 'antigravity', model: 'gemini-3-pro', mode: 'default', effort: null, hasFolder: true }),
    isVisible: () => true, isEditing: () => false, now: () => (t += 100),
  });
  const entry = { sid: 's', engine: 'antigravity', sessionId: null };
  tracker.onOpen({ sid: 's', kind: 'new' });
  tracker.onSend({ sid: 's', text: 'hello', images: [] });
  for (const ev of [{ kind: 'busy', busy: true, state: 'starting' }, { kind: 'meta', sessionId: 'agy-1', previousSessionId: null }, { kind: 'init', sessionId: 'agy-1', model: 'gemini-3-pro' },
    { kind: 'message-start', model: 'gemini-3-pro' }, { kind: 'assistant-text', text: 'x' }, { kind: 'turn-end', subtype: 'success', sessionId: 'agy-1' }, { kind: 'busy', busy: false, state: 'idle' }]) {
    tracker.onEvent({ sid: 's', ...ev }, entry);
  }
  const names = tracked.map(([e]) => e);
  assert.ok(names.includes('chat_started') && names.includes('message_sent') && names.includes('reply_finished'), names.join(','));
  for (const [event, props] of tracked) if ('engine' in props) assert.equal(props.engine, 'antigravity', event);
  assert.deepEqual(notes, []);
});
