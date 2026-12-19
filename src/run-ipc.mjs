// Run in the chat: a shell command from one of Claude's replies, run in a real terminal when you click Run.
//
// Claude can't run what needs a terminal of its own (a sign-in that opens the browser and waits, anything that asks a
// question), so it used to say "open the Terminal app and run …". A shell block in a reply now has a Run button
// (renderer/src/components/canopy/run-block.tsx): the command runs here, in a pseudo-terminal, in the chat's folder
// and under the chat's own account, and the window draws it as it prints. Nothing runs unless you click.
//
// The shell is yours as Terminal opens it (login and interactive, so your PATH, aliases and exported keys are there),
// started with `-c` on the command, so it ends when the command does.
//
// On Windows (see runShell): a bash block runs in Git Bash when Git for Windows is installed, since Claude Code runs
// its own Bash tool there and so writes bash for it; without Git Bash, and for a PowerShell block, it runs in
// PowerShell (PowerShell 7 when installed); a cmd block runs in cmd.exe, from a batch file Canopy writes for it and
// deletes when it ends. The window may say which language the block was written in (`lang`); with none it is taken
// as a bash block, as on a Mac.
//
// The window asks:
//   run:start  (id, { sid, cwd, code, cols, rows, lang? })  → { ok: true } | { error }
//   run:input  (id, data)          typing into it
//   run:resize (id, cols, rows)
//   run:stop   (id)                → { ok }   ends it (the shell and whatever it started)
// and is told:
//   run:data   ({ id, data })      what it printed, as it printed it
//   run:exit   ({ id, exitCode, signal })

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { envGet, gitBash, powerShell, ptyKill } from './core/processes.mjs';

const MAX_RUNS = 8;          // at once, across every chat
const MAX_CODE = 20_000;     // characters of one command
const COLS = [20, 400];
const ROWS = [2, 200];

const clamp = (n, [lo, hi], fallback) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback);

const POWERSHELL_LANGS = new Set(['powershell', 'pwsh', 'ps1', 'ps']);
const CMD_LANGS = new Set(['cmd', 'bat', 'batch']);

/** Is this block run from a batch file (a cmd block on Windows)? */
export const runsFromScript = (lang, platform = process.platform) => platform === 'win32' && CMD_LANGS.has(String(lang ?? '').toLowerCase());

/**
 * A cmd block as a batch file. It is not handed to `cmd.exe /c` as an argument: a program's arguments are quoted for
 * the C runtime (an inner " becomes \"), which cmd.exe does not read, and /c runs only the first line. In a file
 * every line runs, exactly as written. The code page goes to UTF-8 first, as the file is written in UTF-8.
 */
export const batchFile = (code) => ['@echo off', 'chcp 65001 >nul', ...String(code).split(/\r?\n/), ''].join('\r\n');

/**
 * The program, and its arguments, that run `code` and end with it.
 *   Mac      the user's login shell (SHELL, else zsh), login and interactive: `-ilc code`
 *   Windows  a bash block: Git Bash (`-lc`, a login shell, so Git's own tools are on its PATH), else PowerShell;
 *            a PowerShell block: PowerShell, the command as -EncodedCommand (PowerShell's own quoting of a plain
 *            -Command argument loses double quotes); a cmd block: cmd.exe running `script`, the batch file the block
 *            was written to (batchFile). Its command line is given as one string, which node-pty passes on as it is:
 *            /s takes off only the outer quotes, so the file's path is read whole, spaces and all.
 * `find` is the test seam for what is installed (processes.mjs gitBash and powerShell).
 * @returns {{ file: string, args: string[] | string, name: string }}
 */
