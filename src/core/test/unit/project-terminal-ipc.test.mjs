import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { registerProjectTerminals } from '../../../project-terminal-ipc.mjs';

function fixture(shellEnv = async () => ({ shell: '/bin/sh', env: {} })) {
  const handlers = new Map();
  const sent = [];
  const spawned = [];
  const register = (channel, fn) => handlers.set(channel, fn);
  const host = registerProjectTerminals(register, {
    on: register, send: (...args) => sent.push(args), shellEnv,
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
