// processes.mjs: finding, starting and stopping other programs on a Mac and on Windows.
// Every Windows answer is tested on any computer through the platform parameter and the test seams (what a file
// holds, whether it exists, what a command answers). The last tests run only on Windows, against real processes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import * as P from '../../processes.mjs';
import { pidAlive, sleep, onlyOn } from '../helpers.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-processes-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

// npm's own launcher for a package whose bin is a Node script (cmd-shim), as `npm install -g @openai/codex` writes it.
const NODE_SHIM = `@ECHO off\r
GOTO start\r
:find_dp0\r
SET dp0=%~dp0\r
EXIT /b\r
:start\r
SETLOCAL\r
CALL :find_dp0\r
\r
IF EXIST "%dp0%\\node.exe" (\r
  SET "_prog=%dp0%\\node.exe"\r
) ELSE (\r
  SET "_prog=node"\r
  SET PATHEXT=%PATHEXT:;.JS;=;%\r
)\r
\r
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r
`;
// …and for a package whose bin is a program, as Claude Code's npm package links its claude.exe.
const EXE_SHIM = `@ECHO off\r
GOTO start\r
:find_dp0\r
SET dp0=%~dp0\r
EXIT /b\r
:start\r
SETLOCAL\r
CALL :find_dp0\r
"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r
`;

// ---- PATH ----

test('on Windows PATH is found whatever its case, split on ;, and kept under the one name PATH', () => {
  const env = { Path: 'C:\\Windows\\System32;;C:\\Users\\me\\.local\\bin', SystemRoot: 'C:\\Windows' };
  assert.equal(P.pathKey(env, 'win32'), 'Path');
  assert.deepEqual(P.pathDirs(env, 'win32'), ['C:\\Windows\\System32', 'C:\\Users\\me\\.local\\bin']);
  const out = P.withPath(env, ['C:\\a', 'C:\\b'], 'win32');
  assert.deepEqual(Object.keys(out).filter((k) => k.toUpperCase() === 'PATH'), ['PATH'], 'one PATH, never two');
  assert.equal(out.PATH, 'C:\\a;C:\\b');
  assert.equal(P.envGet(env, 'SYSTEMROOT', 'win32'), 'C:\\Windows');
  // A Mac: exact names, split on :, as before.
  assert.equal(P.pathKey(env, 'darwin'), 'PATH');
  assert.deepEqual(P.pathDirs({ PATH: '/usr/bin::/bin' }, 'darwin'), ['/usr/bin', '/bin']);
  assert.equal(P.envGet(env, 'SYSTEMROOT', 'darwin'), undefined);
  assert.deepEqual(P.mergeDirs(['C:\\Tools\\'], ['c:\\tools', 'C:\\New'], 'win32'), ['C:\\Tools\\', 'C:\\New'], 'folders compare as Windows compares them');
});

test('a command\'s names: itself on a Mac; each runnable PATHEXT extension on Windows', () => {
  assert.deepEqual(P.exeNames('claude', {}, 'darwin'), ['claude']);
  assert.deepEqual(P.exeNames('claude', {}, 'win32'), ['claude.com', 'claude.exe', 'claude.bat', 'claude.cmd']);
  assert.deepEqual(P.exeNames('codex', { PATHEXT: '.EXE;.JS;.CMD;.PS1' }, 'win32'), ['codex.exe', 'codex.cmd'], 'a .js or .ps1 is opened, not run: never a tool');
  assert.deepEqual(P.exeNames('claude.exe', {}, 'win32'), ['claude.exe']);
});

test('a file anyone can write to is refused on a Mac; Windows keeps that in an access list Node cannot read', () => {
  assert.equal(P.unsafeMode({ mode: 0o100777 }, 'darwin'), true);
  assert.equal(P.unsafeMode({ mode: 0o100755 }, 'darwin'), false);
  assert.equal(P.unsafeMode({ mode: 0o100666 }, 'win32'), false, 'every Windows file reads as 666');
});