export function runShell(code, { env = {}, lang = '', platform = process.platform, find = { gitBash, powerShell }, script = null } = {}) {
  if (platform !== 'win32') {
    const shell = typeof env.SHELL === 'string' && env.SHELL.startsWith('/') ? env.SHELL : '/bin/zsh';
    return { file: shell, args: ['-ilc', code], name: shell };
  }
  const l = String(lang ?? '').toLowerCase();
  if (CMD_LANGS.has(l)) {
    const cmd = envGet(env, 'ComSpec', 'win32') || path.win32.join(envGet(env, 'SystemRoot', 'win32') || 'C:\\Windows', 'System32', 'cmd.exe');
    return { file: cmd, args: `/d /s /c ""${script}""`, name: 'Command Prompt' };
  }
  const bash = POWERSHELL_LANGS.has(l) ? null : find.gitBash(env);
  if (bash) return { file: bash, args: ['-lc', code], name: 'Git Bash' };
  const ps = find.powerShell(env);
  return { file: ps, args: ['-NoLogo', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')], name: 'PowerShell' };
}

/**
 * @param {(channel: string, fn: Function) => void} handle main's guarded `ipcMain.handle`
 * @param {{
 *   on: (channel: string, fn: Function) => void,     main's guarded `ipcMain.on`
 *   send: (channel: string, ...args: unknown[]) => void,
 *   spawn: (file: string, args: string[], opts: object) => object,   node-pty's `spawn`
 *   chat: (sid: string) => ({ cwd?: string, engine?: string, accountId?: string | null } | null),
 *   env: (chat: object | null) => Record<string, string>,            the environment the chat's tool runs with (throws when its account can't be used)
 *   folder: () => string | null,                     the folder on screen, for a chat that has no process yet
 *   log?: (msg: string) => void,
 * }} host
 */
export function registerRuns(handle, { on, send, spawn, chat, env, folder, log, platform = process.platform, find, tmp = () => os.tmpdir() }) {
  /** @type {Map<string, any>} id -> pty */
  const runs = new Map();
  /** @type {Map<any, string>} pty -> the batch file it runs, deleted when it ends */
  const scripts = new Map();
  const drop = (file) => { if (file) try { rmSync(file, { force: true }); } catch { /* still open: it is in the temp folder */ } };
  const say = (msg) => { try { log?.(msg); } catch { /* never breaks a run */ } };

  handle('run:start', async (id, opts) => {
    if (typeof id !== 'string' || !id || id.length > 100) return { error: 'This run has no id.' };
    if (runs.has(id)) return { error: 'This is already running.' };
    const code = typeof opts?.code === 'string' ? opts.code.replace(/\s+$/, '') : '';
    if (!code.trim()) return { error: 'There is nothing to run.' };
    if (code.length > MAX_CODE) return { error: 'This command is too long to run from here.' };
    if (runs.size >= MAX_RUNS) return { error: `${MAX_RUNS} commands are already running. Stop one first.` };
    const c = typeof opts?.sid === 'string' ? chat(opts.sid) : null;
    // The chat's own folder when Canopy has it; the window's word for it otherwise (a chat that hasn't started yet).
    const cwd = c?.cwd || (typeof opts?.cwd === 'string' && (platform === 'win32' ? path.win32 : path.posix).isAbsolute(opts.cwd) ? opts.cwd : null) || folder();
    if (!cwd) return { error: 'Open a folder first.' };
    let base;
    try { base = env(c); } catch (err) { return { error: String(err?.message ?? err) }; }
    const lang = typeof opts?.lang === 'string' ? opts.lang : '';
    let script = null;
    if (runsFromScript(lang, platform)) {
      script = path.join(tmp(), `canopy-run-${randomUUID()}.cmd`);
      try { await writeFile(script, batchFile(code)); } catch (err) { drop(script); return { error: `Could not start Command Prompt: ${String(err?.message ?? err)}` }; }
    }
    const { file: shell, args, name } = runShell(code, { env: base, lang, platform, script, ...(find && { find }) });
    let p;
    try {
      p = spawn(shell, args, {
        name: 'xterm-256color', cwd,
        cols: clamp(opts?.cols, COLS, 100), rows: clamp(opts?.rows, ROWS, 12),
        env: { ...base, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
      });
    } catch (err) {
      drop(script);
      return { error: `Could not start ${name}: ${String(err?.message ?? err)}` };
    }
    runs.set(id, p);
    if (script) scripts.set(p, script);
    say(`run ${id}: started in ${cwd}`);
    p.onData((data) => { if (runs.get(id) === p) send('run:data', { id, data }); });
    p.onExit(({ exitCode, signal }) => {
      drop(scripts.get(p)); scripts.delete(p);
      if (runs.get(id) !== p) return;
      runs.delete(id);
      say(`run ${id}: exit ${exitCode}${signal ? ` (signal ${signal})` : ''}`);
      send('run:exit', { id, exitCode: Number.isInteger(exitCode) ? exitCode : null, signal: signal || null });
    });
    return { ok: true };
  });

  on('run:input', (id, data) => { if (typeof data === 'string') try { runs.get(id)?.write(data); } catch { /* it has ended */ } });
  on('run:resize', (id, cols, rows) => { try { runs.get(id)?.resize(clamp(cols, COLS, 100), clamp(rows, ROWS, 12)); } catch { /* it has ended */ } });
  handle('run:stop', async (id) => {
    const p = runs.get(id);
    if (!p) return { ok: false };
    // Hang up, as closing a Terminal window does: the shell passes it on to what it started. Still there a moment
    // later, it is killed. Its exit is reported as for any run.
    // On Windows there are no signals: closing the console ends what runs in it (processes.mjs ptyKill).
    try { ptyKill(p, 'SIGHUP', platform); } catch { /* already gone */ }
    const t = setTimeout(() => { if (runs.get(id) === p) try { ptyKill(p, 'SIGKILL', platform); } catch { /* gone */ } }, 1500);
    t.unref?.();
    return { ok: true };
  });

  return {
    /** Ends every run (the app is quitting). */
    stopAll() {
      for (const p of runs.values()) try { ptyKill(p, 'SIGHUP', platform); } catch { /* gone */ }
      runs.clear();
      for (const f of scripts.values()) drop(f);
      scripts.clear();
    },
    get count() { return runs.size; },
  };
}
