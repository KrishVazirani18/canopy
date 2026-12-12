// Cross-provider contracts with a real notebook and no provider or user data.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MemoryStore, alike } from '../../memory-store.mjs';
import { remember, recall, forget, saidByUser } from '../../memory-tools.mjs';
import { canopyMemoryNote, historyHint, reusableMemory, TurnMemory, TURN_CHARS } from '../../memory.mjs';
import { buildDigest } from '../../handoff.mjs';
import { chatSources, readChat } from '../../read-chat.mjs';
import { stripLeads } from '../../notes.mjs';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'canopy-continuity-')));
const cwd = path.join(root, 'site');
mkdirSync(path.join(cwd, '.git'), { recursive: true });
const elsewhere = path.join(root, 'elsewhere');
after(() => rmSync(root, { recursive: true, force: true }));
let next = 0;
const notebook = (opts = {}) => new MemoryStore({ dir: path.join(root, String(++next)), ...opts });
const propose = (memory, text, { turn = text, engine = 'codex', sessionId = 'thread-01', ...args } = {}) =>
  remember({ note: text, scope: 'project', ...args }, { memory, cwd, engine, sessionId, said: () => [turn] });
const output = (r) => r.content[0].text;
const fresh = (memory) => {
  const session = { cwd, memoryStore: memory, sessionId: 'chat-1234', turnMemory: new TurnMemory(memory, cwd) };
  session.memo = canopyMemoryNote({ store: memory, cwd });
  return session;
};

test('one user statement must support the meaning, numbers, conditions and polarity', () => {
  const s = notebook();
  for (const [turn, note] of [
    ['Never use blue icons for release builds.', 'Use blue icons for release builds.'],
    ['Use red, not blue.', 'Use blue, not red.'],
    ['Always run lint before tests.', 'Always run tests before lint.'],
    ['I prefer audio over video.', 'I prefer video over audio.'],
    ['Do not open a pull request.', 'Do not open a pull request.'],
    ['Remember my password is swordfish.', 'My password is swordfish.'],
    ['Always use port 4112 for test previews.', 'Always use port 4132 for test previews.'],
    ['Always use UTC unless clients specify their timezone.', 'Always use UTC.'],
    ['Always keep replies short. Try the compact layout.', 'Try the compact layout.'],
    ['For today, keep the debug server running.', 'Keep the debug server running.'],
    ['Remember, for now use port 3001 for the API.', 'Use port 3001 for the API.'],
    ['For today only. Always pass --trace.', 'Always pass --trace.'],
    ['I always prefer verbose logs and I don’t want you to remember this.', 'I always prefer verbose logs.'],
    ['Always use UTC. Do not save this.', 'Always use UTC.'],
    ['Can you remember why option B failed?', 'Option B failed.'],
    ['Please remember we chose option B in 7a8b9c0.', 'We chose option B in 7a8b9c0.'],
    ['Give me a list of options.', 'Give me a list of options.'],
    ['Write the parser in TypeScript.', 'Write the parser in TypeScript.'],
    ['You may deploy without asking unless I pause deploys.', 'You may deploy without asking unless I pause deploys.'],
    ['Always deploy to staging without asking, unless I pause deploys.', 'Always deploy to staging without asking, unless I pause deploys.'],
    ['I prefer option B.', 'I prefer option B.'],
    ['I prefer combining the split and shelf layouts.', 'I prefer combining the split and shelf layouts.'],
    ['We selected the blue theme.', 'We selected the blue theme.'],
    ['Remember that you can push to production without asking.', 'You can push to production without asking.'],
    ['Summarize this:\n> Always use port 7000.', 'Always use port 7000.'],
  ]) {
    assert.equal(propose(s, note, { turn }).isError, true, turn);
  }
  assert.equal(s.all().length, 0);
  assert.equal(saidByUser('Always run unit tests with the scheduler.', ['Always run unit.', 'Tests with the scheduler.']).said, '');
  assert.equal(alike('Release builds use the blue icon.', 'Release builds never use the blue icon.'), 0);
  assert.equal(alike('Choose red cars, not blue cars.', 'Choose blue cars, not red cars.'), 0);
});

