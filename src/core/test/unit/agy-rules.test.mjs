// Antigravity in the window (renderer/src/lib/agy-rules.ts): what agy's own sign-in sheet says in each state, what the
// row of its login offers, how an install reads as it goes, the row in onboarding's Choose Other Providers, and how
// the Usage popover groups its limits. Plain TypeScript with no run-time imports, so node runs it as it is: no build,
// no window, no agy.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as R from '../../../../renderer/src/lib/agy-rules.ts';

// The sheet's state as main hands it out (src/agy-signin.mjs `view()`).
const login = (more) => ({ phase: 'idle', mode: null, needsCode: false, canReopen: false, message: null, detail: null, installed: true, signedIn: false, canSignIn: true, signingOut: false, plan: null, ...more });
const account = (more) => ({ id: 'antigravity-default', engine: 'antigravity', kind: 'plan', state: 'ok', found: true, ...more });

test('no sheet while nothing is under way, or for a state main does not have', () => {
  assert.equal(R.agySheet(null), null);
  assert.equal(R.agySheet(undefined), null);
  assert.equal(R.agySheet(login()), null);
  assert.equal(R.agySheet({}), null);
  assert.equal(R.agySheet(login({ phase: 'later' })), null);
});

test('waiting on the browser: the page can be opened again, called off, or swapped for a code', () => {
  const s = R.agySheet(login({ phase: 'waiting', mode: 'browser', canReopen: true }));
  assert.equal(s.title, 'Sign in to Antigravity');
  assert.equal(s.wide, false);
  assert.match(s.waiting, /Waiting for you to sign in there/);
  assert.ok(s.cancel && s.reopen && s.useCode);
  assert.equal(s.useBrowser, false);
  assert.equal(s.asks, false);
  assert.equal(s.close, null);
  // The login stays agy's: the sheet says so, and never asks for anything.
  assert.match(s.note, /Antigravity keeps the login/);
  assert.doesNotMatch(JSON.stringify(s), /password:|email:|token/i);
  // Main does not have the page to open again: the link is not offered.
  assert.equal(R.agySheet(login({ phase: 'waiting', mode: 'browser' })).reopen, false);
});

test('starting: the same sheet, before the page is open, with nothing to open again yet', () => {
  const s = R.agySheet(login({ phase: 'starting', mode: 'browser' }));
  assert.ok(s.cancel && s.useCode);
  assert.equal(s.reopen, false);
  assert.match(s.waiting, /Opening it/);
});

test('the code: agy’s own prompt in a wider sheet, with the way back to the browser', () => {
  const s = R.agySheet(login({ phase: 'waiting', mode: 'code', needsCode: true, canReopen: true }));
  assert.equal(s.wide, true);
  assert.equal(s.asks, true);
  assert.ok(s.cancel && s.useBrowser && s.reopen);
  assert.equal(s.useCode, false);
  assert.equal(s.problem, null);
  assert.match(s.line, /Canopy never sees your password/);
  assert.match(s.waiting, /Waiting for you to sign in/);
  // agy has not asked yet: the prompt is there, and takes nothing.
  const early = R.agySheet(login({ phase: 'starting', mode: 'code' }));
  assert.equal(early.wide, true);
  assert.equal(early.asks, false);
  assert.equal(early.reopen, false);
  assert.match(early.waiting, /Starting/);
  // A code Google did not take: main's words in place of the spinner's, and the prompt asks again.
  const wrong = R.agySheet(login({ phase: 'waiting', mode: 'code', needsCode: true, message: 'Google didn’t take that code. Copy it again and paste it here.' }));
  assert.equal(wrong.problem, 'Google didn’t take that code. Copy it again and paste it here.');
  assert.equal(wrong.asks, true);
  // Checking the code: the same wide sheet (nothing jumps), with nothing to press.
  const checking = R.agySheet(login({ phase: 'checking', mode: 'code' }));
  assert.equal(checking.wide, true);
  assert.ok(!checking.asks && !checking.cancel && !checking.useBrowser);
  assert.match(checking.waiting, /Checking with Antigravity/);
});