test('where the makers\' Windows installers put each tool', () => {
  const env = { USERPROFILE: 'C:\\Users\\me', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' };
  const claude = P.windowsInstallPlaces('claude', env);
  assert.equal(claude[0], 'C:\\Users\\me\\.local\\bin\\claude');
  assert.ok(claude.includes('C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude'));
  assert.ok(claude.includes('C:\\Users\\me\\AppData\\Roaming\\npm\\claude'));
  assert.equal(P.windowsInstallPlaces('codex', env)[0], 'C:\\Users\\me\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex');
  assert.equal(P.windowsInstallPlaces('agy', env)[0], 'C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy');
});

// ---- starting ----

test('npm\'s .cmd launchers are read: a program\'s, a Node script\'s, and anything else is not one', () => {
  assert.deepEqual(P.parseCmdShim(EXE_SHIM), { exe: 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe' });
  assert.deepEqual(P.parseCmdShim(NODE_SHIM), { script: 'node_modules\\@openai\\codex\\bin\\codex.js' });
  assert.deepEqual(P.parseCmdShim('@"%~dp0\\..\\pkg\\cli.mjs" %*'), { script: '..\\pkg\\cli.mjs' }, 'older npm and pnpm write %~dp0');
  for (const junk of ['@echo off\r\necho hi', '"%~dp0claude" %*', '', null, 7]) assert.equal(P.parseCmdShim(junk), null, String(junk));
});

test('toolLaunch: a Mac and a Windows .exe start as they are; an npm launcher starts what it names', () => {
  assert.deepEqual(P.toolLaunch('/usr/local/bin/claude', ['auth', 'status'], { platform: 'darwin' }), { command: '/usr/local/bin/claude', args: ['auth', 'status'], verbatim: false, via: 'direct' });
  assert.deepEqual(P.toolLaunch('C:\\bin\\claude.exe', ['-p'], { platform: 'win32' }).command, 'C:\\bin\\claude.exe');

  const files = {
    'C:\\npm\\claude.cmd': EXE_SHIM, 'C:\\npm\\codex.cmd': NODE_SHIM,
  };
  const exists = new Set(['C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js', 'C:\\Program Files\\nodejs\\node.exe']);
  const seams = { platform: 'win32', readFile: (f) => { if (!(f in files)) throw new Error('ENOENT'); return files[f]; }, exists: (f) => exists.has(f) };
  const env = { Path: 'C:\\Windows;C:\\Program Files\\nodejs' };
  // Arguments that cmd.exe could not carry (a line break) reach the program untouched.
  const args = ['--append', 'line one\nline "two" & 100%'];
  assert.deepEqual(P.toolLaunch('C:\\npm\\claude.cmd', args, { env, ...seams }), { command: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', args, verbatim: false, via: 'shim' });
  assert.deepEqual(P.toolLaunch('C:\\npm\\codex.cmd', ['app-server'], { env, ...seams }),
    { command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js', 'app-server'], verbatim: false, via: 'shim' }, 'node.exe from PATH');
  exists.add('C:\\npm\\node.exe');
  assert.equal(P.toolLaunch('C:\\npm\\codex.cmd', [], { env, ...seams }).command, 'C:\\npm\\node.exe', 'the node.exe beside the launcher first, as npm\'s launcher does');
  assert.equal(P.directPath('C:\\npm\\claude.cmd', env, seams), 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe');
  assert.equal(P.directPath('C:\\npm\\codex.cmd', env, seams), 'C:\\npm\\codex.cmd', 'a Node script needs node.exe in front: no single program to name');
  assert.equal(P.directPath('/usr/local/bin/claude', {}, { platform: 'darwin' }), '/usr/local/bin/claude');
});

test('a launcher that cannot be read goes through cmd.exe, escaped for it', () => {
  const l = P.toolLaunch('C:\\My Tools\\claude.cmd', ['auth', 'a b', 'say "hi" & 50%'], { platform: 'win32', env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' }, readFile: () => '@echo off\r\nbash "%~dp0claude" %*' });
  assert.equal(l.via, 'cmd');
  assert.equal(l.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(l.verbatim, true);
  assert.deepEqual(l.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(l.args[3], '"C:\\My^ Tools\\claude.cmd ^^^"auth^^^" ^^^"a^^^ b^^^" ^^^"say^^^ \\^^^"hi\\^^^"^^^ ^^^&^^^ 50^^^%^^^""');
  assert.deepEqual(P.launchOptions(l, { cwd: 'C:\\' }), { cwd: 'C:\\', windowsVerbatimArguments: true });
  assert.deepEqual(P.launchOptions(P.toolLaunch('/bin/x', [], { platform: 'darwin' }), { cwd: '/' }), { cwd: '/' });
});

test('quoteCmdArg: quoted for the program, then every cmd.exe character escaped (twice for a launcher)', () => {
  assert.equal(P.quoteCmdArg('plain', { twice: false }), '^"plain^"');
  assert.equal(P.quoteCmdArg('a b', { twice: false }), '^"a^ b^"');
  assert.equal(P.quoteCmdArg('C:\\dir\\', { twice: false }), '^"C:\\dir\\\\^"', 'a trailing backslash cannot escape the closing quote');
  assert.equal(P.quoteCmdArg('x"y', { twice: false }), '^"x\\^"y^"');
  assert.equal(P.quoteCmdArg('%PATH%', { twice: false }), '^"^%PATH^%^"', 'no variable is expanded');
});

test('runTool is execFile on a Mac; on Windows it starts what toolLaunch says, and a timeout ends the tree', async () => {
  const calls = [];
  const exec = (cmd, args, opts, cb) => { calls.push({ cmd, args, opts }); setTimeout(() => cb(Object.assign(new Error('killed'), { code: 1 }), '', ''), 30); return { pid: 4242 }; };
  P.runTool('/bin/claude', ['--version'], { timeout: 5, killSignal: 'SIGKILL' }, () => {}, { platform: 'darwin', exec });
  assert.deepEqual(calls[0], { cmd: '/bin/claude', args: ['--version'], opts: { timeout: 5, killSignal: 'SIGKILL' } }, 'handed to execFile as it was');

  const killed = [];
  const err = await new Promise((resolve) => P.runTool('C:\\bin\\claude.exe', ['--version'], { timeout: 5, killSignal: 'SIGKILL', env: {} }, resolve,
    { platform: 'win32', exec, kill: (child) => killed.push(child.pid) }));
  assert.equal(calls[1].cmd, 'C:\\bin\\claude.exe');
  assert.equal(calls[1].opts.timeout, undefined, 'execFile\'s own timeout would end only the first process');
  assert.deepEqual(killed, [4242]);
  assert.equal(err.killed, true, 'reported as timed out, as execFile does');
});

// ---- stopping ----

test('killTree: the child (or its group) with the signal on a Mac; taskkill /T /F on its tree on Windows', () => {
  const sent = [];
  const child = { pid: 321, kill: (s) => sent.push(s) };
  P.killTree(child, { signal: 'SIGTERM', platform: 'darwin' });
  assert.deepEqual(sent, ['SIGTERM']);

  const ran = [];
  const real = { isProcess: () => true };
  P.killTree(child, { platform: 'win32', ...real, exec: (cmd, args, opts, cb) => { ran.push([path.win32.basename(cmd), args]); cb(null); } });
  assert.deepEqual(ran, [['taskkill.exe', ['/T', '/F', '/PID', '321']]]);
  assert.deepEqual(sent, ['SIGTERM'], 'taskkill did it: the child is not also killed under it');
  P.killTree(child, { platform: 'win32', ...real, exec: (cmd, args, opts, cb) => cb(new Error('not found')) });
  assert.deepEqual(sent, ['SIGTERM', 'SIGKILL'], 'taskkill failed: the child alone, as a last resort');
  // Something that is not a process Node started (a test's stand-in, a pid read from a file) is never taskkilled.
  P.killTree(child, { signal: 'SIGTERM', platform: 'win32', exec: () => assert.fail('a pid from anywhere else is never taskkilled') });
  P.killTree({ ...child, exitCode: 0 }, { platform: 'win32', ...real, exec: () => assert.fail('already gone: its pid may be another program\'s now') });
  assert.deepEqual(sent.slice(2), ['SIGTERM', 'SIGKILL']);
  assert.doesNotThrow(() => P.killTree(null));
});

test('ptyKill: node-pty takes no signal on Windows', () => {
  // Removing and setting a variable: every spelling on Windows, the exact name on a Mac.
  assert.deepEqual(P.envDelete({ Anthropic_Api_Key: 'a', ANTHROPIC_API_KEY: 'b', X: '1' }, 'ANTHROPIC_API_KEY', 'win32'), { X: '1' });
  assert.deepEqual(P.envDelete({ Anthropic_Api_Key: 'a', ANTHROPIC_API_KEY: 'b' }, 'ANTHROPIC_API_KEY', 'darwin'), { Anthropic_Api_Key: 'a' });
  assert.deepEqual(P.envSet({ claude_config_dir: 'C:\\a' }, 'CLAUDE_CONFIG_DIR', 'C:\\b', 'win32'), { CLAUDE_CONFIG_DIR: 'C:\\b' });
  assert.deepEqual(P.envSet({ claude_config_dir: '/a' }, 'CLAUDE_CONFIG_DIR', '/b', 'darwin'), { claude_config_dir: '/a', CLAUDE_CONFIG_DIR: '/b' });
  const got = [];
  const pty = { kill: (...a) => got.push(a) };
  P.ptyKill(pty, 'SIGHUP', 'darwin');
  P.ptyKill(pty, 'SIGHUP', 'win32');
  assert.deepEqual(got, [['SIGHUP'], []]);
});

// ---- Windows: the registry's PATH, and the shells ----

test('the registry\'s PATH: machine then user, read through PowerShell as UTF-8, %VARIABLES% expanded', async () => {
  let ran = null;
  const exec = (cmd, args, opts, cb) => {
    ran = { cmd, script: Buffer.from(args.at(-1), 'base64').toString('utf16le'), opts };
    cb(null, '["%SystemRoot%\\\\system32;%SystemRoot%;C:\\\\Program Files\\\\Git\\\\cmd","%USERPROFILE%\\\\.local\\\\bin;%UNKNOWN%\\\\x;C:\\\\Users\\\\Zoë Smith\\\\bin;"]\r\n');
  };
  const dirs = await P.registryPath({ env: { SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\me' }, exec });
  assert.deepEqual(dirs, ['C:\\Windows\\system32', 'C:\\Windows', 'C:\\Program Files\\Git\\cmd', 'C:\\Users\\me\\.local\\bin', '%UNKNOWN%\\x', 'C:\\Users\\Zoë Smith\\bin']);
  assert.match(ran.cmd, /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i, 'the system\'s own PowerShell, never one on PATH');
  assert.equal(ran.opts.encoding, 'utf8');
  assert.match(ran.script, /\[Console\]::OutputEncoding = \[Text\.Encoding\]::UTF8/, 'its output is UTF-8 whatever the code page');
  assert.ok(ran.script.indexOf("'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'") < ran.script.indexOf("'HKCU:\\Environment'"), 'machine, then user');
  assert.match(ran.script, /DoNotExpandEnvironmentNames/, 'expanded here, from the environment Canopy hands on');
  assert.deepEqual(await P.registryPath({ env: {}, exec: (c, a, o, cb) => cb(new Error('no')) }), [], 'unreadable: nothing added');
  assert.deepEqual(P.parseRegistryPaths('not json'), []);
  assert.deepEqual(P.parseRegistryPaths('["", "C:\\\\a"]'), ['C:\\a'], 'a missing key or value is left out');
  assert.match(P.registryPathScript(["HKCU:\\it's"]), /'HKCU:\\it''s'/, 'a key is quoted for PowerShell');
});

test('on Windows: the registry\'s PATH keeps a folder with a space and non-ASCII letters exactly', { skip: onlyOn('win32'), timeout: 60_000 }, async () => {
  // A key of the test's own under HKCU\Software, never the user's real PATH.
  const key = `HKCU:\\Software\\CanopyTest-${process.pid}-${Date.now()}`;
  const folder = 'C:\\Users\\Zoë Smith\\Дом\\bin';
  const { runPowerShell } = await import('../../powershell.mjs');
  const made = await runPowerShell(`New-Item -Path '${key}' -Force | Out-Null; New-ItemProperty -Path '${key}' -Name Path -PropertyType ExpandString -Value '${folder};%CANOPY_REG_TEST%\\x' | Out-Null; 'ok'`, { timeout: 30_000 });
  try {
    assert.equal(made?.trim(), 'ok', 'the test key was written');
    const dirs = await P.registryPath({ env: { ...process.env, CANOPY_REG_TEST: 'D:\\Zoë' }, keys: [key] });
    assert.deepEqual(dirs, [folder, 'D:\\Zoë\\x']);
  } finally {
    await runPowerShell(`Remove-Item -Path '${key}' -Recurse -Force`, { timeout: 30_000 });
  }
});

test('Git Bash: where Claude Code is told, beside git on PATH, or where Git\'s installer puts it', () => {
  const has = (...files) => (f) => files.includes(f);
  assert.equal(P.gitBash({ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe' }, { exists: has('D:\\Git\\bin\\bash.exe') }), 'D:\\Git\\bin\\bash.exe');
  assert.equal(P.gitBash({ Path: 'E:\\PortableGit\\cmd' }, { exists: has('E:\\PortableGit\\cmd\\git.exe', 'E:\\PortableGit\\bin\\bash.exe') }), 'E:\\PortableGit\\bin\\bash.exe');
  assert.equal(P.gitBash({ ProgramFiles: 'C:\\Program Files' }, { exists: has('C:\\Program Files\\Git\\bin\\bash.exe') }), 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(P.gitBash({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, { exists: has('C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe') }), 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe');
  assert.equal(P.gitBash({}, { exists: has() }), null, 'no Git for Windows');
});

test('PowerShell: PowerShell 7 when installed, else the Windows PowerShell every Windows has', () => {
  assert.equal(P.powerShell({ Path: 'C:\\Program Files\\PowerShell\\7' }, { exists: (f) => f === 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' }), 'C:\\Program Files\\PowerShell\\7\\pwsh.exe');
  assert.equal(P.powerShell({ SystemRoot: 'C:\\Windows' }, { exists: () => false }), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
});

// ---- on Windows itself ----

// findTool and runTool against real launchers in `dir`: npm's shim for a Node script, and one Canopy cannot read,
// which goes through cmd.exe.
async function launchersIn(dir) {
  fs.mkdirSync(path.join(dir, 'node_modules', 'tool'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'tool', 'cli.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  fs.writeFileSync(path.join(dir, 'tool.cmd'), NODE_SHIM.replace('node_modules\\@openai\\codex\\bin\\codex.js', 'node_modules\\tool\\cli.js'));
  fs.writeFileSync(path.join(dir, 'tool'), '#!/bin/sh\n'); // npm's script for Git Bash, which Windows cannot start
  const env = { ...process.env };
  const found = await P.findTool('tool', { env: P.withPath(env, [dir, path.dirname(process.execPath)], 'win32') });
  assert.equal(found?.path, path.join(dir, 'tool.cmd'));
  const args = ['a b', 'say "hi" & exit', '100%', 'line\nbreak', 'C:\\dir\\', 'Zoë Дом'];
  const out = await new Promise((resolve, reject) => P.runTool(found.path, args, { env: P.withPath(env, [dir, path.dirname(process.execPath)], 'win32'), timeout: 20_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
  assert.deepEqual(JSON.parse(out), args);

  // A launcher Canopy cannot read: through cmd.exe, and the arguments still arrive as they were (no line break there).
  fs.writeFileSync(path.join(dir, 'odd.cmd'), `@echo off\r\nset "T=%~dp0node_modules\\tool\\cli.js"\r\n"${process.execPath}" "%T%" %*\r\n`);
  assert.equal(P.toolLaunch(path.join(dir, 'odd.cmd'), [], { env }).via, 'cmd');
  const plain = ['a b', 'say "hi" & exit', '100%', 'x^y', 'C:\\dir\\'];
  const viaCmd = await new Promise((resolve, reject) => P.runTool(path.join(dir, 'odd.cmd'), plain, { env, timeout: 20_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
  assert.deepEqual(JSON.parse(viaCmd), plain);
}

test('on Windows: findTool finds a .cmd by PATHEXT, and runTool hands it arguments cmd.exe would mangle, exactly', { skip: onlyOn('win32') }, async () => {
  await launchersIn(path.join(root, 'npm'));
});

// Most Windows user folders have a space or letters outside ASCII in them (C:\Users\Zoë Smith): npm's global folder
// is under it, and cmd.exe has its own ideas about both.
test('on Windows: the same under a folder with a space and non-ASCII letters in its name', { skip: onlyOn('win32') }, async () => {
  await launchersIn(path.join(root, 'Zoë Smith', 'Дом', 'npm'));
});

test('on Windows: killTree ends a process and the one it started', { skip: onlyOn('win32'), timeout: 30_000 }, async () => {
  const script = "const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000);";
  const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const grandchild = await new Promise((resolve) => parent.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  assert.ok(pidAlive(grandchild));
  P.killTree(parent);
  const end = Date.now() + 15_000;
  while ((pidAlive(parent.pid) || pidAlive(grandchild)) && Date.now() < end) await sleep(100);
  assert.equal(pidAlive(grandchild), false, 'what it started is gone too');
  assert.equal(pidAlive(parent.pid), false);
});
