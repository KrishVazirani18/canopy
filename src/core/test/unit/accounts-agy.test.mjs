// accounts-agy.mjs: what Canopy knows about Antigravity's accounts (agy's own Google sign-in, and pasted Gemini keys),
// and how agy is launched for each. agy's answers here are made up in the shape agyCli gives them; no agy is started,
// no sign-in is read, and every key is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CORE, core } from '../helpers.mjs';

const G = await core('accounts-agy.mjs');
const A = await core('accounts.mjs');
const missing = G.__missing ? `accounts-agy.mjs: ${G.__missing}` : A.__missing ? `accounts.mjs: ${A.__missing}` : false;

const KEY = 'AIzaSyNOT-A-REAL-KEY_0123456789abcdeQ7';
const BASE = Object.freeze({ PATH: '/usr/bin:/bin', HOME: '/Users/someone', GOOGLE_CLOUD_PROJECT: 'shell-project', GOOGLE_GENAI_USE_VERTEXAI: 'true', LANG: 'en_US.UTF-8' });
const ran = (exit, stdout = '', stderr = '') => ({ ok: true, exit, signal: null, stdout, stderr, timedOut: false });
const SIGNED_IN = ran(0, '');
const SIGNED_OUT = ran(1, '', "Error: not signed in; run 'agy login' to sign in\n");

test('readStatus: exit 0 is signed in, exit 1 signed out, and anything else is not knowing', { skip: missing }, () => {
  assert.deepEqual(G.readStatus(SIGNED_IN), { state: 'ok', email: null, via: null });
  assert.deepEqual(G.readStatus(ran(0, 'Signed in (me@example.com).\n')), { state: 'ok', email: 'me@example.com', via: null }, 'an address agy itself printed');
  assert.deepEqual(G.readStatus(SIGNED_OUT), { state: 'signed-out' });
  for (const r of [
    ran(2, '', 'panic'), { ok: false, code: 'not-installed' }, { ok: false, code: 'timeout', timedOut: true }, { ...SIGNED_IN, timedOut: true },
    { ok: true, exit: null, signal: 'SIGKILL', stdout: '', stderr: '' }, null, undefined, 'x', {},
  ]) assert.deepEqual(G.readStatus(r), { state: 'unknown' }, JSON.stringify(r) ?? String(r));
});

test('planOf: the plan `agy usage --json` names, under any of its field names, and nothing when it names none', { skip: missing }, () => {
  const groups = [{ name: 'Gemini Models', buckets: [] }];
  assert.equal(G.planOf({ groups, tierDisplayName: 'Google AI Pro' }), 'Google AI Pro');
  assert.equal(G.planOf({ groups, plan_tier: 'ultra' }), 'ultra');
  assert.equal(G.planOf({ command: { data: { groups, planTier: { displayName: 'Google AI Ultra' } } } }), 'Google AI Ultra');
  assert.equal(G.planOf({ data: { plan: 'free' } }), 'free');
  for (const none of [{ groups }, { plan: '' }, { plan: 7 }, { plan: '<script>' }, { plan: 'x'.repeat(80) }, null, 'pro', []]) {
    const p = G.planOf(none);
    assert.ok(p === null || p.length <= 40, JSON.stringify(none));
    if (!(none?.plan?.length > 40)) assert.equal(p, null, JSON.stringify(none));
  }
});

test('labelFor: a plan by its name, a key by its last four characters', { skip: missing }, () => {
  assert.equal(G.labelFor({ kind: 'plan', plan: 'ultra' }), 'Google AI Ultra');
  assert.equal(G.labelFor({ kind: 'plan', plan: 'Google AI Pro' }), 'Google AI Pro');
  assert.equal(G.labelFor({ kind: 'plan', plan: 'free' }), 'Free');
  assert.equal(G.labelFor({ kind: 'plan', plan: null }), 'Google account');
  assert.equal(G.labelFor({ kind: 'key', keyHint: 'eQ7x' }), 'API key ••••eQ7x');
  assert.equal(G.labelFor({ kind: 'key' }), 'API key');
  assert.equal(G.labelFor(null), 'Antigravity login');
});

