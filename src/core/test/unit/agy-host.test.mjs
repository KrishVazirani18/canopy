// agy-host.mjs: finding agy, its environment, its own commands, one `agy acp` process, and the shared helper process.
// Driven by fake-agy.mjs and throwaway folders. No agy is started and nothing under ~/.gemini is read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFakeAgy, recordedCli, recordedInit } from '../fake-agy.mjs';
import { sleep, within, onlyOn } from '../helpers.mjs';
import {
  AGY_MIN_VERSION, AgyProcess, AgyService, CLIENT_CAPABILITIES, acpServer, agyCli, agyEnv, agyLimits, agyVersion, authRequired,
  bareUrls, cleanDirs, configOf, findAgy, forkParams, modelsOf, parseUsage, readInside, useSignIn, versionAtLeast, withoutKey,
} from '../../agy-host.mjs';
import { cheapestModel as askCheapest, forkAgySession } from '../../agy-ask.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-agy-host-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const home = path.join(root, 'home');
const work = path.join(root, 'work');
fs.mkdirSync(path.join(home, '.gemini'), { recursive: true });
fs.mkdirSync(work, { recursive: true });

const fakes = [];
const procs = [];
const services = [];
afterEach(async () => {
  for (const s of services.splice(0)) await within(s.close({ graceMs: 20 }), 4000, 'service close');
  for (const p of procs.splice(0)) await within(p.shutdown(0), 4000, 'process shutdown');
  const left = fakes.splice(0).flatMap((f) => f.alive());
  assert.equal(left.length, 0, 'every agy process started is gone');
});

function fakeOf(script) { const f = createFakeAgy(script); fakes.push(f); return f; }
function proc(fake, opts = {}) {
  const p = new AgyProcess({ agyPath: '/fake/agy', env: { HOME: home, PATH: '/usr/bin' }, cwd: work, spawnFn: fake.spawnFn, ...opts });
  procs.push(p);
  return p.start();
}
function service(fake, opts = {}) {
  const s = new AgyService({ agyPath: '/fake/agy', env: { HOME: home, PATH: '/usr/bin' }, spawnFn: fake.spawnFn, execFn: fake.execFn, scratch: work, ...opts });
  services.push(s);
  return s;
}
const until = async (ok, ms = 2000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 5)); } };
const signedInCli = () => recordedCli(); // recorded signed in: `login --status` exits 0

// ---------- versions, finding, environment ----------

test('versions: at least the minimum, and unreadable is null', () => {
  assert.equal(AGY_MIN_VERSION, '1.5.22');
  assert.equal(versionAtLeast('1.5.29'), true);
  assert.equal(versionAtLeast('1.5.22'), true);
  assert.equal(versionAtLeast('1.5.21'), false);
  assert.equal(versionAtLeast('2.0.0'), true);
  assert.equal(versionAtLeast('agy'), null);
});

test('findAgy: the override, then PATH folders nobody else can write to, then the install places', { skip: onlyOn('darwin') }, async () => {
  const bin = path.join(root, 'bin');
  const open = path.join(root, 'open');
  const local = path.join(home, '.local/bin');
  for (const d of [bin, open, local]) fs.mkdirSync(d, { recursive: true });
  const exe = (p) => { fs.writeFileSync(p, '#!/bin/sh\n'); fs.chmodSync(p, 0o755); return p; };
  exe(path.join(bin, 'agy'));
  exe(path.join(open, 'agy'));
  fs.chmodSync(open, 0o777);
  exe(path.join(local, 'agy'));
  const over = exe(path.join(root, 'mine-agy'));
  assert.equal(await findAgy({ CANOPY_AGY_PATH: over, PATH: bin, HOME: home }), over);
  assert.equal(await findAgy({ PATH: `relative:${open}:${bin}`, HOME: home }), path.join(bin, 'agy'), 'a relative entry and a world-writable folder are skipped');
  assert.equal(await findAgy({ PATH: open, HOME: home }), path.join(local, 'agy'), 'then ~/.local/bin');
  const bad = exe(path.join(root, 'loose-agy'));
  fs.chmodSync(bad, 0o777);
  assert.notEqual(await findAgy({ CANOPY_AGY_PATH: bad, PATH: '', HOME: home }), bad, 'a world-writable agy is never used');
  fs.chmodSync(open, 0o755);
});

