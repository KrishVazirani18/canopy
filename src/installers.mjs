// Installing Claude Code, Codex and Antigravity for someone who doesn't have them, with each maker's own installer, so
// onboarding's "Setting Things Up" can get Claude Code and Codex ready without asking anything. Canopy never ships a
// tool itself. Antigravity is installed only when a person clicks for it: onboarding's automatic loop never asks.
//
// Each tool has routes, tried in order until one gives a tool that runs:
//
//   claude   1. Anthropic's installer (claude.ai/install.sh): needs nothing but curl, which every Mac has
//            2. Homebrew's cask, when Homebrew is there      3. npm's global package, when npm is there
//   codex    1. OpenAI's installer (install.sh on Codex's GitHub releases): needs nothing but curl. It downloads the
//               build for this Mac (Apple silicon or Intel) and checks it against the release's checksums
//            2. Homebrew's cask, when Homebrew is there      3. npm's global package, when npm is there
//   antigravity  Google's installer (antigravity.google/cli/install.sh): needs nothing but curl. It downloads the
//               build for this Mac, checks it against Google's checksum and puts `agy` in ~/.local/bin. Its own
//               setup (`agy install`) may add that folder to the shell's PATH, or only say to: Canopy looks in
//               ~/.local/bin either way (findAgy). Google offers no other way. On Windows its install.ps1 puts
//               agy.exe in %LOCALAPPDATA%\agy\bin, which findAgy also looks in.
//
// A maker's installer is downloaded to a file first (so a broken download can never run half a script), with curl's
// own retries, and is tried twice before moving on. A route only counts once the tool it installed answers
// `--version`: an installer that says it worked but left nothing that runs goes on to the next route. Updates are
// each tool's own (`claude update`, `codex update`, `agy update`), which know how they were installed.
//
// On Windows (WINDOWS_ROUTES) each maker's PowerShell installer is the first route: Anthropic's install.ps1 (it puts
// claude.exe in %USERPROFILE%\.local\bin), OpenAI's install.ps1 from Codex's GitHub releases (codex.exe under
// %LOCALAPPDATA%\Programs\OpenAI\Codex), Google's install.ps1 for Antigravity (agy.exe under %LOCALAPPDATA%\agy\bin).
// Claude Code also has WinGet (Anthropic.ClaudeCode, which Anthropic documents) and npm; Codex has npm. They run in
// Windows PowerShell, which every Windows has, with the script allowed to run for that one process. Git for Windows
// is not installed by Canopy (it is not the maker's): Claude Code works without it, running commands in PowerShell,
// and uses Git Bash when it is there. When it is missing that is said in the log (gitForWindows).
//
// Each runs in the login shell's environment (the PATH the person's own Terminal has), with no prompt to answer, and
// is given up after ten minutes: everything it started is stopped with it (its own process group; its process tree on
// Windows), and the tool is looked for before anything is tried again. What comes back is { ok, via } or { error } in
// words a person can read, with the last lines of output for the log. Nothing here decides *whether* to install: the window asks only for a tool that the
// environment check did not find. An engine with no routes here has no way to be installed.
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINES, isEngine } from './core/engines.mjs';
import { envGet, exeNames, findTool, gitBash, killTree, pathDirs, runTool, windowsInstallPlaces } from './core/processes.mjs';

const LIMIT_MS = 10 * 60_000;
const TRIES = 2; // a maker's own installer: once more after a failure, before the next route

/** Download a maker's installer to a file, then run it: a failed download stops with curl's error, never runs. */
const script = (url, envs = '') => `f="$(mktemp -t canopy-install)" || exit 1; `
  + `curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 "${url}" -o "$f" && ${envs}/bin/bash "$f"; r=$?; rm -f "$f"; exit $r`;

const ROUTES = {
  claude: [
    { cmd: script('https://claude.ai/install.sh'), via: 'Anthropic’s installer', tries: TRIES },
    { cmd: 'brew install --cask claude-code', via: 'Homebrew', needs: 'brew' },
    { cmd: 'npm install -g @anthropic-ai/claude-code', via: 'npm', needs: 'npm' },
  ],
  codex: [
    { cmd: script('https://github.com/openai/codex/releases/latest/download/install.sh', 'CODEX_NON_INTERACTIVE=1 '), via: 'OpenAI’s installer', tries: TRIES },
    { cmd: 'brew install --cask codex', via: 'Homebrew', needs: 'brew' },
    { cmd: 'npm install -g @openai/codex', via: 'npm', needs: 'npm' },
  ],
  antigravity: [
    { cmd: script('https://antigravity.google/cli/install.sh'), via: 'Google’s installer', tries: TRIES },
  ],
};

/**
 * A maker's PowerShell installer, downloaded to a file first and run from there, as on a Mac: a failed download stops
 * with its error and never runs half a script. `vars` are set for the installer only. TLS 1.2 is turned on first:
 * Windows PowerShell 5.1 on a Windows 10 without .NET's strong-crypto setting offers only TLS 1.0, which github.com
 * and claude.ai refuse, and the makers' scripts turn it on only once they are downloaded.
 */
