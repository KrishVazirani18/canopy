// Run in the chat (src/run-ipc.mjs): a shell block's command, run in a terminal in the chat's folder and under its
// account. The terminal is a fake that records what it was started with; nothing is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { batchFile, registerRuns, runShell } from '../../../run-ipc.mjs';
import { onlyOn } from '../helpers.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-run-ipc-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

function world({ chats = {}, env = () => ({ SHELL: '/bin/zsh', PATH: '/usr/bin' }), folder = '/work/here', platform = 'darwin', find, tmp = () => root } = {}) {
  const handlers = {}, listeners = {}, sent = [], spawned = [];
  const spawn = (file, args, opts) => {
    const p = { file, args, opts, written: [], killed: [], sized: [], data: null, exit: null };
    p.onData = (fn) => { p.data = fn; };
    p.onExit = (fn) => { p.exit = fn; };
    p.write = (d) => p.written.push(d);
    p.resize = (c, r) => p.sized.push([c, r]);
    p.kill = (sig) => p.killed.push(sig);
    spawned.push(p);
    return p;
  };
  const host = registerRuns((ch, fn) => { handlers[ch] = fn; }, {
    on: (ch, fn) => { listeners[ch] = fn; }, send: (ch, x) => sent.push([ch, x]), spawn,
    chat: (sid) => chats[sid] ?? null, env, folder: () => folder, platform, find, tmp,
  });
  return { host, handlers, listeners, sent, spawned };
}

test('a command runs in your shell, in the chat\'s folder, with the chat\'s environment', async () => {
  const seen = [];
  const w = world({ chats: { s1: { cwd: '/repo', engine: 'claude', accountId: 'work' } }, env: (c) => { seen.push(c); return { SHELL: '/bin/bash', HOME: '/h' }; } });
  const r = await w.handlers['run:start']('r1', { sid: 's1', cwd: '/elsewhere', code: 'claude mcp login posthog\n', cols: 90, rows: 10 });
  assert.deepEqual(r, { ok: true });
  const [p] = w.spawned;
  assert.equal(p.file, '/bin/bash');
  assert.deepEqual(p.args, ['-ilc', 'claude mcp login posthog'], 'login and interactive, as Terminal opens it; trailing space trimmed');
  assert.equal(p.opts.cwd, '/repo', 'the chat\'s own folder wins over what the window says');
  assert.deepEqual([p.opts.cols, p.opts.rows], [90, 10]);
  assert.equal(p.opts.env.HOME, '/h');
  assert.equal(p.opts.env.TERM, 'xterm-256color');
  assert.equal(seen[0].accountId, 'work', 'the environment is the chat\'s (its account)');
});

test('what it prints and how it ends reach the window, tagged with the run', async () => {
  const w = world();
  await w.handlers['run:start']('r1', { sid: null, cwd: null, code: 'ls' });
  const [p] = w.spawned;
  assert.equal(p.opts.cwd, '/work/here', 'with no chat yet, the folder on screen');
  p.data('a.txt\r\n');
  w.listeners['run:input']('r1', 'y\r');
  w.listeners['run:resize']('r1', 5000, 1);
  p.exit({ exitCode: 2, signal: 0 });
  assert.deepEqual(w.sent, [['run:data', { id: 'r1', data: 'a.txt\r\n' }], ['run:exit', { id: 'r1', exitCode: 2, signal: null }]]);
  assert.deepEqual(p.written, ['y\r']);
  assert.deepEqual(p.sized, [[400, 2]], 'sizes are kept to something a terminal can be');
  assert.equal(w.host.count, 0);
  w.listeners['run:input']('r1', 'late'); // ended: nothing to type into
  assert.deepEqual(p.written, ['y\r']);
});

