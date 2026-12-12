// Signing in to Antigravity with a Google Cloud project (src/agy-cloud-signin.mjs): agy's own interactive screen in a
// terminal, `agy login --status` asked while it runs, and `agy logout` only on the user's click. agy is a stand-in pty
// and a stand-in status/logout; no agy is started, nobody is signed in or out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { core } from '../helpers.mjs';

const C = await import('../../../agy-cloud-signin.mjs').catch((err) => ({ __missing: String(err?.message ?? err) }));
const G = await core('accounts-agy.mjs');
const A = await core('accounts.mjs');
const missing = C.__missing ? `agy-cloud-signin.mjs: ${C.__missing}` : G.__missing ? `accounts-agy.mjs: ${G.__missing}` : A.__missing ? `accounts.mjs: ${A.__missing}` : false;

const said = (stdout, exit = 0) => ({ ok: true, exit, signal: null, stdout, stderr: '', timedOut: false });
const CLOUD = said('Signed in as someone@example.com (Google Cloud / Enterprise, project: my-project).\n');
const PLAN = said('Signed in as someone@example.com (Google OAuth).\n');
const SIGNED_OUT = { ok: true, exit: 1, signal: null, stdout: '', stderr: "Error: not signed in; run 'agy login' to sign in\n", timedOut: false };
const SECRET_SCREEN = '\x1b[2J  Sign in to Antigravity\n  › Google OAuth\n    API key\n  someone@example.com  SECRET-SCREEN-TEXT\n';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
// Waits until `fn()` holds (a polled sign-in moves on its own timers).
async function until(fn, ms = 1000) {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timed out waiting'); await wait(2); }
}

function fakePty() {
  const p = { written: [], signals: [], sizes: [], data: null, exit: null };
  p.onData = (fn) => { p.data = fn; };
  p.onExit = (fn) => { p.exit = fn; };
  p.write = (d) => p.written.push(d);
  p.resize = (c, r) => p.sizes.push([c, r]);
  p.kill = (sig) => p.signals.push(sig);
  p.draw = (text) => p.data?.(text);
  p.end = (exitCode = 0) => p.exit?.({ exitCode });
  return p;
}

function setup({ path = '/Users/someone/.local/bin/agy', statuses = [SIGNED_OUT], logout = said(''), busy = false, timings } = {}) {
  const t = { path, statuses: [...statuses], spawned: [], logs: [], views: [], data: [], logins: 0, asked: 0, logouts: 0, busy };
  const status = async () => { t.asked += 1; return t.statuses.length > 1 ? t.statuses.shift() : t.statuses[0]; };
  const engine = G.agyAccounts({ installed: () => !!t.path, env: () => ({ PATH: '/usr/bin' }), status });
  const registry = new A.Accounts({ engines: { antigravity: engine } });
  const s = new C.AgyCloudSignIn({
    agyPath: () => t.path, env: () => ({ PATH: '/usr/bin', HOME: '/Users/someone', GEMINI_API_KEY: 'AIzaSy-from-the-shell', CLAUDECODE: '1' }),
    status, logout: async () => { t.logouts += 1; return logout; },
    spawn: (file, args, opts) => { const p = fakePty(); t.spawned.push({ file, args, opts, pty: p }); return p; },
    engine, registry, busy: () => t.busy,
    onState: (v) => t.views.push(v), onData: (id, d) => t.data.push([id, d]), onLogin: () => { t.logins += 1; }, log: (m) => t.logs.push(m),
    timings: { every: 5, settle: 50, kill: 5, attach: 60_000, ...timings },
  });
  t.pty = () => t.spawned.at(-1)?.pty;
  return { s, t, registry };
}
const phases = (t) => t.views.map((v) => v.phase).filter((p, i, a) => p !== a[i - 1]);