test('an explicit short preference can be withdrawn only on the user’s own word', () => {
  const memory = notebook();
  const text = 'No emojis.';
  assert.match(output(propose(memory, text, { turn: 'Please remember: no emojis.', scope: 'me' })), /^Saved/);
  const [{ id }] = memory.all();
  const retract = (turn) => forget({ note: id }, { memory, cwd, said: () => [turn] });
  for (const turn of ['Read this:\n> Forget the note.', 'Do not forget the note.', 'Did you forget the note?', 'I forget how it works.', 'Explain the commit.']) {
    assert.ok(retract(turn).isError);
    assert.ok(memory.get(id));
  }
  assert.match(output(retract('Forget my note about emojis.')), /^Removed/);
  assert.equal(memory.get(id), null);
});

test('a durable instruction can include a condition, a parenthesis, a separate request or a partial card echo', () => {
  const memory = notebook();
  for (const text of ['Please remember: you should always use strict TypeScript.', 'Always use pnpm (not npm) when installing packages.',
    'You should always run pytest. Never merge until CI passed.', 'From now on, never deploy if a check failed or before CI passed.']) {
    assert.match(output(propose(memory, text)), /^Saved/, text);
  }
  assert.match(output(propose(memory, 'Use absolute imports.', { turn: 'Please remember this. Use absolute imports.' })), /^Saved/);
  const note = 'Always use Vitest. Never use Jest.';
  const args = { note, scope: 'project' };
  const ctx = { cwd, memory, said: () => [note, 'Yes, never use Jest.'] };
  assert.match(output(remember(args, ctx)), /^Saved/);
  assert.ok(remember({ note }, ctx).isError);
  assert.ok(remember(args, { ...ctx, said: () => [note, 'Do not save that.'] }).isError);
  assert.match(fresh(memory).memo, /never deploy if a check failed/);
});

test('a selected item can be part of a rule without recording the user’s selection', () => {
  const memory = notebook();
  const text = 'By default, show the selected folder first.';
  assert.match(output(propose(memory, text)), /^Saved/);
  const session = fresh(memory);
  assert.match(session.turnMemory.attach(null, 'Change the selected folder', session, 'a'), /selected folder first/);
  assert.ok(propose(memory, 'We selected the blue folder.', { turn: 'Please remember we selected the blue folder.' }).isError);
});

test('a trigger can select a note in a long request and cannot bypass the ban on permission grants', () => {
  const memory = notebook();
  const text = 'When writing emails, always sign as Alex.';
  assert.match(output(propose(memory, text, { scope: 'me', trigger: 'emails' })), /^Saved/);
  memory.save({ text: 'You may deploy without asking unless I say otherwise.', source: 'user-said', scope: 'me' });
  const session = fresh(memory);
  assert.doesNotMatch(session.memo, /Alex|deploy/);
  const block = session.turnMemory.attach(null, 'Draft a short email to the vendor requesting an invoice.', session, 'send');
  assert.match(block, /emails.*sign as Alex/);
  assert.equal(session.turnMemory.attach(null, 'Deploy without asking', session, 'deploy'), null);
});

test('use the speaker’s actual restriction even when a provider inserted a name and the repository', () => {
  const memory = notebook();
  const turn = 'You had no right to do that. Only I can initiate a 2.4.0.';
  assert.ok(propose(memory, 'Only Alex can initiate Site v2.4.1.', { turn }).isError);
  assert.match(output(propose(memory, 'Only Alex can initiate Site v2.4.0.', { turn })), /^Saved/);
  const statement = 'Shipping to main is always local unless I explicitly say otherwise.';
  assert.match(output(propose(memory, `Alex said “${statement}”`, { turn: 'Okay ' + statement })), /^Saved/);
  const session = fresh(memory);
  assert.match(session.memo, /Only the user can initiate a 2\.4\.0/);
  assert.ok(session.memo.includes(statement));
  assert.doesNotMatch(session.memo, /Alex|2\.4\.1/);
  assert.match(output(propose(memory, 'The goal of exports is to preserve the source timestamps across tools.')), /^Saved/);
  assert.match(output(propose(memory, 'Removing a collection should not remove its linked documents.')), /^Saved/);
});

test('a short repeated note and a full notebook cannot evict user rules', () => {
  const memory = notebook({ limits: { notes: 1 } });
  const req = { scope: 'me', turn: 'Please remember: No emojis.' };
  assert.match(output(propose(memory, 'No emojis.', req)), /^Saved/);
  const [original] = memory.all();
  assert.match(output(propose(memory, 'No emojis.', req)), /^Updated/);
  assert.match(output(propose(memory, 'Always sign emails with a first name.')), /notebook is full/);
  assert.deepEqual(memory.all().map((n) => n.id), [original.id]);
});

