// Antigravity, host side (src/agy-ipc.mjs): the environment check's part, the window's sign-in calls, launching an
// account, the gate for an agy too old, and nothing at all on a Mac without agy. agy's commands are stand-ins: no agy
// is started, nobody is signed in or out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { core } from '../helpers.mjs';

const I = await import('../../../agy-ipc.mjs').catch((err) => ({ __missing: String(err?.message ?? err) }));
const A = await core('accounts.mjs');
const missing = I.__missing ? `agy-ipc.mjs: ${I.__missing}` : A.__missing ? `accounts.mjs: ${A.__missing}` : false;

const AGY = '/Users/someone/.local/bin/agy';
const SHELL = { PATH: '/usr/bin', HOME: '/Users/someone', GEMINI_API_KEY: 'AIzaSy-from-the-shell' };
const KEY = 'AIzaSyNOT-A-REAL-KEY_0123456789abcdeQ7';
const ran = (exit, stdout = '', stderr = '') => ({ ok: true, exit, signal: null, stdout, stderr, timedOut: false });
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

test('checkAgy: nothing is run without agy; with it, its version and `agy login --status`, side by side, without a key', { skip: missing }, async () => {
  const asked = [];
  const none = await I.checkAgy(SHELL, { find: async () => null, version: async () => { asked.push('version'); }, cli: async () => { asked.push('cli'); } });
  assert.deepEqual([none, asked], [{ agyPath: null, agyVersion: null, agySignedIn: null, agyAuth: null }, []]);
  const cli = async (p, args, opts) => { asked.push([p, args, 'GEMINI_API_KEY' in opts.env]); return ran(1, '', "Error: not signed in; run 'agy login' to sign in"); };
  const r = await I.checkAgy(SHELL, { find: async () => AGY, version: async () => '1.5.29', cli });
  assert.deepEqual(r, { agyPath: AGY, agyVersion: '1.5.29', agySignedIn: false, agyAuth: { state: 'signed-out' } });
  assert.deepEqual(asked, [[AGY, ['login', '--status'], false]]);
  const failed = await I.checkAgy(SHELL, { find: async () => AGY, version: async () => null, cli: async () => ({ ok: false, code: 'timeout', timedOut: true }) });
  assert.deepEqual([failed.agySignedIn, failed.agyAuth], [null, { state: 'unknown' }], 'not answering is not "signed out"');
});

function setup({ agyPath = AGY, version = '1.5.29', answers = {}, ptySpawn } = {}) {
  const t = { channels: new Map(), listeners: new Map(), sent: [], ran: [], upkeep: [], forgot: 0, env: { agyPath, agyVersion: version, env: SHELL, agySignedIn: null, agyAuth: undefined } };
  const cli = async (p, args, opts) => {
    t.ran.push({ p, args: args.join(' '), key: 'GEMINI_API_KEY' in (opts?.env ?? {}) });
    const a = answers[args.join(' ')];
    return typeof a === 'function' ? a() : a ?? ran(1, '', 'Error: not signed in');
  };
  const engine = I.agyEngine({ env: () => t.env, cli, checkKey: async () => ({ state: 'ok' }) });
  const accounts = new A.Accounts({ engines: { antigravity: engine }, keyFor: (a) => (a.kind === 'key' ? KEY : null) });
  const runs = [];
  const agy = I.registerAgy((ch, fn) => t.channels.set(ch, fn), {
    engine, env: () => t.env, patchEnv: (p) => { t.env = { ...t.env, ...p }; }, accounts: () => accounts, sessions: () => [],
    open: async () => true, send: (ch, ...v) => t.sent.push([ch, ...v]), on: (ch, fn) => t.listeners.set(ch, fn), ptySpawn, onUpkeep: (s) => t.upkeep.push(s), cli, schedule: false,
    onModelsChanged: () => { t.forgot += 1; },
    runFn: async (cmd, args) => { runs.push(`${cmd} ${args.join(' ')}`); return args[0] === '--version' ? { ok: true, stdout: runs.length < 2 ? '1.5.20\n' : '1.5.29\n' } : { ok: true, stdout: '' }; },
    find: async () => t.env.agyPath, version: async () => '1.5.29',
  });
  return { t, agy, accounts, engine, runs, call: (ch, ...a) => t.channels.get(ch)(...a) };
}

