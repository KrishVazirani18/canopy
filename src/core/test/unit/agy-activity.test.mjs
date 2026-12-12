// agy-activity.mjs: Canopy's own ledger of the Antigravity turns it ran. Real files in a throwaway folder; agy's own
// files are never involved.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { AgyActivity, agyActivity } from '../../../agy-activity.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-agy-activity-'));
after(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;
const NOW = new Date(2026, 11, 11, 12).getTime();
const MIN = 60_000;
const usage = (i, cr, cw, o, th = 0) => ({ inputTokens: i, cacheReadInputTokens: cr, cacheCreationInputTokens: cw, outputTokens: o, thinkingTokens: th });
const fresh = (opts = {}) => {
  const file = path.join(root, `d${++seq}`, 'agy-activity.jsonl'); // the folder does not exist yet
  const logs = [];
  return { file, logs, make: (over = {}) => new AgyActivity({ file: () => file, now: () => NOW, log: (m) => logs.push(m), ...opts, ...over }) };
};
const lines = (file) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('a turn is kept with its span, chat, account, model, effort and tokens, and survives a restart', async () => {
  const { file, make } = fresh();
  const a = make();
  assert.equal(a.record({ chat: 'c1', account: 'antigravity-default', model: 'gemini-4-neon', effort: 'high', from: NOW - 5 * MIN, to: NOW - 4 * MIN, usage: usage(100, 20, 5, 50, 30), turn: 't1' }), true);
  await a.flush();
  const rows = lines(file);
  assert.equal(rows.length, 2, 'a first line says when counting began, then one line per turn');
  assert.ok(rows[0].began > 0);
  assert.deepEqual(rows[1], { c: 'c1', a: 'antigravity-default', m: 'gemini-4-neon', e: 'high', f: NOW - 5 * MIN, t: NOW - 4 * MIN, i: 't1', u: [100, 20, 5, 50, 30] });
  const b = make(); // a restart
  assert.deepEqual(b.turns(), [{ chat: 'c1', account: 'antigravity-default', model: 'gemini-4-neon', effort: 'high', from: NOW - 5 * MIN, to: NOW - 4 * MIN, turn: 't1', use: [100, 20, 5, 50, 30] }]);
  assert.equal(b.began(), rows[0].began);
  assert.ok(!readFileSync(file, 'utf8').includes('"text"'), 'no chat text is a field of the ledger');
});

test('writes are appended: a second turn adds one line and never rewrites the file', async () => {
  const { file, make } = fresh();
  const a = make();
  a.record({ chat: 'c1', model: 'm', from: NOW - 2 * MIN, to: NOW - MIN, usage: usage(1, 0, 0, 1), turn: 't1' });
  await a.flush();
  const before = readFileSync(file, 'utf8');
  a.record({ chat: 'c1', model: 'm', from: NOW - MIN, to: NOW, usage: usage(2, 0, 0, 2), turn: 't2' });
  await a.flush();
  const after = readFileSync(file, 'utf8');
  assert.ok(after.startsWith(before), 'the earlier lines are untouched');
  assert.equal(after.slice(before.length).trim().split('\n').length, 1);
});

test('the same turn twice is one; a turn with no span and no tokens, or no chat, is not kept', async () => {
  const { make } = fresh();
  const a = make();
  const t = { chat: 'c1', model: 'm', from: NOW - MIN, to: NOW, usage: usage(1, 0, 0, 1), turn: 't1' };
  assert.deepEqual([a.record(t), a.record(t)], [true, false]);
  assert.equal(a.record({ chat: 'c1', to: NOW, usage: null }), false);
  assert.equal(a.record({ chat: 'c1', to: NOW, usage: usage(0, 0, 0, 0) }), false);
  assert.equal(a.record({ chat: '', from: NOW - MIN, to: NOW }), false);
  assert.equal(a.record({ chat: 'c2', from: NOW - MIN, to: NOW, turn: 'x' }), true, 'time alone (an interrupted turn) is kept');
  assert.equal(a.turns().length, 2);
  await a.flush();
});

test('old days are pruned when the file is read, and the file is tidied once; bad lines are dropped, good ones kept', async () => {
  const { file, make, logs } = fresh();
  const old = NOW - 70 * 24 * 60 * MIN, recent = NOW - 3 * 24 * 60 * MIN;
  const row = (o) => JSON.stringify(o);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, [
    row({ began: old }), row({ c: 'gone', t: old, f: old - MIN, u: [1, 0, 0, 1, 0] }),
    'not json', row({ c: 'kept', a: 'acct', m: 'gemini-4-neon', t: recent, f: recent - MIN, u: [10, 0, 0, 5, 0], i: 'k1' }),
    row({ c: 'kept', t: recent, f: recent - MIN, u: [10, 0, 0, 5, 0], i: 'k1' }), // a duplicate
    row({ c: 'x'.repeat(200), t: recent }), row({ t: recent }), '',
  ].join('\n') + '\n');
  const a = make();
  assert.deepEqual(a.turns().map((t) => t.chat), ['kept']);
  await a.flush();
  assert.deepEqual(lines(file).map((r) => r.c ?? 'header'), ['header', 'kept']);
  assert.equal(lines(file)[0].began, old, 'when counting began is not forgotten by pruning');
  assert.deepEqual(logs, []);
  const mtime = readFileSync(file, 'utf8');
  const b = make(); b.turns(); await b.flush();
  assert.equal(readFileSync(file, 'utf8'), mtime, 'an already tidy file is left as it is');
});