test('findAgy on Windows: agy.exe, from the override, then PATH (however it is spelled), then Google\'s per-user install folder', { skip: onlyOn('win32') }, async () => {
  const win = path.join(root, 'win');
  const onPath = path.join(win, 'tools');
  const local = path.join(win, 'Local');
  const installed = path.join(local, 'agy', 'bin');
  for (const d of [onPath, installed]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(onPath, 'agy.cmd'), '@echo off'); // a launcher needs a shell: never taken
  fs.writeFileSync(path.join(installed, 'agy'), '#!/bin/sh\n'); // nor a file Windows cannot start
  fs.writeFileSync(path.join(installed, 'agy.exe'), 'MZ');
  const away = { USERPROFILE: path.join(win, 'nobody'), PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  assert.equal(await findAgy({ ...away, Path: onPath, LOCALAPPDATA: local }), path.join(installed, 'agy.exe'), 'Google\'s installer puts it in %LOCALAPPDATA%\\agy\\bin');
  fs.writeFileSync(path.join(onPath, 'agy.exe'), 'MZ');
  assert.equal(await findAgy({ ...away, Path: onPath, LOCALAPPDATA: local }), path.join(onPath, 'agy.exe'), 'PATH first, as a terminal would');
  const over = path.join(win, 'mine.exe');
  fs.writeFileSync(over, 'MZ');
  assert.equal(await findAgy({ ...away, CANOPY_AGY_PATH: over, PATH: onPath, LOCALAPPDATA: local }), over, 'the override first');
  assert.equal(await findAgy({ ...away, CANOPY_AGY_PATH: path.join(onPath, 'agy.cmd'), PATH: '', LOCALAPPDATA: local }), path.join(installed, 'agy.exe'), 'an override that is a .cmd is passed over');
  assert.equal(await findAgy({ ...away, PATH: '', LOCALAPPDATA: path.join(win, 'nowhere') }), null);
});

test('agyEnv: host and Codex session variables go, key variables only for a key account', () => {
  const base = { HOME: home, PATH: '/usr/bin', CLAUDECODE: '1', NODE_OPTIONS: '--x', CANOPY_AGY_PATH: '/x', CODEX_THREAD_ID: 't', GEMINI_API_KEY: 'stray', GOOGLE_CLOUD_PROJECT: 'p', GOOGLE_GENAI_USE_VERTEXAI: 'true', LANG: 'en_US.UTF-8' };
  const plan = agyEnv(base);
  assert.equal(plan.PATH, '/usr/bin');
  assert.equal(plan.LANG, 'en_US.UTF-8');
  for (const k of ['CLAUDECODE', 'NODE_OPTIONS', 'CANOPY_AGY_PATH', 'CODEX_THREAD_ID', 'GEMINI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_GENAI_USE_VERTEXAI']) assert.equal(k in plan, false, k);
  const key = agyEnv(base, { kind: 'key', key: 'AIza-mine' });
  assert.equal(key.GEMINI_API_KEY, 'AIza-mine');
  assert.equal(key.GOOGLE_CLOUD_PROJECT, 'p');
  assert.equal(base.GEMINI_API_KEY, 'stray', 'the caller\'s object is not changed');
  assert.ok(agyEnv({ PATH: '/bin' }).HOME, 'HOME is always set');
});

test('agyEnv and withoutKey: on Windows every spelling of a key or Codex variable is one; on a Mac only the exact name', () => {
  const base = { HOME: home, Path: 'C:\\Windows', Gemini_Api_Key: 'stray', google_cloud_project: 'p', Codex_Thread_Id: 't' };
  const win = agyEnv(base, undefined, 'win32');
  for (const k of ['Gemini_Api_Key', 'google_cloud_project', 'Codex_Thread_Id']) assert.equal(k in win, false, k);
  assert.equal(win.Path, 'C:\\Windows');
  const key = agyEnv(base, { kind: 'key', key: 'AIza-mine' }, 'win32');
  assert.deepEqual(Object.keys(key).filter((k) => k.toUpperCase() === 'GEMINI_API_KEY'), ['GEMINI_API_KEY'], 'one spelling, the key\'s');
  assert.equal(key.GEMINI_API_KEY, 'AIza-mine');
  assert.deepEqual(Object.keys(withoutKey({ gemini_api_key: 'k', Google_X: 'g', PATH: 'p' }, 'win32')), ['PATH']);
  // A Mac's variables have case: these are other variables there, and are kept as before.
  const mac = agyEnv(base, undefined, 'darwin');
  for (const k of ['Gemini_Api_Key', 'google_cloud_project', 'Codex_Thread_Id']) assert.equal(k in mac, true, k);
  assert.deepEqual(Object.keys(withoutKey({ gemini_api_key: 'k', GEMINI_API_KEY: 'k', PATH: 'p' }, 'darwin')), ['gemini_api_key', 'PATH']);
});

// ---------- agy's own commands ----------

test('agyCli: only the allowed commands, never -p or a sign-in', async () => {
  const fake = fakeOf({ cli: signedInCli() });
  for (const args of [['-p', 'hi'], ['--print', 'x'], ['login'], ['login', '--status', '--x'], ['acp'], 'login --status']) {
    const r = await agyCli('/fake/agy', args, { execFn: fake.execFn });
    assert.equal(r.code, 'not-allowed', String(args));
  }
  assert.equal(fake.execs.length, 0, 'nothing was run');
  const r = await agyCli('/fake/agy', ['login', '--status'], { execFn: fake.execFn });
  assert.deepEqual([r.ok, r.exit], [true, 0]);
  assert.equal((await agyCli('agy', ['--version'], { execFn: fake.execFn })).code, 'not-installed', 'a relative path is refused');
});

test('agyCli: a timeout, a missing binary, a launch that fails', async () => {
  const fake = fakeOf({ cli: { '--version': { hang: true }, models: { spawnError: Object.assign(new Error('spawn agy ENOENT'), { code: 'ENOENT' }) }, update: { spawnError: Object.assign(new Error('EACCES'), { code: 'EACCES' }) } } });
  const t = await agyCli('/fake/agy', ['--version'], { execFn: fake.execFn });
  assert.deepEqual([t.ok, t.timedOut, t.code], [false, true, 'timeout']);
  assert.equal((await agyCli('/fake/agy', ['models'], { execFn: fake.execFn })).code, 'not-installed');
  assert.equal((await agyCli('/fake/agy', ['update'], { execFn: fake.execFn })).code, 'launch-failed');
});

test('agyVersion reads the recorded answer', async () => {
  const fake = fakeOf({ cli: recordedCli() });
  assert.equal(await agyVersion('/fake/agy', { HOME: home }, { execFn: fake.execFn }), '1.5.29');
});

test('parseUsage: a Google Cloud project has no quota summary, which is "no limits" and not an error', () => {
  // agy 1.5.29 on a Cloud project: exit 1, empty stdout, this on stderr.
  const r = parseUsage('', 'Error: no quota summary is available for this account\n');
  assert.deepEqual([r.ok, r.code], [false, 'no-limits']);
  assert.equal(parseUsage('', 'Error: No quota summary is available for this account').code, 'no-limits', 'case does not matter');
  assert.equal(parseUsage('no quota summary is available', '').code, 'no-limits', 'nor which stream');
  assert.equal(parseUsage('', "Error: not signed in; run 'agy login' to sign in").code, 'signed-out', 'signed out is still signed out');
  assert.equal(parseUsage('', 'Error: something else').code, 'unreadable');
});

test('parseUsage and agyLimits: the JSON, signed out in words, and windows that have not started', () => {
  const doc = { status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [{ id: 'gemini-5h', name: 'Gemini 5h', window: '5h', remaining_fraction: 0.75, reset_time: '2026-12-11T20:00:00Z' }, { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }] },
    { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 0.1, reset_time: 1797000000 }] },
  ] } } };
  const u = parseUsage(JSON.stringify(doc));
  assert.equal(u.ok, true);
  assert.deepEqual(agyLimits(u.data), [
    { id: 'gemini_5h', name: 'Gemini 5-hour limit', usedPercent: 25, resetsAt: Date.parse('2026-12-11T20:00:00Z') },
    { id: 'gemini_weekly', name: 'Gemini weekly limit', usedPercent: 0, resetsAt: null },
    { id: 'other_5h', name: 'Claude and GPT 5-hour limit', usedPercent: 90, resetsAt: 1797000000000 },
  ]);
  const out = recordedCli('agy-cli-signed-out');
  assert.equal(parseUsage(out['usage --json'].stdout, out['usage --json'].stderr).code, 'signed-out', 'the recorded signed-out answer');
  // Signed in, the recorded answer is one group with one bucket: the weekly window of Gemini 4 Hydrogen, unused.
  const cli = recordedCli();
  const real = parseUsage(cli['usage --json'].stdout, cli['usage --json'].stderr);
  assert.equal(real.ok, true);
  assert.deepEqual(real.data.groups.map((g) => [g.name, g.buckets.map((b) => [b.id, b.window, b.remaining_fraction])]), [['Gemini Models', [['gemini-weekly', 'weekly', 1]]]]);
  assert.deepEqual(agyLimits(real.data).map((l) => [l.id, l.name, l.usedPercent, typeof l.resetsAt]), [['gemini_weekly', 'Gemini weekly limit', 0, 'number']]);
  assert.equal(parseUsage('nonsense').code, 'unreadable');
  assert.deepEqual(agyLimits(null), []);
});

