// The evidence check keeps which value goes with which subject: a note that swaps them is not what the user said,
// though every word in it is theirs. Faithful wording, the whole rule or one half of it, still counts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MemoryStore } from '../../memory-store.mjs';
import { remember, saidByUser } from '../../memory-tools.mjs';

const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'canopy-unit-pairs-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let seq = 0;
function propose(said, note) {
  const dir = path.join(root, `n${++seq}`);
  const cwd = path.join(dir, 'project');
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
  const memory = new MemoryStore({ dir: path.join(dir, 'notes') });
  const r = remember({ note, scope: 'project' }, { cwd, memory, engine: 'codex', sessionId: 'c', said: () => [said] });
  return { saved: !r.isError, notes: memory.all().map((n) => n.text) };
}
const RULE = 'Always use tabs in Python and spaces in JavaScript.';

test('a swapped pairing is refused and nothing is saved', () => {
  for (const [said, note] of [
    [RULE, 'Always use spaces in Python and tabs in JavaScript.'],
    [RULE, 'Always use spaces in Python.'],
    [RULE, 'Always use tabs in JavaScript.'],
    ['Always use pnpm for installs and npm for publishing.', 'Always use npm for installs and pnpm for publishing.'],
    ['For JavaScript, always use spaces; for Python, always use tabs.', 'For Python, always use spaces; for JavaScript, always use tabs.'],
    ['Always release staging builds on Mondays and production builds on Fridays.', 'Always release production builds on Mondays and staging builds on Fridays.'],
  ]) {
    assert.deepEqual(propose(said, note), { saved: false, notes: [] }, note);
    assert.equal(saidByUser(note, [said]).said, '', note);
  }
});

test('faithful wording counts: the whole rule, one half of it, or its parts in another order', () => {
  for (const [said, note] of [
    [RULE, RULE],
    [RULE, 'Always use tabs in Python.'],
    [RULE, 'Always use spaces in JavaScript.'],
    [RULE, 'Always use spaces in JavaScript and tabs in Python.'],
    // The faithful wording of each swap refused above.
    ['Always use pnpm for installs and npm for publishing.', 'Always use pnpm for installs and npm for publishing.'],
    ['For JavaScript, always use spaces; for Python, always use tabs.', 'For JavaScript, always use spaces; for Python, always use tabs.'],
    ['Always release staging builds on Mondays and production builds on Fridays.', 'Always release staging builds on Mondays and production builds on Fridays.'],
    ['In Python, always use tabs.', 'Always use tabs in Python.'],
    ['Always keep answers short, and use bullet points.', 'Always keep answers short and use bullet points.'],
  ]) {
    const r = propose(said, note);
    assert.equal(r.saved, true, note);
    assert.deepEqual(r.notes, [note]);
  }
});