test('launchEnv: agy’s own sign-in is launched as agy finds itself; a pasted key in its own process only', { skip: missing }, () => {
  for (const own of [null, { id: G.DEFAULT_ID, engine: 'antigravity', kind: 'plan' }]) {
    const env = G.launchEnv(own, BASE);
    assert.deepEqual(env, BASE);
    assert.notEqual(env, BASE, 'always a new object');
    assert.deepEqual(G.launchConfig(own), {});
  }
  const key = { id: 'antigravity-key-1', engine: 'antigravity', kind: 'key', keyHint: 'eQ7x' };
  const env = G.launchEnv(key, BASE, { key: KEY, name: 'API key ••••eQ7x' });
  assert.deepEqual(env, { PATH: '/usr/bin:/bin', HOME: '/Users/someone', LANG: 'en_US.UTF-8', GEMINI_API_KEY: KEY }, 'no Google Cloud project from the shell decides where a key bills');
  assert.deepEqual(G.launchConfig(key), { authMethod: 'gemini-api-key' });
  assert.ok(!JSON.stringify(G.launchConfig(key)).includes(KEY), 'what agy is told beside its environment never holds the key');
  // A key that cannot be read, a login in a folder of its own, and no environment yet: refused, never launched on another login.
  assert.throws(() => G.launchEnv(key, BASE, { key: null, name: 'Key' }), (e) => e.code === 'account-locked' && /Keychain|unlocked on this computer/.test(e.canopy.message));
  assert.throws(() => G.launchEnv({ id: 'antigravity-folder-1', engine: 'antigravity', kind: 'plan', dir: '/tmp/x' }, BASE), (e) => e.code === 'account-unsupported');
  assert.throws(() => G.launchEnv(null, null), (e) => e.code === 'no-env' && e.canopy.recoverable === true);
});

test('launchEnv: on Windows a key or Google Cloud variable in any spelling never reaches a key account\'s process', { skip: missing }, () => {
  const key = { id: 'antigravity-key-1', engine: 'antigravity', kind: 'key', keyHint: 'eQ7x' };
  const base = { Path: 'C:\\Windows', Gemini_Api_Key: 'stray', google_cloud_project: 'shell-project' };
  assert.deepEqual(G.launchEnv(key, base, { key: KEY, platform: 'win32' }), { Path: 'C:\\Windows', GEMINI_API_KEY: KEY });
  assert.deepEqual(G.launchEnv(key, base, { key: KEY, platform: 'darwin' }), { ...base, GEMINI_API_KEY: KEY }, 'on a Mac those are other variables');
});

test('launchOf: the registry’s launch as what an agy process is started with', { skip: missing }, () => {
  assert.deepEqual(G.launchOf({ env: { A: '1' }, config: {}, provider: null }), { env: { A: '1' }, geminiDir: null, method: null });
  assert.deepEqual(G.launchOf({ env: { A: '1' }, config: { authMethod: 'gemini-api-key' }, provider: null }), { env: { A: '1' }, geminiDir: null, method: 'gemini-api-key' });
  assert.deepEqual(G.launchOf({ env: {}, config: {}, home: '/Users/x/agy-2' }), { env: {}, geminiDir: '/Users/x/agy-2', method: null });
  assert.deepEqual(G.launchOf(null), { env: {}, geminiDir: null, method: null });
});

test('agrees: a key’s chat must say it runs on a key; a Google sign-in is never told apart from another', { skip: missing }, () => {
  const key = { id: 'k', kind: 'key' }, own = { id: G.DEFAULT_ID, kind: 'plan' };
  assert.equal(G.agrees(key, { method: 'gemini-api-key' }), true);
  assert.equal(G.agrees(key, { method: 'oauth-personal' }), false);
  assert.equal(G.agrees(key, { method: null }), null);
  assert.equal(G.agrees(own, { method: 'gemini-api-key' }), false);
  assert.equal(G.agrees(own, { method: null }), null);
  assert.equal(G.agrees(own, null), null);
});

// The engine object in the registry, with `agy login --status` scripted.
function setup({ installed = true, answers = [SIGNED_IN], load = null } = {}) {
  const t = { asked: 0, installed, answers: [...answers], checked: [] };
  const eng = G.agyAccounts({
    installed: () => t.installed, env: () => BASE,
    status: async () => { t.asked += 1; return t.answers.length > 1 ? t.answers.shift() : t.answers[0]; },
    checkKey: async (a) => { t.checked.push(a.id); return { state: 'ok' }; },
  });
  const saves = [];
  const reg = new A.Accounts({ engines: { antigravity: eng }, load: () => load, save: (s) => saves.push(s), keyFor: (a) => (a.id === 'antigravity-key-1' ? KEY : null) });
  return { t, eng, reg, saves };
}
const row = (v, id = G.DEFAULT_ID) => v.list.find((a) => a.engine === 'antigravity' && a.id === id) ?? null;

test('with no agy on this Mac nothing is asked and nothing is listed', { skip: missing }, async () => {
  const { t, eng, reg } = setup({ installed: false });
  const v = await reg.refresh();
  assert.equal(t.asked, 0);
  assert.deepEqual([v.list, v.inUse.antigravity], [[], null]);
  assert.equal(eng.known(), null);
  assert.deepEqual(G.agyStatus(null, eng.known()), { signedIn: null, method: null });
});