// ---------- what a session reports ----------

test('configOf and modelsOf: picker rows, thinking levels for the model in use only', () => {
  const result = { sessionId: 's', configOptions: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'b', options: [{ group: 'g', name: 'G', options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }] }] },
    { id: 'thought_level', name: 'Thinking', category: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
  ] };
  assert.deepEqual(configOf(result, 'thought_level').choices.map((c) => c.value), ['low', 'high']);
  const rows = modelsOf(result);
  assert.deepEqual(rows.map((r) => [r.value, r.isDefault, r.supportedEffortLevels, r.effortsKnown, r.maker, r.engine]), [
    ['a', false, [], false, 'google', 'antigravity'], ['b', true, ['low', 'high'], true, 'google', 'antigravity'],
  ]);
  assert.deepEqual(modelsOf({ models: { currentModelId: 'm', availableModels: [{ modelId: 'm', name: 'M' }] } }).map((r) => r.value), ['m']);
});

test('acpServer: a stdio server as ACP takes it, env as name/value pairs', () => {
  assert.deepEqual(acpServer('canopy', { command: '/n', args: ['a'], env: { T: 'x', N: 1 } }), { name: 'canopy', command: '/n', args: ['a'], env: [{ name: 'T', value: 'x' }, { name: 'N', value: '1' }] });
  assert.equal(acpServer('x', { args: [] }), null);
});

