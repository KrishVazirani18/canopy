// Keeping Antigravity current (src/core/agy-upkeep.mjs, and the Upkeep class of upkeep.mjs run a third time). Every
// command goes through a stand-in: `agy update` is never run here, and no agy is started.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { core } from '../helpers.mjs';

const Y = await core('agy-upkeep.mjs');
const missing = Y.__missing ? `agy-upkeep.mjs: ${Y.__missing}` : false;
const MIN = 60_000;

test('the oldest agy Canopy drives, and what a chat on an older one answers', { skip: missing }, () => {
  assert.equal(Y.AGY_MIN_VERSION, '1.5.22');
  assert.equal(Y.agyTooOld('1.5.21'), true);
  assert.equal(Y.agyTooOld('1.4.99'), true);
  assert.equal(Y.agyTooOld('1.5.22'), false);
  assert.equal(Y.agyTooOld('1.5.29'), false);
  assert.equal(Y.agyTooOld('2.0.0'), false);
  assert.equal(Y.agyTooOld(null), false, 'a version that could not be read blocks nothing');
  assert.equal(Y.agyTooOld('(unknown)'), false);
  assert.equal(Y.AGY_TOO_OLD, 'Antigravity is too old for this version of Canopy. Canopy is updating it. Try again in a minute.');
});

function fakeRun(versions, updateOut = { ok: true, stdout: '' }) {
  const seen = [];
  return {
    seen,
    runFn: async (cmd, args, opts) => {
      seen.push({ cmd, args: args.join(' '), timeoutMs: opts?.timeoutMs, env: opts?.env, cwd: opts?.cwd });
      if (args[0] === '--version') { const v = versions.shift(); return v ? { ok: true, stdout: `${v}\n`, stderr: '' } : { ok: false, stdout: '', stderr: '' }; }
      return { stdout: '', stderr: '', ...updateOut };
    },
  };
}
const SHELL = { PATH: '/Users/someone/.local/bin:/usr/bin', HOME: '/Users/someone', GEMINI_API_KEY: 'AIzaSy-from-the-shell', CLAUDECODE: '1' };

test('updateAgy runs agy’s own `agy update` and judges by the version before and after, never by the wording', { skip: missing }, async () => {
  let f = fakeRun(['1.5.29', '1.5.31'], { ok: true, stdout: 'Update successful! Please restart agy.' });
  assert.deepEqual(await Y.updateAgy({ agyPath: '/Users/someone/.local/bin/agy', env: SHELL, runFn: f.runFn, cwd: '/tmp/canopy-agy' }), { result: 'updated', from: '1.5.29', to: '1.5.31' });
  assert.deepEqual(f.seen.map((s) => `${s.cmd} ${s.args}`), ['/Users/someone/.local/bin/agy --version', '/Users/someone/.local/bin/agy update', '/Users/someone/.local/bin/agy --version']);
  assert.equal(f.seen[1].timeoutMs, 10 * MIN);
  assert.equal(f.seen[1].cwd, '/tmp/canopy-agy', 'run in Canopy’s scratch folder, never a project');
  assert.equal(f.seen[1].env.PATH, SHELL.PATH);
  assert.ok(!('GEMINI_API_KEY' in f.seen[1].env) && !('CLAUDECODE' in f.seen[1].env), 'agy’s own sign-in’s environment: no key, nothing of Canopy’s');
  // agy checked a moment ago by itself, or is already the newest: nothing moved, and that is "up to date".
  for (const said of ['Last check was less than 15 minutes ago, skipping update', 'You are already on the latest version.', 'Something new']) {
    f = fakeRun(['1.5.29', '1.5.29'], { ok: true, stdout: said });
    assert.deepEqual(await Y.updateAgy({ agyPath: '/a', env: {}, runFn: f.runFn, cwd: '/tmp/x' }), { result: 'current', version: '1.5.29' }, said);
  }
  f = fakeRun(['1.5.22', '1.5.29'], { ok: false, stderr: 'restart failed' });
  assert.equal((await Y.updateAgy({ agyPath: '/a', env: {}, runFn: f.runFn, cwd: '/tmp/x' })).result, 'updated', 'the version moved: an update, whatever it said');
});

