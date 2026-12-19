// Starting, finding and stopping other programs, the same way on a Mac and on Windows.
//
//   pathKey(env, platform)          the name PATH goes by in an environment ('Path' on most Windows computers)
//   pathDirs(env, platform)         the PATH as a list of folders
//   withPath(env, dirs, platform)   a copy of env whose PATH is `dirs`, under the one name PATH
//   envGet / envDelete / envSet     read, remove or set a variable by its name as the platform reads it (any case on
//                                   Windows)
//   exeNames(name, env, platform)   the file names a command can have: `claude`, or claude.exe, claude.cmd, …
//   unsafeMode(stat, platform)      may other users replace this file or folder? (a Mac answer only: see below)
//   findTool(name, opts)            the first copy of a command on PATH, then in the usual install places
//   parseCmdShim(text)              what an npm-style `.cmd` launcher really starts
//   toolLaunch(file, args, opts)    how to start `file`: as itself, or through what its `.cmd` launcher names
//   directPath(file, env)           the `.exe` behind an npm launcher, for code that starts the file itself
//   runTool(file, args, opts, cb)   execFile for a tool that may be a `.cmd` launcher on Windows
//   killTree(child, opts)           stop a process and everything it started
//   ptyKill(pty, signal, platform)  stop a node-pty terminal (which takes no signal on Windows)
//   registryPath(opts)              the PATH Windows would give a program started now (user and machine)
//   gitBash(env, opts)              Git for Windows' bash.exe, if it is there
//   powerShell(env, opts)           PowerShell 7 (pwsh.exe) when there, else Windows PowerShell
//
// Why this file exists. A Mac app finds `claude` as a single file on PATH and starts it directly, and stops it, and
// whatever it started, with POSIX signals. Windows differs in four ways that matter here:
//  - A command has an extension, taken from PATHEXT: `claude.exe` from Anthropic's installer, `codex.cmd` from npm.
//    A file with no extension (npm also leaves a `claude` shell script beside `claude.cmd`, for Git Bash) cannot be
//    started at all.
//  - Node refuses to start a `.cmd` or `.bat` file directly (since the fix for CVE-2024-27980); it has to go through
//    cmd.exe, whose quoting rules are its own and which cannot carry a line break in an argument. So a `.cmd`
//    launcher npm wrote is read instead, and what it names is started directly: the `.exe` it points at, or
//    node.exe with the script. Only a launcher Canopy cannot read goes through cmd.exe, quoted the way cmd.exe needs.
//  - There are no signals and no process groups. Ending a process ends only it: its children carry on. So stopping
//    is `taskkill /T /F`, which ends the whole tree, and is the same whatever signal was asked for.
//  - File modes say nothing about who may write a file (that is in its access list, which Node cannot read): every
//    file reads as writable by everyone. The checks that refuse a file other users could replace are Mac checks.
//
// Every function takes the platform as a parameter, defaulting to this computer's, so both answers can be tested on
// either. On a Mac nothing here changes what Canopy did before: the POSIX branches are the code that was inline.
import { ChildProcess, execFile } from 'node:child_process';
import { constants as FS, readFileSync, statSync } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runPowerShell } from './powershell.mjs';

const isWin = (platform) => platform === 'win32';
const pathFor = (platform) => (isWin(platform) ? path.win32 : path.posix);
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' && v ? v : null);

// ---------- PATH ----------

/**
 * The key PATH is kept under. Windows names it however it likes (usually `Path`) and finds it whatever the case,
 * but a copy of the environment in an object does not: `{ ...process.env }.PATH` is undefined on most computers.
 */
export function pathKey(env, platform = process.platform) {
  if (!isWin(platform) || !isPlain(env)) return 'PATH';
  if (typeof env.PATH === 'string') return 'PATH';
  return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
}

/** Look up a variable the way the platform does: by exact name on a Mac, in any case on Windows. */
export function envGet(env, name, platform = process.platform) {
  if (!isPlain(env)) return undefined;
  if (typeof env[name] === 'string' || !isWin(platform)) return env[name];
  const k = Object.keys(env).find((key) => key.toUpperCase() === name.toUpperCase());
  return k === undefined ? undefined : env[k];
}

