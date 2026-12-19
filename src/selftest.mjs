// The app checking itself once it is packaged: the things that work from source and can quietly stop working inside
// an app bundle. The release script runs this on every build before anything is published (scripts/release.mjs):
//
//   CANOPY_SELFTEST=1 CANOPY_USER_DATA=/tmp/somewhere Canopy.app/Contents/MacOS/Canopy
//
// It only ever runs in an automated copy (CANOPY_USER_DATA: its own data folder, nothing sent anywhere). It prints one
// JSON object, writes the same to selftest.json in that folder, and the app exits 0 when every check passed, 1 when not.
//
//   packaged       this is not a run from source: no dev log, telemetry says "prod", no Reload or developer tools in
//                  the menus, the window cannot open developer tools, and the page's dev-only parts are off
//   window         the built page loaded and showed a usable screen (said so itself: not just the boot logo)
//   terminal       node-pty's native binary loads and runs a command (the terminal, sign-in, Run in the chat)
//   as Node        Canopy's own program runs as plain Node: Code Mode's sandbox, the helper Codex calls Canopy's tools
//                  through, and the daily summary's reader all depend on it (the runAsNode fuse)
//   plugins        Canopy's two plugins are real folders on disk, where Claude Code and Codex can read them
//   update helper  the updater's shell script is readable from inside the bundle, and an old copy of the app can be
//                  cleared away (which Node's own fs cannot do inside Electron). On Windows, too: every file of the
//                  folder that no signature or ASAR integrity covers is as build.json (inside app.asar) lists it
//   Antigravity    its chat, helper and adapter are in the build and read agy's updates, and the one way Canopy runs
//                  agy's own commands refuses anything but its short list (never `agy -p`). No agy is started
//
// On Windows the same checks run with Windows' own programs (cmd.exe in the terminal, PowerShell where a program
// that is not Canopy reads or makes a file), and the update helper checked is the PowerShell one:
//
//   set CANOPY_SELFTEST=1 & set CANOPY_USER_DATA=%TEMP%\somewhere & Canopy\Canopy.exe
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { accountService } from './build-config.mjs';
import { BUILD, BUILD_INFO, SWAP_HELPER, SWAP_HELPER_WIN, helperSource, machineArch, removeTree, unlistedChanges, windowsMachine, winPsEnv, winTool } from './core/app-update.mjs';
import { CODE_MISSING, codeSandbox, codeUnavailable, runScript } from './core/code-mode.mjs';
import { canopyPlugin, kitDir } from './core/plugin.mjs';
import { RELAY_MISSING } from './core/tool-relay.mjs';
import { POSTHOG_KEY } from './telemetry/config.mjs';
import { addDays, localDate, summarizeDays } from './telemetry/summary.mjs';
import { AgySession, agyHistory } from './core/agy-session.mjs';
import { AgyService, agyCli } from './core/agy-host.mjs';

const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (ms, p, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`${what} took more than ${ms / 1000}s`); })]);
/**
 * Why a program the checks ran did not do what was asked, in a line: what it printed to stderr, else its error, or
 * that it ran out of time (`limitMs`, the time it was given). On Windows a check that asks PowerShell says this too,
 * so a failure on a new kind of PC (an Arm PC, the first time) says what went wrong rather than only that something did.
 */
export function whyNot(err, stderr, limitMs = 20_000) {
  if (!err) return '';
  if (err.killed) return `it did not finish within ${Math.round(limitMs / 1000)} seconds`;
  return (String(stderr ?? '').replace(/\s+/g, ' ').trim() || String(err.message ?? err)).slice(0, 300);
}
const exec = (cmd, args, { timeout = 20_000, ...opts } = {}) => new Promise((resolve) => execFile(cmd, args, { timeout, windowsHide: true, ...opts }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr), why: whyNot(err, stderr, timeout) })));
/**
 * PowerShell, given the path in an environment variable ($env:CANOPY_PATH): a program that is not Canopy, and no quoting.
 * Given a minute: Windows PowerShell's first start on a PC can be slow (on GitHub's Arm PCs it took more than 20
 * seconds), and the updater gives it minutes too (app-update.mjs).
 */