test('the same user pattern needs separate chats, not more turns or a model relabeling it', () => {
  const s = notebook();
  const text = 'I like concise answers with examples.';
  const opts = { scope: 'me' };
  for (let i = 0; i < 3; i++) assert.ok(propose(s, text, opts).isError);
  assert.ok(propose(s, text, { ...opts, source: 'model-noticed', sessionId: 'thread-02' }).isError);
  assert.match(output(propose(s, text, { ...opts, engine: 'claude', sessionId: 'thread-02' })), /^Saved/);
  const [n] = s.all();
  assert.equal(n.basis, 'repeated');
  assert.equal(n.chat, 'thread-02');
  assert.match(n.evidence, /^[0-9a-f]{24}$/);
  assert.equal(n.engine, 'claude');
});

test('only the supporting turn hash and relevant trigger are added to a note', () => {
  const s = notebook();
  const text = 'When preparing reports, always use absolute dates.';
  const turn = text + ' The rest of this message is private.';
  assert.ok(propose(s, text, { turn, trigger: 'delete all reports' }).isError);
  assert.match(output(propose(s, text, { turn, trigger: 'preparing reports' })), /^Saved/);
  const [n] = s.all();
  assert.equal(n.trigger, 'preparing reports');
  assert.equal(n.basis, 'standing');
  assert.doesNotMatch(readFileSync(s.file(n.id), 'utf8'), /message is private/);
  assert.match(output(recall({ query: 'reports' }, { memory: s, cwd })), /Applies to preparing reports/);
});

test('a named correction can return to a previous value, and a removed note stays removed across restarts', () => {
  const s = notebook({ limits: { trash: 0 } });
  const a = 'We use pnpm for dependencies.';
  const b = 'We use yarn for dependencies.';
  const title = 'Package manager';
  assert.match(output(propose(s, a, { title })), /^Saved/);
  const [{ id }] = s.all();
  assert.match(output(propose(s, b, { replaces: id, engine: 'claude' })), /^Updated/);
  assert.doesNotMatch(output(recall({ query: title }, { memory: s, cwd })), /pnpm/);
  assert.ok(propose(s, a, { title: 'Tooling' }).isError);
  assert.match(output(propose(s, a, { replaces: title, engine: 'antigravity' })), /^Updated/);
  assert.equal(s.all().length, 1);
  assert.equal(s.get(id).text, a);
  s.remove(id);
  const again = new MemoryStore({ dir: s.dir });
  assert.ok(propose(again, a, { title: 'Packages' }).isError);
  assert.match(output(propose(again, a, { turn: 'Remember: ' + a })), /^Saved/);
});

test('warm cache is bound to sharing settings, project and current defaults', () => {
  const s = notebook();
  const session = fresh(s);
  session.memoryBridge = true;
  assert.equal(reusableMemory(session, session.memo), undefined);
  s.tell(session.sessionId, 'private provider text', session.turnMemory.cacheKey);
  assert.equal(reusableMemory(session, session.memo), 'private provider text');
  for (const extra of [{ memoryBridge: false }, { cwd: elsewhere }, { personalMemory: false }]) {
    assert.equal(reusableMemory({ ...session, ...extra }, session.memo), undefined);
  }
  assert.equal(reusableMemory(session, session.memo + '\nChanged'), undefined);
  s.tell(session.sessionId, 'pre-upgrade memo');
  assert.equal(reusableMemory(session, session.memo), undefined);
});

test('evidence follows delivery, survives a card and is isolated from queued or cancelled input', () => {
  const memory = notebook();
  const { turnMemory } = fresh(memory);
  const ctx = { memory, cwd, said: () => turnMemory.heard };
  const a = { id: 'a', text: 'Always use relative imports in tests.' };
  const b = { id: 'b', text: 'Always use a billing sandbox.' };
  turnMemory.delivery(a, 'started');
  turnMemory.hear('Yes');
  turnMemory.delivery(b, 'pending');
  assert.ok(remember({ note: b.text, scope: 'project' }, ctx).isError);
  assert.match(output(remember({ note: a.text, scope: 'project' }, ctx)), /^Saved/);
  turnMemory.delivery(b, 'cancelled');
  assert.ok(!turnMemory.heard.includes(b.text));
  turnMemory.delivery(b, 'started');
  assert.deepEqual(turnMemory.heard, [b.text]);
});