test('bareUrls keeps a sign-in address but not its one-time values', () => {
  assert.equal(bareUrls('open https://accounts.google.com/auth?state=SECRET&x=1 now'), 'open https://accounts.google.com/auth?… now');
});

// ---------- reading files for agy ----------

test('readInside: inside the roots only, never in agy\'s folder, never through a link out', async () => {
  const f = path.join(work, 'a.txt');
  fs.writeFileSync(f, 'one\ntwo\nthree\n');
  assert.equal(await readInside(f, { roots: [work] }), 'one\ntwo\nthree\n');
  assert.equal(await readInside(f, { roots: [work], line: 2, limit: 1 }), 'two');
  const secret = path.join(home, '.gemini', 'oauth.json');
  fs.writeFileSync(secret, '{}');
  await assert.rejects(readInside(secret, { roots: [home], deny: [path.join(home, '.gemini')] }), { code: 'refused' });
  const link = path.join(work, 'link');
  fs.symlinkSync(secret, link);
  await assert.rejects(readInside(link, { roots: [work] }), { code: 'refused' }, 'a link that leads out is refused');
  await assert.rejects(readInside(path.join(work, 'nope'), { roots: [work] }), { code: 'not-found' });
  await assert.rejects(readInside('rel.txt', { roots: [work] }), { code: 'refused' });
  await assert.rejects(readInside(work, { roots: [work] }), { code: 'not-a-file' });
  fs.rmSync(link);
});

test('readInside: a path outside the roots, or on another computer, is refused before the disk is asked', async () => {
  // Outside and missing is "refused", not "not-found": realpath never ran on it.
  await assert.rejects(readInside(path.join(home, 'nowhere', 'x.md'), { roots: [work] }), { code: 'refused' });
  // //host/share read as Windows reads it: another computer, refused even with / as a root.
  await assert.rejects(readInside('//attacker/share/x.md', { roots: [work, '/'], platform: 'win32' }), { code: 'refused' });
});

// On a Mac //fileserver is a folder that is not there, so this asks no server; on Windows it would.
test('readInside: a root on a server trusts what is inside it', { skip: onlyOn('darwin') }, async () => {
  // The checks pass, and only then is the disk asked.
  await assert.rejects(readInside('//fileserver/proj/a.md', { roots: ['//fileserver/proj'], platform: 'win32' }), { code: 'not-found' });
});

test('readInside: a real UNC path is refused without a network lookup', { skip: onlyOn('win32') }, async () => {
  const t = Date.now();
  for (const p of ['\\\\canopy-test.invalid\\share\\x.md', '\\\\?\\UNC\\canopy-test.invalid\\share\\x.md', '//canopy-test.invalid/share/x.md']) {
    await assert.rejects(readInside(p, { roots: [work] }), { code: 'refused' }, p);
  }
  assert.ok(Date.now() - t < 1000, 'answered at once');
});

// ---------- one agy acp process ----------

test('AgyProcess: spawned as `agy acp` in the chat folder, the handshake as recorded', async () => {
  const fake = fakeOf();
  const p = proc(fake, { geminiDir: path.join(root, 'second'), appVersion: '9.9.9' });
  const info = await p.ready;
  assert.deepEqual(fake.spawns[0].args, ['acp', '--gemini-dir', path.join(root, 'second')]);
  assert.equal(fake.spawns[0].options.cwd, work);
  const init = fake.sent('initialize')[0];
  assert.equal(init.jsonrpc, '2.0');
  assert.deepEqual(init.params, { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false }, clientInfo: { name: 'canopy', title: 'Canopy', version: '9.9.9' } });
  assert.deepEqual(CLIENT_CAPABILITIES.fs, { readTextFile: true, writeTextFile: false });
  assert.equal(info.agentInfo.version, '1.5.29');
  assert.equal(p.version, '1.5.29');
  assert.deepEqual(p.authMethods, recordedInit().authMethods.map((m) => m.id));
  assert.equal(p.appendsSystemPrompt, true);
  assert.equal(p.canLoad, true);
  assert.equal(p.can('close'), true);
});