const psScript = (url, vars = {}) => [
  '[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
  "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'",
  ...Object.entries(vars).map(([k, v]) => `$env:${k} = '${v}'`),
  "$f = Join-Path ([IO.Path]::GetTempPath()) ('canopy-install-' + [guid]::NewGuid().ToString('N') + '.ps1')",
  'try {',
  `  Invoke-WebRequest -UseBasicParsing -Uri '${url}' -OutFile $f`,
  '  $global:LASTEXITCODE = 0',
  '  & $f',
  '  exit $LASTEXITCODE',
  '} catch { Write-Output $_; exit 1 } finally { Remove-Item -Force -ErrorAction SilentlyContinue $f }',
].join('\n');

const WINDOWS_ROUTES = {
  claude: [
    { cmd: psScript('https://claude.ai/install.ps1'), via: 'Anthropic’s installer', tries: TRIES },
    { cmd: 'winget install --id Anthropic.ClaudeCode --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity; exit $LASTEXITCODE', via: 'WinGet', needs: 'winget' },
    { cmd: 'npm install -g @anthropic-ai/claude-code; exit $LASTEXITCODE', via: 'npm', needs: 'npm' },
  ],
  codex: [
    { cmd: psScript('https://github.com/openai/codex/releases/latest/download/install.ps1', { CODEX_NON_INTERACTIVE: '1' }), via: 'OpenAI’s installer', tries: TRIES },
    { cmd: 'npm install -g @openai/codex; exit $LASTEXITCODE', via: 'npm', needs: 'npm' },
  ],
  antigravity: [
    { cmd: psScript('https://antigravity.google/cli/install.ps1'), via: 'Google’s installer', tries: TRIES },
  ],
};

/** What a person could run themselves, in PowerShell, when every route failed. */
export const WINDOWS_MANUAL = {
  claude: 'irm https://claude.ai/install.ps1 | iex',
  codex: 'irm https://github.com/openai/codex/releases/latest/download/install.ps1 | iex',
  antigravity: 'irm https://antigravity.google/cli/install.ps1 | iex',
};

/** What a person could run themselves, in Terminal, when every route failed. */
export const MANUAL = {
  claude: 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'curl -fsSL https://github.com/openai/codex/releases/latest/download/install.sh | sh',
  antigravity: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
};

/**
 * The routes this computer can take for a tool, in order: the maker's installer always, then (on a Mac) Homebrew and
 * npm, (on Windows) WinGet and npm, when they are there.
 */
export async function installRoutes(engine, env, exists = onPath, platform = process.platform) {
  const table = platform === 'win32' ? WINDOWS_ROUTES : ROUTES;
  const all = Object.hasOwn(table, engine) ? table[engine] : null;
  if (!all) return [];
  const out = [];
  for (const r of all) if (!r.needs || await exists(r.needs, env, platform)) out.push(r);
  return out;
}

