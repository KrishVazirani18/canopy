// renderer/src/lib/stored.ts and choices.ts: a value in localStorage of the wrong shape, read as the window's code
// loads (before anything is drawn), never stops the window: it is set aside, and the rest of an older Canopy's
// choices still count. Plain TypeScript, run by node as it is, with a stand-in localStorage.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const items = new Map();
globalThis.localStorage = {
  getItem: (k) => (items.has(k) ? items.get(k) : null),
  setItem: (k, v) => { items.set(k, String(v)); },
  removeItem: (k) => { items.delete(k); },
};
const { readStored, isRecord, isStrings } = await import('../../../../renderer/src/lib/stored.ts');
let fresh = 0;
// choices.ts reads what is saved as it loads: each case loads a copy of its own.
async function loadChoices(saved) {
  items.clear();
  if (saved !== undefined) items.set('canopy.choices', saved);
  return (await import(`../../../../renderer/src/lib/choices.ts?case=${++fresh}`)).choices;
}

test('choices of the wrong shape are set aside, and the window starts on the defaults', async () => {
  for (const bad of ['null', '[]', '[1,2]', '"text"', '7', 'true', '{ not json']) {
    const choices = await loadChoices(bad);
    assert.deepEqual({ ...choices }, { codeMode: true }, bad);
    assert.equal(items.has('canopy.choices'), false, `${bad} is removed, so it cannot stop the next launch either`);
    choices.model = 'opus';
    assert.deepEqual(JSON.parse(items.get('canopy.choices')), { codeMode: true, model: 'opus' }, 'and saving works again');
  }
  assert.deepEqual({ ...(await loadChoices(undefined)) }, { codeMode: true }, 'nothing saved');
});

test('an older Canopy’s choices still count, a field of the wrong type is left out, and unknown fields are kept', async () => {
  const old = { model: 'opus', effort: 'high', fast: true, mode: 'default', codex: { model: 'gpt-5', effort: 'low' } };
  assert.deepEqual({ ...(await loadChoices(JSON.stringify(old))) }, { ...old, codeMode: true });
  assert.deepEqual({ ...(await loadChoices(JSON.stringify({ codeMode: false }))) }, { codeMode: false }, 'Code Mode turned off stays off');
  const mixed = { model: 5, effort: 'max', fast: 'yes', codex: 'gpt-5', antigravity: { model: 'gemini', fast: 1, extra: 'x' }, engine: null, later: { kept: true } };
  assert.deepEqual({ ...(await loadChoices(JSON.stringify(mixed))) }, { effort: 'max', antigravity: { model: 'gemini', extra: 'x' }, later: { kept: true }, codeMode: true });
});

test('readStored: only what the reader accepts, else the fallback, with the bad value removed', () => {
  items.clear();
  const list = (v) => (isStrings(v) ? v : undefined);
  assert.deepEqual(readStored('k', list, () => []), [], 'nothing saved');
  items.set('k', '["a","b"]');
  assert.deepEqual(readStored('k', list, () => []), ['a', 'b']);
  for (const bad of ['null', '{}', '[1]', 'nope', '"a"']) {
    items.set('k', bad);
    assert.deepEqual(readStored('k', list, () => []), [], bad);
    assert.equal(items.has('k'), false, bad);
  }
  items.set('k', '{"a":1}');
  assert.deepEqual(readStored('k', () => { throw new Error('a reader that breaks'); }, () => 'fallback'), 'fallback');
  assert.deepEqual([isRecord(null), isRecord([]), isRecord({})], [false, false, true]);
  const blocked = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() {}, removeItem() {} };
  try { assert.equal(readStored('k', list, () => 'fallback'), 'fallback', 'storage that cannot be read'); } finally { globalThis.localStorage = blocked; }
});
