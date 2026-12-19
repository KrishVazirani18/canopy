// A stand-in program (`claude`, `codex`, `brew`...) that a test writes as a few lines of shell, on every computer.
//
// On the Mac and Linux a stand-in is what it has always been: an executable #!/bin/sh script. Windows cannot run
// one: it starts programs by their .exe, and Canopy starts Claude Code there as one (claude.exe). So on Windows the
// stand-in is two files side by side:
//   <name>.sh    the same shell lines, unchanged
//   <name>.exe   a small program that runs <name>.sh with Git for Windows' sh, passing on its arguments, its
//                environment and its exit code
// The .exe is built once per Node version as a single executable application (node --build-sea), kept in the temp
// folder, and hard-linked (else copied) to wherever a test wants a stand-in. Canopy's code then starts a real .exe
// the way it starts the real tool, and the test's shell lines decide what it answers.
//
// Claude Code and Codex answer with the folder they were pointed at (CLAUDE_CONFIG_DIR, CODEX_HOME), and a stand-in
// echoes it into JSON and matches it against patterns like */good. A Windows path's backslashes would be escapes in
// JSON and would not match /, so on Windows the stand-in's lines see those two with forward slashes
// (C:/Users/.../good): the same folder to Windows and to Canopy, which compares folders by their resolved path. A
// test that writes one of them into its lines writes it the same way (shPath).
//
// Git for Windows is on every GitHub Windows runner and on most Windows machines that build Canopy. Without it no
// stand-in can be made, and the error says so.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WIN = process.platform === 'win32';

/** Git for Windows' sh, or null. */
function gitSh() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  for (const root of roots) {
    const sh = path.join(root, 'Git', 'bin', 'sh.exe');
    if (fs.existsSync(sh)) return sh;
  }
  try {
    const git = execFileSync('where', ['git'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).find(Boolean);
    const sh = git && path.join(path.dirname(path.dirname(git)), 'bin', 'sh.exe');
    if (sh && fs.existsSync(sh)) return sh;
  } catch { /* no git on PATH */ }
  return null;
}

let runner = null;
/** The one runner .exe for this Node version, built the first time a stand-in is asked for. */
function runnerExe() {
  if (runner) return runner;
  const sh = gitSh();
  if (!sh) throw new Error('A stand-in program needs Git for Windows (its sh.exe runs the stand-in\'s lines); it was not found.');
  const home = path.join(os.tmpdir(), `canopy-fake-bin-${process.version}`);
  const exe = path.join(home, 'runner.exe');
  if (fs.existsSync(exe)) return (runner = exe);
  // Built in a folder of its own and moved into place in one step: test files run side by side, and each may build.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-fake-bin-build-'));
  try {
    const main = path.join(work, 'runner.cjs');
    fs.writeFileSync(main, [
      "const { spawnSync } = require('node:child_process');",
      // A single executable gets its own path twice in argv: the arguments start at 2.
      "const script = process.execPath.replace(/\\.exe$/i, '.sh');",
      `const r = spawnSync(${JSON.stringify(sh)}, [script, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env, windowsHide: true });`,
      'process.exit(r.status ?? 1);',
      '',
    ].join('\n'));
    const config = path.join(work, 'sea.json');
    fs.writeFileSync(config, JSON.stringify({ main, output: path.join(work, 'runner.exe'), disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false }));
    execFileSync(process.execPath, ['--build-sea', config], { cwd: work, stdio: 'pipe', windowsHide: true });
    fs.mkdirSync(home, { recursive: true });
    try { fs.renameSync(path.join(work, 'runner.exe'), exe); } catch (err) { if (!fs.existsSync(exe)) throw err; }
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return (runner = exe);
}

/** A path as a stand-in's lines see CLAUDE_CONFIG_DIR and CODEX_HOME: with forward slashes on Windows. */
export const shPath = (p) => (WIN ? String(p).replaceAll('\\', '/') : p);
/** What a stand-in wrote down about such a folder, back as Windows writes it: with backslashes. */
export const fromShPath = (p) => (WIN ? String(p).replaceAll('/', '\\') : p);

/**
 * A stand-in program at `file` that runs `body` (shell lines). Returns the path to start it by: `file` itself on
 * the Mac, `file`.exe on Windows.
 */
export function fakeBin(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!WIN) {
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(file, 0o755);
    return file;
  }
  const exe = `${file}.exe`;
  const prologue = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].map((k) => `[ -n "$${k}" ] && ${k}=$(printf '%s' "$${k}" | tr '\\\\' /)`).join('\n');
  fs.writeFileSync(`${file}.sh`, `${prologue}\n${body}\n`);
  fs.rmSync(exe, { force: true });
  try { fs.linkSync(runnerExe(), exe); } catch { fs.copyFileSync(runnerExe(), exe); }
  return exe;
}