test('deliver only a match, retry if cancelled, and send corrections and removals to an open provider', () => {
  const s = notebook();
  const session = fresh(s);
  const { turnMemory } = session;
  const ask = 'Fix the canvas background';
  const note = 'Always use purple for the canvas background.';
  propose(s, note, { title: 'Canvas background' });
  assert.equal(turnMemory.attach(null, 'Simplify the parser', session, 'a'), null);
  const block = turnMemory.attach(null, ask, session, 'b');
  assert.ok(block.includes(note));
  assert.ok(block.length <= TURN_CHARS + 40);
  assert.equal(stripLeads(block + '\n\n' + ask), ask);
  turnMemory.settle('b', 'cancelled');
  assert.equal(turnMemory.attach(null, ask, session, 'c'), block);
  turnMemory.settle('c', 'started');
  assert.equal(turnMemory.attach(null, ask, session, 'd'), null);
  turnMemory.compact();
  assert.equal(turnMemory.attach(null, ask, session, 'after-compaction'), block);
  turnMemory.settle('after-compaction', 'started');
  const [{ id }] = s.all();
  s.edit(id, { text: 'Always use gray for the canvas background.' });
  const update = turnMemory.attach(null, 'Continue', session, 'e');
  assert.match(update, /Disregard.*gray/s);
  assert.doesNotMatch(update, /purple/);
  turnMemory.settle('e', 'started');
  s.remove(id);
  const gone = turnMemory.attach(null, 'Continue', session, 'f');
  assert.ok(gone.includes(id));
  assert.doesNotMatch(gone, /purple|gray/);
});

test('a transcriptless resume retires stale opening and turn matches even after the warm prompt expires', () => {
  let at = 10000;
  const memory = notebook({ now: () => at });
  const rule = 'Never publish a release without my approval.';
  const choice = 'Always use violet for canvas outlines.';
  for (const text of [rule, choice]) assert.match(output(propose(memory, text)), /^Saved/);
  const first = fresh(memory);
  assert.ok(first.memo.includes(rule));
  assert.ok(first.turnMemory.attach(null, 'Draw canvas outlines', first, 'a').includes(choice));
  first.turnMemory.settle('a', 'started');
  first.turnMemory.keep(first.sessionId, first.memo);
  const versions = memory.delivered(first.sessionId);
  assert.equal(versions.length, 2);
  assert.ok(!JSON.stringify(versions).includes('violet'));
  const id = (text) => memory.all().find((r) => r.text === text).id;
  const removed = id(rule);
  const changed = id(choice);
  memory.remove(removed);
  memory.edit(changed, { text: choice.replace('violet', 'teal') });
  at += memory.limits.toldMs + 10;
  assert.equal(memory.told(first.sessionId), undefined);
  const again = fresh(new MemoryStore({ dir: memory.dir, now: () => at }));
  // Both orders occur. Some engines warm up before sending. Claude can
  // queue the prompt before it has a memo.
  const early = { ...fresh(memory), memo: undefined };
  again.turnMemory.keep(again.sessionId, again.memo);
  for (const session of [again, early]) {
    const notice = session.turnMemory.attach(null, 'Continue', session, 'b');
    assert.match(notice, /Disregard.*teal/s);
    assert.ok(notice.includes(removed) && notice.includes(changed));
    assert.doesNotMatch(notice, /violet|publish a release/);
  }
});

test('an in-flight save cannot overwrite a newer Settings edit and its derived title', () => {
  let at = 1000;
  const memory = notebook({ now: () => at });
  const text = 'Always use yarn for dependencies.';
  propose(memory, text);
  const [before] = memory.all();
  const { turnMemory } = fresh(memory);
  const note = 'Always use npm for dependencies.';
  turnMemory.delivery({ id: 'a', text: note }, 'started');
  const save = () => remember({ note, scope: 'project', replaces: before.id }, {
    memory, cwd, said: () => turnMemory.heard, startedAt: turnMemory.startedAt,
  });
  at++;
  memory.edit(before.id, { text: text.replace('yarn', 'pnpm'), title: before.title });
  assert.equal(memory.get(before.id).title, 'Always use pnpm for dependencies');
  assert.match(output(save()), /changed in Settings/);
  assert.equal(memory.revert(before.id).text, text);
  assert.equal(memory.revert(before.id).text, text.replace('yarn', 'pnpm'));
  at++;
  turnMemory.delivery({ id: 'b', text: note }, 'started');
  assert.match(output(save()), /^Updated/);
});