test('stop hangs up, and the same id can run again once it has ended', async () => {
  const w = world();
  await w.handlers['run:start']('r1', { code: 'sleep 99' });
  assert.deepEqual(await w.handlers['run:start']('r1', { code: 'sleep 99' }), { error: 'This is already running.' });
  assert.deepEqual(await w.handlers['run:stop']('r1'), { ok: true });
  assert.deepEqual(w.spawned[0].killed, ['SIGHUP']);
  w.spawned[0].exit({ exitCode: 129, signal: 1 });
  assert.deepEqual(w.sent.at(-1), ['run:exit', { id: 'r1', exitCode: 129, signal: 1 }]);
  assert.deepEqual(await w.handlers['run:stop']('r1'), { ok: false });
  assert.deepEqual(await w.handlers['run:start']('r1', { code: 'true' }), { ok: true });
});

test('it refuses what it should not start', async () => {
  const w = world({ folder: null, env: () => { throw new Error('The account this chat uses is no longer in Canopy.'); } });
  assert.match((await w.handlers['run:start']('', { code: 'ls' })).error, /no id/);
  assert.match((await w.handlers['run:start']('a', { code: '   ' })).error, /nothing to run/);
  assert.match((await w.handlers['run:start']('a', { code: 'x'.repeat(20_001) })).error, /too long/);
  assert.match((await w.handlers['run:start']('a', { code: 'ls', cwd: 'relative/dir' })).error, /Open a folder/);
  assert.match((await w.handlers['run:start']('a', { code: 'ls', cwd: '/tmp' })).error, /no longer in Canopy/);
  assert.equal(w.spawned.length, 0);
});

test('a handful at most run at once, and quitting ends them all', async () => {
  const w = world();
  for (let i = 0; i < 8; i++) assert.deepEqual(await w.handlers['run:start'](`r${i}`, { code: 'sleep 9' }), { ok: true });
  assert.match((await w.handlers['run:start']('r9', { code: 'sleep 9' })).error, /already running/);
  w.host.stopAll();
  assert.ok(w.spawned.every((p) => p.killed.includes('SIGHUP')));
  assert.equal(w.host.count, 0);
});

// ---- Windows ----