/**
 * Remove a variable from `env` (in place) the way the platform names it: the exact name on a Mac, every spelling of
 * it on Windows, where Anthropic_Api_Key is the same variable as ANTHROPIC_API_KEY to the program that reads it.
 */
export function envDelete(env, name, platform = process.platform) {
  if (!isPlain(env)) return env;
  if (!isWin(platform)) { delete env[name]; return env; }
  const upper = name.toUpperCase();
  for (const k of Object.keys(env)) if (k.toUpperCase() === upper) delete env[k];
  return env;
}

/** Set a variable in `env` (in place) under `name`, with no other spelling of it left beside it on Windows. */
export function envSet(env, name, value, platform = process.platform) {
  if (isWin(platform)) for (const k of Object.keys(env)) if (k !== name && k.toUpperCase() === name.toUpperCase()) delete env[k];
  env[name] = value;
  return env;
}

/** The PATH as folders, in order, empty entries left out. */
export function pathDirs(env, platform = process.platform) {
  const raw = isPlain(env) ? env[pathKey(env, platform)] : undefined;
  return String(raw ?? '').split(isWin(platform) ? ';' : ':').filter(Boolean);
}

/**
 * A copy of `env` with PATH set to `dirs`. On Windows every other spelling of the name is dropped, so a child
 * never gets two PATHs and the rest of Canopy can read `env.PATH`.
 */
export function withPath(env, dirs, platform = process.platform) {
  const out = { ...(isPlain(env) ? env : {}) };
  if (isWin(platform)) for (const k of Object.keys(out)) if (k.toUpperCase() === 'PATH') delete out[k];
  out.PATH = dirs.join(isWin(platform) ? ';' : ':');
  return out;
}

/** Two folders are one on Windows whatever their case, and with or without a closing backslash. */
export function sameDir(a, b, platform = process.platform) {
  if (!isWin(platform)) return a === b;
  const norm = (d) => String(d).replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
  return norm(a) === norm(b);
}

// The extensions Windows will start, from PATHEXT. Only the kinds a tool installer leaves count: a `.js` or `.ps1`
// on PATHEXT is opened with whatever the user set for it, not run.
const RUNNABLE = new Set(['.exe', '.cmd', '.bat', '.com']);
const DEFAULT_PATHEXT = ['.com', '.exe', '.bat', '.cmd'];

/** The names `name` can have on disk. `['claude']` on a Mac; `['claude.com', 'claude.exe', 'claude.bat', 'claude.cmd']` on Windows. */
export function exeNames(name, env, platform = process.platform) {
  if (!isWin(platform)) return [name];
  if (RUNNABLE.has(path.win32.extname(name).toLowerCase())) return [name];
  const listed = String(envGet(env, 'PATHEXT', platform) ?? '').split(';').map((e) => e.trim().toLowerCase()).filter((e) => RUNNABLE.has(e));
  return [...new Set(listed.length ? listed : DEFAULT_PATHEXT)].map((ext) => name + ext);
}

/**
 * True when other users could replace this file or folder: on a Mac, when it is writable by everyone. Windows keeps
 * that in the file's access list, which Node cannot read (its modes say "writable by everyone" for every file), so
 * on Windows the answer is no, and the installers' own folders under the user's profile are what is trusted.
 */
export function unsafeMode(st, platform = process.platform) {
  if (isWin(platform)) return false;
  return !!st && (st.mode & 0o002) !== 0;
}

// ---------- finding a tool ----------

const isAbs = (p, platform) => typeof p === 'string' && p.length > 0 && p.length < 4096 && !p.includes('\0') && pathFor(platform).isAbsolute(p);

/**
 * A candidate must be a regular file this user may run, that other users cannot replace. Resolves to its real path,
 * or null. (On Windows "may run" is its extension: see exeNames.)
 */
export async function vetExecutable(p, platform = process.platform) {
  try {
    if (!isAbs(p, platform)) return null;
    if (isWin(platform) && !RUNNABLE.has(path.win32.extname(p).toLowerCase())) return null;
    const real = await realpath(p);
    const st = await stat(real);
    if (!st.isFile() || unsafeMode(st, platform)) return null;
    await access(p, FS.X_OK);
    return real;
  } catch { return null; }
}