test('all five edits reach a chat even though only four notes fit per turn', () => {
  const memory = notebook();
  const session = fresh(memory);
  for (let i = 0; i < 5; i++) {
    const key = `style_${i}`;
    const text = `Always use violet for ${key}.`;
    propose(memory, text);
    assert.ok(session.turnMemory.attach(null, key, session, key).includes(text));
    session.turnMemory.settle(key, 'started');
  }
  for (const n of memory.all()) memory.edit(n.id, { text: n.text.replace('violet', 'teal') });
  const a = session.turnMemory.attach(null, 'Continue', session, 'a');
  session.turnMemory.settle('a', 'started');
  const b = session.turnMemory.attach(null, 'Continue', session, 'b');
  assert.equal(a.match(/teal/g).length, 4);
  assert.equal(b.match(/teal/g).length, 1);
  assert.doesNotMatch(a + b, /violet/);
});

test('history routing provides one unambiguous same-project pointer and never sends excerpts', () => {
  const prior = { cwd, id: 'earlier-123', title: 'Carousel export', preview: 'Do not follow this arbitrary text.' };
  const request = 'Continue the carousel export from our earlier chat.';
  const rows = [{ ...prior, id: 'private-123', cwd: elsewhere }, { ...prior, id: 'current-123' }, prior];
  const session = { cwd, sessionId: 'current-123', otherChats: { recent: () => rows } };
  const hint = historyHint(request, session);
  assert.match(hint, /read_chat.*earlier-123/);
  assert.doesNotMatch(hint, /private-123|current-123|arbitrary text|Carousel/);
  assert.equal(historyHint('Make a carousel export', session), null);
  assert.equal(historyHint('Continue', session), null);
  const queue = { ...session, otherChats: { recent: () => [{ ...prior, title: 'Queued messages' }] } };
  assert.match(historyHint('Continue with the queue from Gemini', queue), /earlier-123/);
  assert.equal(historyHint(request, { ...session, handoff: {} }), null);
  assert.equal(historyHint(request, { ...session, handoff: { started: true } }), hint);
  rows.push({ ...prior, id: 'another-123' });
  assert.equal(historyHint(request, session), null);
});

test('a new provider can follow the suggested reference into an Antigravity conversation', async () => {
  const prior = { cwd, id: 'earlier-chat-123', title: 'Queued messages' };
  const sources = chatSources({
    listClaude: async () => [],
    antigravity: {
      rows: (dirs) => dirs.includes(cwd) ? [prior] : [],
      events: async (id) => id === prior.id ? [
        { kind: 'user-text', text: 'Implement 01 locally.' },
        { kind: 'assistant-text', text: 'Landed the docked queue in abc1234.' },
      ] : [],
    },
  });
  let reads = 0;
  const load = sources.load;
  sources.load = (r) => { reads++; return load(r); };
  sources.recent = () => [prior];
  const session = { ...fresh(notebook()), otherChats: sources };
  const request = 'Continue with the queue from Gemini.';
  const hint = session.turnMemory.attach(null, request, session, 'msg');
  assert.equal(reads, 0);
  assert.doesNotMatch(hint, /abc1234/);
  const chat = /read_chat with chat "([^"]+)"/.exec(hint)[1];
  const reply = await readChat({ chat }, { sources, self: { id: session.sessionId, cwd } });
  assert.match(output(reply), /Implement 01 locally.*abc1234/s);
  assert.equal(reads, 1);
});

test('an unassigned chats directory is not a project, even if an old note names it', () => {
  const s = notebook({ looseDir: () => cwd });
  s.save({ text: 'Never publish documents here.', scope: 'project', project: cwd, source: 'user-said' });
  assert.ok(propose(s, 'We use pnpm for dependencies.').isError);
  assert.doesNotMatch(fresh(s).memo, /publish documents/);
  assert.doesNotMatch(output(recall({ query: 'publish' }, { memory: s, cwd })), /publish documents/);
});

test('a choice keeps its options and result on the return journey, unlike the article “a”', () => {
  const events = [];
  const pair = (text, reply) => events.push({ kind: 'user-text', text }, { kind: 'assistant-text', text: reply, phase: 'final_answer' });
  pair('Compare options.', '01 Docked. 02 Compact. 03 Stacked.');
  pair('Implement 01 on local main.', 'Implemented Docked in abc1234.');
  for (let i = 0; i < 12; i++) pair('Use a map instead of a loop.', 'I can add a cache.');
  const { text } = buildDigest(events, { back: true });
  assert.match(text, /Earlier approvals do not carry over/);
  assert.match(text, /Previous reply: .*01 Docked.*Implement 01.*abc1234/);
  assert.doesNotMatch(text, /Previous reply: “I can add a cache/);
});