test('nothing throws: an unwritable place, a garbage value, a missing file function', async () => {
  const blocked = path.join(root, 'blocker');
  writeFileSync(blocked, 'a file where a folder should be');
  const logs = [];
  const a = new AgyActivity({ file: () => path.join(blocked, 'sub', 'ledger.jsonl'), now: () => NOW, log: (m) => logs.push(m) });
  assert.equal(a.record({ chat: 'c1', from: NOW - MIN, to: NOW, usage: usage(1, 0, 0, 1) }), true, 'still counted in memory');
  await a.flush();
  assert.ok(logs.some((m) => /write failed/.test(m)));
  assert.doesNotThrow(() => a.record(undefined));
  assert.doesNotThrow(() => a.record({ chat: 'c', usage: 'junk', from: 'x', to: {} }));
  const none = new AgyActivity();
  assert.equal(none.record({ chat: 'c1', from: NOW - MIN, to: NOW }), true);
  assert.deepEqual(none.turns().map((t) => t.chat), ['c1']);
  await none.flush();
  assert.deepEqual(agyActivity(null), { runs: [], costs: [] });
  assert.deepEqual(new AgyActivity({ file: () => { throw new Error('boom'); } }).turns(), []);
});

test('a turn longer than a day has tokens but no working time', () => {
  const { make } = fresh();
  const a = make();
  a.record({ chat: 'c1', from: NOW - 3 * 24 * 60 * MIN, to: NOW, usage: usage(1, 0, 0, 1), turn: 'long' });
  assert.deepEqual(agyActivity(a), { runs: [], costs: [{ chat: 'c1', at: NOW, usd: null }] });
});

test('agyActivity answers as codexActivity does: spans, and each turn priced when read', () => {
  const { make } = fresh();
  const a = make();
  a.record({ chat: 'c1', model: 'gemini-4-neon', from: NOW - 10 * MIN, to: NOW - 8 * MIN, usage: usage(1e6, 0, 0, 1e6, 500), turn: 't1' });
  a.record({ chat: 'c2', model: 'claude-opus-5-5', from: NOW - 7 * MIN, to: NOW - 6 * MIN, usage: usage(10, 0, 0, 10), turn: 't2' });
  a.record({ chat: 'c1', model: 'gemini-4-neon', from: NOW - 3 * 24 * 60 * MIN - MIN, to: NOW - 3 * 24 * 60 * MIN, usage: usage(1e6, 0, 0, 0), turn: 't0' });
  const today = agyActivity(a, { since: NOW - 60 * MIN });
  assert.deepEqual(today.runs, [{ chat: 'c1', from: NOW - 10 * MIN, to: NOW - 8 * MIN }, { chat: 'c2', from: NOW - 7 * MIN, to: NOW - 6 * MIN }]);
  assert.deepEqual(today.costs.map((c) => [c.chat, c.usd]), [['c1', 18], ['c2', null]], 'thinking is inside the output: 3 + 15, not more; a model with no price is null');
  const one = agyActivity(a, { thread: 'c1' });
  assert.equal(one.runs.length, 2);
  assert.deepEqual(one.costs.map((c) => c.usd), [18, 3]);
});

test('agyActivity prices a turn noted as on a Cloud project from the Cloud list and a key from the Gemini API list', () => {
  const { make } = fresh();
  const a = make();
  a.record({ chat: 'c1', account: 'antigravity-default', model: 'gemini-3.7-flash', to: NOW - MIN, usage: usage(1e6, 0, 0, 1e6, 0), turn: 't1', billing: 'cloud' });
  a.record({ chat: 'c2', account: 'antigravity-key-1', model: 'gemini-3.7-flash', to: NOW - MIN, usage: usage(1e6, 0, 0, 1e6, 0), turn: 't2', billing: 'api' });
  assert.deepEqual(agyActivity(a, { since: NOW - 60 * MIN }).costs.map((c) => [c.chat, c.usd]), [['c1', 4.5], ['c2', null]]);
});

test('how a turn was billed is kept with it through a restart', async () => {
  const { file, make } = fresh();
  const a = make();
  a.record({ chat: 'c1', account: 'antigravity-default', model: 'gemini-4-carbon', to: NOW - MIN, usage: usage(1, 0, 0, 1), turn: 't1', billing: 'cloud' });
  a.record({ chat: 'c2', account: 'antigravity-default', model: 'gemini-4-carbon', to: NOW - MIN, usage: usage(1, 0, 0, 1), turn: 't2', billing: 'nonsense' });
  await a.flush();
  assert.deepEqual(lines(file).filter((l) => l.c).map((l) => l.b ?? null), ['cloud', null]);
  assert.deepEqual(make().turns().map((t) => t.billing ?? null), ['cloud', null]);
});
