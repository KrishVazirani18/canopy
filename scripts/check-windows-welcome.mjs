// Exercise the installed Windows welcome with isolated app data and Chromium's native debugger.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const exe = process.argv[2];
if (process.platform !== 'win32' || !exe || !fs.existsSync(exe)) {
  throw new Error('Pass the path to an installed Canopy.exe on Windows.');
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-welcome-'));
const film = 'video[aria-label="Canopy Windows welcome film"]';
const play = 'button[aria-label="Play video"]';
const getStarted = `[...document.querySelectorAll('button')].some(button =>
  button.textContent.trim() === 'Get Started' && button.getBoundingClientRect().width > 0)`;

async function waitFor(label, condition, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await condition();
    if (result) return result;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}.`);
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function withCanopy(check) {
  const port = await freePort();
  const app = spawn(exe, [`--remote-debugging-port=${port}`], {
    env: { ...process.env, CANOPY_USER_DATA: profile },
    stdio: 'ignore',
  });
  const exited = once(app, 'exit');
  let socket;
  try {
    const endpoint = await waitFor('the installed Canopy renderer', async () => {
      if (app.exitCode !== null) throw new Error(`Canopy closed with code ${app.exitCode}.`);
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (!response?.ok) return null;
      const targets = await response.json();
      return targets.find(target => target.type === 'page' && target.url.includes('/dist-ui/index.html'))?.webSocketDebuggerUrl;
    });

    socket = new WebSocket(endpoint);
    await Promise.race([once(socket, 'open'), delay(5000, null, { ref: false }).then(() => {
      throw new Error('Could not attach to the Canopy renderer.');
    })]);
    let nextId = 0;
    const evaluate = (expression, userGesture = false) => new Promise((resolve, reject) => {
      const id = ++nextId;
      const finish = () => {
        clearTimeout(timer);
        socket.removeEventListener('message', onMessage);
      };
      const onMessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== id) return;
        finish();
        const error = message.error?.message ?? message.result?.exceptionDetails?.exception?.description;
        if (error) reject(new Error(error));
        else resolve(message.result.result.value);
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error('The Canopy renderer did not answer.'));
      }, 5000);
      socket.addEventListener('message', onMessage);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, userGesture, returnByValue: true } }));
    });

    await check(evaluate);
    await evaluate('setTimeout(() => window.close(), 100)');
    const result = await Promise.race([exited, delay(12_000, null, { ref: false })]);
    assert(result, 'Canopy did not close after the test.');
  } finally {
    socket?.close();
    if (app.exitCode === null) {
      app.kill();
      await Promise.race([exited, delay(5000, null, { ref: false })]);
    }
  }
}

try {
  await withCanopy(async evaluate => {
    const opening = await waitFor('the Play button and video metadata', () => evaluate(`(() => {
      const video = document.querySelector('${film}');
      if (video?.error) throw new Error(video.error.message);
      if (!document.querySelector('${play}') || !Number.isFinite(video?.duration)) return null;
      return { paused: video.paused, controls: video.controls, time: video.currentTime };
    })()`));
    assert.deepEqual(opening, { paused: true, controls: false, time: 0 });

    await evaluate(`(() => {
      const video = document.querySelector('${film}');
      window.welcomeCheck = {};
      video.addEventListener('playing', () => { window.welcomeCheck.played = !video.muted; }, { once: true });
      video.addEventListener('ended', () => {
        window.welcomeCheck.end = { at: performance.now(), time: video.currentTime, duration: video.duration };
      }, { once: true });
      document.querySelector('${play}').click();
    })()`, true);
    await waitFor('unmuted playback', () => evaluate('window.welcomeCheck.played'), 12_000);
    const ended = await waitFor('natural end of the film', () => evaluate('window.welcomeCheck.end'), 60_000);
    assert(Math.abs(ended.duration - ended.time) < 0.25, 'Playback must reach the end.');
    const hold = await waitFor('Get Started after playback', () => evaluate(`(${getStarted}) && (performance.now() - window.welcomeCheck.end.at)`), 15_000);
    assert(hold >= 1200, 'Get Started appeared before the white hold ended.');
    await waitFor('welcome completion saved to the user profile', async () => {
      const state = await fs.promises.readFile(path.join(profile, 'state.json'), 'utf8').catch(() => null);
      return state && JSON.parse(state).windowsWelcomePending === false;
    }, 8000);
    console.log('The installed film waited for Play, played unmuted to the end and showed Get Started.');
  });
  await withCanopy(async evaluate => {
    await waitFor('Get Started on relaunch', () => evaluate(getStarted));
    assert.equal(await evaluate(`!!document.querySelector('${play}')`), false, 'The welcome film must not replay.');
    console.log('Relaunch went straight to Get Started.');
  });
} finally {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
