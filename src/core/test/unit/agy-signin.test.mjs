// Signing in to Antigravity (src/agy-signin.mjs): `agy login` as a small state machine, the page it prints, the
// code pasted into it, and signing out only when asked. agy is a stand-in child process that prints what agy 1.5.29
// prints; no agy is started, no browser is opened, nobody is signed in or out.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { core } from '../helpers.mjs';

const S = await import('../../../agy-signin.mjs').catch((err) => ({ __missing: String(err?.message ?? err) }));
const G = await core('accounts-agy.mjs');
const A = await core('accounts.mjs');
const missing = S.__missing ? `agy-signin.mjs: ${S.__missing}` : G.__missing ? `accounts-agy.mjs: ${G.__missing}` : A.__missing ? `accounts.mjs: ${A.__missing}` : false;

const PAGE = 'https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=NOT-REAL.apps.googleusercontent.com&code_challenge=NOTREAL&code_challenge_method=S256&prompt=consent&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&scope=openid&state=NOT-A-REAL-STATE';
const NO_BROWSER_SAYS = `Open this URL in a browser to sign in with Google:\n\n  ${PAGE}\n\n`;
const ASKS = 'Paste the authorization code (or full callback URL) and press Enter: ';
const CODE = '4/0AeNOT-A-REAL-CODE_abc123';
const SIGNED_IN = { ok: true, exit: 0, signal: null, stdout: '', stderr: '', timedOut: false };
const SIGNED_OUT = { ok: true, exit: 1, signal: null, stdout: '', stderr: "Error: not signed in; run 'agy login' to sign in\n", timedOut: false };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

function fakeChild() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stderr = new EventEmitter();
  c.written = [];
  c.stdin = Object.assign(new EventEmitter(), { destroyed: false, write: (s) => { c.written.push(s); return true; }, end: () => { c.stdin.destroyed = true; } });
  c.exitCode = null; c.signalCode = null; c.signals = [];
  c.kill = (sig) => { c.signals.push(sig); return true; };
  c.say = (text, to = 'stdout') => c[to].emit('data', Buffer.from(text));
  c.exit = (code, signal = null) => { c.exitCode = code; c.signalCode = signal; c.emit('close', code, signal); };
  return c;
}

function setup({ path = '/Users/someone/.local/bin/agy', statuses = [SIGNED_OUT], logout = { ok: true, exit: 0, stdout: '', stderr: '' }, timings } = {}) {
  const t = { path, statuses: [...statuses], spawned: [], opened: [], logs: [], views: [], logins: 0, asked: 0, logouts: 0, openAnswer: true };
  const status = async () => { t.asked += 1; return t.statuses.length > 1 ? t.statuses.shift() : t.statuses[0]; };
  const engine = G.agyAccounts({ installed: () => !!t.path, env: () => ({ PATH: '/usr/bin' }), status });
  const registry = new A.Accounts({ engines: { antigravity: engine } });
  const s = new S.AgySignIn({
    agyPath: () => t.path, env: () => ({ PATH: '/usr/bin', HOME: '/Users/someone', GEMINI_API_KEY: 'AIzaSy-from-the-shell', CLAUDECODE: '1' }),
    status, logout: async () => { t.logouts += 1; return typeof logout === 'function' ? logout() : logout; },
    open: async (url) => { t.opened.push(url); return t.openAnswer; },
    engine, registry, onChange: (v) => t.views.push(v), onLogin: () => { t.logins += 1; }, log: (m) => t.logs.push(m),
    spawnFn: (cmd, args, opts) => { const c = fakeChild(); t.spawned.push({ cmd, args, opts, child: c }); return c; },
    timings: { verifyEvery: 1, settle: 50, kill: 5, ...timings },
  });
  t.child = () => t.spawned.at(-1)?.child;
  return { s, t, engine, registry };
}
// Nothing the window, the log or a reply ever holds names Google's page or a pasted code.
function clean(t, ...more) {
  const all = JSON.stringify([t.views, t.logs, ...more]);
  assert.ok(!all.includes('accounts.google.com') && !all.includes('NOT-A-REAL-STATE') && !all.includes(CODE), 'no page and no code');
}

test('googleSignInPage: only Google’s own sign-in page over https is ever opened', { skip: missing }, () => {
  assert.equal(S.googleSignInPage(PAGE), PAGE);
  for (const bad of [
    'http://accounts.google.com/o/oauth2/auth', 'https://accounts.google.com.example.com/o/oauth2/auth', 'https://example.com/?u=https://accounts.google.com/',
    'https://user:pw@accounts.google.com/', 'https://accounts.google.com:8443/', 'javascript:alert(1)', 'file:///etc/passwd', `https://accounts.google.com/${'a'.repeat(9000)}`,
    'not a url', null, 7,
  ]) assert.equal(S.googleSignInPage(bad), null, String(bad).slice(0, 60));
  assert.deepEqual(S.LOGIN_ARGS, { browser: ['login'], code: ['login', '--no-browser'] });
});

