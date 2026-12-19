import { statSync } from 'node:fs';
import path from 'node:path';
import { ptyKill } from './core/processes.mjs';

const MAX_SESSIONS = 16;
const ID = /^[0-9a-f-]{36}$/i;
const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
const size = (cols, rows) => [clamp(cols, 2, 500, 80), clamp(rows, 1, 250, 24)];

/**
 * How a terminal's shell is started. On a Mac: the login shell, login and interactive (`-il`), as Terminal opens it.
 * On Windows the shell is PowerShell (PowerShell 7 when installed: env.mjs windowsEnv), started without its banner;
 * Git Bash, if that is what was given, as a login shell; anything else as it is.
 */
export function shellArgs(shell, platform = process.platform) {
  if (platform !== 'win32') return ['-il'];
  const name = path.win32.basename(String(shell ?? '')).toLowerCase();
  if (name === 'pwsh.exe' || name === 'powershell.exe') return ['-NoLogo'];
  if (name === 'bash.exe') return ['--login', '-i'];
  return [];
}

/** Interactive shells belong to the window. They keep running when a drawer or chat is hidden. */
export function registerProjectTerminals(handle, { on, send, spawn, shellEnv, platform = process.platform }) {
  const sessions = new Map();

  handle('project-terminal:start', async (id, cwd, cols, rows) => {
    if (typeof id !== 'string' || !ID.test(id) || sessions.has(id)) return { error: 'This terminal session is unavailable.' };
    if (sessions.size >= MAX_SESSIONS) return { error: 'Close a terminal session before opening another.' };
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || cwd.includes('\0')) return { error: 'Open a project folder first.' };

    const session = { pty: null, exited: false, size: size(cols, rows) };
    sessions.set(id, session);
    try {
      const { env, shell } = await shellEnv();
      if (sessions.get(id) !== session) return { error: 'The terminal was closed.' };
      if (!statSync(cwd).isDirectory()) throw new Error('Folder unavailable');
      const [width, height] = session.size;
      const file = shell || (platform === 'win32' ? 'powershell.exe' : '/bin/sh');
      const pty = spawn(file, shellArgs(file, platform), {
        name: 'xterm-256color', cwd, cols: width, rows: height,
        env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', PWD: cwd },
      });
      session.pty = pty;
      pty.onData((data) => { if (sessions.get(id) === session) send('project-terminal:data', { id, data }); });
      pty.onExit(({ exitCode }) => {
        session.exited = true;
        if (sessions.get(id) !== session) return;
        sessions.delete(id);
        send('project-terminal:exit', { id, exitCode });
      });
      return { ok: true };
    } catch {
      if (sessions.get(id) === session) sessions.delete(id);
      return { error: 'Couldn’t open a shell in this folder.' };
    }
  });

  on('project-terminal:input', (id, data) => {
    if (typeof data !== 'string') return;
    try { sessions.get(id)?.pty?.write(data); } catch { /* the shell has exited */ }
  });
  on('project-terminal:resize', (id, cols, rows) => {
    const session = sessions.get(id);
    if (!session) return;
    session.size = size(cols, rows);
    try { session.pty?.resize(...session.size); } catch { /* the shell has exited */ }
  });

  function close(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    const { pty } = session;
    if (!pty) return;
    // On Windows there are no signals: closing the console ends what runs in it (processes.mjs ptyKill).
    try { ptyKill(pty, 'SIGHUP', platform); } catch { return; }
    setTimeout(() => {
      if (!session.exited) try { ptyKill(pty, 'SIGKILL', platform); } catch { /* already gone */ }
    }, 1500).unref();
  }
  handle('project-terminal:close', (id) => { close(id); return { ok: true }; });

  return { stopAll: () => { for (const id of sessions.keys()) close(id); } };
}
