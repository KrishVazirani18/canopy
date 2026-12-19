// chat-search.mjs: ⌘K's search inside every chat. What an edit took out of a conversation stays in the saved file, but
// it is no longer part of the chat, so it must not be found; and a conversation an edit replaced is not searched at all.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { searchChats } from '../../../chat-search.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-search-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const configDir = path.join(root, 'config');
const work = path.join(root, 'work');
const folder = path.join(configDir, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(folder, { recursive: true });

let n = 0;
const at = () => new Date(1760000000000 + ++n * 1000).toISOString();
const user = (uuid, parentUuid, text) => ({ type: 'user', uuid, parentUuid, timestamp: at(), origin: { kind: 'human' }, message: { role: 'user', content: text } });
const reply = (uuid, parentUuid, text) => ({ type: 'assistant', uuid, parentUuid, timestamp: at(), message: { role: 'assistant', content: [{ type: 'text', text }] } });
// The folder's time is moved on with every file, as it is when chats are written seconds apart. Windows' clock moves
// in steps of up to ~15 ms, so files written in a row by a test can leave the folder's time where it was, and the
// search's folder cache (keyed by that time) would rightly take the folder as unchanged.
let folderTime = Date.now() / 1000;
const save = (id, rows) => {
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  folderTime += 1;
  fs.utimesSync(folder, folderTime, folderTime);
};
const find = (q, opts) => searchChats(q, [work], { configDir, ...opts });

test('a message that was edited away, and the reply to it, are not found; what replaced them is', async () => {
  // "tangerine" was asked about, then that message was edited to ask about "kumquat" instead.
  save('edited', [
    user('u1', null, 'tell me about citrus fruit'), reply('a1', 'u1', 'Citrus fruit covers many kinds.'),
    user('u2', 'a1', 'what about the tangerine'), reply('a2', 'u2', 'The tangerine is small and sweet.'),
    { type: 'last-prompt', lastPrompt: 'what about the tangerine' },
    user('u2b', 'a1', 'what about the kumquat'), reply('a2b', 'u2b', 'The kumquat is eaten whole.'),
  ]);
  assert.deepEqual(await find('tangerine'), []);
  const hits = await find('kumquat');
  assert.deepEqual(hits.map((h) => [h.sessionId, h.role, h.uuid]), [['edited', 'canopy', 'a2b'], ['edited', 'you', 'u2b']]);
  assert.equal((await find('citrus')).length, 2, 'what came before the edit is still part of the chat');
});

test('a chat that was never edited is searched whole, with or without links between its rows', async () => {
  save('plain', [user('p1', null, 'where is the persimmon'), reply('p2', 'p1', 'The persimmon is on the shelf.')]);
  assert.equal((await find('persimmon')).length, 2);
  // An older transcript: rows with ids but nothing saying what they follow.
  save('old', [
    { type: 'user', uuid: 'o1', timestamp: at(), message: { role: 'user', content: 'find the quince' } },
    { type: 'assistant', uuid: 'o2', parentUuid: 'o1', timestamp: at(), message: { role: 'assistant', content: [{ type: 'text', text: 'The quince is here.' }] } },
  ]);
  assert.equal((await find('quince')).length, 2);
});

test('a conversation an edit replaced is not searched', async () => {
  save('superseded', [user('s1', null, 'the old first message about durian'), reply('s2', 's1', 'Durian it is.')]);
  assert.equal((await find('durian')).length, 2);
  assert.deepEqual(await find('durian', { skip: new Set(['superseded']) }), []);
  assert.equal((await find('persimmon', { skip: new Set(['superseded']) })).length, 2, 'only that one is left out');
});

test('a message that carried something for the model only is found by its own words, never by that', async () => {
  // What Canopy puts first in a message (core/notes.mjs, core/handoff.mjs): a block of its own, before the words.
  const note = { type: 'text', text: '<system-reminder>\n<canopy_note>\nThe user undid your changes to src/pomelo.ts. Don\'t redo them unless the user asks.\n</canopy_note>\n</system-reminder>' };
  const digest = { type: 'text', text: '<system-reminder>\n<canopy_handoff>\nThis chat continues one about the yuzu.\n</canopy_handoff>\n</system-reminder>' };
  save('noted', [
    user('n1', null, [digest, { type: 'text', text: 'carry on with the satsuma' }]), reply('n2', 'n1', 'On it.'),
    user('n3', 'n2', [note, { type: 'text', text: 'now look at the clementine' }]), reply('n4', 'n3', 'Looking.'),
    user('n5', 'n4', [note]), reply('n6', 'n5', 'Nothing was said.'),
  ]);
  assert.deepEqual((await find('clementine')).map((h) => [h.sessionId, h.role, h.uuid, h.snippet]), [['noted', 'you', 'n3', 'now look at the clementine']]);
  assert.deepEqual((await find('satsuma')).map((h) => [h.uuid, h.snippet]), [['n1', 'carry on with the satsuma']]);
  assert.deepEqual(await find('pomelo'), [], 'the note is not something that was said');
  assert.deepEqual(await find('yuzu'), [], 'nor is a moved chat\'s digest');
});

test('only imported chats are searchable in a folder outside the project list', async () => {
  save('external-one', [user('e1', null, 'Search for damsons here')]);
  save('external-two', [user('e2', null, 'Search for damsons elsewhere')]);
  const imported = [{ id: 'external-one', cwd: work }];
  const matches = await searchChats('damsons', [], { configDir, imported });
  assert.deepEqual(matches.map(m => [m.sessionId, m.cwd]), [['external-one', work]]);
});

test('a chat moved to another maker is found by what was said on Claude, as the chat it is listed as', async () => {
  // Claude session "claude-part" was moved to Codex ("codex-head"): the sidebar lists the thread by its head.
  save('claude-part', [
    user('m1', null, 'We named the feature Raincloud42'), reply('m2', 'm1', 'Raincloud42 it is.'),
    user('m3', 'm2', 'and the old name was Drizzle7'), reply('m4', 'm3', 'Noted.'),
    user('m3b', 'm2', 'and the codename is Mist9'), reply('m4b', 'm3b', 'Noted Mist9.'),
  ]);
  const route = new Map([['claude-part', 'codex-head']]);
  const hits = await find('raincloud42', { route });
  assert.deepEqual(hits.map((h) => [h.sessionId, h.uuid]), [['codex-head', 'm2'], ['codex-head', 'm1']]);
  assert.deepEqual(await find('drizzle7', { route }), [], 'what an edit took out of that part stays out');
  assert.equal((await find('mist9', { route })).length, 2);
  assert.deepEqual(await find('raincloud42', { route, skip: new Set(['claude-part']) }), [], 'a part an edit replaced is not searched');
});

test('a transcript past 40 MiB is searched too, read a piece at a time', async () => {
  // Big tool output, as a long agentic chat writes it: a few huge lines, then the message searched for.
  const file = path.join(folder, 'huge.jsonl');
  const fd = fs.openSync(file, 'w');
  const blob = 'x'.repeat(1024 * 1024);
  let prev = null;
  for (let i = 0; i < 42; i++) {
    const row = { type: 'user', uuid: `t${i}`, parentUuid: prev, timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `c${i}`, content: blob }] } };
    fs.writeSync(fd, JSON.stringify(row) + '\n');
    prev = `t${i}`;
  }
  fs.writeSync(fd, JSON.stringify(user('last', prev, 'the elderberry is in the last message')) + '\n');
  fs.closeSync(fd);
  assert.ok(fs.statSync(file).size > 42 * 1024 * 1024);
  const hits = await find('elderberry');
  assert.deepEqual(hits.map((h) => [h.sessionId, h.uuid]), [['huge', 'last']]);
  fs.rmSync(file);
});