test('AgyProcess: sign-in calls are refused unless through authenticate() with an offered method', async () => {
  const fake = fakeOf();
  const p = proc(fake);
  await p.ready;
  for (const m of ['authenticate', 'logout', 'auth/start', ' Authenticate ']) await assert.rejects(p.request(m, {}), { code: 'not-allowed' });
  assert.equal(p.notify('logout', {}), false);
  await assert.rejects(p.authenticate('made-up'), { code: 'not-allowed' });
  assert.equal(fake.sent('authenticate').length, 0, 'nothing went to agy');
  await p.authenticate('oauth-personal');
  assert.deepEqual(fake.sent('authenticate').map((m) => m.params), [{ methodId: 'oauth-personal' }]);
});

test('AgyProcess: a sign-in link ends authenticate at once', async () => {
  const fake = fakeOf({ signInLink: true });
  const heard = [];
  const p = proc(fake, { onText: (t) => heard.push(t) });
  await p.ready;
  await assert.rejects(within(p.authenticate('oauth-personal'), 2000, 'authenticate'), { code: 'sign-in' });
  assert.equal(p.signInAsked, true);
  assert.equal(heard.length, 1);
  assert.equal(authRequired({ code: 'sign-in' }), true);
});

test('useSignIn: OAuth only once `agy login --status` says yes; a key account\'s method as named', async () => {
  const fake = fakeOf();
  const p = proc(fake);
  await p.ready;
  await assert.rejects(useSignIn(p, { signedIn: async () => false }), { code: 'sign-in' });
  await assert.rejects(useSignIn(p, { signedIn: async () => { throw new Error('x'); } }), { code: 'sign-in' });
  assert.equal(fake.sent('authenticate').length, 0, 'signed out: no sign-in is started');
  await useSignIn(p, { signedIn: async () => true });
  await useSignIn(p, { method: 'gemini-api-key' });
  assert.deepEqual(fake.sent('authenticate').map((m) => m.params.methodId), ['oauth-personal', 'gemini-api-key']);
});

test('AgyProcess: reads a file for agy inside the chat folder, refuses agy\'s own folder and other requests', async () => {
  const fake = fakeOf();
  const asked = [];
  const p = proc(fake, { onRequest: (id, method) => { asked.push(method); p.respond(id, { ok: true }); } });
  await p.ready;
  fs.writeFileSync(path.join(work, 'b.txt'), 'hello');
  const child = fake.last;
  const good = await child.readFile(path.join(work, 'b.txt')).answer;
  assert.deepEqual(good.result, { content: 'hello' });
  fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), '{}');
  const bad = await child.readFile(path.join(home, '.gemini', 'settings.json')).answer;
  assert.equal(bad.error.code, -32602);
  const missing = await child.readFile(path.join(work, 'none.txt')).answer;
  assert.equal(missing.error.code, -32002);
  const other = await child.ask('session/request_permission', {}).answer;
  assert.deepEqual(other.result, { ok: true });
  assert.deepEqual(asked, ['session/request_permission']);
});

test('AgyProcess: a launch that fails, and shutdown that escalates', async () => {
  const gone = fakeOf({ spawnError: Object.assign(new Error('spawn /fake/agy ENOENT'), { code: 'ENOENT' }) });
  const p = proc(gone);
  await assert.rejects(p.ready);
  await assert.rejects(p.request('session/new', {}), { code: 'spawn' });
  const stubborn = fakeOf({ ignoreEof: true, ignoreTerm: true });
  const q = proc(stubborn);
  await q.ready;
  assert.equal(await q.shutdown(30), true);
  assert.deepEqual(stubborn.last.signals, ['SIGTERM', 'SIGKILL']);
});

// ---------- the shared helper ----------

test('AgyService: models from a session/new in its own folder, cached; one process shared, gone after the linger', async () => {
  const fake = fakeOf();
  const s = service(fake, { lingerMs: 40 });
  const [a, b] = await Promise.all([s.models(), s.listSessions()]);
  assert.equal(a.ok, true);
  assert.deepEqual(a.models.map((m) => m.value), ['gemini-3-flash', 'gemini-3-pro', 'claude-sonnet-4-6']);
  assert.equal(b.ok, true);
  assert.equal(fake.spawns.length, 1, 'one process for both');
  assert.equal(fake.sent('session/new')[0].params.cwd, work);
  await s.models();
  assert.equal(fake.sent('session/new').length, 1, 'cached');
  await sleep(120);
  assert.equal(fake.alive().length, 0, 'let go after the linger');
});

test('AgyService: signed out, a call is refused without ever starting a sign-in', async () => {
  const fake = fakeOf({ signedIn: false, cli: recordedCli('agy-cli-signed-out') });
  const s = service(fake);
  const r = await s.models();
  assert.deepEqual([r.ok, r.code], [false, 'signed-out']);
  assert.equal(fake.sent('authenticate').length, 0);
  assert.deepEqual(fake.execs.map((e) => e.args), [['login', '--status']]);
  const signed = await s.signedIn();
  assert.deepEqual(signed, { ok: true, signedIn: false });
  const u = await s.usage();
  assert.equal(u.code, 'signed-out');
});