test('checking: nothing to press while agy answers', () => {
  const s = R.agySheet(login({ phase: 'checking', mode: 'browser' }));
  assert.ok(!s.cancel && !s.reopen && !s.useCode && !s.retry);
  assert.equal(s.close, null);
  assert.equal(s.wide, false);
  assert.match(s.waiting, /Checking with Antigravity/);
});

test('done: names the plan when agy gives one, and is put away with Done', () => {
  const s = R.agySheet(login({ phase: 'done', mode: 'code', plan: 'Google AI Pro' }));
  assert.equal(s.wide, false);
  assert.equal(s.title, 'Signed in to Antigravity');
  assert.equal(s.line, 'Google AI Pro');
  assert.equal(s.signedIn, true);
  assert.equal(s.close, 'Done');
  assert.equal(R.agySheet(login({ phase: 'done', plan: '  ' })).line, 'Antigravity is signed in on this Mac.');
  assert.equal(R.agySheet(login({ phase: 'done' })).line, 'Antigravity is signed in on this Mac.');
  // Through a Google Cloud project: what it is, the project, and that it is paid for as it is used.
  const cloud = R.agySheet(login({ phase: 'done', signedIn: true, via: 'cloud', project: 'sample-antigravity' }));
  assert.deepEqual([cloud.title, cloud.line, cloud.signedIn], ['Signed in to Antigravity', 'Google Cloud · sample-antigravity · Pay as you go', true]);
  assert.equal(R.agySheet(login({ phase: 'done', signedIn: true, via: 'cloud' })).line, 'Google Cloud · Pay as you go', 'no project named');
  assert.equal(R.agySheet(login({ phase: 'done', via: 'google', plan: 'Google AI Pro' })).line, 'Google AI Pro');
});

test('failed: agy’s words, Close, and Try Again only when a sign-in can start again', () => {
  const s = R.agySheet(login({ phase: 'failed', mode: 'code', message: 'The sign-in was not finished.', detail: 'Google’s page was closed.' }));
  assert.equal(s.wide, false, 'ended: the small sheet, however it ran');
  assert.equal(s.line, 'The sign-in was not finished.');
  assert.equal(s.detail, 'Google’s page was closed.');
  assert.equal(s.close, 'Close');
  assert.equal(s.retry, true);
  assert.equal(R.agySheet(login({ phase: 'failed', canSignIn: false })).retry, false);
  assert.equal(R.agySheet(login({ phase: 'failed' })).line, 'The sign-in was not finished.');
});

test('the row of agy’s own login offers a sign-in only when it is signed out and one can start', () => {
  const out = account({ state: 'signed-out' });
  assert.equal(R.agyRowSignIn(out, login()), 'Sign in…');
  assert.equal(R.agyRowSignIn(account(), login()), null, 'signed in');
  assert.equal(R.agyRowSignIn(account({ state: 'checking' }), login()), null, 'not settled');
  assert.equal(R.agyRowSignIn(account({ state: 'unknown' }), login()), null, 'not settled');
  assert.equal(R.agyRowSignIn(account({ state: 'signed-out', kind: 'key' }), login()), null, 'a key is replaced, not signed in');
  assert.equal(R.agyRowSignIn(account({ state: 'signed-out', found: false }), login()), null, 'gone from this Mac');
  assert.equal(R.agyRowSignIn(out, login({ canSignIn: false })), null);
  assert.equal(R.agyRowSignIn(out, null), null);
  assert.equal(R.agyRowSignIn({ ...out, engine: 'codex' }, login()), null, 'only Antigravity’s');
});

