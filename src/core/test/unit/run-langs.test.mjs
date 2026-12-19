// Run in the chat: which code blocks in a reply have Run, and what main is told about one (renderer/src/lib/run-langs.ts).
// On a Mac exactly what it always was: bash, sh, shell and zsh blocks, and nothing said about the language. On Windows
// PowerShell and Command Prompt blocks too, with the language passed on so main picks the shell (src/run-ipc.mjs).
// The platform is a parameter, so both ways are checked on any computer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptOf, runFamily, runLangFor, runsLanguage } from '../../../../renderer/src/lib/run-langs.ts';
import { runShell, runsFromScript } from '../../../run-ipc.mjs';

const MAC_RUNS = ['bash', 'sh', 'shell', 'zsh'];
const WINDOWS_ONLY = ['powershell', 'pwsh', 'ps1', 'ps', 'cmd', 'bat', 'batch', 'PowerShell', 'CMD'];

test('on a Mac Run is offered on shell blocks only, as before, and main is told nothing about the language', () => {
  for (const l of MAC_RUNS) assert.equal(runsLanguage(l, 'darwin'), true, l);
  assert.equal(runsLanguage('', 'darwin'), true); // no language: plainCommand decides, as before
  for (const l of [...WINDOWS_ONLY, 'Bash', 'python', 'js', 'text', 'console']) assert.equal(runsLanguage(l, 'darwin'), false, l);
  for (const l of ['', 'bash', 'powershell']) {
    assert.equal(runLangFor(l, 'darwin'), undefined);
    assert.equal(runFamily(l, 'darwin'), 'sh');
  }
  // Linux is as the Mac.
  assert.equal(runsLanguage('powershell', 'linux'), false);
  assert.equal(runLangFor('bash', 'linux'), undefined);
});

test('on Windows PowerShell and Command Prompt blocks have Run too, and main is told the language', () => {
  for (const l of [...MAC_RUNS, ...WINDOWS_ONLY, '']) assert.equal(runsLanguage(l, 'win32'), true, l);
  for (const l of ['python', 'js', 'text', 'json']) assert.equal(runsLanguage(l, 'win32'), false, l);
  assert.equal(runLangFor('PowerShell', 'win32'), 'powershell');
  assert.equal(runLangFor('bash', 'win32'), 'bash');
  assert.equal(runLangFor('', 'win32'), '');
  assert.equal(runFamily('pwsh', 'win32'), 'powershell');
  assert.equal(runFamily('ps1', 'win32'), 'powershell');
  assert.equal(runFamily('BAT', 'win32'), 'cmd');
  assert.equal(runFamily('zsh', 'win32'), 'sh');
  assert.equal(runFamily('', 'win32'), 'sh');
});

test('every language offered Run on Windows is one main runs in the matching shell', () => {
  const find = { gitBash: () => 'C:\\Program Files\\Git\\bin\\bash.exe', powerShell: () => 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' };
  const env = { ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
  for (const l of [...MAC_RUNS, ...WINDOWS_ONLY]) {
    const lang = runLangFor(l, 'win32');
    const family = runFamily(l, 'win32');
    const { name } = runShell('echo hi', { env, lang, platform: 'win32', find, script: 'C:\\t\\run.cmd' });
    assert.equal(name, { sh: 'Git Bash', powershell: 'PowerShell', cmd: 'Command Prompt' }[family], l);
    assert.equal(runsFromScript(lang, 'win32'), family === 'cmd', l);
  }
});

test('a command is drawn at its own shell’s prompt: $ and \\ for a shell, > with ` or ^ on Windows', () => {
  const sh = promptOf('sh');
  assert.equal(sh.prompt, '$');
  assert.ok(sh.continues.test('npm run build \\'));
  assert.ok(sh.comment.test('  # a note'));
  const ps = promptOf('powershell');
  assert.equal(ps.prompt, '>');
  assert.ok(ps.continues.test('Get-ChildItem `'));
  assert.ok(!ps.continues.test('npm run build \\'));
  assert.ok(ps.comment.test('# a note'));
  const cmd = promptOf('cmd');
  assert.equal(cmd.prompt, '>');
  assert.ok(cmd.continues.test('dir ^'));
  assert.ok(cmd.comment.test('REM a note') && cmd.comment.test(':: a note'));
  assert.ok(!cmd.comment.test('remove-item x'));
});