test('AgyService: agy wants authenticate while signed in: told to use its sign-in, then the call again', async () => {
  const fake = fakeOf({ needsAuth: true, cli: signedInCli() });
  const s = service(fake);
  const r = await s.listSessions();
  assert.equal(r.ok, true);
  assert.deepEqual(fake.sent('authenticate').map((m) => m.params.methodId), ['oauth-personal']);
  assert.equal(fake.sent('session/list').length, 2);
});

test('AgyService: a key account authenticates with its method at once; agy\'s commands are not run for a folder account', async () => {
  const fake = fakeOf({ cli: signedInCli() });
  const s = service(fake, { launch: (base) => ({ env: { ...base, GEMINI_API_KEY: 'k' }, method: 'gemini-api-key' }) });
  assert.equal((await s.listSessions()).ok, true);
  assert.deepEqual(fake.sent('authenticate').map((m) => m.params.methodId), ['gemini-api-key']);
  const folder = service(fakeOf({ cli: signedInCli() }), { launch: (base) => ({ env: base, geminiDir: path.join(root, 'second') }) });
  assert.equal((await folder.signedIn()).code, 'unsupported');
  const refused = service(fakeOf(), { launch: () => { throw Object.assign(new Error('no'), { canopy: { code: 'account-missing', message: 'That account is gone.' } }); } });
  assert.deepEqual(await refused.models(), { ok: false, code: 'account-missing', message: 'That account is gone.' });
});

test('AgyService: loadSession replays a saved session, stops a turn agy carried on, and closes it', async () => {
  const sid = 'saved-1';
  const fake = fakeOf({ known: [sid], historyOf: { [sid]: [
    { sessionId: sid, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } } },
    { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' } } },
  ] }, autoResume: true });
  const s = service(fake);
  const [r, again] = await Promise.all([s.loadSession(sid, { cwd: work }), s.loadSession(sid, { cwd: work })]);
  assert.equal(r, again, 'one load at a time');
  assert.equal(r.ok, true);
  assert.deepEqual(r.updates.map((u) => u.update.sessionUpdate), ['user_message_chunk', 'agent_message_chunk']);
  assert.equal(fake.sent('session/load').length, 1);
  assert.equal(fake.sent('session/load')[0].params.cwd, work);
  assert.equal(fake.sent('session/cancel')[0].params.sessionId, sid);
  const missing = await s.loadSession('nope');
  assert.deepEqual([missing.ok, missing.code], [false, 'not-found']);
});

test('AgyService: a chat agy is still closing is read again once agy lets it go', async () => {
  const sid = 'saved-2';
  const fake = fakeOf({ known: [sid], historyOf: { [sid]: [
    { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' } } },
  ] } });
  fake.errors['session/load'] = { message: `Session ${sid} was closed while loading`, once: true };
  const s = service(fake, { timeouts: { reload: 5 } });
  const r = await s.loadSession(sid, { cwd: work });
  assert.equal(r.ok, true);
  assert.equal(fake.sent('session/load').length, 2);
  assert.deepEqual(r.updates.map((u) => u.update.sessionUpdate), ['agent_message_chunk']);
});

test('AgyService: a chat that changed elsewhere is read on a new helper; one it never read keeps the helper', async () => {
  const fake = fakeOf({ known: ['a', 'b'], historyOf: { a: [], b: [] } });
  const s = service(fake);
  assert.equal((await s.loadSession('a', { cwd: work })).ok, true);
  s.changed('b'); // never read here: nothing to replace
  assert.equal((await s.loadSession('a', { cwd: work })).ok, true);
  assert.equal(fake.children.length, 1);
  s.changed('a'); // agy kept its copy of "a" from the first read
  assert.equal((await s.loadSession('a', { cwd: work })).ok, true);
  assert.equal(fake.children.length, 2, 'a new helper reads the chat');
  assert.equal(s.stale, null);
  s.changed('a');
  const copy = await s.fork('a', { cwd: work });
  assert.equal(copy.ok, true);
  assert.equal(fake.children.length, 3, 'a copy is made from the chat as it is now');
});

test('AgyService: a stale helper with a call still running takes no new ones; it goes once that call is answered', async () => {
  const fake = fakeOf({ known: ['a'], historyOf: { a: [] }, cli: signedInCli() });
  const s = service(fake);
  assert.equal((await s.loadSession('a', { cwd: work })).ok, true);
  fake.hang.add('session/list');
  const listing = s.listSessions(); // still running on the first helper
  await until(() => fake.sent('session/list').length === 1);
  s.changed('a');
  assert.equal((await s.loadSession('a', { cwd: work })).ok, true);
  assert.equal(fake.children.length, 2, 'a new helper reads the chat at once');
  assert.equal(fake.alive().includes(fake.children[0]), true, 'the old one is kept for the call on it');
  await s.close({ graceMs: 50 });
  await listing.catch(() => null);
  assert.equal(fake.alive().length, 0);
});

test('AgyService: a chat that changes while the helper is still reading it makes that helper old', async () => {
  const fake = fakeOf({ known: ['a'], historyOf: { a: [] } });
  const s = service(fake);
  fake.hang.add('session/load');
  const reading = s.loadSession('a', { cwd: work });
  await until(() => fake.sent('session/load').length === 1);
  s.changed('a');
  assert.equal(s.stale, s.proc);
  await s.close({ graceMs: 50 });
  await reading;
});

test('AgyService: usage and sign out run agy\'s own commands, and sign out lets the helper go', async () => {
  const usage = { status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.5, reset_time: '1970-01-01T00:00:00Z' }] }] } } };
  const fake = fakeOf({ cli: { ...signedInCli(), 'usage --json': { exit: 0, stdout: JSON.stringify(usage), stderr: '' }, logout: { exit: 0, stdout: '', stderr: '' } } });
  const s = service(fake);
  const u = await s.usage();
  assert.deepEqual(u.limits, [{ id: 'gemini_5h', name: 'Gemini 5-hour limit', usedPercent: 50, resetsAt: null }]);
  await s.models();
  assert.equal(fake.alive().length, 1);
  assert.deepEqual(await s.logout(), { ok: true });
  await sleep(20);
  assert.equal(fake.alive().length, 0);
  assert.deepEqual(fake.execs.map((e) => e.args.join(' ')), ['usage --json', 'logout']);
});