async function dirUnsafe(dir, platform) { try { return unsafeMode(await stat(dir), platform); } catch { return false; } }

/**
 * The user's own copy of a command: an override, then PATH (absolute folders only, as a terminal resolves it,
 * skipping folders anyone can write to), then `extra`, the places each installer puts it when it does not touch
 * PATH. `extra` lists full paths; on Windows each may leave the extension off and every PATHEXT one is tried.
 * @param {string} name
 * @param {{ env?: object, override?: string|null, extra?: string[], platform?: string }} [opts]
 * @returns {Promise<{ path: string, realPath: string, source: 'override'|'path'|'default' } | null>}
 */
export async function findTool(name, { env, override = null, extra = [], platform = process.platform } = {}) {
  try {
    const e = isPlain(env) ? env : process.env;
    const p = pathFor(platform);
    const tried = new Set();
    const attempt = async (file, source) => {
      const key = isWin(platform) ? file.toLowerCase() : file;
      if (tried.has(key)) return null;
      tried.add(key);
      const realPath = await vetExecutable(file, platform);
      return realPath ? { path: file, realPath, source } : null;
    };
    const each = async (file, source) => {
      for (const n of exeNames(p.basename(file), e, platform)) {
        const hit = await attempt(p.join(p.dirname(file), n), source);
        if (hit) return hit;
      }
      return null;
    };
    if (isAbs(override, platform)) { const hit = await attempt(override, 'override'); if (hit) return hit; }
    for (const dir of pathDirs(e, platform)) {
      if (!isAbs(dir, platform)) continue;            // '', '.', and relative entries resolve against whatever folder we happen to be in
      if (await dirUnsafe(dir, platform)) continue;   // anyone could have put a copy there
      const hit = await each(p.join(dir, name), 'path');
      if (hit) return hit;
    }
    for (const file of extra) if (isAbs(file, platform)) { const hit = await each(file, 'default'); if (hit) return hit; }
  } catch { /* not found */ }
  return null;
}

/**
 * Where the makers' Windows installers put a tool, for findTool's `extra`: each without its extension.
 *   claude  Anthropic's installer (install.ps1): %USERPROFILE%\.local\bin\claude.exe; WinGet's links; npm's folder
 *   codex   OpenAI's installer (install.ps1): %LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe; npm's folder
 *   agy     Google's installer (install.ps1): %LOCALAPPDATA%\agy\bin\agy.exe
 */