const WIN_ENV = { Path: 'C:\\Windows\\System32', SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';
const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const installed = ({ bash = true } = {}) => ({ gitBash: () => (bash ? BASH : null), powerShell: () => PWSH });

test('on Windows a bash block runs in Git Bash, as Claude Code\'s own Bash tool does; without Git Bash, in PowerShell', () => {
  assert.deepEqual(runShell('npm test', { env: WIN_ENV, platform: 'win32', find: installed() }), { file: BASH, args: ['-lc', 'npm test'], name: 'Git Bash' });
  assert.deepEqual(runShell('npm test', { env: WIN_ENV, lang: 'bash', platform: 'win32', find: installed() }).file, BASH);
  const ps = runShell('Write-Host "hi there"', { env: WIN_ENV, platform: 'win32', find: installed({ bash: false }) });
  assert.equal(ps.file, PWSH);
  assert.deepEqual(ps.args.slice(0, 2), ['-NoLogo', '-EncodedCommand']);
  assert.equal(Buffer.from(ps.args[2], 'base64').toString('utf16le'), 'Write-Host "hi there"', 'the command reaches PowerShell as written, quotes and all');
});

test('on Windows a PowerShell block runs in PowerShell even with Git Bash there, and a cmd block in cmd.exe', () => {
  for (const lang of ['powershell', 'pwsh', 'PS1']) assert.equal(runShell('Get-ChildItem', { env: WIN_ENV, lang, platform: 'win32', find: installed() }).file, PWSH, lang);
  const file = 'C:\\Users\\Jo Ann\\AppData\\Local\\Temp\\canopy-run-1.cmd';
  assert.deepEqual(runShell('dir /b', { env: WIN_ENV, lang: 'cmd', platform: 'win32', find: installed(), script: file }),
    { file: 'C:\\Windows\\System32\\cmd.exe', args: `/d /s /c ""${file}""`, name: 'Command Prompt' }, 'the batch file, as one command line node-pty passes on as it is');
});

test('on Windows a cmd block is written to a batch file, every line and quote as written, and the file goes when it ends', async () => {
  assert.equal(batchFile('echo "hi" & dir\nset X=1'), '@echo off\r\nchcp 65001 >nul\r\necho "hi" & dir\r\nset X=1\r\n');
  const w = world({ env: () => WIN_ENV, folder: null, platform: 'win32', find: installed() });
  const code = 'echo "hi" & echo there\necho second';
  assert.deepEqual(await w.handlers['run:start']('r1', { cwd: 'C:\\app', code, lang: 'cmd' }), { ok: true });
  const [p] = w.spawned;
  const script = /""(.+)""$/.exec(p.args)?.[1];
  assert.ok(script && path.dirname(script) === root && script.endsWith('.cmd'), p.args);
  assert.equal(fs.readFileSync(script, 'utf8'), batchFile(code));
  p.exit({ exitCode: 0, signal: 0 });
  assert.ok(!fs.existsSync(script), 'deleted when it ends');

  await w.handlers['run:start']('r2', { cwd: 'C:\\app', code: 'pause', lang: 'bat' });
  const left = /""(.+)""$/.exec(w.spawned[1].args)[1];
  assert.ok(fs.existsSync(left));
  w.host.stopAll();
  assert.ok(!fs.existsSync(left), 'and when Canopy quits');

  const broken = world({ env: () => WIN_ENV, folder: null, platform: 'win32', find: installed(), tmp: () => path.join(root, 'missing', 'folder') });
  assert.match((await broken.handlers['run:start']('r3', { cwd: 'C:\\app', code: 'dir', lang: 'cmd' })).error, /Could not start Command Prompt/);
  assert.equal(broken.spawned.length, 0);
});

test('on Windows cmd.exe runs a cmd block\'s every line, with its quotes and & as written', { skip: onlyOn('win32'), timeout: 30_000 }, async () => {
  const { spawn } = await import('node:child_process');
  const w = world({ env: () => ({ ...process.env }), folder: null, platform: 'win32', find: installed() });
  const code = 'echo "hi there" & echo amp\necho second line\nexit /b 3';
  await w.handlers['run:start']('r1', { cwd: root, code, lang: 'cmd' });
  const [p] = w.spawned;
  // What node-pty does with a command line given as a string: the program, a space, and the string, unchanged.
  const child = spawn(p.file, [p.args], { cwd: root, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const code_ = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code_, 3, out);
  assert.deepEqual(out.split(/\r?\n/).filter(Boolean), ['"hi there" ', 'amp', 'second line']);
  p.exit({ exitCode: 3, signal: 0 });
});

test('on a Mac nothing changed: your shell, login and interactive', () => {
  assert.deepEqual(runShell('ls', { env: { SHELL: '/bin/bash' }, platform: 'darwin', find: installed() }), { file: '/bin/bash', args: ['-ilc', 'ls'], name: '/bin/bash' });
  assert.equal(runShell('ls', { env: { SHELL: 'bash' }, platform: 'darwin' }).file, '/bin/zsh', 'a SHELL that is not a full path is not used');
});

test('on Windows a run starts in a C:\\ folder, and stopping closes its console (node-pty takes no signal there)', async () => {
  const w = world({ env: () => WIN_ENV, folder: null, platform: 'win32', find: installed() });
  assert.deepEqual(await w.handlers['run:start']('r1', { sid: null, cwd: 'C:\\Users\\me\\app', code: 'git status' }), { ok: true });
  const [p] = w.spawned;
  assert.equal(p.opts.cwd, 'C:\\Users\\me\\app');
  assert.equal(p.file, BASH);
  await w.handlers['run:stop']('r1');
  assert.deepEqual(p.killed, [undefined], 'kill() with no signal');
});