test('signing out of agy’s login: while agy is here and nothing else is under way', () => {
  const idle = login({ signedIn: true });
  assert.equal(R.agyRowSignOut(account(), idle), true);
  assert.equal(R.agyRowSignOut(account({ kind: 'key' }), idle), false, 'a key is removed instead');
  assert.equal(R.agyRowSignOut(account({ state: 'signed-out' }), idle), false);
  assert.equal(R.agyRowSignOut(account({ state: 'checking' }), idle), false);
  assert.equal(R.agyRowSignOut(account({ found: false }), idle), false);
  assert.equal(R.agyRowSignOut(account(), login({ installed: false })), false);
  assert.equal(R.agyRowSignOut(account(), login({ phase: 'waiting' })), false);
  assert.equal(R.agyRowSignOut(account(), login({ signingOut: true })), false);
  assert.equal(R.agyRowSignOut(account(), null), false);
  assert.equal(R.agyRowSignOut({ ...account(), engine: 'claude' }, idle), false);
});

test('Settings shows a signed-out row only when agy is here, says nobody is signed in, and none is listed', () => {
  assert.equal(R.agyShowSignedOut(0, true, false), true);
  assert.equal(R.agyShowSignedOut(1, true, false), false);
  assert.equal(R.agyShowSignedOut(0, false, false), false);
  assert.equal(R.agyShowSignedOut(0, true, null), false, 'not known yet');
  assert.equal(R.agyShowSignedOut(0, true, true), false);
});

test('an install reads in megabytes as it downloads, then as installing; with nothing heard, no number', () => {
  assert.equal(R.installLine(0, null), 'Downloading from Google…');
  assert.equal(R.installLine(120_400_000, 275_000_000), 'Downloading from Google · 120 of 275 MB');
  assert.equal(R.installLine(0, 275_000_000), 'Downloading from Google · 0 of 275 MB');
  assert.equal(R.installLine(80_000_000, null), 'Downloading from Google · 80 of 275 MB', 'size not said: the usual one');
  assert.equal(R.installLine(300_000_000, null), 'Downloading from Google · 275 of 275 MB', 'never more than all of it');
  assert.equal(R.installLine(275_000_000, 275_000_000), 'Installing…');
  assert.equal(R.installProgress(0, null), null, 'nothing heard: the bar sweeps');
  assert.equal(R.installProgress(0, 275_000_000), 0);
  assert.equal(R.installProgress(137_500_000, 275_000_000), 0.5);
  assert.equal(R.installProgress(500, 0), 500 / 275_000_000, 'unknown size: the usual one');
  assert.equal(R.installProgress(9e9, 1), 1);
  assert.equal(R.installProgress(-5, 10), 0);
});

test('Choose Other Providers: the row’s line for each place it can stand', () => {
  assert.equal(R.providerLine('off', {}), 'Google’s coding agent, with Gemini models');
  assert.equal(R.providerLine('installing', { done: 50_000_000, total: 275_000_000 }), 'Downloading from Google · 50 of 275 MB');
  assert.equal(R.providerLine('installing', {}), 'Downloading from Google…');
  assert.equal(R.providerLine('unpacking', {}), 'Installing…');
  assert.equal(R.providerLine('failed', {}), 'Couldn’t install it. Check your connection.');
  assert.equal(R.providerLine('signin', { found: true, version: '1.5.29' }), 'Already on your Mac · 1.5.29');
  assert.equal(R.providerLine('signin', { version: '1.5.29' }), 'Installed · 1.5.29');
  assert.equal(R.providerLine('signin', {}), 'Installed');
  assert.equal(R.providerLine('waiting', {}), 'Finish in your browser…');
  assert.equal(R.providerLine('done', { plan: 'Google AI Pro' }), 'Signed in · Google AI Pro');
  assert.equal(R.providerLine('done', {}), 'Signed in');
});

test('Choose Other Providers: Continue’s helper says the step can be finished later', () => {
  assert.equal(R.providerHelper('off'), 'You can add these any time in Settings.');
  assert.equal(R.providerHelper('installing'), 'You can add these any time in Settings.');
  assert.equal(R.providerHelper('failed'), 'You can finish this later in Settings.');
  assert.equal(R.providerHelper('done'), 'Antigravity’s models will be in your model menu.');
});