test('agy’s own sign-in is one account, a plan, launched as agy finds itself; its plan comes from agy’s usage', { skip: missing }, async () => {
  const { t, eng, reg } = setup();
  let v = await reg.refresh();
  assert.equal(t.asked, 1);
  assert.deepEqual(row(v), { id: G.DEFAULT_ID, engine: 'antigravity', kind: 'plan', label: 'Google account', email: null, org: null, plan: null, via: null, keyHint: null, state: 'ok', why: null, found: true });
  assert.deepEqual([v.active.antigravity, v.inUse.antigravity, v.own.antigravity], [null, G.DEFAULT_ID, G.DEFAULT_ID]);
  assert.deepEqual(G.agyStatus(row(v), eng.known()), { signedIn: true, method: 'google', via: null });
  // Choosing it is choosing nothing: it is how agy is launched anyway.
  assert.deepEqual(reg.setActive('antigravity', G.DEFAULT_ID), { ok: true });
  assert.equal(reg.pin('antigravity'), null);
  assert.deepEqual(reg.launchFor('antigravity'), { env: { ...BASE }, config: {}, provider: null });
  // The plan agy's usage named: kept for this sign-in, and listed at the next ask.
  assert.equal(eng.notePlan('Google AI Pro'), true);
  assert.equal(eng.notePlan('Google AI Pro'), false, 'nothing new');
  v = await reg.refresh();
  assert.deepEqual([row(v).plan, row(v).label], ['Google AI Pro', 'Google AI Pro']);
  // An answer the environment check already had is not asked again.
  v = await reg.refresh({ auth: { antigravity: { state: 'ok' } } });
  assert.equal(t.asked, 2);
  assert.equal(row(v).state, 'ok');
});

test('signed out: the account says so; signed out here on purpose, it leaves the list; not knowing changes nothing', { skip: missing }, async () => {
  const { t, eng, reg } = setup({ answers: [SIGNED_IN, SIGNED_IN, ran(2, '', 'boom'), SIGNED_OUT] });
  await reg.refresh();
  eng.notePlan('ultra');
  let v = await reg.refresh();
  assert.deepEqual([row(v).state, row(v).plan], ['ok', 'ultra']);
  v = await reg.refresh();
  assert.deepEqual([row(v).state, row(v).plan], ['ok', 'ultra'], 'agy could not say: what was known stands');
  v = await reg.refresh();
  assert.equal(row(v).state, 'signed-out');
  assert.deepEqual(G.agyStatus(row(v), eng.known()), { signedIn: false, method: null });
  assert.equal(eng.notePlan('ultra'), false, 'no plan for nobody');
  eng.left();
  v = await reg.refresh();
  assert.equal(row(v), null, 'signed out here, on purpose');
  // Signing in again brings it back, with no plan until agy names one for this sign-in.
  t.answers = [SIGNED_IN];
  v = await reg.refresh();
  assert.deepEqual([row(v).state, row(v).plan], ['ok', null]);
  assert.equal(t.asked, 6);
});

test('a plan read for one address is not another’s', { skip: missing }, async () => {
  const { t, eng, reg } = setup({ answers: [ran(0, 'Signed in (a@example.com).')] });
  await reg.refresh();
  eng.notePlan('ultra');
  let v = await reg.refresh();
  assert.deepEqual([row(v).email, row(v).plan], ['a@example.com', 'ultra']);
  t.answers = [ran(0, 'Signed in (b@example.com).')];
  v = await reg.refresh();
  assert.deepEqual([row(v).email, row(v).plan], ['b@example.com', null]);
  eng.notePlan('free');
  eng.forget();
  v = await reg.refresh();
  assert.equal(row(v).plan, null, 'someone signed in or out here: what was known of the plan goes');
});

test('a pasted Gemini key is an account of its own: checked by the host, launched with the key and its sign-in method', { skip: missing }, async () => {
  const { t, reg, saves } = setup();
  assert.deepEqual(reg.add({ id: 'antigravity-key-1', engine: 'antigravity', kind: 'key', keyHint: 'eQ7x', state: 'ok' }), { ok: true, id: 'antigravity-key-1' });
  const v = await reg.refresh();
  assert.deepEqual(t.checked, ['antigravity-key-1']);
  assert.deepEqual([row(v, 'antigravity-key-1').label, row(v, 'antigravity-key-1').found], ['API key ••••eQ7x', false]);
  assert.deepEqual(reg.setActive('antigravity', 'antigravity-key-1'), { ok: true });
  const l = reg.launchFor('antigravity');
  assert.deepEqual(l, { env: { PATH: '/usr/bin:/bin', HOME: '/Users/someone', LANG: 'en_US.UTF-8', GEMINI_API_KEY: KEY }, config: { authMethod: 'gemini-api-key' }, provider: null });
  assert.deepEqual(G.launchOf(l).method, 'gemini-api-key');
  // A chat started before the switch keeps agy's own sign-in.
  assert.deepEqual(reg.launchFor('antigravity', { account: null }).config, {});
  assert.ok(!JSON.stringify(saves).includes(KEY) && !JSON.stringify(reg.view()).includes(KEY), 'the key is never in what is saved or shown');
  // A chat on the key whose process says it signed in with Google is on the wrong login.
  reg.reported('antigravity', 'antigravity-key-1', { method: 'oauth-personal' });
  assert.equal(row(reg.view(), 'antigravity-key-1').state, 'mismatch');
  assert.throws(() => reg.launchFor('antigravity'), (e) => e.code === 'account-mismatch');
});

