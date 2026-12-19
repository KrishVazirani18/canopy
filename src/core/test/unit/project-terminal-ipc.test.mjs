import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { registerProjectTerminals, shellArgs } from '../../../project-terminal-ipc.mjs';

function fixture(shellEnv = async () => ({ shell: '/bin/sh', env: {} }), platform = 'darwin') {
  const handlers = new Map();
  const sent = [];
  const spawned = [];
  const register = (channel, fn) => handlers.set(channel, fn);
  const host = registerProjectTerminals(register, {
    on: register, send: (...args) => sent.push(args), shellEnv, platform,
    spawn: (file, args, options) => {
      const input = [], dimensions = [], signals = [];
      const pty = {
        file, args, options, input, dimensions, signals,
        write: (data) => input.push(data), resize: (...size) => dimensions.push(size),
        onData: (fn) => { pty.data = fn; }, onExit: (fn) => { pty.exit = fn; },
        kill: (signal) => { signals.push(signal); pty.exit({ exitCode: 0 }); },
      };
      spawned.push(pty);
      return pty;
    },
  });
  return { call: (channel, ...args) => handlers.get(`project-terminal:${channel}`)(...args), sent, spawned, host };
}

test('project shells keep their own input, output, and size', async () => {
  const { call, sent, spawned, host } = fixture();
  const first = randomUUID(), second = randomUUID();
  assert.deepEqual(await call('start', first, tmpdir(), 80, 24), { ok: true });
  assert.deepEqual(await call('start', second, tmpdir(), 70, 10), { ok: true });
  assert.deepEqual(spawned[0].args, ['-il']);
  assert.equal(spawned[0].options.cwd, tmpdir());
  call('input', first, 'pwd\r');
  call('resize', second, 61, 11);
  assert.deepEqual(spawned[0].input, ['pwd\r']);
  assert.deepEqual(spawned[1].input, []);
  assert.deepEqual(spawned[1].dimensions, [[61, 11]]);
  spawned[1].data('from second');
  assert.deepEqual(sent, [['project-terminal:data', { id: second, data: 'from second' }]]);
  call('close', first);
  spawned[0].data('late');
  assert.equal(sent.length, 1);
  assert.deepEqual(spawned[0].signals, ['SIGHUP']);
  assert.deepEqual(spawned[1].signals, []);
  host.stopAll();
  assert.deepEqual(spawned[1].signals, ['SIGHUP']);
});

test('closing a pending shell prevents it from spawning after the environment loads', async () => {
  let ready;
  const env = new Promise((resolve) => { ready = resolve; });
  const { call, spawned } = fixture(() => env);
  const id = randomUUID();
  const starting = call('start', id, tmpdir(), 80, 24);
  assert.deepEqual(call('close', id), { ok: true });
  ready({ shell: '/bin/sh', env: {} });
  assert.deepEqual(await starting, { error: 'The terminal was closed.' });
  assert.equal(spawned.length, 0);
});

test('on Windows the terminal is PowerShell without its banner, and closing it closes its console', async () => {
  assert.deepEqual(shellArgs('C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'win32'), ['-NoLogo']);
  assert.deepEqual(shellArgs('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'win32'), ['-NoLogo']);
  assert.deepEqual(shellArgs('C:\\Program Files\\Git\\bin\\bash.exe', 'win32'), ['--login', '-i']);
  assert.deepEqual(shellArgs('C:\\Windows\\System32\\cmd.exe', 'win32'), []);
  assert.deepEqual(shellArgs('/bin/zsh', 'darwin'), ['-il'], 'a Mac is as it was');
  const pwsh = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const { call, spawned } = fixture(async () => ({ shell: pwsh, env: {} }), 'win32');
  const id = randomUUID();
  assert.deepEqual(await call('start', id, tmpdir(), 80, 24), { ok: true });
  assert.deepEqual([spawned[0].file, spawned[0].args], [pwsh, ['-NoLogo']]);
  call('close', id);
  assert.deepEqual(spawned[0].signals, [undefined], 'node-pty takes no signal on Windows');
});
