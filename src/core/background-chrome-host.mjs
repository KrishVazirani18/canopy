// Canopy owns this socket and the daemon. Engine subprocesses only relay stdio.
import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backgroundChromeServer } from './background-chrome.mjs';

// Where the daemon listens. On the Mac a socket in a private folder of its own under /tmp (a short path, as a socket's
// must be). Windows has no /tmp and Node cannot listen on a file there: the daemon listens on a named pipe instead,
// \\.\pipe\canopy-chrome-<random>, a name nobody can guess. Either way only a client that first sends the token (in
// the engines' environment only) is served. A new daemon gets a new pipe: Windows may still hold the last one's for a
// moment after it closed, and listening on it again would fail.
export const chromePipe = (random = randomBytes(16).toString('hex')) => `\\\\.\\pipe\\canopy-chrome-${random}`;

export function createBackgroundChromeHost({ userData, log = () => {}, platform = process.platform, server = backgroundChromeServer({ platform }), spawn = nodeSpawn }) {
  const win = platform === 'win32';
  let directory;
  let pipe = null; // on Windows: the running daemon's
  let child;
  let closed = false;
  const token = randomBytes(24).toString('hex');
  const base = server;
  return {
    configuration() {
      if (!base || closed) return null;
      try {
        if (!win && !directory) directory = mkdtempSync('/tmp/canopy-chrome-');
        if (win && !child) pipe = chromePipe();
        const socket = win ? pipe : path.join(directory, 'mcp');
        if (!child) {
          if (!win) rmSync(socket, { force: true });
          const connectionMarker = path.join(userData(), 'chrome-connected');
          const proc = spawn(base.command, [...base.args, socket, connectionMarker], {
            env: { ...process.env, ...base.env, CANOPY_CHROME_TOKEN: token }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
          });
          child = proc;
          proc.stdin.on('error', () => {});
          proc.stdin.unref?.();
          proc.unref();
          proc.once('error', (error) => log(`background Chrome: ${error.message}`));
          proc.once('close', () => { if (child === proc) child = null; });
        }
        return { ...base, args: [fileURLToPath(new URL('./background-chrome-client.mjs', import.meta.url)), socket], env: { ...base.env, CANOPY_CHROME_TOKEN: token } };
      } catch (error) { log(`background Chrome: ${error.message}`); return null; }
    },
    close() {
      closed = true;
      child?.stdin.end();
      if (directory && !win) rmSync(directory, { recursive: true, force: true });
    },
  };
}