test('the window’s sign-in calls, stamped; signing out only when confirmed', { skip: missing }, async () => {
  const { t, call } = setup({ answers: { logout: ran(0) } });
  assert.deepEqual([...t.channels.keys()].sort(), [
    'agy:cloud-attach', 'agy:cloud-begin', 'agy:cloud-cancel', 'agy:cloud-dismiss', 'agy:cloud-replace', 'agy:cloud-state',
    'agy:login-cancel', 'agy:login-code', 'agy:login-dismiss', 'agy:login-reopen', 'agy:login-signout', 'agy:login-start', 'agy:login-state',
  ]);
  const v = await call('agy:login-state');
  assert.deepEqual(Object.keys(v).sort(), ['canReopen', 'canSignIn', 'detail', 'installed', 'message', 'mode', 'needsCode', 'phase', 'plan', 'project', 'rev', 'signedIn', 'signingOut', 'via']);
  assert.deepEqual([v.phase, v.installed, v.rev], ['idle', true, 0]);
  for (const notSure of [undefined, false, 'yes', 1, { confirmed: true }]) {
    assert.deepEqual(await call('agy:login-signout', notSure), { ok: false, code: 'not-confirmed', message: 'Signing out of Antigravity has to be confirmed.' });
  }
  assert.ok(!t.ran.some((r) => r.args === 'logout'), 'nobody signed out');
  assert.deepEqual((await call('agy:login-signout', true)).ok, true);
  assert.deepEqual(t.ran.filter((r) => r.args === 'logout'), [{ p: AGY, args: 'logout', key: false }]);
  assert.deepEqual((await call('agy:login-code', 'x')).code, 'not-asked');
});

test('models changed (a switch, a sign-in or out): the helper agy is let go of, the chat host reads its list again, the window is told', { skip: missing }, () => {
  const { t, agy } = setup();
  let resets = 0;
  agy.useService({ reset: () => { resets += 1; } });
  agy.modelsChanged();
  assert.deepEqual([resets, t.forgot, t.sent.filter(([ch]) => ch === 'models:changed').length], [1, 1, 1]);
});

test('publicEnv says what agy says now; launching an account; a chat’s usage on a key never runs anything', { skip: missing }, async () => {
  const { t, agy, accounts } = setup({ answers: { 'login --status': ran(0) } });
  assert.deepEqual(agy.publicEnv(), { agyPath: AGY, agyVersion: '1.5.29', agySignedIn: null, agyVia: null, agyProject: null });
  await accounts.refresh();
  assert.deepEqual(agy.publicEnv(), { agyPath: AGY, agyVersion: '1.5.29', agySignedIn: true, agyVia: null, agyProject: null });
  assert.deepEqual(agy.launch({ PATH: '/usr/bin' }, null), { env: { PATH: '/usr/bin' }, geminiDir: null, method: null });
  accounts.add({ id: 'antigravity-key-1', engine: 'antigravity', kind: 'key', keyHint: 'eQ7x', state: 'ok' });
  accounts.setActive('antigravity', 'antigravity-key-1');
  assert.deepEqual(agy.launch({ PATH: '/usr/bin' }), { env: { PATH: '/usr/bin', GEMINI_API_KEY: KEY }, geminiDir: null, method: 'gemini-api-key' }, 'left out: the account new chats use');
  assert.deepEqual(agy.launch({ PATH: '/usr/bin' }, null).method, null, 'a chat started before the switch keeps agy’s own sign-in');
  const before = t.ran.length;
  assert.deepEqual(await agy.usageFor('antigravity-key-1'), { ok: false, code: 'unsupported' });
  assert.deepEqual(await agy.usageFor(null), { ok: false, code: 'skipped' }, 'agy’s own sign-in is not the account in use');
  assert.equal(t.ran.length, before);
});

test('an agy too old for Canopy: the chat is told why, and agy is updated now; a newer one, or another engine, passes', { skip: missing }, async () => {
  const { t, agy, runs } = setup({ version: '1.5.20' });
  assert.equal(agy.gate('codex'), null);
  assert.deepEqual(agy.gate('antigravity'), { error: 'Antigravity is too old for this version of Canopy. Canopy is updating it. Try again in a minute.' });
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(runs, [`${AGY} --version`, `${AGY} update`, `${AGY} --version`]);
  assert.equal(t.env.agyVersion, '1.5.29', 'the new version, read again');
  assert.equal(agy.gate('antigravity'), null);
  assert.deepEqual(agy.upkeepStatus().version, '1.5.29');
  assert.ok(t.sent.some(([ch]) => ch === 'models:changed'), 'a new agy can offer new models');
  assert.equal(t.upkeep.at(-1)?.note?.kind ?? t.upkeep.find((s) => s?.note)?.note?.kind, 'repaired');
  agy.close();
});

