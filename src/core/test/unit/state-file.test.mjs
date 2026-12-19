// state-file.mjs: state.json, read once and saved through a temp file. Only a missing file is a new install: one that
// cannot be read or understood is never written over, and a save that fails is said and tried again.
// Real files in a throwaway folder; no Electron.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { StateFile, StateUnreadableError } from '../../../state-file.mjs';
import { allowRead, allowWrite, denyRead, denyWrite } from '../helpers.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-state-'));
const locked = [];
after(() => {
  for (const p of locked) { try { allowRead(p); } catch { /* gone */ } try { allowWrite(p); } catch { /* not a folder */ } }
  fs.rmSync(root, { recursive: true, force: true });
});
let seq = 0;
const asRoot = process.getuid?.() === 0 && 'root reads and writes anything';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fixture(contents, opts = {}) {
  const dir = path.join(root, `s${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'state.json');
  if (contents !== undefined) fs.writeFileSync(file, contents);
  const problems = [];
  const logs = [];
  const state = new StateFile({ file, saveMs: 5, retryMs: [20], log: (m) => logs.push(m), onProblem: (p) => problems.push(p), ...opts });
  return { dir, file, state, problems, logs };
}
const ORIGINAL = JSON.stringify({ memoryBridge: true, projects: ['/one', '/two'], handoffs: { demo: true }, accounts: { demo: true } });

test('no file is a new install; a save lands, and the next launch reads it', async () => {
  const { file, state, problems } = fixture();
  assert.deepEqual(state.load(), {});
  assert.equal(state.fresh, true);
  assert.equal(await state.save({ projects: ['/a'] }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { projects: ['/a'] });
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  const next = new StateFile({ file });
  assert.deepEqual([next.load().projects, next.fresh], [['/a'], false]);
  assert.deepEqual(problems, []);
});

test('a file that is there but cannot be read is never written over, and is all there once it reads', { skip: asRoot }, async () => {
  const { file, state, problems } = fixture(ORIGINAL);
  denyRead(file);
  locked.push(file);
  assert.deepEqual(state.load(), {}, 'Canopy runs on defaults');
  assert.equal(state.fresh, false, 'not a new install');
  assert.equal(state.problem.kind, 'unreadable');
  assert.equal(problems.length, 1);
  // The window's size, then a quit: nothing reaches the disk, and the caller is told.
  assert.equal(await state.save({ window: { width: 600 } }), false);
  await assert.rejects(state.save({ memoryBridge: false }, { wait: true }), StateUnreadableError);
  await state.settled();
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  allowRead(file);
  assert.equal(fs.readFileSync(file, 'utf8'), ORIGINAL, 'byte for byte');
  // Try Again: it reads now, and its contents are the state from here on.
  assert.deepEqual(state.retry(), { ok: true });
  assert.deepEqual(state.load(), JSON.parse(ORIGINAL));
  assert.equal(state.problem, null);
  assert.equal(problems.at(-1), null, 'the window is told it is put right');
  await state.settled();
  assert.equal(fs.readFileSync(file, 'utf8'), ORIGINAL, 'what changed on defaults is not saved over it');
  assert.equal(await state.save({ window: { width: 700 } }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).projects, ['/one', '/two']);
});

test('Try Again while it still cannot be read changes nothing', { skip: asRoot }, async () => {
  const { file, state } = fixture(ORIGINAL);
  denyRead(file);
  locked.push(file);
  state.load();
  const r = state.retry();
  assert.equal(r.ok, false);
  assert.equal(r.problem.kind, 'unreadable');
  assert.equal(await state.save({ projects: [] }), false);
  allowRead(file);
  assert.equal(fs.readFileSync(file, 'utf8'), ORIGINAL);
});

test('a file that cannot be understood is copied aside byte for byte and held until Start Fresh', async () => {
  for (const junk of ['{ "projects": ["/one", ', 'null', '[]', '"text"', '7']) {
    const { file, state, problems } = fixture(junk);
    assert.deepEqual(state.load(), {}, junk);
    assert.deepEqual(state.problem, { kind: 'damaged', reason: 'not Canopy’s saved state', backup: `${file}.bak` }, junk);
    assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), junk);
    assert.equal(await state.save({ projects: ['/new'] }), false, junk);
    assert.equal(fs.readFileSync(file, 'utf8'), junk, 'held');
    assert.equal(state.retry().ok, false, 'still not state');
    assert.deepEqual(await state.startFresh(), { ok: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { projects: ['/new'] }, 'this run’s settings are saved');
    assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), junk, 'and the copy stays');
    assert.equal(problems.at(-1), null);
  }
  // An older copy is never replaced by a newer one.
  const { file, state } = fixture('first junk');
  fs.writeFileSync(`${file}.bak`, 'an older copy');
  state.load();
  assert.match(state.problem.backup, /state\.json\.\d+\.bak$/);
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), 'an older copy');
  assert.equal(fs.readFileSync(state.problem.backup, 'utf8'), 'first junk');
  // Start Fresh is only for a file whose copy is safe.
  const fine = fixture(ORIGINAL);
  fine.state.load();
  assert.deepEqual(await fine.state.startFresh(), { ok: false });
});

test('a save that fails is said once, kept, and tried again until it lands; a waited save rejects', { skip: asRoot }, async () => {
  const { dir, file, state, problems } = fixture(ORIGINAL);
  state.load();
  denyWrite(dir);
  locked.push(dir);
  await assert.rejects(state.save({ memoryBridge: false }, { wait: true }));
  assert.equal(state.load().memoryBridge, false, 'this run goes by what was chosen');
  assert.equal(state.problem.kind, 'unsaved');
  assert.equal(await state.save({ projects: ['/two', '/one'] }), false);
  assert.equal(problems.filter(Boolean).length, 1, 'said once, not at every try');
  await sleep(60);
  allowWrite(dir);
  for (let i = 0; i < 50 && state.problem; i++) await sleep(10);
  assert.equal(state.problem, null);
  assert.equal(problems.at(-1), null);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([saved.memoryBridge, saved.projects], [false, ['/two', '/one']], 'the next launch reads what was chosen');
});

test('onLoad: a patch it returns is saved before anything else, and only for a file that was read', async () => {
  const seen = [];
  const onLoad = (s, info) => { seen.push(info.fresh); return s.onboarded === undefined ? { onboarded: false } : null; };
  const a = fixture(undefined, { onLoad });
  a.state.load();
  await a.state.settled();
  assert.deepEqual(JSON.parse(fs.readFileSync(a.file, 'utf8')), { onboarded: false });
  const b = fixture('nope', { onLoad });
  b.state.load();
  assert.deepEqual(seen, [true], 'not for a file that could not be understood');
});

test('a privacy switch is answered once on disk; turned off it counts at once even when the disk refuses, turned on it does not', { skip: asRoot }, async () => {
  const { dir, file, state } = fixture(ORIGINAL);
  assert.deepEqual(await state.choose('memoryBridge', false, false), { saved: true, kept: true });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).memoryBridge, false);
  denyWrite(dir);
  locked.push(dir);
  // On, with the folder read-only: put back, so this run does not share what the next launch would not.
  assert.deepEqual(await state.choose('memoryBridge', true, false), { saved: false, kept: false });
  assert.equal(state.load().memoryBridge, false);
  assert.deepEqual(await state.choose('other', true, false), { saved: false, kept: false });
  assert.equal(Object.hasOwn(state.load(), 'other'), false);
  allowWrite(dir);
  assert.deepEqual(await state.choose('memoryBridge', true, false), { saved: true, kept: true });
  // Off, with the folder read-only again: not saved, said so, and off for this run all the same.
  denyWrite(dir);
  assert.deepEqual(await state.choose('memoryBridge', false, false), { saved: false, kept: true });
  assert.equal(state.load().memoryBridge, false);
  assert.equal(new StateFile({ file }).load().memoryBridge, true, 'a launch now would share: so the window is not told it was saved');
  allowWrite(dir);
  for (let i = 0; i < 50 && state.problem; i++) await sleep(10);
  assert.equal(state.problem, null);
  assert.equal(new StateFile({ file }).load().memoryBridge, false, 'the opt-out reaches the disk by itself, and the next launch keeps it');
});

test('a privacy switch on a file that could not be read is not said to be saved', { skip: asRoot }, async () => {
  const { file, state } = fixture(ORIGINAL);
  denyRead(file);
  locked.push(file);
  assert.deepEqual(await state.choose('memoryBridge', false, false), { saved: false, kept: true });
  allowRead(file);
  assert.equal(fs.readFileSync(file, 'utf8'), ORIGINAL);
});