/** The folders a tool may land in: the PATH, then where each route puts it (installers do not all touch the PATH). */
function searchDirs(env) {
  const dirs = String(env?.PATH ?? '').split(':').filter(Boolean);
  for (const d of [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']) if (!dirs.includes(d)) dirs.push(d);
  return dirs;
}

async function onPath(bin, env, platform = process.platform) {
  for (const dir of pathDirs(env ?? {}, platform)) {
    for (const name of exeNames(bin, env, platform)) {
      try { await access(path.join(dir, name), constants.X_OK); return true; } catch { /* next */ }
    }
  }
  return false;
}

/**
 * Git for Windows' bash.exe, or null. Claude Code runs without it (its commands then run in PowerShell), so its
 * absence never stops an install: it is said, so a person who wants Claude's Bash tool knows what to add.
 */
export function gitForWindows(env) { return gitBash(env); }

/** Does the tool now run? Its first copy in `searchDirs` answers `--version`. Never throws. */
export async function toolRuns(engine, env, platform = process.platform) {
  if (!isEngine(engine)) return false;
  if (platform === 'win32') {
    // The PATH (and the registry's, once env.mjs reads it again), then where each maker's installer puts it.
    const bin = ENGINES[engine].bin;
    const found = await findTool(bin, { env, extra: windowsInstallPlaces(bin, env), platform });
    if (!found) return false;
    return new Promise((resolve) => runTool(found.path, ['--version'], { env, timeout: 30_000 }, (err) => resolve(!err)));
  }
  for (const dir of searchDirs(env)) {
    const bin = path.join(dir, ENGINES[engine].bin);
    try { await access(bin, constants.X_OK); } catch { continue; }
    const ok = await new Promise((resolve) => runTool(bin, ['--version'], { env, timeout: 30_000 }, (err) => resolve(!err)));
    if (ok) return true;
  }
  return false;
}

/**
 * Installs one tool, trying its routes in order until one leaves a tool that runs.
 * @param {import('./core/engines.mjs').EngineId} engine
 * @param {{ env: Record<string,string>, log?: (m: string) => void, run?: typeof runShell, exists?: typeof onPath, runs?: typeof toolRuns }} deps
 */
export async function install(engine, { env, log = () => {}, run = runShell, exists = onPath, runs = toolRuns, platform = process.platform, git = gitForWindows }) {
  const routes = await installRoutes(engine, env, exists, platform);
  const manual = (platform === 'win32' ? WINDOWS_MANUAL : MANUAL)[engine];
  if (!routes.length) return { error: 'Couldn’t find a way to install it.' };
  let timedOut = false;
  for (const how of routes) {
    for (let attempt = 1; attempt <= (how.tries ?? 1); attempt++) {
      log(`install ${engine}: ${how.via}${attempt > 1 ? ` (try ${attempt})` : ''}`);
      const r = await run(how.cmd, env, { platform });
      const done = () => {
        log(`install ${engine}: done, with ${how.via}`);
        if (platform === 'win32' && engine === 'claude' && !git(env)) log('install claude: Git for Windows is not installed, so Claude Code runs commands in PowerShell. Git for Windows (git-scm.com) adds its Bash tool.');
        return { ok: true, via: how.via };
      };
      if (r.code === 0 && await runs(engine, env, platform)) return done();
      // Out of time: everything it started has been stopped. It may have got there anyway (the slow part was after
      // the tool was in place): a tool that runs is a tool installed, and nothing is tried again over it.
      if (r.timedOut && await runs(engine, env, platform)) { log(`install ${engine}: timed out, but the tool runs`); return done(); }
      timedOut ||= !!r.timedOut;
      log(`install ${engine}: ${how.via} ${r.code === 0 ? 'finished, but the tool does not run' : `failed (${r.timedOut ? 'timed out' : `exit ${r.code}`})`}\n${r.tail}`);
    }
  }
  log(`install ${engine}: every route failed. By hand: ${manual}`);
  return { error: timedOut ? 'It took too long. Check your connection and try again.' : 'Couldn’t install it. Check your connection and try again.', manual };
}

/**
 * Runs a command line in a non-interactive shell with `env`: bash on a Mac, Windows PowerShell on Windows (the
 * command handed over encoded, so no quoting can change it, and allowed to run a downloaded script in this one
 * process only). Never throws, and always answers within its limit plus a few seconds. On a Mac the shell leads a
 * process group of its own (detached), so a timeout ends everything it started, not the shell alone: the group is
 * asked to stop (SIGTERM) and, `graceMs` later, made to (SIGKILL). On Windows the installer's own children (msiexec,
 * npm's node) go with it through taskkill /T (processes.mjs killTree). Something that still holds the output open (a
 * helper that left the group) is not waited for past `drainMs`.
 * @param {{ limitMs?: number, graceMs?: number, drainMs?: number, platform?: NodeJS.Platform }} [o]
 */
export function runShell(cmd, env, { limitMs = LIMIT_MS, graceMs = 5000, drainMs = 2000, platform = process.platform } = {}) {
  return new Promise((resolve) => {
    let out = '', timedOut = false, done = false, exitCode = null;
    let child;
    try {
      if (platform === 'win32') {
        const ps = path.win32.join(envGet(env ?? {}, 'SystemRoot', 'win32') || process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(cmd, 'utf16le').toString('base64')],
          { env: { ...env, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      } else child = spawn('/bin/bash', ['-c', cmd], { env: { ...env, CI: '1', HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (err) { resolve({ code: -1, tail: String(err?.message ?? err), timedOut }); return; }
    const timers = [];
    const later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); timers.push(t); };
    // The process group on a Mac (or the shell alone, if it has none); the whole tree through taskkill on Windows.
    const group = (signal) => killTree(child, { signal, group: true, platform });
    const finish = (r) => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      child.stdout?.destroy(); child.stderr?.destroy();
      resolve(r);
    };
    const result = () => ({ code: exitCode ?? -1, tail: out.split('\n').slice(-12).join('\n'), timedOut });
    const keep = (b) => { out = (out + b.toString()).slice(-4000); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    later(() => {
      timedOut = true;
      group('SIGTERM');
      later(() => group('SIGKILL'), graceMs);
      later(() => finish(result()), graceMs + drainMs); // never longer than this, whatever holds on
    }, limitMs);
    child.on('error', (err) => finish({ code: -1, tail: String(err?.message ?? err), timedOut }));
    // The shell is gone: its output is read to the end, unless something it left behind keeps it open.
    child.on('exit', (code) => { exitCode = code; if (timedOut) group('SIGKILL'); later(() => finish(result()), drainMs); });
    child.on('close', (code) => { exitCode ??= code; finish(result()); });
  });
}