test('on a Mac without agy nothing runs: no upkeep, no usage read, no sign-in, and nothing to say', { skip: missing }, async () => {
  const { t, agy, accounts, call } = setup({ agyPath: null });
  agy.startUpkeep();
  assert.equal(agy.upkeep, null);
  assert.equal(agy.upkeepStatus(), null);
  assert.equal(agy.gate('antigravity'), null, 'an unknown version blocks nothing');
  await accounts.refresh();
  assert.deepEqual(accounts.view().list, []);
  assert.deepEqual(await agy.quota.get({ click: true }), { ok: false, code: 'skipped' });
  assert.equal((await call('agy:login-start')).code, 'not-installed');
  assert.deepEqual(agy.publicEnv(), { agyPath: null, agyVersion: null, agySignedIn: null, agyVia: null, agyProject: null });
  assert.deepEqual(t.ran, []);
});

test('signed in through a Google Cloud project: the window is told how, the account is pay as you go, and no usage is an answer', { skip: missing }, async () => {
  const { t, agy, accounts, call } = setup({ answers: {
    'login --status': ran(0, 'Signed in as sam@example.com (Google Cloud / Enterprise, project: sample-antigravity).\n'),
    'usage --json': ran(1, '', 'Error: no quota summary is available for this account\n'),
  } });
  const view = await accounts.refresh();
  assert.deepEqual(agy.publicEnv(), { agyPath: AGY, agyVersion: '1.5.29', agySignedIn: true, agyVia: 'cloud', agyProject: 'sample-antigravity' });
  const row = view.list.find((a) => a.engine === 'antigravity');
  assert.deepEqual([row.kind, row.label, row.via, row.project, row.plan], ['external', 'Google Cloud', 'cloud', 'sample-antigravity', null]);
  const login = await call('agy:login-state');
  assert.deepEqual([login.signedIn, login.via, login.project, login.plan], [true, 'cloud', 'sample-antigravity', null]);
  // `agy usage --json` fails with exit 1: not an error, not unreadable, and a second ask a few minutes on runs nothing.
  assert.deepEqual((await agy.quota.get()).code, 'no-limits');
  const ran1 = t.ran.filter((r) => r.args === 'usage --json').length;
  assert.equal(ran1, 1);
  assert.deepEqual((await agy.quota.get()).code, 'no-limits');
  assert.equal(t.ran.filter((r) => r.args === 'usage --json').length, 1);
});

test('signed in with a Google account: agyVia says google and there is no project', { skip: missing }, async () => {
  const { agy, accounts } = setup({ answers: { 'login --status': ran(0, 'Signed in as sam@example.com (Google OAuth).\n') } });
  await accounts.refresh();
  assert.deepEqual(agy.publicEnv(), { agyPath: AGY, agyVersion: '1.5.29', agySignedIn: true, agyVia: 'google', agyProject: null });
});

test('the Cloud sign-in’s calls: `agy logout` only from its own question, and not while the browser sign-in runs', { skip: missing }, async () => {
  const ptys = [];
  const ptySpawn = (file, args, opts) => {
    const p = { file, args, opts, signals: [], written: [], onData: (fn) => { p.data = fn; }, onExit: () => {}, write: (d) => p.written.push(d), resize: () => {}, kill: (s) => p.signals.push(s) };
    ptys.push(p);
    return p;
  };
  const { t, call } = setup({ ptySpawn, answers: { 'login --status': ran(0, 'Signed in as someone@example.com (Google OAuth).\n'), logout: ran(0) } });
  assert.deepEqual([...t.listeners.keys()].sort(), ['agy:cloud-input', 'agy:cloud-resize']);
  assert.equal((await call('agy:cloud-replace')).code, 'not-asked');
  const q = await call('agy:cloud-begin');
  assert.deepEqual([q.phase, q.current.via, typeof q.rev], ['confirm', 'google', 'number']);
  assert.ok(!t.ran.some((r) => r.args === 'logout'), 'nobody signed out yet');
  assert.equal((await call('agy:login-start')).code, 'busy', 'the browser sign-in waits for the one open');
  assert.equal((await call('agy:login-signout', true)).code, 'busy');
  const go = await call('agy:cloud-replace');
  assert.deepEqual([go.phase, t.ran.filter((r) => r.args === 'logout').length], ['ready', 1]);
  assert.deepEqual(await call('agy:cloud-attach', go.id, 90, 20), { ok: true });
  assert.deepEqual([ptys.length, ptys[0].file, ptys[0].args, 'GEMINI_API_KEY' in ptys[0].opts.env], [1, AGY, [], false]);
  t.listeners.get('agy:cloud-input')(go.id, '\r');
  assert.deepEqual(ptys[0].written, ['\r']);
  ptys[0].data('agy’s screen');
  assert.deepEqual(t.sent.filter(([ch]) => ch === 'agy:cloud-data'), [['agy:cloud-data', go.id, 'agy’s screen']]);
  assert.equal((await call('agy:cloud-cancel')).phase, 'idle');
  assert.equal(ptys[0].signals[0], 'SIGTERM');
});
