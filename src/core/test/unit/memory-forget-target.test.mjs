// forget removes only a note the user asked to forget: the model names the note, but one of the user's own requests
// has to name it, and fit no other note as well. Wrong, ambiguous and exact targets, a request that names no note,
// and Undo. Real notes in a throwaway folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MemoryStore } from '../../memory-store.mjs';
import { FORGOT_RE, forget, remember } from '../../memory-tools.mjs';

const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'canopy-unit-forget-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let seq = 0;
function notebook() {
  const dir = path.join(root, `n${++seq}`);
  const cwd = path.join(dir, 'project');
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
  const memory = new MemoryStore({ dir: path.join(dir, 'notes') });
  const keep = (text, chat = 'earlier') => {
    const r = remember({ note: text, scope: 'project' }, { cwd, memory, engine: 'codex', sessionId: chat, said: () => [text] });
    assert.ok(!r.isError, r.content[0].text);
    return memory.all().find((n) => n.text === text);
  };
  const ask = (note, said, chat = 'now') => forget({ note: note.id }, { memory, cwd, sessionId: chat, said: () => [said] });
  return { memory, keep, ask, texts: () => memory.all().map((n) => n.text).sort() };
}
const out = (r) => r.content[0].text;

test('the wrong note named by the model is kept: the user asked about another', () => {
  const { keep, ask, texts } = notebook();
  const review = keep('Never merge changes before review.');
  keep('Always use dark mode in the editor.');
  const r = ask(review, 'Forget the note about dark mode.');
  assert.equal(r.isError, true);
  assert.match(out(r), /does not name "[^"]+"\. Ask the user which note they mean/);
  assert.equal(FORGOT_RE.exec(out(r)), null, 'no removal row');
  assert.deepEqual(texts(), ['Always use dark mode in the editor.', 'Never merge changes before review.']);
});

test('a request that fits two notes as well removes neither, and lists both', () => {
  const { keep, ask, texts } = notebook();
  const editor = keep('Always use dark mode in the editor.');
  const terminal = keep('Always use dark mode in the terminal.');
  const r = ask(editor, 'Forget the dark mode note.');
  assert.equal(r.isError, true);
  assert.match(out(r), /fits more than one note: .*\[id [a-z0-9]+\].*\[id [a-z0-9]+\]\. Ask the user which one/);
  assert.ok(out(r).includes(editor.id) && out(r).includes(terminal.id));
  assert.equal(texts().length, 2);
});

test('the exact note is removed, and Undo brings it back', () => {
  const { memory, keep, ask, texts } = notebook();
  const editor = keep('Always use dark mode in the editor.');
  keep('Always use dark mode in the terminal.');
  keep('Never merge changes before review.');
  const r = ask(editor, 'Forget the dark mode note for the editor.');
  assert.match(out(r), /^Removed from memory/);
  assert.deepEqual(FORGOT_RE.exec(out(r)).slice(1, 2), [editor.id]);
  assert.deepEqual(texts(), ['Always use dark mode in the terminal.', 'Never merge changes before review.']);
  assert.equal(memory.restore(editor.id).text, 'Always use dark mode in the editor.', 'Undo');
  assert.equal(texts().length, 3);
  // One request can name two notes, each by words of its own.
  const review = memory.all().find((n) => n.text.startsWith('Never merge'));
  const both = 'Forget the editor dark mode note and the review rule.';
  assert.match(out(ask(editor, both)), /^Removed/);
  assert.match(out(ask(review, both)), /^Removed/);
  assert.deepEqual(texts(), ['Always use dark mode in the terminal.']);
});

test('“forget that” names no note: only the one this chat saved last goes', () => {
  const { keep, ask, texts } = notebook();
  const old = keep('Never merge changes before review.', 'earlier');
  const mine = keep('Always use dark mode in the editor.', 'now');
  assert.equal(ask(old, 'Forget that.').isError, true, 'not a note from another chat');
  assert.equal(ask(mine, 'Forget that.', 'someone-else').isError, true, 'nor this chat’s note from another chat');
  assert.match(out(ask(mine, 'Forget that.')), /^Removed/);
  assert.deepEqual(texts(), ['Never merge changes before review.']);
});