export function windowsInstallPlaces(name, env, { home = os.homedir() } = {}) {
  const w = path.win32;
  const profile = str(envGet(env, 'USERPROFILE', 'win32')) ?? home;
  const local = str(envGet(env, 'LOCALAPPDATA', 'win32')) ?? w.join(profile, 'AppData', 'Local');
  const roaming = str(envGet(env, 'APPDATA', 'win32')) ?? w.join(profile, 'AppData', 'Roaming');
  const own = {
    claude: [w.join(profile, '.local', 'bin', 'claude')],
    codex: [w.join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex')],
    agy: [w.join(local, 'agy', 'bin', 'agy')],
  }[name] ?? [];
  return [...own, w.join(profile, '.local', 'bin', name), w.join(local, 'Microsoft', 'WinGet', 'Links', name), w.join(roaming, 'npm', name)]
    .filter((p, i, all) => all.indexOf(p) === i);
}

// ---------- starting a tool ----------

const isBatch = (file, platform) => isWin(platform) && /\.(cmd|bat)$/i.test(String(file));

/**
 * What an npm-style `.cmd` launcher starts, read from its text: { exe } for a launcher of a program (Claude Code's
 * npm package links its native claude.exe this way), { script } for a launcher of a Node script (`node codex.js`),
 * or null for anything else. Paths come back relative to the launcher's folder, with Windows separators.
 * npm's launcher refers to its own folder as %dp0% (cmd-shim) or %~dp0 (older npm, pnpm, yarn).
 */
export function parseCmdShim(text) {
  if (typeof text !== 'string' || text.length > 64 * 1024) return null;
  const found = [...text.matchAll(/"%~?dp0%?\\?([^"%\r\n]+)"/gi)].map((m) => m[1].replace(/\//g, '\\'));
  const targets = found.filter((f) => !/(^|\\)node(\.exe)?$/i.test(f));
  const last = targets.at(-1);
  if (!last) return null;
  if (/\.exe$/i.test(last)) return { exe: last };
  if (/\.(c|m)?js$/i.test(last)) return { script: last };
  return null;
}

/**
 * cmd.exe's quoting, as cross-spawn does it: each argument is quoted for the program's own parser, then every
 * character cmd.exe gives a meaning to is escaped with ^. A `.cmd` launcher reads its arguments a second time when
 * it passes on %*, so for one the escaping is done twice.
 */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
export function quoteCmdArg(arg, { twice = true } = {}) {
  let a = String(arg);
  a = a.replace(/(\\*)"/g, '$1$1\\"');   // backslashes before a quote are doubled, and the quote escaped
  a = a.replace(/(\\*)$/, '$1$1');        // and so are trailing ones, which would otherwise escape the closing quote
  a = `"${a}"`.replace(CMD_META, '^$1');
  return twice ? a.replace(CMD_META, '^$1') : a;
}

/**
 * How to start `file` with `args`. On a Mac, and for a Windows `.exe`, that is the file itself. A Windows `.cmd`
 * or `.bat` launcher is read: what it names is started directly (the `.exe`, or node.exe with the script: the
 * node.exe beside the launcher when there is one, as npm's launcher prefers, else the first on PATH). One that cannot
 * be read goes through cmd.exe, escaped for it.
 * @returns {{ command: string, args: string[], verbatim: boolean, via: 'direct'|'shim'|'cmd' }}
 */
export function toolLaunch(file, args = [], { env, platform = process.platform, readFile = (f) => readFileSync(f, 'utf8'), exists = fileExists } = {}) {
  const list = Array.isArray(args) ? args.map(String) : [];
  if (!isBatch(file, platform)) return { command: file, args: list, verbatim: false, via: 'direct' };
  const w = path.win32;
  let shim = null;
  try { shim = parseCmdShim(readFile(file)); } catch { /* unreadable: cmd.exe below */ }
  const dir = w.dirname(file);
  if (shim?.exe) {
    const exe = w.join(dir, shim.exe);
    if (exists(exe)) return { command: exe, args: list, verbatim: false, via: 'shim' };
  } else if (shim?.script) {
    const script = w.join(dir, shim.script);
    const beside = w.join(dir, 'node.exe');
    const node = exists(beside) ? beside : pathDirs(env ?? process.env, 'win32').map((d) => w.join(d, 'node.exe')).find((n) => w.isAbsolute(n) && exists(n));
    if (node && exists(script)) return { command: node, args: [script, ...list], verbatim: false, via: 'shim' };
  }
  // cmd.exe by its full path: a child's environment may have no PATH that finds it.
  const comspec = str(envGet(env ?? {}, 'ComSpec', 'win32')) ?? str(envGet(process.env, 'ComSpec', 'win32'))
    ?? path.win32.join(str(envGet(process.env, 'SystemRoot', 'win32')) ?? 'C:\\Windows', 'System32', 'cmd.exe');
  // The launcher's own path is escaped, not quoted (a space becomes "^ "), as cross-spawn does.
  const line = [file.replace(CMD_META, '^$1'), ...list.map((a) => quoteCmdArg(a))].join(' ');
  // /d: no AutoRun commands from the registry; /s /c "…": everything between the outer quotes, as it is.
  return { command: comspec, args: ['/d', '/s', '/c', `"${line}"`], verbatim: true, via: 'cmd' };
}

/**
 * The program to hand something that starts `file` itself (the Agent SDK's pathToClaudeCodeExecutable): on Windows,
 * the `.exe` an npm launcher names, since Node cannot start the launcher; otherwise `file` as it is.
 */
export function directPath(file, env, opts = {}) {
  const launch = toolLaunch(file, [], { env, ...opts });
  return launch.via === 'shim' && launch.args.length === 0 ? launch.command : file;
}

function fileExists(f) { try { return statSync(f).isFile(); } catch { return false; } }

/** Options for child_process for a launch from toolLaunch. */
export const launchOptions = (launch, opts = {}) => (launch.verbatim ? { ...opts, windowsVerbatimArguments: true } : opts);

/**
 * execFile for a tool. On a Mac it is execFile, unchanged. On Windows the tool is started as toolLaunch says, and
 * a timeout ends the whole tree it started (execFile's own would end only cmd.exe or node.exe, leaving the tool).
 * The callback gets execFile's (err, stdout, stderr); a timed-out err has `killed: true`, as execFile's does.
 */
export function runTool(file, args, opts, cb, { platform = process.platform, exec = execFile, kill = killTree } = {}) {
  if (!isWin(platform)) return exec(file, args, opts, cb);
  const { timeout = 0, killSignal, ...rest } = opts ?? {};
  const launch = toolLaunch(file, args, { env: rest.env, platform });
  let timedOut = false, timer = null;
  const child = exec(launch.command, launch.args, launchOptions(launch, { windowsHide: true, ...rest }), (err, stdout, stderr) => {
    clearTimeout(timer);
    if (timedOut && err) { err.killed = true; err.signal = err.signal ?? 'SIGTERM'; }
    cb?.(err, stdout, stderr);
  });
  if (timeout > 0) timer = setTimeout(() => { timedOut = true; kill(child, { platform }); }, timeout);
  return child;
}

// ---------- stopping ----------

const taskkillPath = (env) => path.win32.join(str(envGet(env ?? process.env, 'SystemRoot', 'win32')) ?? 'C:\\Windows', 'System32', 'taskkill.exe');

/**
 * Stop `child` (a ChildProcess, or anything with `pid` and `kill`) and what it started.
 * On a Mac: child.kill(signal), or with `group`, the whole process group (the child must have been started
 * `detached`), falling back to the child alone. On Windows: `taskkill /T /F` on its tree, whatever the signal, since
 * there is no gentler way to ask a program with no window; only if taskkill cannot, the child alone.
 * Only a process Node started itself (`isProcess`) is handed to taskkill: a pid that came from anywhere else could
 * by now be someone else's program. Anything else is asked through its own kill(), with the signal.
 * Never throws.
 */
export function killTree(child, { signal = 'SIGKILL', group = false, platform = process.platform, exec = execFile, isProcess = (c) => c instanceof ChildProcess } = {}) {
  if (!child) return;
  const alone = () => { try { child.kill(signal); } catch { /* already gone */ } };
  if (!isWin(platform)) {
    if (group && child.pid) { try { process.kill(-child.pid, signal); return; } catch { /* no group: the child alone */ } }
    alone();
    return;
  }
  if (!Number.isInteger(child.pid) || !isProcess(child) || child.exitCode != null || child.signalCode != null) return alone();
  try {
    exec(taskkillPath(), ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, timeout: 10_000 }, (err) => { if (err) alone(); });
  } catch { alone(); }
}

/**
 * Stop a node-pty terminal. node-pty on Windows takes no signal (it throws if given one) and closing the console
 * ends what runs in it; on a Mac the signal is passed on, as before.
 */
export function ptyKill(pty, signal = 'SIGHUP', platform = process.platform) {
  if (!pty) return;
  if (isWin(platform)) pty.kill();
  else pty.kill(signal);
}

// ---------- Windows: the PATH a program started now would get ----------

const REG_USER = 'HKCU:\\Environment';
const REG_MACHINE = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';

// PowerShell's single-quoted string: nothing inside is read, a ' is written twice.
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
/**
 * The script that prints each key's Path value as written (%VARIABLES% not expanded), as one JSON array: a missing
 * key or value is null. Read through .NET, never reg.exe: reg.exe prints in the console's code page, so a folder
 * named in any other script (C:\Users\Zoë, a Cyrillic or Chinese user name) came back garbled and was never found.
 * runPowerShell sets its output to UTF-8.
 */
export function registryPathScript(keys) {
  const list = keys.map(psQuote).join(', ');
  return `$out = foreach ($k in @(${list})) { $v = $null; try { $v = (Get-Item -LiteralPath $k -ErrorAction Stop).GetValue('Path', $null, 'DoNotExpandEnvironmentNames') } catch {}; if ($v -is [string]) { $v } else { '' } }; ConvertTo-Json -Compress -InputObject @($out)`;
}

/** The values in registryPathScript's output, or [] when it is not what that script prints. */
export function parseRegistryPaths(text) {
  try {
    const v = JSON.parse(String(text ?? '').trim());
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : [];
  } catch { return []; }
}

/** %NAME% expanded from env, as Windows does for a REG_EXPAND_SZ value. A name it does not know is left as written. */
export function expandWinVars(s, env) {
  return String(s).replace(/%([^%;]+)%/g, (all, name) => str(envGet(env, name, 'win32')) ?? all);
}

/**
 * The PATH Windows hands a program started now: the machine's, then the user's, as set in the registry. An app
 * keeps the PATH it was started with, so without this a tool installed after Canopy started (Claude Code's
 * installer adds %USERPROFILE%\.local\bin) would stay unfound until Canopy was quit and opened again.
 * Resolves to a list of folders, or [] when the registry cannot be read. Never throws.
 * `keys` and `exec` are test seams: the registry keys read (machine first), and execFile.
 */
export async function registryPath({ env = process.env, exec = execFile, keys = [REG_MACHINE, REG_USER] } = {}) {
  let out = null;
  try { out = await runPowerShell(registryPathScript(keys), { exec, env, timeout: 10_000 }); } catch { /* nothing added */ }
  return parseRegistryPaths(out).flatMap((v) => expandWinVars(v, env).split(';')).map((d) => d.trim()).filter(Boolean);
}

/** `first`, then each folder of `more` it does not already have (compared as Windows compares folders). */
export function mergeDirs(first, more, platform = process.platform) {
  const out = [...first];
  for (const d of more) if (!out.some((o) => sameDir(o, d, platform))) out.push(d);
  return out;
}

// ---------- Windows: shells ----------

/**
 * Git for Windows' bash.exe: where Claude Code is told to look (CLAUDE_CODE_GIT_BASH_PATH), then beside the git on
 * PATH, then where Git's installer puts it for everyone or for one user. Claude Code uses it for its Bash tool, so a
 * bash block Claude writes is meant for it. Null when Git for Windows is not installed.
 */
export function gitBash(env, { exists = fileExists } = {}) {
  const w = path.win32;
  const e = isPlain(env) ? env : process.env;
  const told = str(envGet(e, 'CLAUDE_CODE_GIT_BASH_PATH', 'win32'));
  const fromGit = pathDirs(e, 'win32').filter((d) => w.isAbsolute(d) && exists(w.join(d, 'git.exe')))
    .map((d) => w.join(d, /\\(cmd|bin)$/i.test(d) ? '..' : '.', 'bin', 'bash.exe'));
  const roots = ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)'].map((k) => str(envGet(e, k, 'win32'))).filter(Boolean)
    .map((r) => w.join(r, 'Git', 'bin', 'bash.exe'));
  const local = str(envGet(e, 'LOCALAPPDATA', 'win32'));
  const candidates = [told, ...fromGit, ...roots, local && w.join(local, 'Programs', 'Git', 'bin', 'bash.exe'), 'C:\\Program Files\\Git\\bin\\bash.exe'];
  for (const c of candidates) if (c && w.isAbsolute(c) && exists(c)) return w.normalize(c);
  return null;
}

/**
 * The PowerShell a Windows user's terminal opens: PowerShell 7 (pwsh.exe) when it is installed, else the Windows
 * PowerShell every Windows has.
 */
export function powerShell(env, { exists = fileExists } = {}) {
  const w = path.win32;
  const e = isPlain(env) ? env : process.env;
  for (const d of pathDirs(e, 'win32')) {
    const p = w.join(d, 'pwsh.exe');
    if (w.isAbsolute(d) && exists(p)) return p;
  }
  for (const k of ['ProgramFiles', 'ProgramW6432']) {
    const r = str(envGet(e, k, 'win32'));
    if (r && exists(w.join(r, 'PowerShell', '7', 'pwsh.exe'))) return w.join(r, 'PowerShell', '7', 'pwsh.exe');
  }
  const root = str(envGet(e, 'SystemRoot', 'win32')) ?? 'C:\\Windows';
  return w.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}