test('updateAgy: no agy, a failure, a timeout and a broken command each fail cleanly with a reason', { skip: missing }, async () => {
  assert.deepEqual(await Y.updateAgy({ agyPath: null }), { result: 'failed', version: null, detail: 'Antigravity is not installed.' });
  let f = fakeRun(['1.5.29', '1.5.29'], { ok: false, stderr: 'Error: could not reach the update server\n' });
  assert.deepEqual(await Y.updateAgy({ agyPath: '/a', env: {}, runFn: f.runFn, cwd: '/tmp/x' }), { result: 'failed', version: '1.5.29', detail: 'Couldn’t reach the update server.', output: 'Error: could not reach the update server' });
  // What agy printed on Dec 13–18, on a network whose DNS refused its updater's name: plain words, the whole of it logged.
  const dns = 'Error: failed to check for updates: failed to fetch manifest: Get "https://x.run.app/manifests/darwin_arm64.json": dial tcp: lookup x.run.app: no such host';
  f = fakeRun(['1.6.0', '1.6.0'], { ok: false, stderr: `${dns}\n` });
  assert.deepEqual(await Y.updateAgy({ agyPath: '/a', env: {}, runFn: f.runFn, cwd: '/tmp/x' }), { result: 'failed', version: '1.6.0', detail: 'Couldn’t reach the update server.', output: dns });
  f = fakeRun(['1.5.29', null], { ok: false, timedOut: true });
  assert.deepEqual(await Y.updateAgy({ agyPath: '/a', env: {}, runFn: f.runFn, cwd: '/tmp/x' }), { result: 'failed', version: '1.5.29', detail: 'The update took too long and was stopped.', output: '' });
  f = fakeRun([], { ok: false });
  assert.deepEqual(await Y.updateAgy({ agyPath: '/a', env: {}, runFn: f.runFn, cwd: '/tmp/x' }), { result: 'failed', version: null, detail: 'Antigravity did not say why.', output: '' });
  assert.equal((await Y.updateAgy({ agyPath: '/a', env: {}, runFn: async () => { throw new Error('boom'); }, cwd: '/tmp/x' })).result, 'failed');
});

test('after an update only idle Antigravity chats let their process go; the helper goes unless a call is in flight', { skip: missing }, async () => {
  const stopped = [];
  const chat = (id, o = {}) => ({ id, engine: 'antigravity', closed: false, working: false, stop: async () => { stopped.push(id); }, ...o });
  const sessions = () => [
    chat('idle'), chat('working', { working: true }), chat('closed', { closed: true }), chat('codex', { engine: 'codex' }), { id: 'claude', stop: () => stopped.push('claude') },
    chat('old-shape', { working: undefined, busy: false, pending: new Map([[1, {}]]) }), chat('broken', { stop: () => { throw new Error('x'); } }),
  ];
  let retired = 0;
  assert.deepEqual(await Y.restartIdleAgy({ service: { active: 0, retire: async () => { retired += 1; } }, sessions }), { retired: true, stopped: 1 });
  assert.deepEqual([stopped, retired], [['idle'], 1]);
  assert.deepEqual(await Y.restartIdleAgy({ service: { active: 1, retire: () => { retired += 1; } }, sessions: () => { throw new Error('x'); } }), { retired: false, stopped: 0 });
  assert.deepEqual(await Y.restartIdleAgy(), { retired: false, stopped: 0 });
});

test('the Upkeep instance: named Antigravity, never blocked by Claude Code’s switches, too old is behind, and an update restarts idle chats', { skip: missing }, async () => {
  const t = { version: '1.5.21', updated: 0, retired: 0, stopped: [], notes: [] };
  const f = fakeRun(['1.5.21', '1.5.29']);
  const up = Y.agyUpkeep({
    tool: () => ({ path: '/a', env: { DISABLE_AUTOUPDATER: '1' }, version: t.version }),
    refreshVersion: async () => { t.version = '1.5.29'; return t.version; },
    service: () => ({ active: 0, retire: () => { t.retired += 1; } }),
    sessions: () => [{ engine: 'antigravity', working: false, stop: () => { t.stopped.push('idle'); } }],
    onUpdated: () => { t.updated += 1; },
    isBusy: () => false, onChange: (s, note) => t.notes.push(note), schedule: false, runFn: f.runFn,
  });
  const s = up.status();
  assert.deepEqual([s.blockedBy, s.version, s.engineVersion, s.behind], [null, '1.5.21', '1.5.22', true]);
  const r = await up.repair();
  assert.deepEqual(r, { result: 'updated', from: '1.5.21', to: '1.5.29' });
  assert.deepEqual([t.updated, t.retired, t.stopped, up.status().behind], [1, 1, ['idle'], false]);
  assert.equal(t.notes.at(-1)?.kind ?? t.notes.find((n) => n)?.kind, 'repaired');
  assert.deepEqual(await up.repair(), { result: 'off', detail: 'Already tried updating a moment ago.' }, 'at most once every 10 minutes');
});