const powershell = (script, file) => exec(winTool.powershell(), ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 60_000, env: winPsEnv(process.env, { CANOPY_PATH: file }) });

/**
 * @param {object} o  what only main knows: { app, Menu, win, isDev, telemetryEnv, logFile, engineClaude, update }
 * @returns {Promise<number>} the exit code
 */
export async function runSelfTest(o) {
  const windows = (o.platform ?? process.platform) === 'win32';
  const checks = [];
  const check = async (name, fn) => {
    try { const detail = await fn(); checks.push({ name, ok: true, ...(detail !== undefined && { detail }) }); }
    catch (err) { checks.push({ name, ok: false, detail: String(err?.message ?? err).slice(0, 400) }); }
  };
  const expect = (cond, what) => { if (!cond) throw new Error(what); };

  await check('not a run from source', () => { expect(o.isDev === false, 'IS_DEV is true'); expect(o.app.getAppPath().endsWith('app.asar'), `the app is at ${o.app.getAppPath()}`); });
  // An official release (scripts/release.mjs) must carry the project's sign-in and stats: without them the app quietly
  // behaves like a copy built from source, with no Google sign-in and nothing sent.
  if (process.env.CANOPY_SELFTEST_OFFICIAL === '1') {
    await check('the Canopy account (Google sign-in) is built in', () => { expect(!!accountService().url, 'no sign-in address in src/build-config.json'); return new URL(accountService().url).host; });
    await check('usage stats are built in', () => { expect(!!POSTHOG_KEY, 'no PostHog key in src/build-config.json'); return 'PostHog key present'; });
  }
  await check('telemetry says prod', () => { expect(o.telemetryEnv === 'prod', `env is ${o.telemetryEnv}`); return o.telemetryEnv; });
  await check('the log is canopy.log', () => { expect(path.basename(o.logFile) === 'canopy.log', path.basename(o.logFile)); return path.basename(o.logFile); });
  await check('no Reload or developer tools in the menus', () => {
    const items = [];
    const walk = (menu) => { for (const i of menu?.items ?? []) { items.push(`${i.role ?? ''} ${i.label ?? ''}`.trim()); walk(i.submenu); } };
    walk(o.Menu.getApplicationMenu());
    const dev = items.filter((s) => /reload|dev ?tools|inspect/i.test(s));
    expect(items.length > 10, 'the menu was not built');
    expect(dev.length === 0, `found: ${dev.join(', ')}`);
    return `${items.length} menu items`;
  });
  await check('developer tools do not open', async () => {
    o.win.webContents.openDevTools({ mode: 'detach' });
    await sleep(600);
    expect(!o.win.webContents.isDevToolsOpened(), 'developer tools opened');
  });
  await check('the window loaded, with its dev-only parts off', async () => {
    const page = await within(15_000, o.win.webContents.executeJavaScript('({ dev: window.canopy?.dev, drawn: document.getElementById("root")?.childElementCount ?? 0, boot: !!document.getElementById("boot"), mock: new URLSearchParams(location.search).has("mock") })'), 'the page');
    // The boot logo is the page's own, drawn before any of Canopy's code runs: only the window saying it shows a
    // usable screen (app:mounted, which also confirms an update) counts.
    expect(o.mounted === true, `the window never showed a usable screen${page.boot ? ' (only the boot logo)' : ''}`);
    expect(page.drawn > 0 && !page.boot, 'the page drew nothing');
    expect(page.dev === false, `window.canopy.dev is ${page.dev}`);
    return page;
  });
  await check('the terminal runs a command (node-pty)', async () => {
    const pty = require('node-pty');
    const out = await within(10_000, new Promise((resolve, reject) => {
      let text = '';
      const sys = path.dirname(winTool.tar()); // System32
      const p = windows
        ? pty.spawn(path.join(sys, 'cmd.exe'), ['/d', '/c', 'echo canopy-pty-ok'], { name: 'xterm-256color', cols: 80, rows: 24, cwd: os.tmpdir(), env: { SystemRoot: process.env.SystemRoot ?? '', PATH: sys } })
        : pty.spawn('/bin/sh', ['-c', 'echo canopy-pty-ok'], { name: 'xterm-256color', cols: 80, rows: 24, cwd: os.tmpdir(), env: { PATH: '/usr/bin:/bin' } });
      p.onData((d) => { text += d; });
      p.onExit(({ exitCode }) => (exitCode === 0 ? resolve(text) : reject(new Error(`exit ${exitCode}: ${text}`))));
    }), 'the pty');
    expect(out.includes('canopy-pty-ok'), `it printed ${JSON.stringify(out)}`);
    return `${process.arch}`;
  });
  await check('Canopy runs as plain Node (the runAsNode fuse)', async () => {
    const r = await exec(process.execPath, ['-e', 'process.stdout.write(process.versions.node)'], { env: { ELECTRON_RUN_AS_NODE: '1' } });
    expect(r.ok && r.stdout === process.versions.node, `it printed ${JSON.stringify(r.stdout || r.stderr).slice(0, 200)}`);
    return `node ${r.stdout}`;
  });
  await check('Code Mode runs a script in its sandbox', async () => {
    expect(CODE_MISSING === null, `missing: ${CODE_MISSING}`);
    const r = await within(30_000, runScript({ code: 'return 6 * 7', handle: async () => null, timeoutMs: 20_000 }), 'the script');
    // Where no sandbox keeps a script off the network (Windows on an older Node), Code Mode is off by design: what is
    // checked there is that the script is refused, never run.
    if (!codeSandbox()) {
      expect(r.ok === false && r.error === codeUnavailable(), `it was not refused: ${JSON.stringify(r).slice(0, 300)}`);
      return 'off here: the script was refused';
    }
    expect(r.ok && String(r.out).includes('42'), `it answered ${JSON.stringify(r).slice(0, 300)}`);
  });
  await check('the helper Codex calls Canopy\'s tools through is in the build', () => { expect(RELAY_MISSING === null, `missing: ${RELAY_MISSING}`); });
  await check('the daily summary reads in a process of its own', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'canopy-selftest-'));
    try {
      const day = addDays(localDate(Date.now()), -1);
      const days = await within(60_000, summarizeDays({ claudeDirs: [dir], codexHome: dir, canopyChatsDir: [], fromDate: day, toDate: day }), 'the scan');
      expect(days.length === 1, `it counted ${days.length} days`);
      expect(days.stats.child === true, 'it ran inside Canopy\'s own process: the separate one did not start');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  await check('the plugins are real folders on disk', async () => {
    const plugin = canopyPlugin(), kit = canopyPlugin(kitDir());
    expect(plugin?.skills.length > 0, 'resources/canopy-plugin was not found');
    expect(kit?.skills.length > 0, 'resources/canopy-kit was not found');
    // Asked of a program that is not Canopy: only a real folder answers.
    for (const p of [plugin, kit]) {
      const skill = path.join(p.skillsDir, p.skills[0], 'SKILL.md');
      const r = windows ? await powershell('Get-Content -LiteralPath $env:CANOPY_PATH -TotalCount 1 -ErrorAction Stop', skill) : await exec('/bin/ls', [skill]);
      expect(r.ok, `${p.dir} is not readable from outside Canopy${windows ? `: ${r.why}` : ''}`);
    }
    return [...plugin.skills, ...kit.skills].join(', ');
  });
  await check('the Claude Agent SDK is in the build', () => { expect(typeof o.engineClaude === 'string' && o.engineClaude, 'its package.json could not be read'); return `built against Claude Code ${o.engineClaude}`; });
  await check('an old copy of the app can be cleared away', async () => {
    // Inside Electron, Node's fs cannot remove a folder that holds an app.asar: the updater must not depend on it.
    const dir = mkdtempSync(path.join(os.tmpdir(), 'canopy-selftest-'));
    try {
      const inside = path.join(dir, 'previous', 'Canopy.app', 'Contents', 'Resources');
      mkdirSync(inside, { recursive: true });
      // Made by another program for the same reason: fs here will not even write a file of this name.
      const made = windows ? await powershell('New-Item -ItemType File -Path $env:CANOPY_PATH -ErrorAction Stop | Out-Null', path.join(inside, 'app.asar')) : await exec('/usr/bin/touch', [path.join(inside, 'app.asar')]);
      expect(made.ok, `the stand-in app could not be made${windows ? `: ${made.why}` : ''}`);
      expect(await removeTree(path.join(dir, 'previous'), dir, undefined, windows ? 'win32' : 'darwin'), 'it was not removed');
      expect(!existsSync(path.join(dir, 'previous')), 'it is still there');
    } finally { await removeTree(dir, os.tmpdir(), undefined, windows ? 'win32' : 'darwin'); rmSync(dir, { recursive: true, force: true }); }
  });
  await check('Antigravity\'s chat is in the build, and agy runs only what Canopy allows', async () => {
    expect(typeof AgySession === 'function' && typeof AgyService === 'function', 'the agy modules did not load');
    const events = agyHistory([
      { sessionId: 's', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hello' } } },
      { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } },
    ], 's');
    expect(events.some((e) => e.kind === 'user-text' && e.text === 'hello') && events.some((e) => e.kind === 'assistant-text'), `the adapter read ${JSON.stringify(events).slice(0, 200)}`);
    let ran = 0;
    for (const args of [['-p', 'hi'], ['--print', 'hi'], ['--yolo', 'hi']]) {
      const r = await agyCli('/bin/false', args, { execFn: () => { ran += 1; return null; } });
      expect(r.code === 'not-allowed', `agy ${args.join(' ')} was not refused: ${r.code}`);
    }
    expect(ran === 0, 'a refused command was run');
  });
  await check('the update helper is in the build', () => {
    if (windows) {
      expect(typeof SWAP_HELPER_WIN === 'string' && SWAP_HELPER_WIN.startsWith('# Canopy'), 'app-update-swap.ps1 could not be read');
      expect(helperSource().length < 30_000, `the helper is ${helperSource().length} characters, more than its environment variable holds`);
    } else expect(typeof SWAP_HELPER === 'string' && SWAP_HELPER.startsWith('#!/bin/sh'), 'app-update-swap.sh could not be read');
    return o.update;
  });
  // What the updater holds a new version's folder to (#verifyWindows), held to this one: if the build listed its files
  // wrong, no update to it could ever be installed.
  if (windows) {
    await check(`the app's folder is what ${BUILD_INFO} lists`, async () => {
      expect(Object.keys(BUILD.files ?? {}).length > 0, `${BUILD_INFO} is not in app.asar, or lists no files`);
      const changes = await unlistedChanges(path.dirname(process.execPath), BUILD.files);
      expect(changes.length === 0, changes.slice(0, 5).join('; '));
      return { files: Object.keys(BUILD.files).length, signed: BUILD.signed ?? 'unsigned' };
    });
    // Which zip an update fetches (machineArch): the PC's own kind must be readable, on x64 and on Arm PCs (the release
    // checks each build on a PC of its own kind, so both answers are read for real).
    await check('the updater can tell what kind of PC this is', async () => {
      const machine = await windowsMachine();
      expect(machine === 'x64' || machine === 'arm64', `the registry says ${machine ?? 'nothing'}`);
      return { machine, app: process.arch, updatesTo: machineArch(process.arch, machine) };
    });
  }

  const failed = checks.filter((c) => !c.ok);
  const report = { ok: failed.length === 0, version: o.app.getVersion(), arch: process.arch, electron: process.versions.electron, checks };
  const text = JSON.stringify(report, null, 2);
  try { writeFileSync(path.join(o.app.getPath('userData'), 'selftest.json'), text); } catch { /* it is printed all the same */ }
  process.stdout.write(`${text}\n`);
  return failed.length ? 1 : 0;
}