test('nothing is started without agy, and nothing over a sign-in that works', { skip: missing }, async () => {
  let { s, t } = setup({ path: null });
  assert.deepEqual([(await s.start()).code, t.spawned.length, t.asked], ['not-installed', 0, 0]);
  ({ s, t } = setup({ statuses: [SIGNED_IN] }));
  const r = await s.start();
  assert.deepEqual([r.ok, r.code, r.phase, t.spawned.length], [true, 'signed-in', 'done', 0]);
  assert.equal(t.asked, 1, 'agy is asked once, and the list takes that answer');
  assert.equal(s.view().signedIn, true);
  ({ s, t } = setup({ statuses: [{ ok: false, code: 'timeout', timedOut: true }] }));
  const u = await s.start();
  assert.deepEqual([u.ok, u.code, u.phase, u.message, t.spawned.length], [false, 'no-answer', 'failed', 'Antigravity did not answer. Try again in a moment.', 0]);
});

test('the browser sign-in: `agy login` opens the page itself; Canopy can open it again; it counts once agy says signed in', { skip: missing }, async () => {
  const { s, t, registry } = setup({ statuses: [SIGNED_OUT, SIGNED_OUT, SIGNED_IN] });
  const r = await s.start();
  assert.deepEqual([r.ok, r.phase, r.mode, r.needsCode], [true, 'waiting', 'browser', false]);
  const { cmd, args, opts } = t.spawned[0];
  assert.deepEqual([cmd, args], ['/Users/someone/.local/bin/agy', ['login']]);
  assert.match(opts.cwd, /canopy-agy$/, 'Canopy’s own scratch folder');
  assert.ok(!('GEMINI_API_KEY' in opts.env) && !('CLAUDECODE' in opts.env) && opts.env.PATH === '/usr/bin', 'agy’s own sign-in: no key, nothing of Canopy’s');
  assert.ok(!('SSH_CONNECTION' in opts.env) && !('AGY_CLI_FORCE_FILE_TOKEN_STORAGE' in opts.env), 'nothing that moves where agy keeps its login');
  t.child().say(`Opening your browser to sign in…\n${PAGE}\n`);
  await flush();
  assert.deepEqual(t.opened, [], 'agy opens it itself');
  assert.equal(s.view().canReopen, true);
  assert.equal((await s.reopen()).ok, true);
  assert.deepEqual(t.opened, [PAGE]);
  t.child().say('Signed in (someone@example.com).\n');
  t.child().exit(0);
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.view().phase, 'done');
  assert.equal(t.logins, 1);
  assert.equal(registry.view().list.find((a) => a.id === G.DEFAULT_ID)?.state, 'ok');
  assert.deepEqual(t.views.map((v) => v.phase).filter((p, i, a) => p !== a[i - 1]), ['starting', 'waiting', 'checking', 'done']);
  assert.equal(s.dismiss().phase, 'idle');
  clean(t, s.view());
});

test('agy could not open the browser: Canopy opens Google’s page, and agy’s own sign-in still takes the answer', { skip: missing }, async () => {
  const { s, t } = setup();
  await s.start();
  t.child().say(`${PAGE}\nCould not open a browser automatically (exec: "open": not found). Open the URL above in your browser, or re-run with --no-browser.\n`, 'stderr');
  await flush();
  assert.deepEqual([t.opened, t.spawned.length, s.view().mode], [[PAGE], 1, 'browser']);
});

test('agy could not take the answer itself: the same sign-in runs again with a code, and the first agy is stopped', { skip: missing }, async () => {
  // The hard stop waits long enough that a busy machine never sends SIGKILL before the first agy is seen to end.
  const { s, t } = setup({ timings: { kill: 60_000 } });
  await s.start();
  const first = t.child();
  first.say("Error: couldn't start the local sign-in listener (try --no-browser)\n", 'stderr');
  await flush();
  assert.deepEqual(t.spawned.map((x) => x.args), [['login'], ['login', '--no-browser']]);
  assert.deepEqual(first.signals, ['SIGTERM']);
  first.exit(1);
  await flush();
  assert.deepEqual([s.view().phase, s.view().mode], ['waiting', 'code'], 'the first agy ending says nothing about the second');
});