test('signed out: agy is asked first, then agy’s own screen starts only once the terminal is there, with agy’s env and no arguments', { skip: missing }, async () => {
  const { s, t } = setup({ statuses: [SIGNED_OUT, SIGNED_OUT, SIGNED_OUT, CLOUD] });
  const r = await s.begin();
  assert.deepEqual([r.ok, r.phase, t.spawned.length, t.logouts], [true, 'ready', 0, 0], 'nothing runs before the terminal is up');
  assert.equal(s.attach('not-this-one', 80, 24).ok, false);
  assert.equal(t.spawned.length, 0);
  assert.equal(s.attach(r.id, 100, 30).ok, true);
  assert.equal(s.attach(r.id, 100, 30).ok, true, 'a second attach starts nothing more');
  assert.equal(t.spawned.length, 1);
  const { file, args, opts } = t.spawned[0];
  assert.deepEqual([file, args, opts.cols, opts.rows], ['/Users/someone/.local/bin/agy', [], 100, 30]);
  assert.deepEqual(C.CLOUD_ARGS, []);
  assert.match(opts.cwd, /canopy-agy$/, 'Canopy’s own scratch folder');
  assert.ok(!('GEMINI_API_KEY' in opts.env) && !('CLAUDECODE' in opts.env) && opts.env.PATH === '/usr/bin', 'agy’s own sign-in: no key, nothing of Canopy’s');
  assert.ok(!('AGY_CLI_FORCE_FILE_TOKEN_STORAGE' in opts.env), 'nothing that moves where agy keeps its login');
  assert.equal(opts.env.TERM, 'xterm-256color');
  assert.equal(s.view().phase, 'running');
  // Typing and the terminal's size go straight to agy; only for this sign-in.
  s.write(r.id, '\x1b[B');
  s.write(r.id, '\r');
  s.write('someone-else', 'x');
  s.write(r.id, 'y'.repeat(70_000));
  s.resize(r.id, 120, 40);
  s.resize(r.id, 1, 40);
  assert.deepEqual([t.pty().written, t.pty().sizes], [['\x1b[B', '\r'], [[120, 40]]]);
  // What agy draws goes to the window's terminal, and nowhere else.
  t.pty().draw(SECRET_SCREEN);
  assert.deepEqual(t.data, [[r.id, SECRET_SCREEN]]);
  // agy says it is signed in through a Cloud project: agy is stopped, and the sheet names the project.
  await until(() => s.view().phase === 'done');
  assert.deepEqual(s.view(), { id: r.id, phase: 'done', message: null, current: null, via: 'cloud', project: 'my-project', plan: null });
  assert.equal(t.pty().signals[0], 'SIGTERM');
  await wait(15);
  assert.deepEqual(t.pty().signals, ['SIGTERM', 'SIGKILL'], 'an agy that does not go is killed');
  assert.equal(t.logins, 1);
  assert.deepEqual(phases(t), ['starting', 'ready', 'running', 'checking', 'done']);
  assert.equal(s.dismiss().phase, 'idle');
  // Nothing agy drew is in the log, the sheet's state or a reply.
  const all = JSON.stringify([t.logs, t.views, s.view(), r]);
  assert.ok(!all.includes('SECRET-SCREEN-TEXT') && !all.includes('someone@example.com'), 'no screen text, no address');
});

test('someone is signed in: nothing changes until the click, and only then `agy logout` runs before agy starts', { skip: missing }, async () => {
  let { s, t, registry } = setup({ statuses: [PLAN, PLAN, SIGNED_OUT] });
  await registry.refresh();
  const r = await s.begin();
  assert.deepEqual([r.ok, r.phase, r.current?.via, t.logouts, t.spawned.length], [true, 'confirm', 'google', 0, 0]);
  assert.equal(s.attach(r.id, 80, 24).ok, false, 'agy is not started over a sign-in the user has not let go of');
  assert.equal(JSON.stringify(r).includes('someone@example.com'), false, 'the question names no address');
  // Cancelled at the question: nobody is signed out.
  await s.cancel();
  assert.deepEqual([s.view().phase, t.logouts, t.logins], ['idle', 0, 0]);
  assert.equal((await s.replace()).code, 'not-asked', 'replace outside the question signs nobody out');
  assert.equal(t.logouts, 0);

  ({ s, t } = setup({ statuses: [CLOUD, SIGNED_OUT] }));
  const q = await s.begin();
  assert.deepEqual([q.current, t.logouts], [{ via: 'cloud', project: 'my-project', plan: null }, 0]);
  const go = await s.replace();
  assert.deepEqual([go.ok, go.phase, t.logouts, t.logins, t.spawned.length], [true, 'ready', 1, 1, 0]);
  assert.equal(s.attach(go.id, 80, 24).ok, true);
  assert.deepEqual(t.spawned[0].args, []);
  assert.deepEqual(phases(t), ['starting', 'confirm', 'leaving', 'ready', 'running']);
  s.close();

  ({ s, t } = setup({ statuses: [PLAN], logout: said('', 1) }));
  await s.begin();
  const no = await s.replace();
  assert.deepEqual([no.ok, no.phase, t.spawned.length], [false, 'failed', 0]);
  assert.match(no.message, /could not be signed out, so nothing was changed/);
});