test('this file reads nothing and runs nothing: what agy says is handed in', { skip: missing }, () => {
  const src = fs.readFileSync(path.join(CORE, 'accounts-agy.mjs'), 'utf8');
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]), ['./accounts.mjs']);
  assert.doesNotMatch(src, /node:fs|child_process|readFile|execFile|spawn\(|find-generic-password|\.gemini\//);
});

// ---- signed in through a Google Cloud project (agy 1.5.29, billed pay as you go) ----

const CLOUD = ran(0, 'Signed in as sam@example.com (Google Cloud / Enterprise, project: sample-antigravity).\n');
const GOOGLE = ran(0, 'Signed in as sam@example.com (Google OAuth).\n');

test('readStatus says how agy is signed in: a Google account, a Cloud project (named), or not said', { skip: missing }, () => {
  assert.deepEqual(G.readStatus(CLOUD), { state: 'ok', email: 'sam@example.com', via: 'cloud', project: 'sample-antigravity' });
  assert.deepEqual(G.readStatus(GOOGLE), { state: 'ok', email: 'sam@example.com', via: 'google' });
  assert.deepEqual(G.readStatus(ran(0, 'Signed in as me@example.com.\n')), { state: 'ok', email: 'me@example.com', via: null });
  // Read loosely: stderr, other words, a project id with a domain, a missing project.
  assert.equal(G.readStatus(ran(0, '', 'Signed in as a@example.com (Google Cloud / Enterprise, project: acme.com:my-proj-1).')).project, 'acme.com:my-proj-1');
  assert.deepEqual(G.readStatus(ran(0, 'Signed in as a@example.com (Gemini Enterprise Agent Platform, project=p-1)')), { state: 'ok', email: 'a@example.com', via: 'cloud', project: 'p-1' });
  assert.deepEqual(G.readStatus(ran(0, 'Signed in as a@example.com (Google Cloud / Enterprise).')), { state: 'ok', email: 'a@example.com', via: 'cloud' }, 'no project named');
  assert.deepEqual(G.howSignedIn(undefined), { via: null });
  // Signed out and unknown stay as they were.
  assert.deepEqual(G.readStatus(SIGNED_OUT), { state: 'signed-out' });
});

test('a Cloud sign-in is an account of its own kind: no plan, named Google Cloud, with its project, and it stays when usage names a plan', { skip: missing }, async () => {
  const { eng, reg } = setup({ answers: [CLOUD] });
  const v = await reg.refresh();
  assert.deepEqual(row(v), { id: G.DEFAULT_ID, engine: 'antigravity', kind: 'external', label: 'Google Cloud', email: 'sam@example.com', org: null, plan: null, via: 'cloud', project: 'sample-antigravity', keyHint: null, state: 'ok', why: null, found: true });
  assert.equal(reg.named('antigravity', null)?.via, 'cloud');
  assert.deepEqual(G.agyStatus(row(v), eng.known()), { signedIn: true, method: 'google', via: 'cloud', project: 'sample-antigravity' });
  assert.equal(eng.notePlan('Google AI Pro'), false, 'a Cloud project has no plan to name');
  assert.equal(G.labelFor({ kind: 'external', via: 'cloud' }), 'Google Cloud');
  // Launched as agy finds itself, like the Google sign-in.
  assert.deepEqual(reg.launchFor('antigravity'), { env: { ...BASE }, config: {}, provider: null });
});

test('a Google sign-in that becomes a Cloud one (or back) changes the same row', { skip: missing }, async () => {
  const { reg } = setup({ answers: [GOOGLE, CLOUD, GOOGLE] });
  assert.deepEqual([row(await reg.refresh())].map((r) => [r.kind, r.via, r.project ?? null]), [['plan', 'google', null]]);
  assert.deepEqual([row(await reg.refresh(true))].map((r) => [r.kind, r.via, r.project ?? null]), [['external', 'cloud', 'sample-antigravity']]);
  assert.deepEqual([row(await reg.refresh(true))].map((r) => [r.kind, r.via, r.project ?? null]), [['plan', 'google', null]]);
});