test('with a code: Google’s page is opened, the pasted code is typed into agy, and a code Google did not take is asked again', { skip: missing }, async () => {
  const { s, t } = setup({ statuses: [SIGNED_OUT, SIGNED_IN] });
  await s.start('code');
  assert.deepEqual(t.spawned[0].args, ['login', '--no-browser']);
  assert.deepEqual(s.code(CODE).code, 'not-asked', 'nothing is typed before agy asks');
  t.child().say(NO_BROWSER_SAYS);
  t.child().say(ASKS.slice(0, 12));
  await flush();
  assert.deepEqual([t.opened, s.view().needsCode], [[PAGE], false], 'opened once the page is printed; the prompt is not whole yet');
  t.child().say(ASKS.slice(12));
  await flush();
  assert.deepEqual([s.view().needsCode, s.view().canReopen, t.opened.length], [true, true, 1]);
  for (const bad of ['', '  ', `${CODE}\nrm -rf ~`, `${CODE}\u0003`, 'x'.repeat(5000), null, 7]) assert.equal(s.code(bad).code, 'invalid-input', JSON.stringify(bad)?.slice(0, 20));
  assert.deepEqual(t.child().written, []);
  const r = s.code(`  ${CODE}\n`);
  assert.deepEqual([r.ok, r.phase, r.needsCode], [true, 'checking', false]);
  assert.deepEqual(t.child().written, [`${CODE}\n`]);
  // agy did not take it, and asks again.
  t.child().say(`Error: invalid code\n${ASKS}`);
  await flush();
  assert.deepEqual([s.view().phase, s.view().needsCode, s.view().message], ['waiting', true, 'Google didn’t take that code. Copy it again and paste it here.']);
  s.code(CODE);
  t.child().say('Signed in.\n');
  t.child().exit(0);
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.view().phase, 'done');
  assert.equal(t.opened.length, 1);
  clean(t, s.view());
});

test('switching to a code mid-way, cancelling, and an agy that ends badly', { skip: missing }, async () => {
  let { s, t } = setup();
  await s.start();
  const browser = t.child();
  await s.start('code');
  assert.deepEqual([t.spawned.map((x) => x.args), browser.signals], [[['login'], ['login', '--no-browser']], ['SIGTERM']]);
  const coded = t.child();
  assert.deepEqual((await s.cancel()).phase, 'idle');
  assert.deepEqual(coded.signals, ['SIGTERM']);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(coded.signals, ['SIGTERM', 'SIGKILL'], 'one that does not go is killed');
  coded.say('Error: login cancelled\n', 'stderr');
  coded.exit(1);
  await flush();
  assert.equal(s.view().phase, 'idle', 'its end is nobody’s now');

  ({ s, t } = setup());
  await s.start();
  t.child().say('Error: login cancelled\n', 'stderr');
  t.child().exit(1);
  await flush();
  assert.deepEqual([s.view().phase, s.view().message, s.view().detail], ['failed', 'The sign-in was not finished.', 'Error: login cancelled']);
  ({ s, t } = setup());
  await s.start();
  t.child().say(`Error: login timed out after 5m0s; try again or use --no-browser\n`, 'stderr');
  t.child().exit(1);
  await flush();
  assert.equal(s.view().message, 'The sign-in was open for a long time, so Antigravity stopped waiting.');
  ({ s, t } = setup());
  await s.start();
  t.child().say(`Error: something about ${PAGE}\n`, 'stderr');
  t.child().exit(1);
  await flush();
  assert.equal(s.view().detail, null, 'agy’s own line is not passed on when it holds an address');
  clean(t, s.view());
});

test('agy said it worked but then says nobody is signed in; and a sign-in left open is stopped after a while', { skip: missing }, async () => {
  let { s, t } = setup({ statuses: [SIGNED_OUT] });
  await s.start();
  t.child().exit(0);
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([s.view().phase, s.view().message, t.asked], ['failed', 'Antigravity did not finish signing in. Try again.', 4]);
  ({ s, t } = setup({ timings: { limit: 10 } }));
  await s.start();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([s.view().phase, t.child().signals[0]], ['failed', 'SIGTERM']);
  s.close();
});

test('signing out: only as asked, never during a sign-in; the account leaves the list, and what was read with it goes', { skip: missing }, async () => {
  let { s, t, registry } = setup({ statuses: [SIGNED_IN, SIGNED_OUT] });
  await registry.refresh();
  assert.equal(s.view().signedIn, true);
  const r = await s.signOut();
  assert.deepEqual([r, t.logouts, t.logins], [{ ok: true }, 1, 1]);
  assert.equal(registry.view().list.length, 0, 'signed out on purpose: not a problem to fix');
  assert.equal(s.view().signedIn, false);
  assert.equal(s.view().canSignIn, true);

  ({ s, t } = setup({ logout: { ok: true, exit: 1, stdout: '', stderr: 'Error: keychain locked' } }));
  assert.deepEqual(await s.signOut(), { ok: false, code: 'failed', message: 'Antigravity could not be signed out. Try again in a moment.' });
  await s.start();
  assert.equal((await s.signOut()).code, 'busy');
  assert.equal(t.logouts, 1);
  s.close();
});