test('signed in with a plan in agy instead: done once that has held, or agy has ended, with the plan', { skip: missing }, async () => {
  let { s, t } = setup({ statuses: [SIGNED_OUT, PLAN], timings: { planHold: 40 } });
  let r = await s.begin();
  s.attach(r.id, 80, 24);
  await wait(15);
  assert.equal(s.view().phase, 'running', 'a plan read halfway through agy’s menu does not cut it short');
  await until(() => s.view().phase === 'done');
  assert.deepEqual([s.view().via, s.view().project, t.pty().signals[0]], ['google', null, 'SIGTERM']);

  ({ s, t } = setup({ statuses: [SIGNED_OUT, PLAN], timings: { planHold: 60_000, every: 60_000 } }));
  r = await s.begin();
  s.attach(r.id, 80, 24);
  t.pty().end(0);
  await until(() => s.view().phase === 'done');
  assert.equal(s.view().via, 'google');

  ({ s, t } = setup({ statuses: [SIGNED_OUT], timings: { every: 60_000 } }));
  r = await s.begin();
  s.attach(r.id, 80, 24);
  t.pty().end(1);
  await until(() => s.view().phase === 'failed');
  assert.equal(s.view().message, 'The sign-in was not finished.');
});

test('cancel, the ten minutes, and quitting each end agy; its end afterwards is nobody’s', { skip: missing }, async () => {
  let { s, t } = setup({ timings: { every: 60_000 } });
  let r = await s.begin();
  s.attach(r.id, 80, 24);
  const asked = t.asked;
  assert.equal((await s.cancel()).phase, 'idle');
  assert.equal(t.pty().signals[0], 'SIGTERM');
  t.pty().end(0);
  await flush();
  assert.deepEqual([s.view().phase, t.asked], ['idle', asked], 'agy ending after a cancel asks nothing');
  s.write(r.id, 'x');
  assert.deepEqual(t.pty().written, [], 'nothing is typed into a cancelled sign-in');

  ({ s, t } = setup({ timings: { limit: 10, every: 60_000 } }));
  r = await s.begin();
  s.attach(r.id, 80, 24);
  await until(() => s.view().phase === 'failed');
  assert.deepEqual([s.view().message, t.pty().signals[0]], ['The sign-in was open for a long time, so Canopy stopped waiting.', 'SIGTERM']);

  ({ s, t } = setup({ timings: { every: 60_000 } }));
  r = await s.begin();
  s.attach(r.id, 80, 24);
  s.close();
  assert.equal(t.pty().signals[0], 'SIGTERM');

  ({ s, t } = setup({ timings: { attach: 10 } }));
  r = await s.begin();
  await until(() => s.view().phase === 'failed');
  assert.deepEqual([t.spawned.length, s.view().message], [0, 'The sign-in couldn’t be shown.']);
});

test('one at a time, never during the browser sign-in or a sign-out, and nothing without agy', { skip: missing }, async () => {
  let { s, t } = setup();
  const first = await s.begin();
  const again = await s.begin();
  assert.deepEqual([again.ok, again.id, t.asked], [true, first.id, 1], 'the one open is the one shown');
  s.close();

  ({ s, t } = setup({ busy: true }));
  assert.deepEqual([(await s.begin()).code, t.asked], ['busy', 0]);
  ({ s, t } = setup({ path: null }));
  assert.deepEqual([(await s.begin()).code, t.asked], ['not-installed', 0]);
  ({ s, t } = setup({ statuses: [{ ok: false, code: 'timeout', timedOut: true }] }));
  const u = await s.begin();
  assert.deepEqual([u.ok, u.code, u.phase, t.spawned.length], [false, 'no-answer', 'failed', 0]);
  ({ s } = setup());
  s.spawnFn = () => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }); };
  const b = await s.begin();
  assert.deepEqual(s.attach(b.id, 80, 24), { ok: false, code: 'launch-failed' });
  assert.equal(s.view().phase, 'failed');
});