test('AgyService: a process that dies under a call is replaced once; not installed says so', async () => {
  const fake = fakeOf({ handlers: { 'session/list': (_p, child) => { if (fake.children.length === 1) { child.die(1); return undefined; } return { sessions: [{ sessionId: 'x', cwd: work, title: ' T ', updatedAt: '2026-12-11T10:00:00Z' }] }; } } });
  const s = service(fake);
  const r = await s.listSessions();
  assert.equal(r.ok, true);
  assert.deepEqual(r.sessions, [{ id: 'x', cwd: work, title: 'T', updatedAt: Date.parse('2026-12-11T10:00:00Z'), engine: 'antigravity' }]);
  assert.equal(fake.spawns.length, 2);
  const none = service(fakeOf(), { agyPath: () => null });
  assert.equal((await none.models()).code, 'not-installed');
});

// ---------- keys, a throwaway question, a copy of a chat ----------

test('a key never reaches agy\'s own commands, whoever hands it; a key account has no plan usage', async () => {
  const fake = fakeOf({ cli: signedInCli() });
  await agyCli('/fake/agy', ['login', '--status'], { env: { HOME: home, PATH: '/usr/bin', GEMINI_API_KEY: 'secret', GOOGLE_API_KEY: 'g', GOOGLE_CLOUD_PROJECT: 'p' }, execFn: fake.execFn });
  const env = fake.execs[0].options.env;
  assert.deepEqual(Object.keys(env).filter((k) => /GEMINI|GOOGLE/.test(k)), []);
  assert.equal(env.PATH, '/usr/bin');

  const keyFake = fakeOf({ cli: { ...signedInCli(), 'usage --json': { exit: 0, stdout: '{}', stderr: '' } } });
  const s = service(keyFake, { launch: (base) => ({ env: { ...base, GEMINI_API_KEY: 'k' }, method: 'gemini-api-key' }) });
  assert.equal((await s.signedIn()).ok, true);
  assert.equal(JSON.stringify(keyFake.execs.map((e) => e.options.env)).includes('"k"'), false, 'the helper\'s key stays with its acp process');
  assert.equal((await s.usage()).code, 'unsupported');
  assert.equal(keyFake.execs.some((e) => e.args[0] === 'usage'), false);
});

test('cleanDirs and forkParams: absolute folders once; a fork point as agy takes it', () => {
  // As the system resolves them: /a on a Mac, the current drive's \\a on Windows.
  assert.deepEqual(cleanDirs(['/a', 'b', '/a/', '/c/../a', null, '/d']), [path.resolve('/a'), path.resolve('/d')]);
  assert.deepEqual(forkParams({ sessionId: 's', cwd: '/w' }), { sessionId: 's', cwd: '/w', mcpServers: [] });
  assert.deepEqual(forkParams({ sessionId: 's', cwd: '/w', messageId: 'm1', additionalDirectories: ['/x'], meta: { antigravity: { systemPrompt: { append: 'n' } } } }), {
    sessionId: 's', cwd: '/w', mcpServers: [], additionalDirectories: [path.resolve('/x')],
    _meta: { antigravity: { systemPrompt: { append: 'n' } }, jetbrains: { air: { fork: { messageId: 'm1' } } } },
  });
});

