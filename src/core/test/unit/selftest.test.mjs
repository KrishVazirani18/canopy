// The packaged app's check of itself (src/selftest.mjs) runs only inside a built Canopy. What it says when a program it
// asks (PowerShell on Windows) does not do what was asked is plain code, and is checked here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { whyNot } from '../../../selftest.mjs';

test('whyNot: nothing to say when the program did what was asked', () => {
  assert.equal(whyNot(null, 'a warning on stderr'), '');
});

test('whyNot: what the program printed, on one line', () => {
  const err = Object.assign(new Error('Command failed: powershell.exe'), { code: 1 });
  assert.equal(whyNot(err, "Get-Content : Cannot find path\r\n  'C:\\x' because it does not exist.\r\n"), "Get-Content : Cannot find path 'C:\\x' because it does not exist.");
});

test('whyNot: the error itself when the program printed nothing', () => {
  assert.equal(whyNot(Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' }), ''), 'spawn powershell.exe ENOENT');
});

test('whyNot: a program stopped for taking too long says so', () => {
  assert.equal(whyNot(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' }), ''), 'it did not finish within 20 seconds');
});

test('whyNot: kept short', () => {
  assert.equal(whyNot(new Error('x'), 'y'.repeat(1000)).length, 300);
});

test('whyNot: says the time the program was given', () => {
  assert.equal(whyNot(Object.assign(new Error('Command failed'), { killed: true }), '', 60_000), 'it did not finish within 60 seconds');
});
