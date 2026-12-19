// Small things that say which system Canopy is on: the computer's name in copy, a pasted key's lock, the system's
// version in telemetry, and the PowerShell Canopy runs on Windows (for real only on Windows).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machineWord } from '../../machine.mjs';
import { keyLockedText, noVaultText } from '../../accounts.mjs';
import { encodeCommand, powershellArgs, powershellExe, runPowerShell } from '../../powershell.mjs';
import { osVersionOf } from '../../../telemetry/config.mjs';
import { WINDOWS_LIST, parseWindowList } from '../../../look-capture.mjs';
import { notKeptText, notRemovedText } from '../../../account-actions.mjs';
import { codexMissingText } from '../../accounts-codex-login.mjs';
import { signInNotStartedText } from '../../../canopy-account.mjs';
import { offlineReason } from '../../look.mjs';
import { onlyOn } from '../helpers.mjs';

test('the computer is a Mac on a Mac, and a computer anywhere else', () => {
  assert.equal(machineWord('darwin'), 'Mac');
  assert.equal(machineWord('win32'), 'computer');
  assert.equal(machineWord('linux'), 'computer');
});

test('a key that cannot be read names the Keychain on a Mac only', () => {
  assert.equal(keyLockedText('Work', 'darwin'), 'The key for Work could not be read from the Keychain.');
  assert.equal(keyLockedText('Work', 'win32'), 'The key for Work could not be unlocked on this computer.');
  assert.equal(noVaultText('darwin'), 'Canopy can’t keep a key safely right now: the Keychain isn’t available.');
  assert.equal(noVaultText('win32'), 'Canopy can’t keep a key safely on this computer right now.');
  for (const t of [keyLockedText('Work', 'win32'), noVaultText('win32')]) assert.doesNotMatch(t, /Keychain|Mac/);
});

test('what a pasted key, Codex\'s sign-in, Canopy\'s sign-in and look say name a Mac on a Mac only', () => {
  assert.equal(notKeptText('darwin'), 'Canopy couldn’t save the key on this Mac. Nothing was changed.');
  assert.equal(notRemovedText('darwin'), 'Canopy couldn’t take the key off this Mac. Nothing was changed.');
  assert.equal(codexMissingText('darwin'), 'Codex is not on this Mac.');
  assert.equal(signInNotStartedText('darwin'), 'Couldn’t start sign-in on this Mac.');
  assert.equal(offlineReason('darwin'), 'this Mac is offline. A page on localhost still works.');
  assert.equal(notKeptText('win32'), 'Canopy couldn’t save the key on this computer. Nothing was changed.');
  assert.equal(offlineReason('win32'), 'this computer is offline. A page on localhost still works.');
  for (const t of [notKeptText, notRemovedText, codexMissingText, signInNotStartedText, offlineReason]) assert.doesNotMatch(t('win32'), /Mac/);
});

test('telemetry\'s system version: a Mac\'s as it always was, Windows\' with its name in front, and both fit the schema', () => {
  assert.equal(osVersionOf('15.3.1', 'darwin'), '15.3.1');
  assert.equal(osVersionOf('10.0.26100', 'win32'), 'win-10.0.26100');
  assert.equal(osVersionOf(undefined, 'win32'), 'win-unknown');
  assert.equal(osVersionOf('6.8.0', 'linux'), 'linux-6.8.0');
  // The schema's shape for a version (telemetry/schema.mjs): a letter or digit, then letters, digits and . + _ -.
  for (const v of [osVersionOf('15.3.1', 'darwin'), osVersionOf('10.0.26100', 'win32')]) assert.match(v, /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/);
});

test('PowerShell is the system\'s own, and a script goes in encoded, never quoted', () => {
  assert.equal(powershellExe({ SystemRoot: 'D:\\Windows' }), 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(powershellExe({}), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'never one found on PATH');
  const script = "Write-Output 'it''s \"quoted\"'";
  assert.equal(Buffer.from(encodeCommand(script), 'base64').toString('utf16le'), script);
  const args = powershellArgs(script);
  assert.deepEqual(args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']);
  assert.ok(Buffer.from(args[5], 'base64').toString('utf16le').endsWith(script));
});

test('PowerShell is run in the environment it is given, without PowerShell 7\'s module folders', async () => {
  let seen;
  const exec = (file, args, opts, cb) => { seen = opts.env; cb(null, 'ok'); };
  const env = { SystemRoot: 'C:\\Windows', Path: 'C:\\Windows\\System32', PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules', CANOPY_X: '1' };
  assert.equal(await runPowerShell('1', { exec, env }), 'ok');
  assert.deepEqual(seen, { SystemRoot: 'C:\\Windows', Path: 'C:\\Windows\\System32', CANOPY_X: '1' });
  await runPowerShell('1', { exec, env: { psmodulepath: 'x', Path: 'p' } });
  assert.deepEqual(seen, { Path: 'p' }, 'in any case, as Windows names it');
});

test('Windows, for real: PowerShell runs, prints UTF-8, and the window list is a list', { skip: onlyOn('win32'), timeout: 60_000 }, async () => {
  assert.equal((await runPowerShell("Write-Output 'Café ✓'"))?.trim(), 'Café ✓');
  assert.equal(await runPowerShell('exit 3'), null, 'a failed run is no answer');
  const out = await runPowerShell(WINDOWS_LIST, { timeout: 30_000 });
  assert.notEqual(out, null);
  assert.ok(Array.isArray(JSON.parse(out.trim().replace(/^\uFEFF/, ''))), out);
  assert.ok(Array.isArray(parseWindowList(out)));
});