test('AgyService.ask: a throwaway session on the cheapest model, in the mode and folders asked for, closed after', async () => {
  const fake = fakeOf({ cli: signedInCli(), reply: 'A short answer' });
  const s = service(fake);
  const extra = path.join(root, 'extra');
  const r = await s.ask({ prompt: 'What is this?', mode: 'plan', additionalDirectories: [extra, 'not/absolute'] });
  assert.deepEqual(r, { ok: true, text: 'A short answer', model: 'gemini-3-flash' });
  const made = fake.sent('session/new')[0].params;
  assert.deepEqual([made.cwd, made.mcpServers, made.additionalDirectories], [work, [], [extra]]);
  assert.deepEqual(fake.sent('session/set_mode').map((m) => m.params.modeId), ['plan']);
  assert.equal(fake.sent('session/prompt')[0].params.prompt[0].text, 'What is this?');
  await sleep(20);
  assert.equal(fake.sent('session/close').length, 1);
  assert.equal(askCheapest([{ value: 'gemini-3-pro' }, { value: 'gemini-3-flash' }]), 'gemini-3-flash');

  const other = path.join(root, 'project');
  fs.mkdirSync(other, { recursive: true });
  await s.ask({ prompt: 'Again', cwd: other, mode: 'default', model: 'gemini-3-pro', effort: null });
  assert.equal(fake.sent('session/new')[1].params.cwd, other);
  assert.equal(fake.sent('session/set_mode').length, 1, 'already in default');
  assert.deepEqual((await s.ask({ prompt: '  ' })).code, 'invalid-input');
  assert.equal(fake.execs.filter((e) => e.args.includes('-p') || e.args.includes('--print')).length, 0);
});

test('AgyService.fork: whole, after a reply of agy\'s, or before a message as the chat shows it; refusals coded', async () => {
  const sid = 'saved-f';
  const user = (text) => ({ sessionId: sid, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } });
  const say = (text, messageId) => ({ sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, ...(messageId && { messageId }) } });
  const fake = fakeOf({ cli: signedInCli(), known: [sid], sessionIds: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'], historyOf: { [sid]: [user('one'), say('1', 'm1'), user('two'), say('2', 'm2'), user('three'), say('3')] } });
  const s = service(fake);
  assert.deepEqual(await s.fork(sid, { cwd: work }), { ok: true, id: 'f1' });
  assert.deepEqual(fake.sent('session/fork')[0].params, { sessionId: sid, cwd: work, mcpServers: [] });
  assert.equal(fake.forks[0].kept, 6);
  assert.deepEqual(await s.fork(sid, { cwd: work, messageId: 'm1' }), { ok: true, id: 'f2' });
  assert.equal(fake.forks[1].kept, 2);
  // Before the third message: after the turn of the second (m2).
  assert.deepEqual(await s.fork(sid, { cwd: work, before: `${sid}#3` }), { ok: true, id: 'f3' });
  assert.deepEqual([fake.forks[2].messageId, fake.forks[2].kept], ['m2', 4]);
  assert.equal(fake.sent('session/cancel').some((m) => m.params.sessionId === 'f3'), true, 'the copy is let go of on the helper');
  assert.equal((await s.fork(sid, { cwd: work, before: `${sid}#1` })).code, 'nothing-kept');
  // By how many of the user's messages it keeps: one is after m1; all three is the whole chat.
  const kept = (n) => s.fork(sid, { cwd: work, keep: n });
  assert.deepEqual([(await kept(1)).ok, fake.forks.at(-1).messageId, fake.forks.at(-1).kept], [true, 'm1', 2]);
  assert.deepEqual([(await kept(3)).ok, fake.forks.at(-1).messageId, fake.forks.at(-1).kept], [true, null, 6]);
  assert.deepEqual([(await kept(2)).ok, fake.forks.at(-1).messageId], [true, 'm2']);
  assert.deepEqual([(await kept(0)).code, (await kept(4)).code, (await kept(-1)).code], ['nothing-kept', 'not-found', 'invalid-input']);
  assert.equal((await s.fork(sid, { cwd: work, before: `${sid}#9` })).code, 'not-found');
  assert.equal((await s.fork(sid, { cwd: work, messageId: 'nope' })).code, 'fork-point');
  assert.equal((await s.fork('', { cwd: work })).code, 'invalid-input');
  assert.equal((await s.fork('missing', { cwd: work })).code, 'not-found');
  // The turn before carries no id: agy cannot cut there.
  const bare = fakeOf({ cli: signedInCli(), known: [sid], historyOf: { [sid]: [user('one'), say('1'), user('two')] } });
  assert.equal((await service(bare).fork(sid, { cwd: work, before: `${sid}#2` })).code, 'unsupported');
  const old = fakeOf({ cli: signedInCli(), known: [sid], fork: false });
  assert.equal((await forkAgySession(service(old), sid, { cwd: work })).code, 'unsupported');
});