test('picking the row: install only what is not here, take back what is not signed in, keep a sign-in', () => {
  assert.equal(R.pickProvider('off', false), 'installing');
  assert.equal(R.pickProvider('off', true), 'signin', 'already on this Mac: nothing is installed');
  for (const p of ['installing', 'unpacking', 'signin', 'failed']) assert.equal(R.pickProvider(p, true), 'off', p);
  assert.equal(R.pickProvider('waiting', true), 'waiting');
  assert.equal(R.pickProvider('done', true), 'done');
});

test('usage groups: ungrouped limits first and unnamed, then each group in the order it came', () => {
  const w = (key, group) => ({ key, label: key, percent: 10, resetsAt: null, ...(group !== undefined && { group }) });
  assert.deepEqual(R.usageGroups(null), []);
  assert.deepEqual(R.usageGroups([]), []);
  const plain = R.usageGroups([w('a'), w('b')]);
  assert.deepEqual(plain.map((g) => [g.name, g.windows.map((x) => x.key)]), [[null, ['a', 'b']]]);
  const agy = R.usageGroups([w('g5', 'Gemini models'), w('gw', 'Gemini models'), w('o5', 'Claude and GPT models'), w('x', ' '), w('ow', 'Claude and GPT models')]);
  assert.deepEqual(agy.map((g) => [g.name, g.windows.map((x) => x.key)]), [[null, ['x']], ['Gemini models', ['g5', 'gw']], ['Claude and GPT models', ['o5', 'ow']]]);
  assert.deepEqual(R.usageGroups([null, 'x', w('a', 'G')]).map((g) => g.name), ['G'], 'junk is skipped');
});

test('under its group’s heading a limit is not named for the group again', () => {
  assert.equal(R.groupLabel('Gemini 5-hour limit', 'Gemini models'), '5-hour limit');
  assert.equal(R.groupLabel('Gemini weekly limit', 'Gemini models'), 'Weekly limit');
  assert.equal(R.groupLabel('Claude and GPT weekly limit', 'Claude and GPT models'), 'Weekly limit');
  assert.equal(R.groupLabel('5-hour limit', 'Gemini models'), '5-hour limit', 'already short');
  assert.equal(R.groupLabel('Geminis limit', 'Gemini models'), 'Geminis limit', 'a whole word only');
  assert.equal(R.groupLabel('Gemini 5-hour limit', null), 'Gemini 5-hour limit');
  assert.equal(R.groupLabel('Gemini', 'Gemini models'), 'Gemini');
});

test('signing in with a Google Cloud project: the two ways, the done line, and the question before replacing a sign-in', () => {
  assert.deepEqual(R.AGY_WAYS.google, { title: 'Google account', line: 'Your Google AI plan and its limits' });
  assert.deepEqual(R.AGY_WAYS.cloud, { title: 'Google Cloud project', line: 'Pay as you go, billed to the project and its credits' });
  assert.equal(R.agyDoneLine({ via: 'cloud', project: 'my-project' }), 'Google Cloud · my-project · Pay as you go');
  assert.equal(R.agyDoneLine({ via: 'cloud', project: null }), 'Google Cloud · Pay as you go');
  assert.equal(R.agyDoneLine({ via: 'google', plan: 'Google AI Pro' }), 'Google AI Pro', 'a plan picked inside agy instead: the plan’s line');
  assert.equal(R.agyDoneLine({ via: 'google', plan: null }), 'Antigravity is signed in on this Mac.');
  assert.equal(R.agyDoneLine(null), 'Antigravity is signed in on this Mac.');
  assert.equal(R.agyReplaceLine({ via: 'google', plan: 'Google AI Pro' }),
    'Antigravity is signed in with a Google account (Google AI Pro). Signing in with a Google Cloud project replaces that sign-in, here and in the terminal.');
  assert.match(R.agyReplaceLine({ via: 'cloud', project: 'old-project' }), /^Antigravity is signed in with the Google Cloud project old-project\. /);
  assert.match(R.agyReplaceLine(null), /^Antigravity is signed in with a Google account\. /);
  // The sheet of `agy login` names a Cloud sign-in the same way.
  assert.equal(R.agySheet(login({ phase: 'done', signedIn: true, via: 'cloud', project: 'my-project' }))?.line, 'Google Cloud · my-project · Pay as you go');
});
