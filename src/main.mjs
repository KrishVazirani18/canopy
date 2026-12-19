// Electron main process: window, IPC, and the session/terminal supervisors.
import { agyAsker, createSideQuestions } from './core/side-questions.mjs';
import { app, BrowserWindow, Menu, Notification, Tray, protocol, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, nativeTheme, net, powerMonitor, safeStorage, screen, shell, systemPreferences } from 'electron';
import { randomUUID } from 'node:crypto';
import { forkAgyChat, forkClaudeChat, forkCodexChat } from './chat-forks.mjs';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listSessions, getSessionInfo, getSessionMessages, renameSession, query } from '@anthropic-ai/claude-agent-sdk';
import { execFile, spawn } from 'node:child_process';
import { Session } from './core/session.mjs';
import { createShotStore, isShotRef } from './core/shots.mjs';
import { adaptHistory } from './core/adapter.mjs';
import { loadShellEnv, findClaude, claudeVersion, authStatus, listFiles, fullName } from './core/env.mjs';
import { directPath, ptyKill, runTool } from './core/processes.mjs';
import { registerFileOpening } from './file-apps.mjs';
import { chatFile, remoteFileUrl } from './core/remote-path.mjs';
import { desktopApps } from './desktop-apps.mjs';
import { machineWord } from './core/machine.mjs';
import { createPreview, PREVIEW_SCHEME } from './preview.mjs';
import { registerCustomize } from './customize.mjs';
import { registerAccounts } from './accounts-ipc.mjs';
import { configureCodexPrices } from './core/codex-prices.mjs';
import { registerUsage } from './usage-ipc.mjs';
import { AgyActivity, agyActivity } from './agy-activity.mjs';
import { LOGIN_VARS } from './core/accounts-claude.mjs';
import { chatAccount, isFolderLogin, isPastedKey } from './core/accounts-codex.mjs';
import { folderEnv } from './core/accounts-codex-home.mjs';
import { registerCodexFolders } from './codex-account-folders.mjs';
import { refuse } from './core/accounts.mjs';
import { chatAccountLine, moveUnusedChats, registerAccountActions, recheckModels, restartChatsOn } from './account-actions.mjs';
import { Secrets } from './secrets.mjs';
import { StateFile } from './state-file.mjs';
import { onboardingOnLoad } from './first-run-state.mjs';
import { CanopyAccount } from './canopy-account.mjs';
import { install as installTool } from './installers.mjs';
import { registerSignIn } from './signin-ipc.mjs';
import { registerRuns } from './run-ipc.mjs';
import { registerProjectTerminals } from './project-terminal-ipc.mjs';
import { registerCodexSignIn } from './accounts-codex-ipc.mjs';
import { agyEngine, checkAgy, registerAgy } from './agy-ipc.mjs';
import { accountsRoot, registerAccountFolders } from './account-folders.mjs';
import { ChatHost, engineOf } from './chats.mjs';
import { createKeptQueue } from './kept-queue.mjs';
import { engineFrom, isEngine, missingTool, toolName, toolPath } from './core/engines.mjs';
import { CodexSession } from './core/codex-session.mjs';
import { CodexService, CodexProcess, codexEnv, findCodex, codexVersion } from './core/codex-host.mjs';
import { CodexChats, engineFor } from './codex-chats.mjs';
import { CodexHeld, heldText } from './codex-held.mjs';
import { chatSources } from './core/read-chat.mjs';
import { peerEvent, wrapPeer } from './core/peer-text.mjs';
import { ToolRelay } from './core/tool-relay.mjs';
import { MemoryStore, projectOf } from './core/memory-store.mjs';
import { includePinnedClaude, resolveSidebarPins } from './sidebar-pins.mjs';
import { ChatImport, agyImportRows, claudeImportRows, codexImportRows, withImportedRows } from './chat-import.mjs';
import { CodexListed } from './codex-listed.mjs';
import { CODEX_MIN_VERSION, CODEX_TOO_OLD, CODEX_UPDATES_OFF, codexInstallBroken, codexTooOld, codexUpdatesOff, repairCodexInstall, restartIdleCodex, updateCodex } from './core/codex-upkeep.mjs';
import { redact, makeRedactor } from './core/redact.mjs';
import { Handoffs, MOVE_FAILED, readThreadCursor, sessionTitle } from './handoffs.mjs';
import { lastActive, lastPrompt, lastReply } from './last-active.mjs';
import { chatTotals } from './chat-totals.mjs';
import { chatCost } from './chat-cost.mjs';
import { rememberTools, startedWith, startsWithMemory } from './chat-tools.mjs';
import { dayActivity } from './day-activity.mjs';
import { chatPicks, rememberPicks, savedPicks } from './chat-picks.mjs';
import { codexActivity, lastCodexPicks } from './codex-activity.mjs';
import { usageHistoryReader } from './usage-history.mjs';
import { searchChats } from './chat-search.mjs';
import { agentSteps, rememberWorkflowRun, workflowAgents } from './workflows.mjs';
import { MenuBar } from './tray.mjs';
import { createLookCapture } from './look-capture.mjs';
import { Upkeep, probeModels, versionText } from './core/upkeep.mjs';
import { ChatTitler, renameChat } from './chat-titles.mjs';
import { titleCase } from './title-case.mjs';
import { CodexTitler, titleHelper } from './codex-titles.mjs';
import { CodexTurnModels } from './codex-turn-models.mjs';
import { AgySession, createLiveCap } from './core/agy-session.mjs';
import { AgyService } from './core/agy-host.mjs';
import { forkAgySession } from './core/agy-ask.mjs';
import { AgyChats } from './agy-chats.mjs';
import { AgyListed } from './agy-listed.mjs';
import { AgyTitler } from './agy-titles.mjs';
import { createComputerUse } from './computer-use.mjs';
import { CHROME_SETUP_URL, chromeExe } from './core/background-chrome.mjs';
import { createBackgroundChromeHost } from './core/background-chrome-host.mjs';
import { createTelemetry } from './telemetry/index.mjs';
import { osVersionOf } from './telemetry/config.mjs';
import { createEngineTracker } from './telemetry/engine.mjs';
import { createSummaryScheduler, summarizeDays } from './telemetry/summary.mjs';
import { AppUpdater, localFeed, updatesFolder } from './core/app-update.mjs';
import { RestartGate, pendingWork } from './restart-gate.mjs';
import { APP_ID, DEV_APP_ID, EXE_NAME, UNINSTALL_KEY, downloadUrl, feedUrl, notesUrl, windowsDownloadUrl } from './app-info.mjs';
import { cleanColors, controlColors, dotBitmap, dotLabel, lightsAt, notificationSettingsUrl, overlay, splitColors, windowFrame, windowsMenu } from './window-chrome.mjs';
import { agyUsageCost } from './account-spend.mjs';
import { agyBillingFor } from './core/agy-prices.mjs';

// The document preview's own address for framed pages (preview.mjs). Has to be named before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const chromeHost = createBackgroundChromeHost({ userData: () => app.getPath('userData'), log });

let win = null;
let homeWindow = null;
let homeWindowLoad = null;
let memoryRecents = []; // A bounded view of sidebar metadata for explicit references to prior work.
let homeRecents = []; // The sidebar already reads these. The Home window only needs the names and destinations.
let envInfo = null;       // { env, claudePath, version, auth, shellOk, codexPath, codexVersion, agyPath?, agyVersion?, agySignedIn? }
let current = null;       // the Session on screen (others keep running in the ChatHost)
let chats = null;         // ChatHost: every live chat, parallel
let currentCwd = null;
let term = null;          // node-pty process for the terminal view
let termEntry = null;     // { pty, session, sessionId, exited, closing } while the terminal view is open or shutting down
let termSeq = 0;
let menuBar = null;       // the menu bar icon (src/tray.mjs)
let upkeep = null;        // keeps Claude Code current and its models at their newest (src/core/upkeep.mjs)
let codexUpkeep = null;   // the same class a second time, keeping the user's Codex current (src/core/codex-upkeep.mjs)
// The network and sleep, as every upkeep sees them: a scheduled update check waits while the Mac is offline, and one the
// Mac slept through (it woke for a moment, started, and slept again) is tried again a minute after it wakes.
let macSleeps = 0;
const upkeepNet = { online: () => net.isOnline(), sleeps: () => macSleeps };

// Running from source? (app.isPackaged can't tell, because the dev bundle is renamed to Canopy.)
const IS_DEV = !app.getAppPath().includes('.asar') && existsSync(path.join(ROOT, 'vite.config.ts'));
// Usage stats from a copy run from source are kept apart in the charts; the released app's are "prod".
const TELEMETRY_ENV = IS_DEV ? 'dev' : 'prod';
// The packaged app checking itself (src/selftest.mjs), for the release script: only ever in an automated copy.
const SELFTEST = process.env.CANOPY_SELFTEST === '1' && !!process.env.CANOPY_USER_DATA;

// ---------- One instance ----------
app.setName('Canopy');
// Windows groups a program's windows, taskbar button and notifications by this id, and the Start menu entry the
// installer makes carries the same one (scripts/make-installer.mjs). Set before any window: a copy run from source is
// a separate app, as on the Mac.
if (process.platform === 'win32') app.setAppUserModelId(IS_DEV ? DEV_APP_ID : APP_ID);
// For automated checks: a throwaway copy that leaves the user's Canopy alone. CANOPY_USER_DATA gives it
// its own data folder (the lock below is per folder); CANOPY_NO_WATCH=1 keeps it from rebuilding dist-ui.
if (process.env.CANOPY_USER_DATA) {
  const dir = path.resolve(process.env.CANOPY_USER_DATA);
  mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}
// The released app takes no debugger: only a copy run from source, or one under test (CANOPY_USER_DATA), can be driven from outside.
if (!IS_DEV && !process.env.CANOPY_USER_DATA) for (const s of ['remote-debugging-port', 'remote-debugging-pipe']) app.commandLine.removeSwitch(s);
// A second copy would fight the first over state.json, dist-ui and the open session.
const PRIMARY = app.requestSingleInstanceLock();

// ---------- Log ----------
// One line per event, in the app's data folder: dev.log when running from source, canopy.log otherwise.
// Writes are queued so lines land in order, and a failed write is dropped: logging never raises.
const logFile = () => path.join(app.getPath('userData'), IS_DEV ? 'dev.log' : 'canopy.log');
const pad = (n, w = 2) => String(n).padStart(w, '0');
const localStamp = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
let logWrites = Promise.resolve();
function log(msg) {
  const line = `${localStamp()} ${msg}\n`;
  logWrites = logWrites.then(() => appendFile(logFile(), line)).catch(() => {});
}
// At startup: past 1 MB, keep only the newest quarter.
function trimLog() {
  logWrites = logWrites.then(async () => {
    const file = logFile();
    await mkdir(path.dirname(file), { recursive: true });
    if ((await stat(file)).size <= 1024 * 1024) return;
    const tail = (await readFile(file, 'utf8')).slice(-256 * 1024);
    await writeFile(file, tail.slice(tail.indexOf('\n') + 1));
  }).catch(() => {});
}

// ---------- Telemetry (src/telemetry) ----------
// Usage stats, never content: what may be sent is listed in src/telemetry/schema.mjs, and nothing else leaves.
// Made here, before anything can fail, so the first error is already counted. It reads its files in the background
// (telemetry.init(), once this copy knows it is the one running); the window never waits for it, and nothing it does
// can throw into Canopy. In an automated run (CANOPY_USER_DATA) it records what it would send and sends nothing.
const telemetry = createTelemetry({
  dir: path.join(app.getPath('userData'), 'telemetry'),
  appVersion: app.getVersion(),
  osVersion: osVersionOf(process.getSystemVersion?.()),
  env: TELEMETRY_ENV,
  defaultName: fullName,
  log: (m) => log(`telemetry: ${m}`),
  // Active minutes: Canopy's window in front, and the Mac touched in the last two minutes.
  isFocused: () => !!win && !win.isDestroyed() && win.isFocused(),
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  // Folders an error's text may name. They are taken out by name: a folder with spaces in it has no shape to find.
  localPaths: () => [app.getPath('home'), currentCwd, ...(loadState().projects ?? [])],
});

// ---------- Errors ----------
function send(channel, ...args) {
  try {
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
    if (homeWindow && !homeWindow.isDestroyed() && (channel === 'home:status' || channel === 'usage:changed')) {
      homeWindow.webContents.send(channel, ...args);
    }
  } catch {}
}

// Error toasts carry one plain line, and the same line at most once every 10 s (a failing timer would stack them).
const toasted = new Map(); // message -> when it was last shown
function notify(msg) {
  const now = Date.now();
  for (const [m, at] of toasted) if (now - at > 10_000) toasted.delete(m);
  if (toasted.has(msg)) return;
  toasted.set(msg, now);
  send('app:error', msg);
}

// Never let the main process die. Report instead: the first line to the UI, the full stack to the log.
function reportError(where, err) {
  console.error(`[canopy] ${where}`, err);
  log(`${where}: ${err?.stack ?? err}`);
  telemetry.error('main', err);
  notify(String(err?.message ?? err).split('\n')[0].slice(0, 300) || 'Something went wrong.');
}
process.on('uncaughtException', (err) => reportError('uncaught', err));
process.on('unhandledRejection', (err) => reportError('unhandled', err));

// ---------- Saved state (state.json) ----------
// Read once and kept in memory, written one at a time through a temp file (src/state-file.mjs). A file that is
// there but cannot be read is never written over: Canopy runs on defaults and the window offers Try Again.
const STATE_SAVE_MS = 150;
const statePath = () => path.join(app.getPath('userData'), 'state.json');
let spendFlush = null;
let storageProblem = null;
const stateFile = new StateFile({
  file: statePath, saveMs: STATE_SAVE_MS, log, onLoad: onboardingOnLoad,
  onProblem: (p) => { storageProblem = p; send('storage:problem', storageView()); },
});
const loadState = () => stateFile.load();
// `reportFailure`: resolves once on disk, rejects when it is not. Otherwise a failure is reported to the window by
// the state file itself and tried again, and the promise says whether the save landed (never rejects).
const saveState = (patch, { reportFailure = false } = {}) => stateFile.save(patch, { wait: reportFailure });
// What the window shows about it: null when all is well.
function storageView() {
  const p = storageProblem;
  if (!p) return null;
  if (p.kind === 'unsaved') return { kind: p.kind, message: `Canopy couldn’t save your settings (${p.reason}). It will keep trying.` };
  return {
    kind: p.kind, canStartFresh: p.kind === 'damaged' && !!p.backup,
    message: p.kind === 'damaged'
      ? `They aren’t in a form Canopy understands. It is using defaults for now and won’t save over them.${p.backup ? ` A copy is kept as ${path.basename(p.backup)}.` : ''}`
      : `It is using defaults for now and won’t save over them until it can read them (${p.reason}).`,
  };
}
handle('storage:get', () => storageView());
// Try Again: read the file again. When it reads, Canopy restarts on it, so everything starts from what was saved.
handle('storage:retry', () => {
  const r = stateFile.retry();
  if (r.ok) { app.relaunch(); quitNow(); }
  return { ok: r.ok, problem: storageView() };
});
// Start Fresh: a file that cannot be understood is set aside (its copy stays), and this run's settings are saved.
handle('storage:fresh', async () => ({ ...(await stateFile.startFresh()), problem: storageView() }));
// Queued writes (state.json, the log) reach the disk before we leave. Never waits more than 1.5 s.
const flushWrites = () => {
  spendFlush?.();
  return Promise.race([Promise.all([stateFile.settled(), logWrites, agyActivityLedger.flush()]), new Promise((r) => setTimeout(r, 1500))]);
};

// Finder sheets: count the open ones, so a dev reload waits until they close (it would orphan the sheet).
let dialogOpen = 0;
async function pickDialog(opts) {
  dialogOpen++;
  try { return await dialog.showOpenDialog(win, opts); }
  finally { dialogOpen--; }
}

// Only Canopy's own page may call in: never a sub-frame, or anything else that ends up inside the window.
function fromApp(e) {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return false;
  const frame = e.senderFrame; // null once that page is gone
  return !!frame && frame.parent === null;
}

// Wrap every IPC handler so a bug returns an error object instead of throwing into the UI.
function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    if (!fromApp(e)) return { error: 'Not allowed.' };
    try { return await fn(...args); }
    catch (err) {
      console.error(`[canopy] ${channel}`, err);
      log(`${channel}: ${err?.stack ?? err}`);
      return { error: String(err?.message ?? err) };
    }
  });
}

async function checkEnvironment(fresh) {
  // fresh ("Check again"): run the login shell again too, in case PATH changed since launch.
  const { env, shellOk } = await loadShellEnv(fresh ? { force: true } : undefined);
  // The user's own Codex, if they have one (the shell environment has CANOPY_* scrubbed out: the override goes back in).
  // Looked for alongside the Claude Code checks, so it adds nothing to the wait.
  const codexFound = findCodex({ ...env, CANOPY_CODEX_PATH: process.env.CANOPY_CODEX_PATH }).catch(() => null);
  // Antigravity, when it is on this Mac: its version and `agy login --status` (a fifth of a second), alongside the rest.
  const agyFound = checkAgy(env);
  const claudePath = await findClaude(env);
  const [version, auth] = claudePath
    ? await Promise.all([claudeVersion(claudePath, env), authStatus(claudePath, env)])
    : [null, { loggedIn: false }];
  const codexPath = await codexFound;
  envInfo = { env, claudePath, version, auth, shellOk, codexPath, codexVersion: envInfo?.codexPath === codexPath ? envInfo?.codexVersion ?? null : null, ...(await agyFound) };
  noteCodex(codexPath, env);
  noteSetup();
  codexHeld.start(); // behind everything else: nothing waits for it
  accounts.refresh({ auth: { claude: auth, antigravity: agy.authHint() } }); // Accounts hears what this check found, so neither tool is asked twice
  return envInfo;
}
// Which Codex this is, for the log and for Codex upkeep. Asked in the background: nothing waits for it.
let codexNoted = null;
let codexVersionAsked = Promise.resolve(); // the question in flight (it never rejects), for telemetry's app_opened
function noteCodex(codexPath, env) {
  if (!codexPath) { if (codexNoted !== '') { codexNoted = ''; log('codex: not found'); } return; }
  codexVersionAsked = codexVersion(codexPath, env).then((v) => {
    if (envInfo?.codexPath === codexPath) envInfo = { ...envInfo, codexVersion: v };
    const line = `${codexPath} ${v ?? '(version unknown)'}`;
    if (codexNoted !== line) { codexNoted = line; log(`codex: ${line}`); }
  }).catch(() => {});
}
// Telemetry: getting started, step by step. Each step is reported the first time this install reaches it (telemetry
// remembers which were), so this is called wherever one may have just been reached.
function noteSetup() {
  if (envInfo?.claudePath) telemetry.milestone('claude_found');
  if (envInfo?.auth?.loggedIn === true) telemetry.milestone('claude_signed_in');
  if (envInfo?.codexPath) telemetry.milestone('codex_found');
  if (codexChats.signedIn === true) telemetry.milestone('codex_signed_in');
  if (envInfo?.agyPath) telemetry.milestone('agy_found');
  if (agySignedIn() === true) telemetry.milestone('agy_signed_in');
}
// Telemetry: app_opened says what this Mac has. It waits for the first environment check, for telemetry's own files
// and (a few seconds at most) for Codex to say its version; the window waits for none of them.
async function trackAppOpened() {
  await telemetry.init();
  await codexVersionAsked;
  const { claudePath, version, auth, codexPath, codexVersion: codexIs, agyPath, agyVersion } = envInfo ?? {};
  telemetry.track('app_opened', {
    os_version: osVersionOf(process.getSystemVersion?.()), arch: ['arm64', 'x64'].includes(process.arch) ? process.arch : 'other',
    cc_version: versionText(version), codex_version: codexIs, agy_version: agyVersion ?? null,
    claude_found: !!claudePath, codex_found: !!codexPath, agy_found: !!agyPath,
    // Signed in or not is only said when it is known: "could not tell" must not read as "signed out".
    ...(typeof auth?.loggedIn === 'boolean' && { claude_signed_in: auth.loggedIn }),
    ...(typeof codexChats.signedIn === 'boolean' && { codex_signed_in: codexChats.signedIn }),
    ...(typeof agySignedIn() === 'boolean' && { agy_signed_in: agySignedIn() }),
    first_run: telemetry.status().firstRun,
  });
}
// One check at a time. The window opens while the first one runs, and whoever asks meanwhile shares it.
let envCheck = null;
const ensureEnv = (fresh) => (envCheck ??= checkEnvironment(fresh).finally(() => { envCheck = null; }));

function publicEnv() {
  const { claudePath, version, auth, shellOk, codexPath, codexVersion } = envInfo ?? {};
  return { claudePath, version, auth, shellOk, codexPath: codexPath ?? null, codexVersion: codexVersion ?? null, ...agy.publicEnv(), agySignedIn: agySignedIn() };
}

// Mirror the user's saved terminal preferences that SDK sessions don't pick up on their own.
async function userPrefs() {
  try {
    const dir = envInfo?.env?.CLAUDE_CONFIG_DIR || path.join(app.getPath('home'), '.claude');
    const s = JSON.parse(await readFile(path.join(dir, 'settings.json'), 'utf8'));
    return {
      fast: s.fastMode === true && s.fastModePerSessionOptIn !== true,
      // The terminal lets you use bypass mode once you've opted in; mirror that.
      allowBypass: s.skipDangerousModePermissionPrompt === true || s.permissions?.defaultMode === 'bypassPermissions',
      defaultMode: s.permissions?.defaultMode ?? 'default',
    };
  } catch { return {}; }
}

function savePicks(engine, id, settings) {
  const chatSettings = rememberPicks(loadState().chatSettings, engine, id, settings);
  if (chatSettings) saveState({ chatSettings });
}

// Older Canopy versions recorded no effort preference. Recover it before the first resume starts Codex.
async function recoverPicks(engine, id) {
  if (!id || engine !== 'codex' || forkInfo(id) || savedPicks(loadState().chatSettings, engine, id) || chats?.manager.find({ sessionId: id })) return;
  const picks = await lastCodexPicks(codexHistoryHome(), id).catch(() => null);
  if (picks && !savedPicks(loadState().chatSettings, engine, id)) savePicks(engine, id, picks);
}

// Parallel chats: every chat stays live in the ChatHost; opening one switches what's on screen and never stops
// another (src/chats.mjs). Statuses, notifications and the Dock badge come from there too.
let hostPrefs = {};
function chatHost() {
  if (chats) return chats;
  chats = new ChatHost({
    create: (o) => {
      const fork = forkInfo(o.resume);
      const picks = fork?.settings ?? savedPicks(loadState().chatSettings, o.engine ?? 'claude', o.resume);
      const draftId = fork?.draftId === o.resume ? o.resume : null;
      if (draftId) o = { ...o, resume: null };
      // An Antigravity chat (src/core/agy-session.mjs): the same surface again, the user's own `agy` underneath, spoken
      // to over ACP. Built as a Codex chat is, with these differences: the account is the one the chat began on (a new
      // chat takes the one in use now), and nothing else holds an agy chat open, so there is no `heldElsewhere`. A fork
      // that carries a digest (chat-forks.mjs) sends it with its first message, as a chat moved here does.
      if (o.engine === 'antigravity') {
        const agyChat = new AgySession({
          cwd: fork?.runCwd ?? agyChats.folderOf(o.resume) ?? o.cwd, resume: o.resume,
          agyPath: () => envInfo?.agyPath ?? null, env: () => envInfo?.env,
          ...handoffs.sessionOpts(o), // { handoff } for a chat moved here from another maker, else {}
          ...(draftId && typeof fork.handoff === 'string' && fork.handoff && { handoff: { text: fork.handoff } }),
          account: fork ? fork.account ?? null : o.resume ? agyChats.accountOf(o.resume) : accounts.pin('antigravity'),
          // Started as its account is launched (src/agy-ipc.mjs: agy's own sign-in, or a pasted key in this process's
          // environment), and its plan's limits read through the one reader.
          launch: (base, account) => agy.launch(base, account), usage: (account) => agy.usageFor(account),
          accountNotice: (reported, id) => chatLine('antigravity', id, reported),
          ...picks, permissionMode: fork?.settings.permissionMode ?? o.startMode, allowBypass: !!hostPrefs.allowBypass, appVersion: app.getVersion(),
          extended: ['tasks', 'elicitation'],
          tools: toolRelay, look: lookCapture(), shots, otherChats, chrome: chromeHost.configuration(),
          widgetReport: (callId) => widgetReports.wait(callId),
          memory: startsWithMemory(loadState().chatTools, o.resume, memoryOn()) ? memory : null, memoryBridge: bridgeOn(),
          liveCap: agyLiveCap,
          log: (level, msg, data) => { if (level !== 'debug') log(`agy ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`); },
          onDrift: (label, keys) => { log(`agy drift: ${label} ${JSON.stringify(keys ?? [])}`); agy.upkeep?.recordDrift(label, keys); },
          onRateLimits: (limits) => usage.limit('antigravity', agyChat.accountId, limits),
        });
        if (draftId) agyChat.title = fork.title;
        agyChat.forkDraftId = draftId;
        return agyChat;
      }
      // A Codex chat (src/core/codex-session.mjs): the same surface, the user's own `codex` underneath. `hostPrefs.fast`
      // is not applied: it mirrors the user's Claude Code config, and unset Fast in a Codex chat means their Codex config.
      if (o.engine === 'codex') {
        // The account the chat is on. A new chat takes the one in use now; a saved one goes back to the kind it
        // began on (Codex's own login, or a pasted key), because Codex opens a chat nowhere else. Its process is
        // started as that account is launched, at every start (`launchFor`): with nothing chosen, exactly as Codex
        // finds itself, and for a pasted key with the key in that process's own environment. A start that cannot
        // use the account fails instead of running on another login.
        const codex = new CodexSession({
          // A chat from the Codex app with no project is listed under Chats and still runs in its own folder.
          cwd: fork?.runCwd ?? codexChats.folderOf(o.resume) ?? o.cwd, resume: o.resume, codexPath: () => envInfo?.codexPath ?? null, env: () => envInfo?.env,
          ...handoffs.sessionOpts(o), // { handoff } for a chat moved here from the other maker, else {}
          account: fork ? fork.account : chatAccount({
            saved: !!o.resume, began: o.resume ? codexChats.accountOf(o.resume) : null, inUse: accounts.pin('codex'), isKey: (id) => !!codexKey(id),
            // The login it recorded when it began decides (src/codex-chats.mjs); a chat from before that was kept
            // and begun on a second login stays on it (and says its account is gone once that login is removed).
            login: o.resume ? codexChats.loginOf(o.resume)?.login ?? null : null,
            beganOn: o.resume && isFolderLogin(accounts.get('codex', codexChats.accountOf(o.resume))) ? 'login' : null,
          }),
          launch: (base) => {
            // Never started on a guess: a chat whose login is in doubt, or was chosen after this chat was made.
            const why = o.resume && !fork ? codexLoginDoubt(o.resume, codex.accountId) : null;
            if (why) throw refuse('account-unknown', why);
            return accounts.launchFor('codex', { account: codex.accountId, base });
          },
          accountNotice: (reported, id) => chatLine('codex', id, reported),
          // A chat another app has open is not started here (src/codex-held.mjs). When Codex itself refuses one
          // nobody was seen to hold, every process is looked at, so the window can say which app it is.
          heldElsewhere: (id, refused) => {
            const by = codexHeld.by(id);
            if (refused) codexHeld.refresh({ wide: !by });
            return by ? heldText(by.app) : refused ? heldText(null) : null;
          },
          ...picks, permissionMode: fork?.settings.permissionMode ?? o.startMode, allowBypass: !!hostPrefs.allowBypass, appVersion: app.getVersion(),
          // Canopy Kit (src/core/plugin.mjs): on unless turned off in Settings > General; read as the chat is made.
          canopyKit: kitOn(),
          // 'tasks': the chat's agents, listed for the agents drawer as a Claude chat's are.
          // 'elicitation': a question an MCP server asks mid-turn (a form, a sign-in link) is a card, not an automatic no.
          extended: ['tasks', 'elicitation'],
          // Canopy's own tools, the ones a Claude chat has below, reached through the relay (src/core/codex-tools.mjs).
          tools: toolRelay, look: lookCapture(), shots, otherChats, chrome: chromeHost.configuration(),
          // How a widget's script ran, from the window, by the call's id: the same meeting place a Claude chat's uses.
          widgetReport: (callId) => widgetReports.wait(callId),
          // Canopy Memory (src/core/memory-store.mjs): the notes both makers' chats share, unless turned off in
          // Settings. A chat that is reopened has it or not as it started, whatever the switch says now.
          memory: startsWithMemory(loadState().chatTools, o.resume, memoryOn()) ? memory : null, memoryBridge: bridgeOn(),
          log: (level, msg, data) => { if (level !== 'debug') log(`codex ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`); },
          onDrift: (label, keys) => { log(`codex drift: ${label} ${JSON.stringify(keys ?? [])}`); codexUpkeep?.recordDrift(label, keys); },
          onRateLimits: (limits) => usage.limit('codex', codex.accountId, limits),
          onAccountUpdated: (info) => codexSignIn.accountUpdated(info),
        });
        if (draftId) codex.title = fork.title;
        codex.forkDraftId = draftId;
        return codex;
      }
      // A new chat takes the account in use now and keeps it: its environment is built again at each start, for
      // that same account, and a start that cannot use it fails instead of running on another login. The chat
      // itself says which account that is (`s.accountId`): until it has a conversation, a switch moves it too.
      // 'tasks': the live model of helpers and background commands (with progress summaries) for the helpers drawer.
      // 'task-stop': the drawer stops tasks one by one, so Claude Code's Stop may spare them (otherwise it kills them all).
      // 'elicitation': a question an MCP server asks mid-turn (a form, a sign-in link) is a card, as in an OpenAI chat.
      const pinned = startedWith(loadState().chatTools, o.resume);
      const s = new Session({
        ...o, ...picks, claudePath: envInfo.claudePath, findClaudePath: () => envInfo?.claudePath ?? null, env: () => accounts.envFor('claude', { account: s.accountId }), account: fork ? fork.account : accounts.pin('claude'), appVersion: app.getVersion(),
        allowBypass: !!hostPrefs.allowBypass, extended: ['tasks', 'task-stop', 'elicitation'],
        // Canopy Kit (src/core/plugin.mjs): on unless turned off in Settings > General; read as the chat is made.
        canopyKit: kitOn(),
        // A chat that is reopened gets the tools it started with, whatever the Code Mode switch says now.
        startedWith: pinned,
        // A chat moved here from the other maker: the old chat's digest, its name, and the folder its transcript is in.
        ...handoffs.sessionOpts(o),
        // Opening a folder as a project is trusting it: its chats load its project settings, hooks and MCP servers.
        trustedFolders: () => loadState().projects ?? [],
        // A chat on a sign-in Canopy keeps in a folder of its own: a folder you trusted in your own Claude Code counts there too.
        trustEnv: () => envInfo?.env ?? null,
        onDrift: (label, keys) => upkeep?.recordDrift(label, keys),
        onAccount: (reported, id) => accounts.reported('claude', id, reported),
        onRateLimit: (limit, id) => usage.limit('claude', id, limit),
        accountNotice: (reported, id) => chatLine('claude', id, reported),
        freeBackground: (sessionId) => freeBackground(sessionId, s.accountId),
        widgetReport: (toolUseId) => widgetReports.wait(toolUseId),
        look: lookCapture(),
        chrome: chromeHost.configuration(),
        shots,
        otherChats,
        // Canopy Memory (src/core/memory-store.mjs): the notes both makers' chats share, unless turned off in
        // Settings. A chat that is reopened has it or not as it started, whatever the switch says now.
        memory: (pinned?.memory ?? memoryOn()) ? memory : null, memoryBridge: bridgeOn(),
      });
      if (draftId) s.title = fork.title;
      s.forkDraftId = draftId;
      if (hostPrefs.fast && typeof picks?.fast !== 'boolean') s.settings.fast = true;
      return s;
    },
    send: (channel, payload) => send(channel, payload),
    notify: ({ title, body, onClick }) => {
      try {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body });
        n.on('failed', (_e, err) => log(`notify failed: ${err}`)); // e.g. macOS hasn't allowed Canopy's notifications
        n.on('click', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } onClick(); });
        n.show();
      } catch (err) { log(`notify: ${err?.message ?? err}`); }
    },
    badge: (n) => { if (!badgeFromWindow) setDockBadge(n); }, // until the window counts it (app:badge), which matches its sidebar
    isFocused: () => !!win && !win.isDestroyed() && win.isFocused(),
    isOnScreen: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
    onEvent: (ev, entry) => {
      engineEvents.onEvent(ev, entry); // telemetry, first: it sees every event of every engine, and can't throw
      const codex = entry.engine === 'codex';
      const agy = entry.engine === 'antigravity';
      const session = chats.manager.get(ev.sid);
      const draftId = session?.forkDraftId;
      if (ev.sessionId && ev.sessionId === session?.sessionId && draftId && forkInfo(draftId)) {
        // The digest a draft carried has gone out with its first message: it is not kept.
        const { handoff: _sent, ...record } = forkInfo(draftId);
        const all = { ...loadState().chatForks, [ev.sessionId]: record };
        if (codex) codexChats.rememberFork(ev.sessionId, all[ev.sessionId]);
        if (agy) agyChats.rememberFork(ev.sessionId, all[ev.sessionId]);
        delete all[draftId];
        const imports = { ...importedChats() };
        const draft = imports[draftId];
        if (draft) {
          delete imports[draftId];
          imports[ev.sessionId] = { ...draft, id: ev.sessionId };
        }
        saveState({ chatForks: all, ...(draft && { importedChats: imports }) });
        send('sessions:changed');
      }
      const fork = forkInfo(entry.sessionId);
      if (!fork && (ev.kind === 'init' || ev.kind === 'turn-end' || ev.kind === 'setting' || ev.kind === 'setting-failed')) {
        savePicks(entry.engine ?? 'claude', ev.sessionId ?? entry.sessionId, session?.settings);
      }
      if (fork && ev.kind === 'setting' && !ev.error && ['permissionMode', 'model', 'effort', 'fast', 'codeMode', 'ultracode'].includes(ev.key) && fork.settings[ev.key] !== ev.value) {
        saveState({ chatForks: { ...loadState().chatForks, [entry.sessionId]: { ...fork, settings: { ...fork.settings, [ev.key]: ev.value } } } });
      }
      if (ev.kind === 'tool-result' && ev.workflowRunId) rememberWorkflowRun(entry.sessionId, ev.taskId, ev.workflowRunId);
      usage.chatEvent(ev, entry, chats.manager.get(ev.sid)); // which account a chat runs on, and when its numbers moved
      if (ev.kind === 'init' && ev.sessionId && ev.sid === chats.activeSid) saveState({ lastFolder: entry.cwd, lastSession: ev.sessionId });
      // A Codex chat is listed and named from Canopy's own record of it; Claude Code's files know nothing about it.
      if (ev.kind === 'message-start') updateImportedChat(entry.sessionId, { updated: entry.lastSentAt ?? Date.now() });
      if (codex) codexChats.onEvent(ev, entry, chats.manager.get(ev.sid));
      // An Antigravity chat likewise (src/agy-chats.mjs). agy may name the chat itself: the menu bar and notifications
      // take that name too. A chat agy said it is signed out in: the model picker asks agy again.
      if (agy) {
        const named = agyChats.onEvent(ev, entry, session);
        if (named?.title && entry.sessionId) chats.setTitle(entry.sessionId, named.title);
        if (ev.kind === 'error' && ev.code === 'signed-out') agy.modelsChanged(); // the helper's cached list may still say signed in
      }
      // A chat OpenAI refused, or a reply after one: Accounts asks Codex who is signed in, or, for a chat on a pasted
      // key, asks OpenAI about that key.
      if (codex) codexSignIn.chatEvent(ev, codexKey(chats.manager.get(ev.sid)?.accountId));
      else if (!agy && ev.kind === 'meta') rememberClaudeModels(ev.models);
      // Once a chat has begun, what it started with (Code Mode in a Claude chat, Canopy Memory in either maker's) is
      // remembered for when it is reopened (chat-tools.mjs).
      if (ev.kind === 'init' || ev.kind === 'turn-end') {
        const chatTools = rememberTools(loadState().chatTools, entry.sessionId, chats.manager.get(ev.sid)?.startedWith);
        if (chatTools) saveState({ chatTools });
      }
      handoffs.onEvent(ev, entry); // a moved chat got its id: it is linked to the chat it continues, and takes its name
      const claude = !codex && !agy;
      if (claude && (ev.kind === 'turn-end' || (ev.kind === 'init' && !entry.title)) && entry.sessionId) nameChat(entry.sessionId, entry.cwd);
      if (claude && ev.kind === 'turn-end' && entry.sessionId) titler.afterTurn(chats.manager.get(ev.sid), entry.sessionId, entry.cwd);
      if (codex && ev.kind === 'turn-end' && entry.sessionId) codexTitler.afterTurn(entry.sessionId);
      // Codex keeps no model per turn, so each one is noted as it ends: a reopened chat's footers name theirs again.
      if (codex && ev.kind === 'turn-end' && entry.sessionId) turnModels.note(entry.sessionId, ev.turnId, ev.model);
      // Nor does agy, nor when each message was sent (a moved chat's thread is put together by those times): both are
      // noted as a turn ends. Then the chat is named, by agy itself or by Canopy after it (src/agy-titles.mjs).
      if (agy && ev.kind === 'turn-end' && entry.sessionId) {
        agyService.changed(entry.sessionId); // the helper's copy of this chat, if it read one, is old now
        agyChats.noteTurn(entry.sessionId, ev, session).catch(() => {});
        agyTitler.afterTurn(entry.sessionId, session).catch(() => {});
      }
      if (claude && (ev.kind === 'init' || ev.kind === 'turn-end' || ev.kind === 'title')) invalidateFolderSessions(entry.cwd);
      if (ev.kind === 'title') send('sessions:changed'); // Claude Code (re)named the chat: the sidebar and title bar re-read it now
      // A chat's first message was edited: its conversation started over under a new id, and the old one is not shown again.
      if (ev.kind === 'meta' && ev.supersedes) {
        invalidateFolderSessions(entry.cwd);
        inheritImport(ev.supersedes, ev.sessionId, entry.engine);
        supersede(ev.supersedes);
        send('sessions:changed');
      }
      // An Antigravity chat agy no longer had carries on under a new id too (src/core/agy-session.mjs): an imported
      // chat stays imported. The old id is not hidden: agy-chats.mjs has it as gone, and brings it back if agy lists it.
      if (agy && ev.kind === 'meta' && ev.previousSessionId && ev.sessionId && !ev.supersedes) inheritImport(ev.previousSessionId, ev.sessionId, entry.engine);
      notePending(); // a restart waiting for chats to be done looks again: turn ends, helpers, answers, the queue going out
      // Claude Code is too old to start a chat: Canopy updates it rather than telling you to.
      if ((ev.kind === 'error' || ev.kind === 'notice') && ev.code === 'version') upkeep?.repair();
      // Codex could not start a helper it ships with (one deleted from its install): its install is put back now.
      if (codex && ev.kind === 'tool-result' && codexInstallBroken(ev.content)) { startCodexUpkeep(); codexUpkeep?.repair().catch(() => {}); }
      signIn.chatEvent(ev, entry); // a turn that could not sign in: Claude Code is asked before anything says "signed out"
    },
    onStatus: (list) => { menuBar?.update(list); if (quitPending) setTimeout(maybeQuit, 300); notePending(); },
    // Telemetry: something of the host's own was used (a notification clicked).
    onUsed: (name) => telemetry.track('feature_used', { name }),
    onQueuedSent: (sid, item) => engineEvents.onSend({ sid, text: item?.text, images: item?.images, queued: true }), // counted once, as it goes out
    // Queued messages outlive a quit or a closed chat until they have surely gone out (src/kept-queue.mjs).
    kept: createKeptQueue(path.join(app.getPath('userData'), 'queued'), { log }),
    maxIdle: 8,
  });
  chats.manager.on('closed', ({ sid }) => engineEvents.onClose(sid));
  chats.manager.on('closed', ({ sid }) => handoffs.forget(sid)); // a moved chat let go before its first message
  return chats;
}
// Telemetry: what chats do, never what is said in them (src/telemetry/engine.mjs). The tracker follows every chat's
// events (the first line of onEvent above) and is told what only the handlers below know: a chat was opened, a
// message was sent or queued, a prompt was answered. From those it sends chat_started, message_sent, reply_finished,
// permission_answered, the first chat, message and reply, and a chat that broke. It also decides which conversations
// are Canopy's, for the daily summary to tell from the terminal's (the rule is in engine.mjs; telemetry keeps the list).
const engineEvents = createEngineTracker({
  track: telemetry.track, milestone: telemetry.milestone, error: telemetry.error, noteSession: telemetry.noteCanopySession,
  // A live chat as it stands, read straight off its session. Never through snapshot(): that flushes streamed text,
  // which would send events from inside the event being handled.
  describe: (sid) => {
    const s = chats?.manager.get(sid);
    if (!s) return null;
    const other = engineOf(s) !== 'claude'; // Codex and Antigravity say their own mode and effort
    return {
      engine: engineOf(s),
      model: s.model ?? s.settings?.model ?? null,
      mode: s.mode ?? s.settings?.permissionMode ?? (other ? 'default' : hostPrefs.defaultMode ?? 'default'),
      effort: (other ? s.effortNow?.() : s.settings?.effort) ?? null,
      hasFolder: typeof s.cwd === 'string' && path.resolve(s.cwd) !== looseChatsDir(), // Canopy's own chats folder is "no project"
    };
  },
  isVisible: (sid) => !!chats && (sid === chats.activeSid || chats.shown.has(sid)),
  isEditing: (sid) => !!chats?.editing.has(sid),
});
// Where the look tool gets its screenshots (src/look-capture.mjs): pages rendered in a window of Electron's own
// Chromium that is never shown, Canopy's windows from their own page, other apps' windows from the screen. One for
// every chat, Claude's and Codex's alike.
let looks = null;
function lookCapture() {
  looks ??= createLookCapture({ electron: { BrowserWindow, desktopCapturer, systemPreferences, nativeImage }, appName: app.getName(), log });
  return looks;
}
// Every picture look takes, kept per chat (src/core/shots.mjs) so a widget can show it again by its ref: look-1,
// look-2, … The newest 40 of each chat, on disk, so a chat reopened after a restart still shows them.
const shots = createShotStore({ dir: () => path.join(app.getPath('userData'), 'shots'), log });
// How a Codex chat calls Canopy's own tools (src/core/tool-relay.mjs): Codex starts a small helper for the chat, and
// the helper passes each call back here over a socket only this user can open. It listens from the first Codex chat on.
const toolRelay = new ToolRelay({ log: (level, msg, data) => log(`tool relay ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`) });

// How drawing a widget went, from the window that drew it to the tool call that showed it (which tells Claude, so a
// script that failed is fixed in the same turn). The two meet here by tool-call id, whichever arrives first; a report
// nobody asks for, or a question nobody answers, is forgotten after a few seconds.
const widgetReports = {
  held: new Map(),    // id -> report, waiting to be asked for
  asked: new Map(),   // id -> resolve, waiting for the report
  wait(id) {
    if (this.held.has(id)) { const r = this.held.get(id); this.held.delete(id); return Promise.resolve(r); }
    return new Promise((resolve) => { this.asked.set(id, resolve); setTimeout(() => { if (this.asked.delete(id)) resolve(null); }, 5000); });
  },
  got(id, report) {
    const resolve = this.asked.get(id);
    if (resolve) { this.asked.delete(id); resolve(report); return; }
    this.held.set(id, report);
    setTimeout(() => this.held.delete(id), 5000);
  },
};
// A screenshot a widget shows (<canopy-shot ref>, <canopy-review ref>): only one the chat `sessionId` took itself.
handle('widget:shot', async (sessionId, ref) => {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128 || !isShotRef(ref)) return null;
  return shots.get(sessionId, ref);
});
handle('widget:report', async (toolUseId, report) => {
  if (typeof toolUseId !== 'string' || toolUseId.length > 100) return { ok: false };
  const errors = Array.isArray(report?.errors) ? report.errors.filter((e) => typeof e === 'string').slice(0, 5).map((e) => e.slice(0, 300)) : [];
  widgetReports.got(toolUseId, { errors });
  return { ok: true };
});

// A chat Claude Code won't open because one of its own background sessions still holds it. If that session has
// finished (only its entry is left), stop it so the chat opens here; if it's really working or waiting on someone,
// leave it. Canopy's own chats show up in that list too (with a live process), so those are never touched.
function freeBackground(sessionId, account) {
  // Asked with the chat's own login: Claude Code keeps its background sessions with the account they ran on.
  let env;
  try { env = accounts.envFor('claude', { account }); } catch { return Promise.resolve(false); }
  const claude = (args) => new Promise((resolve) => runTool(envInfo?.claudePath ?? 'claude', args, { env, timeout: 20000 },
    (err, out) => resolve(err ? null : String(out))));
  return claude(['agents', '--json', '--all']).then(async (out) => {
    let list = null;
    try { list = JSON.parse(out ?? ''); } catch { return false; }
    const items = Array.isArray(list) ? list : list?.sessions ?? list?.agents ?? [];
    const held = items.find((x) => x?.sessionId === sessionId);
    if (!held || held.pid || !['done', 'completed', 'stopped', 'failed', 'error'].includes(String(held.state ?? held.status))) return false;
    const ok = (await claude(['stop', held.id ?? sessionId])) != null;
    log(`background session ${String(held.id ?? sessionId).slice(0, 8)} (${held.state ?? held.status}) ${ok ? 'cleared so the chat can open' : 'could not be cleared'}`);
    return ok;
  });
}

// Names a chat from its first real exchange, with Claude Code's own titler (src/chat-titles.mjs).
const titler = new ChatTitler({
  log,
  onTitled: (sessionId, title) => { invalidateFolderSessions(); updateImportedChat(sessionId, { title }); chats?.setTitle(sessionId, title); send('sessions:changed'); },
});
// The chat's name as Claude Code has it (custom title, else its summary), for notifications and the menu bar.
function nameChat(sessionId, cwd) {
  getSessionInfo(sessionId, cwd ? { dir: cwd } : undefined)
    .then((info) => { const t = info?.customTitle || info?.summary; if (t) chats?.setTitle(sessionId, t); })
    .catch(() => {});
}
// Anything a restart or quit would cut off: working, waiting on you, helpers, queued follow-ups (src/restart-gate.mjs).
const anyWorking = () => pendingWork(chats, current).count > 0;
// What is going, for the window (the Update ready card, "Update required") and for a restart waiting on it: looked at
// a moment after each change, sent only when it changed.
let pendingTimer = null, pendingSent = '';
function notePending() {
  restartGate.soon();
  if (pendingTimer) return;
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    const p = pendingWork(chats, current), key = JSON.stringify(p);
    if (key !== pendingSent) { pendingSent = key; send('app:pending-work', p); }
  }, 150);
}

// ---------- Codex ----------
// GPT models run on the user's own Codex (src/core/codex-session.mjs). One shared helper process answers what belongs
// to no chat (the model list, a past chat's transcript, a rename); it starts on first use and goes a minute after its
// last call. Canopy keeps its own list of the Codex chats started here (src/codex-chats.mjs, state.json `codexChats`):
// that list is what says a saved chat is a Codex one. Without Codex on this Mac none of this starts anything.
const codexService = new CodexService({
  codexPath: () => envInfo?.codexPath ?? null, env: () => envInfo?.env, appVersion: app.getVersion(), redact,
  log: (level, msg, data) => log(`codex helper ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`),
});
// A second helper, for when the account OpenAI's new chats use is a key pasted into Canopy: started as that account
// is launched, it lists the models the key is offered. It starts only then, and goes when another account is chosen
// or the key is replaced (`switched`, `onRekeyed`). Everything about Codex's own login (who is signed in, signing
// in and out, a plan's limits) and about saved chats stays with the helper above, which is Codex as it finds itself.
const codexKeyService = new CodexService({
  codexPath: () => envInfo?.codexPath ?? null, env: () => envInfo?.env, appVersion: app.getVersion(), redact,
  launch: (base) => accounts.launchFor('codex', { base }),
  log: (level, msg, data) => log(`codex key helper ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`),
});
/** An account's id when it is a key pasted into Canopy, else null (null too for Codex's own login, and for none). */
const codexKey = (id) => (typeof id === 'string' && isPastedKey(accounts.get('codex', id)) ? id : null);
// The renderer owns pin order. Provider refreshes also need to keep pinned chats outside visible projects.
let sidebarPins = new Set();
const codexChats = new CodexChats({
  imported: (id) => importedChats()[id]?.engine === 'codex' ? importedChats()[id] : null,
  load: () => loadState().codexChats, save: (list) => saveState({ codexChats: list }), service: codexService,
  keyService: codexKeyService, keyInUse: () => !!codexKey(accounts.pin('codex')),
  installed: () => !!envInfo?.codexPath, onChange: () => send('sessions:changed'), onModels: () => send('models:changed'), log,
});
// The chats Codex itself lists that Canopy did not start (the Codex app's, the terminal's), for your project folders
// and Codex's own project-less ones: src/codex-listed.mjs, state.json `codexListed`. `codexChats.has` is true for them too.
codexChats.listFrom(new CodexListed({
  load: () => loadState().codexListed, save: (list) => saveState({ codexListed: list }), service: codexService,
  folders: () => loadState().projects ?? [], isPinned: id => sidebarPins.has(id), home: () => app.getPath('home'), log,
}));
// Which Codex chats another app has open right now (src/codex-held.mjs): Codex lets one process write a chat, so
// such a chat is shown as open there and is not started here. Read when Codex's lock folder changes, when the window
// comes to the front and when a chat is opened; the window hears of every change. When a chat on screen is let go
// of, it is warmed up as any chat that has just been opened.
let heldIds = []; // the chats that were held at the last change
const codexHeld = new CodexHeld({
  dir: () => path.join(envInfo?.env?.CODEX_HOME || path.join(app.getPath('home'), '.codex'), 'thread-writer-locks'),
  installed: () => !!envInfo?.codexPath,
  keep: () => app.getPath('userData'), // Windows: where the helper that finds a lock file's holders is compiled to, once
  onChange: (held) => {
    send('codex:held', held);
    const freed = heldIds.filter((id) => !held[id]);
    heldIds = Object.keys(held);
    for (const s of shownChats()) { if (engineOf(s) === 'codex' && freed.includes(s.sessionId) && !s.q && !s.busy) warmUp(s); }
  },
  log,
});
app.on('browser-window-focus', () => codexHeld.refreshSoon());
// Back at Canopy (the window to the front, or the Mac awake again): a good moment to see whether an update is out.
app.on('browser-window-focus', () => appUpdate?.nudge());
// Names Codex chats as the Codex app does (src/codex-titles.mjs): once, after the first real exchange, never over yours.
const codexTitler = new CodexTitler({
  service: codexService, chats: codexChats, log,
  // The name is asked of a model on the chat's own account: a chat begun on a pasted key through that key's helper
  // (while that key is the one in use), never on Codex's own login.
  // A chat begun on a second login is named on that login, through its folder's helper while it is the one in use.
  helperFor: (id) => {
    const began = codexChats.accountOf(id);
    const a = began ? accounts.get('codex', began) : null;
    if (isFolderLogin(a)) return a.id === accounts.pin('codex') ? folderHelper(a) : null;
    return titleHelper({ began, keyInUse: codexKey(accounts.pin('codex')), own: codexService, onKey: codexKeyService });
  },
  rename: (id, title) => codexChats.rename(id, title, chats?.manager.find({ sessionId: id })?.session, { by: 'canopy' }),
  onTitled: (id, title) => { chats?.setTitle(id, title); send('sessions:changed'); },
});
// Which model ran each turn of a Codex chat (src/codex-turn-models.mjs, state.json `codexTurnModels`).
const turnModels = new CodexTurnModels({ load: () => loadState().codexTurnModels, save: (all) => saveState({ codexTurnModels: all }) });

// ---------- Antigravity ----------
// Google's models run on the user's own Antigravity CLI, `agy` (src/core/agy-session.mjs), spoken to over the Agent
// Client Protocol. One shared helper process (src/core/agy-host.mjs) answers what belongs to no chat: the model list,
// a past chat's transcript, agy's own list of chats, and the throwaway read-only sessions that name a chat or answer a
// side question (src/core/agy-ask.mjs; never `agy -p`). It runs on the sign-in agy holds, starts on first use and goes
// a minute after its last call. Canopy's own list of the Antigravity chats started here (src/agy-chats.mjs, state.json
// `agyChats`) is what says a saved chat is an Antigravity one. Without agy on this Mac none of this starts anything.
const agyService = new AgyService({
  agyPath: () => envInfo?.agyPath ?? null, env: () => envInfo?.env, appVersion: app.getVersion(), redact,
  // On the account new chats use now (src/agy-ipc.mjs), read when the helper starts.
  launch: (base) => agy.launch(base),
  log: (level, msg, data) => log(`agy helper ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`),
});
// The chats agy itself lists that Canopy did not start (the terminal's), for your project folders: src/agy-listed.mjs,
// state.json `agyListed`. Each turn's model and the time each message was sent: state.json `agyTurns`.
const agyChats = new AgyChats({
  imported: (id) => importedChats()[id]?.engine === 'antigravity' ? importedChats()[id] : null,
  load: () => loadState().agyChats, save: (list) => saveState({ agyChats: list }), service: agyService,
  turns: { load: () => loadState().agyTurns, save: (all) => saveState({ agyTurns: all }) },
  installed: () => !!envInfo?.agyPath, onChange: () => send('sessions:changed'), onModels: () => send('models:changed'), log,
  listed: new AgyListed({
    load: () => loadState().agyListed, save: (list) => saveState({ agyListed: list }), service: agyService,
    folders: () => loadState().projects ?? [], isPinned: id => sidebarPins.has(id), scratch: () => agyService.where(), log,
  }),
});
// Each agy process holds 130 to 170 MB while idle: past four, the Antigravity chat idle the longest lets its process
// go (`stopped`, reason 'idle'), and its next message opens it again.
const agyLiveCap = createLiveCap({ max: 4 });
/** Is agy signed in? What agy last told a chat, else what the sign-in and the environment check know; null when neither does. */
function agySignedIn() {
  const said = agyChats.signedIn;
  if (typeof said === 'boolean') return said;
  const known = agy.publicEnv().agySignedIn;
  return typeof known === 'boolean' ? known : null;
}
// The helper runs on the account new chats use (agy.launch with no account, read when it starts; a switch stops it),
// so it is asked only about chats on that account: work for a chat is never done, or billed, on another. A chat on
// another account is named by agy alone, and its side questions say they are not available yet. A chat started with
// nothing chosen is on the account agy finds itself (accounts.resolve).
function agyHelperFor(account) {
  try {
    const on = (id) => accounts.resolve('antigravity', id ?? null);
    return on(account) === on(accounts.pin('antigravity')) ? agyService : null;
  } catch { return null; }
}
// Names an Antigravity chat when agy has not (src/agy-titles.mjs): once, after the first real exchange, never over yours.
const agyTitler = new AgyTitler({
  service: agyService, chats: agyChats, log,
  helperFor: (id) => agyHelperFor(agyChats.accountOf(id)),
  rename: (id, title) => agyChats.rename(id, title, null, { by: 'canopy' }),
  onTitled: (id, title) => { chats?.setTitle(id, title); send('sessions:changed'); },
});

/** The engine of a chat about to open: a saved chat by Canopy's lists, a new one by the model row that was picked. */
const forkInfo = id => id && Object.hasOwn(loadState().chatForks ?? {}, id) ? loadState().chatForks[id] : null;
const engineToOpen = (resume, opts) => forkInfo(resume)?.engine ?? engineFor({
  resume, engine: opts?.engine, has: (id) => codexChats.has(id), codexPath: envInfo?.codexPath, signedIn: codexChats.canStart,
  savedOn: (id) => (agyChats.has(id) ? 'antigravity' : null),
  // A new Antigravity chat needs agy on this Mac, and agy not known to be signed out.
  ready: (engine) => engine === 'antigravity' && !!envInfo?.agyPath && agySignedIn() !== false,
});

// ---------- Moving a chat to the other maker ----------
// Picking the other maker's model in a started chat opens a new chat that carries on from it (src/handoffs.mjs). What
// is carried is built by plain code from the old chat (src/core/handoff.mjs): no model is asked, and nothing is sent
// until the new chat's first message.
const handoffs = new Handoffs({
  load: () => loadState().handoffs, save: (links) => saveState({ handoffs: links }),
  dir: () => path.join(app.getPath('userData'), 'handoffs'),
  historyOf: (id, cwd) => ownHistory(id, cwd), // one session's own events: the thread is put together in handoffs.mjs
  // A long Codex chat's older turns, a page at a time: what a move carries is read whole.
  earlierOf: (id, cursor) => codexChats.earlier(id, { session: chats?.manager.find({ sessionId: id })?.session ?? null, cursor }),
  chatOf: async (id, cwd) => {
    if (codexChats.has(id)) return { engine: 'codex', title: codexChats.titleOf(id) ?? '' };
    if (agyChats.has(id)) return { engine: 'antigravity', title: agyChats.titleOf(id) ?? '' };
    const title = sessionTitle(await getSessionInfo(id, cwd ? { dir: cwd } : undefined).catch(() => null));
    return { engine: 'claude', title: title === 'Untitled session' ? '' : title };
  },
  // The helper `git:info` uses. A folder that is not a repo has no branch, and then nothing is said about it.
  gitState: async (cwd) => {
    const branch = await git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']) ?? await git(cwd, ['rev-parse', '--short', 'HEAD']);
    return branch ? { branch, status: await git(cwd, ['status', '--porcelain']) ?? '' } : null;
  },
  // The new chat is named after the old one (a name of yours, so Canopy's own naming leaves it alone).
  rename: async ({ id, engine, cwd }, title) => {
    const session = chats?.manager.find({ sessionId: id })?.session;
    if (engine === 'codex') await codexChats.rename(id, title, session);
    else if (engine === 'antigravity') await agyChats.rename(id, title, session);
    else if (engine === 'claude') await renameChat(session, id, title, cwd, renameSession);
    chats?.setTitle(id, title);
    send('sessions:changed');
  },
  onChange: () => send('sessions:changed'),
  // The chat that was moved on from, if it is still open, is told so with its next message, should you go back to
  // it: work may have gone on in the new chat since (src/core/notes.mjs).
  onMoved: (rec, id) => {
    inheritImport(rec.from.id, id, rec.to.engine);
    chats?.note(chats.manager.find({ sessionId: rec.from.id })?.sid, { kind: 'moved', model: rec.to.model });
  },
  redact: (text) => makeRedactor(envInfo?.env)(text), log,
});
// A chat can be moved while nothing is running in it and nothing waits on you, except a plan Canopy itself is
// showing (plan with one maker, build with the other).
const movable = (session) => !session || (!session.busy && ![...(session.pending?.values?.() ?? [])].some((p) => !(p?.ev?.passive === true && p.ev.type === 'plan')));
/** `opts.move` on a new chat's open: the files are written and the key to them is handed on. Null: not a move. */
async function startMove(cwd, resume, opts) {
  const move = !resume && opts?.move && typeof opts.move === 'object' ? opts.move : null;
  if (!move) return null;
  const old = typeof move.from === 'string' ? chats?.manager.find({ sessionId: move.from })?.session ?? null : null;
  const r = await handoffs.prepare(move, { cwd, busy: !movable(old), mode: old?.mode ?? old?.settings?.permissionMode ?? null, toEngine: engineToOpen(null, opts) });
  return r.ok ? { key: r.key } : { error: r.message };
}
/**
 * `opts.back` on a saved chat's open: { from, fromModel, toModel }, the switch back to `resume`, the session the other
 * maker already has in this chat's thread (handoffs.back()). { text } for that session to carry with its next message
 * (null: nothing to tell), { error } when refused, or null when this open is not a switch back.
 */
async function startBack(cwd, resume, opts) {
  const back = resume && opts?.back && typeof opts.back === 'object' ? opts.back : null;
  if (!back) return null;
  // Only ever back to a session of the maker that was picked: a chat of another maker is not opened in its place.
  if (typeof back.engine === 'string' && engineToOpen(resume, null) !== back.engine) return { error: MOVE_FAILED };
  const old = typeof back.from === 'string' ? chats?.manager.find({ sessionId: back.from })?.session ?? null : null;
  const r = await handoffs.back({ ...back, to: resume }, { cwd, busy: !movable(old), mode: old?.mode ?? old?.settings?.permissionMode ?? null });
  return r.ok ? { text: r.text } : { error: r.message };
}
// Claude's model rows as its chats last reported them, kept across restarts: a Codex chat never reports them, and the
// model picker lists both makers whichever chat is open.
let claudeModels = null;
const claudeModelRows = () => (claudeModels ??= Array.isArray(loadState().claudeModels) ? loadState().claudeModels : []);
function rememberClaudeModels(models) {
  if (!Array.isArray(models) || !models.length) return;
  let json = null;
  try { json = JSON.stringify(models); } catch { return; }
  if (json === JSON.stringify(claudeModelRows())) return;
  claudeModels = JSON.parse(json);
  saveState({ claudeModels });
  send('models:changed');
}
// The model picker's rows, by maker. `openai` is empty when Codex is missing, signed out or not answering: the picker
// then simply has no OpenAI group. Never an error, and after the first call never slower than memory.
// `codex` says what is known about Codex itself, for the status line in Settings > Models: installed, signed in, and
// how (`method`: 'apiKey' or 'chatgpt'). Never who: no email or plan leaves main. Whether it is signed in is Accounts'
// word once Accounts has one (a login OpenAI refused reads "not signed in" here as it does there).
// `google` and `antigravity` likewise for Antigravity (src/agy-chats.mjs): `antigravity` is { installed, signedIn,
// version }, and Google's rows carry `engine: 'antigravity'`, `maker: 'google'`.
handle('models:list', async () => {
  if (!envInfo) await ensureEnv();
  const [{ openai, codex }, { google, antigravity }] = await Promise.all([codexChats.models(), agyChats.models()]);
  noteSetup(); // Codex and agy have just said whether they are signed in
  return {
    claude: claudeModelRows(), openai, codex: codexSignIn.describe({ ...codex, version: envInfo?.codexVersion ?? null, method: codexChats.signInMethod }),
    google, antigravity: { ...antigravity, signedIn: agySignedIn(), version: envInfo?.agyVersion ?? null },
  };
});

// Conversations replaced by an edit of their first message (nothing of them is kept, so the chat carries on in a new
// one). Their files stay on disk; they are just never listed or searched again, so the chat shows up once.
const superseded = () => new Set(loadState().superseded ?? []);
function supersede(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return;
  saveState({ superseded: [...new Set([...(loadState().superseded ?? []), sessionId])].slice(-2000) });
}

// ---------- Your Canopy account ----------
// Canopy's own sign-in (Google, through Supabase; src/canopy-account.mjs), separate from Claude Code's and Codex's
// logins. Its session sits encrypted in a file of its own (the key vault below forgets anything that isn't an engine
// account's key); name, email and the photo's path sit in state.json. `onboarded` says the first run is behind you.
const canopyAccount = new CanopyAccount({
  store: new Secrets({ file: () => path.join(app.getPath('userData'), 'canopy-account.json'), safe: safeStorage, log: (m) => log(`canopy account: ${m}`) }),
  load: () => loadState().canopyAccount ?? null, save: (p) => saveState({ canopyAccount: p }),
  openExternal: (url) => shell.openExternal(url),
  avatarFile: () => path.join(app.getPath('userData'), 'account-photo.jpg'),
  appVersion: app.getVersion(),
  focusApp: () => { try { app.focus({ steal: true }); if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } } catch {} },
  onChange: (v) => send('canopyAccount:changed', v),
  log: (m) => log(`canopy account: ${m}`),
});
handle('canopyAccount:get', () => canopyAccount.view());
handle('canopyAccount:signIn', () => canopyAccount.signIn());
handle('canopyAccount:cancel', () => canopyAccount.cancel());
handle('canopyAccount:signOut', () => canopyAccount.signOut());
handle('canopyAccount:delete', () => canopyAccount.deleteAccount());
// Onboarding's Your Accounts: whether the Claude or ChatGPT desktop app is installed, which usually means a plan
// that Claude Code or Codex isn't signed in to yet. Only whether the app is there: its login is its own and is never
// read. Your Accounts then offers the tool's own sign-in, on the spot. Where each is looked for: src/desktop-apps.mjs.
handle('setup:apps', () => desktopApps({ home: app.getPath('home') }));
// The first run (onboarding, then the tour) shows once. CANOPY_ONBOARD=1 shows it again, for checking it. A new
// install records that it is not done before anything else is saved, and an older profile is settled once, as
// state.json is read (src/first-run-state.mjs). Settings that could not be read are not a new install: no first run.
handle('onboarding:get', () => ({
  done: process.env.CANOPY_ONBOARD === '1' ? false : loadState().onboarded === true || ['unreadable', 'damaged'].includes(stateFile.problem?.kind),
}));
handle('onboarding:done', async () => {
  try { await saveState({ onboarded: true }, { reportFailure: true }); return { ok: true }; } catch { return { ok: false }; } // tried again by itself
});
// Canopy Kit's switch (Settings > General). It counts for chats made after it changes; open chats keep what they began with.
function kitOn() { return loadState().kit !== false; }
handle('kit:get', () => ({ on: kitOn() }));
handle('kit:set', (on) => { saveState({ kit: on === true }); return { on: kitOn() }; });

// ---------- Canopy Memory ----------
// Short notes a chat saves for the chats after it, shared by Claude and Codex chats (src/core/memory-store.mjs):
// plain Markdown files in the data folder's `memory`. A chat is shown the ones about you and its project when it
// starts and has three tools for the rest (src/core/memory-tools.mjs). The switch (Settings > You > Memory) is for
// new chats: a chat keeps what it began with for as long as it lives, reopened or not (chat-tools.mjs), because a
// tool that came or went mid-conversation would make the model re-read all of it at full price. Settings lists the
// notes, to edit or delete; the row a save or a removal leaves in a chat undoes it (remove, restore, or back to the
// wording before).
// A second switch is for the bridge: with it on, a Claude chat is also shown Codex's own memory summary and a Codex
// chat Claude Code's own memory indexes (src/core/memory.mjs). That sends what one maker's tool noted about you to
// the other maker's model. Only share native indexes when the user opted in.
const memory = new MemoryStore({ dir: () => path.join(app.getPath('userData'), 'memory'), looseDir: () => looseChatsDir() });
function memoryOn() { return loadState().memory !== false; }
function bridgeOn() { return loadState().memoryBridge === true; }
const noteView = (n) => (n ? { id: n.id, title: n.title, text: n.text, scope: n.scope, project: n.project, source: n.source, engine: n.engine, created: n.created, updated: n.updated, replaced: n.replaced ?? null, basis: n.basis, trigger: n.trigger } : null);
// A privacy switch answers only once its new value is on disk, and says so when it is not (src/state-file.mjs
// `choose`): one turned to its private side (memory off, sharing off) is off for this run at once and keeps being
// saved; one turned the other way that could not be saved is put back.
async function savePrivacy(key, value, priv) {
  const r = await stateFile.choose(key, value, priv);
  if (r.saved) return null;
  return r.kept
    ? 'Canopy couldn’t save this yet. It is off for now and Canopy keeps trying, but until it is saved, restarting Canopy would turn it back on.'
    : 'Canopy couldn’t save this setting, so it is unchanged. Try again in a moment.';
}
handle('memory:get', () => ({ on: memoryOn(), bridge: bridgeOn() }));
handle('memory:set', async (on) => {
  const error = await savePrivacy('memory', on === true, false);
  return { on: memoryOn(), bridge: bridgeOn(), ...(error && { error }) };
});
handle('memory:bridge', async (on) => {
  const error = await savePrivacy('memoryBridge', on === true, false);
  return { on: memoryOn(), bridge: bridgeOn(), ...(error && { error }) };
});
handle('memory:list', () => ({ notes: memory.all().map(noteView), folder: memory.dir }));
handle('memory:state', (id) => { const s = memory.state(String(id ?? '')); return { note: noteView(s.note), removed: s.removed, previous: s.previous }; });
handle('memory:edit', (id, patch) => { const r = memory.edit(String(id ?? ''), patch); return r.error ? { error: r.error } : { note: noteView(r.note) }; });
handle('memory:remove', (id) => ({ ok: !!memory.remove(String(id ?? '')) }));
handle('memory:restore', (id) => ({ note: noteView(memory.restore(String(id ?? ''))) }));
handle('memory:revert', (id) => ({ note: noteView(memory.revert(String(id ?? ''))) }));

// ---------- Accounts ----------
// Which login each maker's chats are launched with (src/core/accounts.mjs): the ones Canopy found by asking Claude
// Code and Codex, and the one in use. Nothing chosen means the tool's own login, launched exactly as before.
// An API key pasted into Canopy is kept encrypted by the Keychain (src/secrets.mjs), never in state.json: the
// registry asks for it when a chat on that account is launched, and it goes nowhere else.
const secrets = new Secrets({ file: () => path.join(app.getPath('userData'), 'secrets.json'), safe: safeStorage, log: (m) => log(`secrets: ${m}`) });
// A Claude sign-in beside the one Claude Code holds lives in a folder of its own under ~/.canopy/accounts (a throwaway
// copy keeps its own, in its data folder). src/account-folders.mjs adds and removes them, puts each folder in order
// before anything is launched on it, and looks them all over at start and after each Claude Code update.
const chatsOn = (id) => (chats?.manager.sessions() ?? []).filter((s) => s.accountId === id && !s.closed);
const accountFolders = registerAccountFolders(handle, {
  accounts: () => accounts,
  root: () => accountsRoot({ home: app.getPath('home'), userData: process.env.CANOPY_USER_DATA ? app.getPath('userData') : null }),
  claude: () => ({ path: envInfo?.claudePath ?? null, env: envInfo?.env ?? null }),
  // Claude Code's own `claude auth login` for the new account's folder, in the window's sign-in sheet
  // (src/signin-ipc.mjs). It answers when the sheet is over: `ok` once Claude Code says who signed in to that
  // folder, else why not ('cancelled' when the sheet was closed). The account is already listed, signed out, so
  // the sign-in is told nothing about it but its folder. A plan is the default; the sheet itself can still switch
  // to the Console ("Use Console instead"), and what Claude Code then reports is what the account becomes.
  signIn: ({ dir, console: viaConsole }) => signIn.signIn({ dir, ...(viaConsole === true && { console: true }) }),
  // What runs on an account: a chat at work (or the terminal view on one of its chats, or Claude Code's sign-in
  // for it, which writes its folder), only idle chats, or nothing.
  inUse: (id) => (chatsOn(id).some((s) => s.working) || (!!termEntry && ((termEntry.session?.accountId ?? current?.accountId) ?? null) === id) || signIn.runner.state?.account === id ? 'working'
    : chatsOn(id).some((s) => s.q || s.stopping) ? 'idle' : null),
  stopIdle: (id) => Promise.all(chatsOn(id).filter((s) => !s.working && s.q).map((s) => s.stop())),
  // The account new chats used is gone: they are back on the login Claude Code finds, like any other switch.
  onRemoved: (_id, was) => { if (was.active) switched('claude'); },
  // Listed in Settings like other changes in Claude Code, without a toast: nothing a chat was sent is being skipped.
  drift: (label, keys) => upkeep?.recordDrift(label, keys, { quiet: true }),
  log: (m) => log(`accounts: ${m}`),
});
// ---------- Antigravity on this Mac (src/agy-ipc.mjs) ----------
// Its accounts (agy's own Google sign-in, and pasted Gemini keys), signing in and out, its usage limits and keeping
// it current, with the window's calls. All of it only when agy is on this Mac: the environment check looks for it
// (checkAgy), and without it nothing here runs. The chat host hands over its shared AgyService
// (`agy.useService(service)`), starts each chat with `agy.launch(base, account)` and reads its limits with
// `agy.usageFor(account)`.
const agy = registerAgy(handle, {
  engine: agyEngine({ env: () => envInfo, checkKey: (account) => accountActions.verifyKey(account) }),
  env: () => envInfo, patchEnv: (patch) => { if (envInfo) envInfo = { ...envInfo, ...patch }; },
  accounts: () => accounts, usage: () => usage.usage,
  sessions: () => chats?.manager.sessions() ?? [], isBusy: anyWorking,
  open: (url) => shell.openExternal(url).then(() => true, () => false),
  send, log,
  // Signing in with a Google Cloud project: agy's own interactive screen, in a terminal in the sheet.
  on: (channel, fn) => ipcMain.on(channel, (e, ...args) => { if (fromApp(e)) fn(...args); }),
  ptySpawn: (file, args, opts) => require('node-pty').spawn(file, args, opts),
  // A sign-in, sign-out or account switch: the chat host's model list (and whether agy is signed in) is read again.
  onModelsChanged: () => agyChats.forgetModels(),
  // agy's half of the upkeep status, beside Claude Code's and Codex's.
  onUpkeep: (status) => { if (upkeep) send('upkeep:status', { ...upkeep.status(), codex: codexStatus(), antigravity: status }); },
  loadUpkeep: () => loadState().agyUpkeep ?? null, saveUpkeep: (s) => saveState({ agyUpkeep: s }),
  // A throwaway copy (CANOPY_USER_DATA, for automated checks) never updates the real agy on its own.
  schedule: !process.env.CANOPY_USER_DATA,
  ...upkeepNet,
});
agy.useService(agyService);

// Second Codex logins (made below, once the registry exists): what the registry asks before launching one.
let codexFolders = null;
const accounts = registerAccounts(handle, {
  claude: () => ({ path: envInfo?.claudePath ?? null, env: envInfo?.env ?? null }),
  claudeHome: accountFolders.guard,
  codex: {
    installed: () => !!envInfo?.codexPath, env: () => envInfo?.env ?? null, works: () => codexService.loginWorks(),
    // Asking Codex who is signed in is also when Canopy learns where the user's Codex keeps its folder: a second
    // login's processes keep their chat index there (src/codex-account-folders.mjs).
    account: () => { codexFolders?.learnHome(); return codexService.account(); },
    // A second Codex login (a folder of its own): put in order before every launch, and asked about in that folder.
    home: (account) => {
      if (!codexFolders) throw refuse('no-env', 'Canopy is still starting. Try again in a moment.', { recoverable: true });
      return codexFolders.guard(account);
    },
    checkLogin: (account) => (codexFolders ? codexFolders.verify(account) : Promise.resolve({ state: 'unknown' })),
  },
  antigravity: agy.engine,
  load: () => loadState().accounts ?? null, save: (s) => saveState({ accounts: s }),
  send, log: (m) => log(`accounts: ${m}`),
  keyFor: (account) => secrets.get(account.id),
  checkKey: (account) => accountActions.verifyKey(account),
});
// Choosing the account new chats use, and adding, replacing and removing pasted keys (src/account-actions.mjs).
// A key is checked through Electron's network stack, so the Mac's proxy settings apply.
const accountActions = registerAccountActions(handle, {
  accounts, secrets, fetch: (url, init) => net.fetch(url, init), log: (m) => log(`accounts: ${m}`),
  // A login variable in Claude Code's own settings outranks whatever it is launched with, a pasted key included:
  // such a key is shown as not usable rather than letting its chats run, unseen, on the settings' login.
  outranked: (engine) => { if (engine !== 'claude') return false; const set = settingsEnv(); return LOGIN_VARS.some((name) => name in set); },
  onSwitch: (engine) => switched(engine),
  // A replaced key reaches the chats on its account at their next start, which is now for the idle ones.
  onRekeyed: (engine, id) => {
    restartChatsOn(chats?.manager.sessions(), id, engine);
    if (accounts.pin(engine) !== id) return;
    modelsChangedFor(engine);
  },
});
// Models can differ by account: an engine's model list is read again for the account its new chats use now. An
// engine with no list here yet has nothing to read again.
function modelsChangedFor(engine) {
  if (engine === 'codex') codexModelsChanged();
  // Antigravity: the helper agy is stopped too (it was started on the old account, and keeps that account's model list
  // for a while), and the next call starts it on the account in use now; the chat host's list is read again, and the
  // window told (src/agy-ipc.mjs modelsChanged).
  else if (engine === 'antigravity') agy.modelsChanged();
  else if (engine === 'claude') recheckModels(upkeep);
}
// The account an engine's new chats use changed: another was chosen, or the chosen one was removed.
// A switch is for new chats: a chat nobody has used yet moves too, a chat with a conversation never does.
// Models and Fast can differ by account (and by key), so the model check runs again. (The Connectors list is read
// as the account in use too: the window reads it again by itself when the accounts list says that changed.)
function switched(engine) {
  if (!isEngine(engine)) return;
  moveUnusedChats(chats?.manager.sessions(), accounts.pin(engine), engine);
  // A new chat on screen that was held back because its login was gone (or that could not start on the account
  // before) starts ahead of its first message again, now that it is on an account that works.
  for (const s of shownChats()) { if (engineOf(s) === engine && !s.q && !s.sessionId && !s.busy) warmUp(s); }
  modelsChangedFor(engine);
}
// The account OpenAI's new chats use changed, or its key did: the helper started for the old one goes (it holds that
// key), and the model list is read again for the new one.
function codexModelsChanged() {
  codexKeyService.reset().catch(() => {});
  codexChats.forgetModels();
  send('models:changed');
}
// What a chat says about its account when it starts ("This chat uses Max."), when it is not the last chat's.
const chatLine = chatAccountLine({ accounts, load: () => loadState().chatAccount, save: (last) => saveState({ chatAccount: last }) });

// ---------- Usage ----------
// The right panel's Usage tab (src/core/usage.mjs): for the account in use, how much of its plan's limits is used,
// or what it has spent when it is billed per use (Canopy's own count, src/account-spend.mjs). Read through a chat
// that is already running when there is one, and only while the tab is on screen.
// Antigravity turns Canopy saw (src/agy-activity.mjs): Home's day strip, a chat's Stats and a Gemini key's spend.
const agyActivityLedger = new AgyActivity({ file: () => path.join(app.getPath('userData'), 'agy-activity.jsonl'), log: (m) => log(`agy ${m}`) });
const usage = registerUsage(handle, {
  accounts, chats: () => chats, ready: () => (envInfo ? null : ensureEnv()),
  claude: { query, path: () => envInfo?.claudePath ?? null, env: () => claudeEnv(), version: app.getVersion(), home: () => app.getPath('home') },
  codex: { limits: () => codexLimits() },
  agy: { quota: agy.quota, activity: agyActivityLedger },
  totals: (sessionId, cwd) => sessionTotals(cwd, sessionId),
  load: () => loadState().usage ?? null, save: (s) => saveState({ usage: s }),
  loadSpend: () => loadState().accountSpend ?? null, saveSpend: (s) => saveState({ accountSpend: s }),
  send, log: (m) => log(`usage: ${m}`), onDrift: (label, keys) => upkeep?.recordDrift(label, keys),
});
usage.spend.coalesce(STATE_SAVE_MS);
spendFlush = () => usage.spend.flush();
// Signing in again, and noticing a login that is gone (src/signin-ipc.mjs). The sign-in is Claude Code's own
// `claude auth login`, in a terminal in the window: Canopy passes the typing along and reads none of it.
const signIn = registerSignIn(handle, {
  accounts,
  claude: () => ({ path: envInfo?.claudePath ?? null, env: envInfo?.env ?? null }),
  spawn: (file, args, opts) => require('node-pty').spawn(file, args, opts),
  on: (channel, fn) => ipcMain.on(channel, (e, ...args) => { if (fromApp(e)) fn(...args); }),
  send, log: (m) => log(`accounts: ${m}`),
  sessions: () => ({ all: (chats?.manager.sessions() ?? []).filter((s) => engineOf(s) === 'claude'), shown: shownChats() }),
  ready: () => (envInfo ? null : ensureEnv()), auth: () => envInfo?.auth,
  // After a sign-in the whole check runs again, so nothing goes on saying "signed out". Models and Fast can differ
  // by login, so the model check runs again too, whatever it found before.
  recheck: async () => { await ensureEnv(); recheckModels(upkeep); },
  openFile: (file) => shell.openPath(file), tmp: () => app.getPath('temp'),
  onFocus: (fn) => app.on('browser-window-focus', fn),
  onPageGone: (fn) => app.on('web-contents-created', (_e, wc) => {
    wc.on('did-start-navigation', (d) => { if (wc === win?.webContents && d.isMainFrame && !d.isSameDocument) fn(); });
    wc.on('render-process-gone', () => { if (wc === win?.webContents) fn(); });
  }),
});
// Run in the chat (src/run-ipc.mjs): a shell block's Run button runs it in a terminal, in the chat's folder and under
// its account, so a `claude mcp login` there signs in the login the chat uses.
const runs = registerRuns(handle, {
  on: (channel, fn) => ipcMain.on(channel, (e, ...args) => { if (fromApp(e)) fn(...args); }),
  send, spawn: (file, args, opts) => require('node-pty').spawn(file, args, opts),
  chat: (sid) => chats?.manager.get(sid) ?? null,
  // (An Antigravity chat on no account, before Accounts knows Antigravity: the shell's environment, as agy gets it.)
  env: (c) => {
    if (!c) return accounts.envFor('claude');
    try { return accounts.envFor(engineOf(c), { account: c.accountId ?? null }); }
    catch (err) { if (err?.code === 'unknown-engine' && c.accountId == null && envInfo?.env) return { ...envInfo.env }; throw err; }
  },
  folder: () => currentCwd,
  log: (m) => log(m),
});
const projectTerminals = registerProjectTerminals(handle, {
  on: (channel, fn) => ipcMain.on(channel, (e, ...args) => { if (fromApp(e)) fn(...args); }),
  send, spawn: (file, args, opts) => require('node-pty').spawn(file, args, opts), shellEnv: loadShellEnv,
});
// A chat is started ahead of its first message, unless its login is known to be gone (it would only start signed
// out), or it is a Claude chat on a Mac without Claude Code yet (setup-prompt.tsx asks; nothing to start meanwhile).
const warmUp = (session) => {
  if (engineFrom(session.engine) === 'claude' && !session.claudePath && !envInfo?.claudePath) return;
  if (signIn.canWarm(session)) session.warm();
};
// The chats on screen: the main one, and any in Multi mode's panes.
const shownChats = () => [chats?.activeSid, ...(chats?.shown ?? [])].map((sid) => (sid ? chats.manager.get(sid) : null)).filter(Boolean);
// Signing in to Codex when it has no login, and out when the user says so (src/core/accounts-codex-login.mjs). The
// sign-in is Codex's own, in the user's browser; Canopy opens the page and asks Codex who is signed in afterwards.
// A second Codex login in a folder of its own: Settings → Codex → Add account → Sign in to Codex (src/codex-account-folders.mjs).
// Each of its helpers is pointed at its folder for the login and at the user's own Codex folder for the chat index, and
// is asked nothing until it says it started in that folder.
const codexFolderService = (dir) => new CodexService({
  codexPath: () => envInfo?.codexPath ?? null, env: () => envInfo?.env, appVersion: app.getVersion(), redact, home: dir,
  launch: (base) => ({ env: folderEnv({ dir }, base, { codexHome: codexFolders?.baseHome ?? null }), config: {} }),
  log: (level, msg, data) => log(`codex account helper ${level}: ${msg}${data ? ` ${JSON.stringify(data)}` : ''}`),
});
codexFolders = registerCodexFolders(handle, {
  accounts: () => accounts,
  root: () => accountsRoot({ home: app.getPath('home'), userData: process.env.CANOPY_USER_DATA ? app.getPath('userData') : null }),
  codexHome: async () => { const r = await codexService.info(); return r?.ok ? r.codexHome : null; },
  service: codexFolderService, own: codexService, open: (url) => shell.openExternal(url),
  send, log: (m) => log(`accounts: codex ${m}`),
});
// The plan limits of a second Codex login while it is the one in use: read through a helper in its folder, never
// through Codex's own login (whose limits are another account's).
let inUseFolder = null; // { dir, service }
// The helper in the folder of the second login in use (one at a time), made when first asked for.
function folderHelper(a) {
  if (inUseFolder?.dir !== a.dir) { inUseFolder?.service.close().catch(() => {}); inUseFolder = { dir: a.dir, service: codexFolderService(a.dir) }; }
  return inUseFolder.service;
}
function codexLimits() {
  const a = accounts.get('codex', accounts.pin('codex'));
  if (!isFolderLogin(a)) return codexService.rateLimits();
  return folderHelper(a).rateLimits();
}

const codexSignIn = registerCodexSignIn(handle, {
  accounts, service: codexService, installed: () => !!envInfo?.codexPath, redact,
  open: (url) => shell.openExternal(url),
  // Another login is offered other models: what was read with the old one is asked for again.
  onLogin: () => { codexChats.forgetModels(); send('models:changed'); },
  // A chat on a pasted key was refused by OpenAI (or replied on a key listed as refused): the key is asked about.
  keyInDoubt: (id) => accountActions.keyInDoubt('codex', id),
  send, log: (m) => log(`accounts: codex ${m}`),
});

// What a chat's read_chat tool (src/core/read-chat.mjs) can see of the other chats in its project, whichever maker's
// model the chat runs on. Claude Code's saved chats are read from disk; this adds what only the app knows: which
// chats are open and where each stands, the Codex and Antigravity chats, and the conversations an edit replaced.
const otherChats = chatSources({
  live: () => chats?.home() ?? [],
  codex: {
    rows: (dirs) => codexChats.rows(dirs),
    events: (id) => codexChats.history(id, { session: chats?.manager.find({ sessionId: id })?.session ?? null }),
  },
  antigravity: {
    rows: (dirs) => agyChats.rows(dirs),
    events: (id) => agyChats.history(id, { session: chats?.manager.find({ sessionId: id })?.session ?? null }),
  },
  hidden: () => superseded(),
});
// message_chat (src/core/message-chat.mjs): a chat's message to another of the project's chats, delivered here.
otherChats.message = (o) => messageOtherChat(o);
// A chat that runs without asking is not set to work by a message from one that asks first: what the sender would have
// to ask the user about, the other chat would just do. Claude Code holds its own messages between chats by this rule.
const runsFree = (s) => (s?.mode ?? s?.settings?.permissionMode ?? hostPrefs.defaultMode ?? 'default') === 'bypassPermissions';
const MESSAGE_ASK = 'Ask the user to pass it on themselves.';
async function messageOtherChat({ to, text, from } = {}) {
  try {
    if (!to?.id || !from?.id || to.id === from.id) return { ok: false, reason: 'that is not another chat.' };
    const host = chatHost();
    const sender = host.manager.find({ sessionId: from.id })?.session ?? null;
    let hit = host.manager.find({ sessionId: to.id });
    let opened = false;
    if (!hit) {
      // Not open: it is opened in the background, the way the window would open it, but nobody is shown it.
      const engine = engineToOpen(to.id, { engine: to.engine });
      if (missingTool(engine, envInfo)) return { ok: false, reason: `it runs on ${toolName(engine)}, which is not set up on this ${machineWord()}. ${MESSAGE_ASK}` };
      if (!to.cwd || !(await isDir(to.cwd))) return { ok: false, reason: `its folder is gone. ${MESSAGE_ASK}` };
      if (codexGate(to.id, { engine }) || agy.gate(engine)) return { ok: false, reason: `its app needs an update before it can open. ${MESSAGE_ASK}` };
      if (await heldCheck(to.id)) return { ok: false, reason: `it is open in another app (Codex itself, or a terminal), so Canopy cannot write to it. ${MESSAGE_ASK}` };
      if (engine === 'codex' && codexLoginsFor(to.id).length) return { ok: false, reason: `Canopy does not know which of the user's logins it began on until they open it. ${MESSAGE_ASK}` };
      hostPrefs = await userPrefs();
      await recoverPicks(engine, to.id);
      hit = await host.openQuiet(to.cwd, to.id, engine !== 'claude' ? { engine, startMode: hostPrefs.defaultMode } : {});
      if (!hit) return { ok: false, reason: `it could not be opened. ${MESSAGE_ASK}` };
      opened = !hit.reused;
      engineEvents.onOpen({ sid: hit.sid, kind: 'resumed' });
      if (engine === 'codex') host.setTitle(to.id, codexChats.titleOf(to.id));
      else if (engine === 'antigravity') host.setTitle(to.id, agyChats.titleOf(to.id));
      else nameChat(to.id, to.cwd);
    }
    const s = hit.session;
    if (s.parked) return { ok: false, reason: `it is open in the terminal view right now. ${MESSAGE_ASK}` };
    if (runsFree(s) && !runsFree(sender)) return { ok: false, reason: `that chat runs without asking (Full Access) and this one asks first, so a message from here could have it do what this chat would ask the user about. ${MESSAGE_ASK}` };
    const busy = !!(s.reportedBusy?.() ?? s.busy);
    const r = s.send(wrapPeer(text, { title: from.title, chat: from.id, engine: from.engine }), []);
    if (!r?.ok) return { ok: false, reason: `${r?.message ?? 'the chat refused it'} ${MESSAGE_ASK}` };
    host.showPeer(hit.sid, peerEvent({ text, from: String(from.title ?? '').slice(0, 80), chat: from.id, engine: from.engine }, { uuid: r.id ?? null, at: Date.now() }));
    return { ok: true, state: opened ? 'opened' : busy ? 'working' : 'idle' };
  } catch (err) {
    return { ok: false, reason: `the app could not deliver it (${String(err?.message ?? err).slice(0, 160)}).` };
  }
}
otherChats.recent = (cwd) => {
  if (!cwd || path.resolve(cwd) === looseChatsDir()) return [];
  const hidden = new Set([...superseded(), ...handoffs.hidden()]);
  return memoryRecents.filter((r) => !hidden.has(r.id));
};

async function openSession(cwd, resume, opts) {
  const isCurrent = typeof opts?.isCurrent === 'function' ? opts.isCurrent : () => true;
  await closeTerm();
  if (!isCurrent()) return null;
  const prefs = await userPrefs();
  if (!isCurrent()) return null;
  hostPrefs = prefs;
  const engine = engineToOpen(resume, opts);
  const r = await chatHost().open(cwd, resume, {
    ...(engine !== 'claude' && { engine, startMode: opts?.permissionMode ?? prefs.defaultMode }),
    ...(opts?.handoffKey && { handoffKey: opts.handoffKey }), ...(opts?.handBack && { handBack: opts.handBack }),
  }, { isCurrent });
  if (!r) return null;
  if (!r.reused) engineEvents.onOpen({ sid: r.sid, kind: resume ? 'resumed' : 'new' });
  // A reopened chat has no first message here to go by.
  if (resume && engine === 'codex') chats.setTitle(resume, codexChats.titleOf(resume));
  else if (resume && engine === 'antigravity') chats.setTitle(resume, agyChats.titleOf(resume));
  else if (resume) nameChat(resume, cwd);
  if (isCurrent()) {
    current = r.session;
    currentCwd = cwd;
  }
  return r;
}

// ---------- IPC ----------
// Where "no project" sessions run: a private folder Canopy owns.
const looseChatsDir = () => path.join(app.getPath('userData'), 'chats');
async function chatsDir() {
  const dir = looseChatsDir();
  await mkdir(dir, { recursive: true });
  return dir;
}

const isDir = async (p) => { try { return (await stat(p)).isDirectory(); } catch { return false; } };

handle('app:init', async () => {
  if (!envInfo) await ensureEnv();
  // A folder that has since been deleted is not offered again: the UI starts in the chats folder instead.
  const { lastFolder } = loadState();
  const { everSignedIn } = await signIn.atInit(); // signed out is only a full-screen stop when no login ever worked
  return {
    ...publicEnv(), lastFolder: lastFolder && await isDir(lastFolder) ? lastFolder : null,
    home: app.getPath('home'), userName: await fullName(), chatsDir: await chatsDir(),
    accounts: accounts.view(), everSignedIn, defaultPermissionMode: (await userPrefs()).defaultMode,
    // For Settings: Canopy's own version and log, and the folders Claude Code and Codex keep their setup in (each tool's
    // own variable moves it, as in the terminal).
    appVersion: app.getVersion(), logFile: logFile(), dev: IS_DEV,
    claudeDir: envInfo?.env?.CLAUDE_CONFIG_DIR || path.join(app.getPath('home'), '.claude'),
    codexDir: envInfo?.env?.CODEX_HOME || path.join(app.getPath('home'), '.codex'),
  };
});

handle('app:recheck', async () => { await ensureEnv(true); upkeep?.ensureModels(); return publicEnv(); });
// "Turn On Notifications" (the tour's last step). A web page's Notification.requestPermission can't do it: the window
// turns down every web permission, and macOS asks only when the app itself first posts a notification. So Canopy
// posts one, which brings up macOS's "Canopy would like to send notifications" the first time. When macOS has
// already been told no, the post fails: then System Settings opens at Notifications, where it can be turned on.
// On Windows the same is Settings > System > Notifications.
const NOTIFICATION_SETTINGS = notificationSettingsUrl();
handle('notifications:enable', () => new Promise((resolve) => {
  try {
    if (!Notification.isSupported()) { resolve({ error: `Notifications aren’t available on this ${machineWord()}.` }); return; }
    const n = new Notification({ title: 'Notifications are on', body: 'Canopy will tell you when a chat finishes or needs you.' });
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    n.on('show', () => done({ ok: true }));
    n.on('failed', (_e, err) => {
      log(`notifications: the system refused (${err})`);
      void shell.openExternal(NOTIFICATION_SETTINGS);
      done({ error: 'denied', settings: true });
    });
    n.show();
    // macOS may hold the first one while it asks: the answer comes later, and nothing here needs to wait for it.
    setTimeout(() => done({ ok: true, pending: true }), 4000);
  } catch (err) { log(`notifications: ${err?.message ?? err}`); resolve({ error: String(err?.message ?? err) }); }
}));

// Onboarding's "Setting Things Up": installs a tool the environment check didn't find, with its maker's own installer
// (src/installers.mjs), then checks again so everything that waits on it sees it. Only for a tool that is missing.
let installing = null;
handle('setup:install', async (engine) => {
  if (!isEngine(engine)) return { error: 'Not allowed.' };
  if (installing) return { error: 'Already installing.' };
  await ensureEnv();
  if (toolPath(engine, envInfo)) return { ok: true, env: publicEnv() };
  installing = installTool(engine, { env: envInfo?.env ?? process.env, log });
  try {
    const r = await installing;
    if (r.error) return r;
    await ensureEnv(true);
    return toolPath(engine, envInfo) ? { ok: true, env: publicEnv() } : { error: 'Installed, but Canopy can’t find it yet. Restart Canopy.' };
  } finally { installing = null; }
});

// ---------- Claude Code upkeep ----------
// Canopy does the upkeep of Claude Code itself: updates it in the background (never while a chat is working), repairs
// one too old to start, offers each model family at its newest and notices frames it doesn't understand yet.
// The SDK names the Claude Code it was built against: anything older gets updated right away.
const ENGINE_CLAUDE = (() => {
  try { return JSON.parse(readFileSync(path.join(ROOT, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), 'utf8')).claudeCodeVersion ?? null; }
  catch { return null; }
})();
// The `env` blocks of Claude Code's managed and user settings.json, which Claude Code applies to itself. Upkeep reads
// update opt-outs (DISABLE_AUTOUPDATER…) and privacy settings from there too. Re-read only when a file changes.
const settingsEnvCache = new Map(); // file -> { mtimeMs, env }
function settingsFileEnv(file) {
  try {
    const { mtimeMs } = statSync(file);
    const hit = settingsEnvCache.get(file);
    if (hit?.mtimeMs === mtimeMs) return hit.env;
    const e = JSON.parse(readFileSync(file, 'utf8'))?.env;
    const env = e && typeof e === 'object' ? Object.fromEntries(Object.entries(e).filter(([, v]) => typeof v === 'string')) : {};
    settingsEnvCache.set(file, { mtimeMs, env });
    return env;
  } catch { return {}; }
}
// What those two files set, managed over user, as in Claude Code.
function settingsEnv() {
  const dir = envInfo?.env?.CLAUDE_CONFIG_DIR || path.join(app.getPath('home'), '.claude');
  // Where Claude Code reads an administrator's settings: per system, as its docs give them (Windows: Program Files).
  const managed = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode/managed-settings.json'
    : process.platform === 'win32' ? path.win32.join(process.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json')
    : '/etc/claude-code/managed-settings.json';
  return { ...settingsFileEnv(path.join(dir, 'settings.json')), ...settingsFileEnv(managed) };
}
function claudeEnv() {
  if (!envInfo?.env) return null;
  // Managed wins over user, user over the shell, as in Claude Code.
  return { ...envInfo.env, ...settingsEnv() };
}
// Telemetry: one 'upkeep' event per run of `claude update`. Upkeep reports a run by stamping status.lastCheck, so a
// new stamp is a new run: nothing newer ('check', current), a new version installed ('update', from -> to), or a run
// that failed ('check', failed, with the version still installed). Runs it put off or skipped are not runs.
let upkeepSeen = 0;
function noteUpkeep(status) {
  const check = status?.lastCheck;
  if (!check || !Number.isFinite(check.at) || check.at === upkeepSeen) return;
  upkeepSeen = check.at;
  const update = check.result === 'updated' && status.lastUpdate?.at === check.at ? status.lastUpdate : null;
  telemetry.track('upkeep', { action: update ? 'update' : 'check', result: check.result, from: update ? update.from : check.version, to: update?.to });
}
function startUpkeep() {
  if (upkeep || stopped || !envInfo) return;
  upkeepSeen = loadState().upkeep?.lastCheck?.at ?? 0; // the last run of an earlier launch was reported then
  upkeep = new Upkeep({
    claude: () => ({ path: envInfo?.claudePath ?? null, env: claudeEnv(), version: envInfo?.version ?? null }),
    // After an update: read the version again (the path stays the same; it's a link to the newest install).
    refreshVersion: async () => {
      if (!envInfo?.claudePath) return null;
      const v = await claudeVersion(envInfo.claudePath, envInfo.env);
      if (v && envInfo) envInfo = { ...envInfo, version: v };
      return envInfo?.version ?? null;
    },
    // Models and Fast can differ by account, so the probe is launched like a chat on the account in use.
    probe: ({ path: claudePath, env }) => probeModels({ query, claudePath, env: accounts.envFor('claude', { base: env }), cwd: app.getPath('home') }),
    isBusy: anyWorking,
    engineVersion: ENGINE_CLAUDE,
    load: () => loadState().upkeep ?? null,
    save: (s) => saveState({ upkeep: s }),
    // The version it reports at start, and each new one after an update, has the account folders looked over.
    onChange: (status, note) => { send('upkeep:status', { ...status, note, codex: codexStatus(), antigravity: agy.upkeepStatus() }); accountFolders.onClaudeVersion(status.version); noteUpkeep(status); },
    log: (m) => log(`upkeep: ${m}`),
    // A throwaway copy (CANOPY_USER_DATA, for automated checks) never updates the real Claude Code on its own.
    schedule: !process.env.CANOPY_USER_DATA,
    ...upkeepNet,
  });
  upkeep.start();
}

// ---------- Codex upkeep ----------
// The same care for the user's Codex, by the same Upkeep class a second time (src/core/codex-upkeep.mjs): kept current
// with Codex's own `codex update`, only while no chat of either maker is working; one too old for Canopy is updated
// rather than the user being asked to; what its app-server sends that Canopy does not know yet is listed in Settings.
let codexNoUpdates = false; // the user's own "do not check for updates" in their Codex settings, read once at start-up
/** Codex's half of the upkeep status: null without Codex on this Mac. */
const codexStatus = () => (envInfo?.codexPath && codexUpkeep ? codexUpkeep.status() : null);
/** What the window is told: Claude Code's status, with Codex's as `codex` and Antigravity's as `antigravity`. */
const upkeepStatus = () => (upkeep ? { ...upkeep.status(), codex: codexStatus(), antigravity: agy.upkeepStatus() } : null);
// After an update: the path (a link the installer repoints, so it stays right; looked up again all the same) and the version.
async function refreshCodexVersion() {
  const env = envInfo?.env;
  if (!env) return null;
  const found = await findCodex({ ...env, CANOPY_CODEX_PATH: process.env.CANOPY_CODEX_PATH }).catch(() => null);
  const codexPath = found ?? envInfo?.codexPath ?? null;
  const v = codexPath ? await codexVersion(codexPath, env) : null;
  if (envInfo && codexPath) envInfo = { ...envInfo, codexPath, codexVersion: v ?? envInfo.codexVersion ?? null };
  return envInfo?.codexVersion ?? null;
}
function startCodexUpkeep() {
  if (codexUpkeep || stopped || !envInfo) return;
  codexUpkeep = new Upkeep({
    name: 'Codex',
    claude: () => ({ path: envInfo?.codexPath ?? null, env: envInfo?.env ?? null, version: envInfo?.codexVersion ?? null }),
    update: async (c) => {
      // First an install missing one of its parts (a helper deleted from beside Codex) is put back: a chat that hit it
      // is waiting, and a reinstall from Homebrew's own download is quick where `codex update` may take minutes.
      const fix = await repairCodexInstall({ codexPath: c.path, env: c.env });
      const r = await updateCodex({ codexPath: c.path, env: c.env });
      // From here on the new (or mended) Codex: the shared helper and every idle Codex chat let their old process go
      // (the next message resumes the conversation). A chat that is working is never touched. A new Codex can list
      // new models, so its list is read again now rather than when the five minutes are up (and a release shows up at once).
      if (r.result === 'updated' || fix.result === 'fixed') await restartIdleCodex({ service: codexService, sessions: () => chats?.manager.sessions() ?? [] });
      if (r.result === 'updated') codexModelsChanged();
      if (fix.result === 'fixed') return { ...r, fixed: fix.missing };
      // One that could not be put back is this check's failure, so Settings says what is missing.
      if (fix.result === 'failed' && r.result !== 'failed') return { result: 'failed', version: r.to ?? r.version ?? null, detail: fix.detail };
      return r;
    },
    refreshVersion: refreshCodexVersion,
    blocked: () => (codexNoUpdates ? CODEX_UPDATES_OFF : null),
    isBusy: anyWorking, // a chat of either maker
    engineVersion: CODEX_MIN_VERSION,
    load: () => loadState().codexUpkeep ?? null,
    save: (s) => saveState({ codexUpkeep: s }),
    onChange: (status, note) => { if (upkeep) send('upkeep:status', { ...upkeep.status(), codex: envInfo?.codexPath ? { ...status, note } : null, antigravity: agy.upkeepStatus() }); },
    log: (m) => log(`codex upkeep: ${m}`),
    // A throwaway copy (CANOPY_USER_DATA, for automated checks) never updates the real Codex on its own.
    schedule: !process.env.CANOPY_USER_DATA,
    ...upkeepNet,
  });
  // Before the first check: the version (asked for in the background at launch, so it may not be in yet) and the user's own switch.
  Promise.all([envInfo.codexVersion || !envInfo.codexPath ? null : refreshCodexVersion(), envInfo.codexPath ? codexUpdatesOff(codexService) : false])
    .then(([, off]) => { codexNoUpdates = off === true; })
    .catch(() => {})
    .finally(() => { if (!stopped) codexUpkeep?.start(); });
}
/** A Codex too old for Canopy cannot open a chat: the reply says so, and it is updated now (at most once every 10 minutes). */
function codexGate(resume, opts) {
  if (engineToOpen(resume, opts) !== 'codex' || !codexTooOld(envInfo?.codexVersion)) return null;
  startCodexUpkeep();
  codexUpkeep?.repair().catch(() => {});
  return { error: CODEX_TOO_OLD };
}
// The window may ask before the environment check is done: wait for it, so the answer is never an empty one.
// `which`: the engine whose tool it is ('codex' for Codex's switch and its "Check now"); left out, Claude Code's.
// An engine Canopy does no upkeep for yet has nothing to check or switch.
const upkeepOf = (which) => (isEngine(which) ? { claude: upkeep, codex: codexUpkeep, antigravity: agy.upkeep }[which] ?? null : upkeep);
handle('upkeep:status', async () => { if (!envInfo) await ensureEnv(); startUpkeep(); startCodexUpkeep(); agy.startUpkeep(); return upkeepStatus(); });
handle('upkeep:check', async (which) => { await upkeepOf(which)?.update({ force: true, reason: 'manual' }); return upkeepStatus(); });
handle('upkeep:auto', async (on, which) => { upkeepOf(which)?.setAutoUpdate(on === true); return upkeepStatus(); });
handle('upkeep:clear-drift', async () => { upkeep?.clearDrift(); codexUpkeep?.clearDrift(); agy.upkeep?.clearDrift(); return upkeepStatus(); });

// ---------- Canopy's own updates ----------
// Canopy keeps itself current as well (src/core/app-update.mjs): it reads a small feed on the newest GitHub release,
// downloads a newer version in the background, and installs it on "Restart to update" or when Canopy is next quit.
// A release can also be required: the window then shows "Update required" until it is installed.
// Never from source (there is no app to replace) and never in an automated run (CANOPY_USER_DATA), unless that run
// names a feed on this Mac to rehearse an update with: CANOPY_UPDATE_FEED=http://127.0.0.1:8765/latest.json. A
// rehearsal may also name the copy to replace (CANOPY_UPDATE_INSTALL_PATH); otherwise it is the app that is running.
// Update stats (app_update in src/telemetry/schema.mjs): where each update got to, and why one stopped, so a Canopy
// that doesn't update can be explained instead of guessed at. Only steps and codes: never a path or an address.
// A check that finds nothing new is reported once per launch; anything else every time it happens.
const inApps = () => { try { return app.isInApplicationsFolder(); } catch { return null; } };
let startNote = null; // see app-update:status
let updateSeen = { check: null, ready: null, required: null, error: null, quietSent: false };
function trackUpdate(action, status, extra = {}) {
  const st = status ?? appUpdate.status();
  telemetry.track('app_update', {
    action, from: app.getVersion(), required: !!st.required, can_install: st.canInstall !== false,
    ...(inApps() != null && { in_apps: inApps() }), ...extra,
  });
}
function reportUpdate(st, note) {
  try {
    if (!st?.supported) return;
    if (note?.kind === 'updated') trackUpdate('installed', st, { to: note.version });
    if (note?.kind === 'rolled-back') trackUpdate('rolled_back', st, { to: note.version, error: 'did-not-start' });
    const at = st.lastCheck?.at ?? null;
    if (at && at !== updateSeen.check) {
      updateSeen.check = at;
      const result = st.lastCheck.result === 'failed' ? 'failed' : st.required ? 'required' : st.lastCheck.result === 'available' ? 'available' : 'current';
      if (result !== 'current' || !updateSeen.quietSent) trackUpdate('checked', st, { result, ...(st.available && { to: st.available }), ...(st.error && { error: st.error }) });
      if (result === 'current') updateSeen.quietSent = true;
    }
    if (st.required && st.required.version !== updateSeen.required) {
      updateSeen.required = st.required.version;
      trackUpdate('screen_shown', st, { to: st.required.version, ...(st.canInstall === false && { error: 'location' }) });
    }
    if (st.ready && st.ready !== updateSeen.ready) { updateSeen.ready = st.ready; trackUpdate('downloaded', st, { to: st.ready }); }
    if (st.error && st.state === 'idle' && st.error !== updateSeen.error && st.lastCheck?.result !== 'failed') {
      trackUpdate('failed', st, { error: st.error, ...(st.available && { to: st.available }) });
    }
    updateSeen.error = st.error ?? null;
  } catch { /* stats never get in the way of an update */ }
}
const TEST_FEED = localFeed(process.env.CANOPY_UPDATE_FEED);
let requiredInstall = false; // "Update required" was answered: install as soon as it is downloaded and no chat is working
const WINDOWS = process.platform === 'win32';
// Canopy.app, from Canopy.app/Contents/MacOS/Canopy; on Windows the folder Canopy.exe is in.
const updateAppPath = (TEST_FEED && process.env.CANOPY_UPDATE_INSTALL_PATH) || (WINDOWS ? path.dirname(process.execPath) : path.resolve(process.execPath, '..', '..', '..'));
const appUpdate = new AppUpdater({
  current: app.getVersion(), bundleId: APP_ID, feedUrl: TEST_FEED ?? feedUrl(), sameFolder: !!TEST_FEED,
  // Windows keeps downloads out of the roaming %APPDATA%, on the app's own drive (updatesFolder says why).
  dir: updatesFolder({ userData: app.getPath('userData'), ownDataFolder: !!process.env.CANOPY_USER_DATA, appPath: updateAppPath }), notesUrl: (v) => notesUrl(v),
  downloadUrl: WINDOWS ? windowsDownloadUrl(process.arch) : downloadUrl(),
  appPath: updateAppPath,
  exeName: EXE_NAME, uninstallKey: UNINSTALL_KEY,
  fetch: (url, init) => net.fetch(url, init), // Chromium's network stack: the computer's own proxy and certificates
  off: process.platform !== 'darwin' && !WINDOWS ? 'platform' : IS_DEV ? 'source' : process.env.CANOPY_USER_DATA && !TEST_FEED ? 'automated' : null,
  load: () => loadState().appUpdate ?? null,
  save: (s) => saveState({ appUpdate: s }),
  onChange: (status, note) => { if (note) startNote = note; send('app-update:status', { ...status, note: note ?? null }); reportUpdate(status, note); if (requiredInstall) setTimeout(maybeInstallRequired, 0); },
  log: (m) => log(`update: ${m}`),
  ...(TEST_FEED && { firstCheckMs: 3000 }),
});
updateSeen.check = appUpdate.status().lastCheck?.at ?? null; // the last run's check was reported by that run
// The word about the install this start confirmed ("updated", "rolled back") is sent as the page finishes loading, which
// can be before the window's code is listening. The window's first ask for the status gets it instead, once.
handle('app-update:status', async () => { const note = startNote; startNote = null; return { ...appUpdate.status(), note }; });
const updateStatus = (status) => ({ ...status, note: null });
handle('app-update:check', async () => updateStatus(await appUpdate.check({ manual: true })));       // Settings: Check for Updates
handle('app-update:download', async () => updateStatus(await appUpdate.check({ download: true, retry: true }))); // Download pressed: get this one
handle('app-update:auto', async (on) => updateStatus(appUpdate.setAuto(on === true)));
// "Update required": download it if that has not happened yet, then install as soon as nothing would be cut off. The
// same restart as any other (restartGate): it waits for working chats, helpers and queued follow-ups, and for chats
// waiting on you, which the screen lets you go and answer (it never answers for you). Only the version required, as
// downloaded and still offered, goes in. `retry`: the button was pressed, so this is a fresh attempt, a version that
// did not start before included; the screen opening by itself is not one.
function maybeInstallRequired() {
  const st = appUpdate.status();
  if (requiredInstall && st.ready && st.ready === st.required?.version) restartGate.arm('required');
  else restartGate.disarm('required');
}
handle('app-update:required', async (opts) => {
  const retry = opts?.retry === true;
  requiredInstall = true;
  await appUpdate.fetchRequired({ retry });
  maybeInstallRequired();
  return { ...appUpdate.status(), note: null };
});
// "Not now": nothing waits for the required update any more (it comes back after a while, and on the next launch).
handle('app-update:required-cancel', async () => { requiredInstall = false; maybeInstallRequired(); trackUpdate('not_now', null, { ...(appUpdate.status().required && { to: appUpdate.status().required.version }), ...(appUpdate.status().canInstall === false ? { error: 'location' } : appUpdate.status().error ? { error: appUpdate.status().error } : {}) }); return { ...appUpdate.status(), note: null }; });

// What Codex needs before it can use the Mac (src/computer-use.mjs), for Settings → Codex and for a failed step's
// "Open Settings". Reads through Codex's own calls; the panes it opens are a fixed list; `turn-on` is Codex's own
// config call and runs only when its button is clicked.
const computerUse = createComputerUse({
  service: codexService, codexHome: () => envInfo?.env?.CODEX_HOME || path.join(app.getPath('home'), '.codex'),
  openExternal: (url) => shell.openExternal(url),
  openApp: (bundleId) => new Promise((resolve, reject) => execFile('/usr/bin/open', ['-b', bundleId], { timeout: 5000 }, (err) => (err ? reject(err) : resolve()))),
  version: (plist) => new Promise((resolve) => execFile('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist], { timeout: 3000 }, (err, out) => resolve(err ? null : String(out).trim() || null))),
  log,
});
handle('background-chrome:settings', () => new Promise((resolve) => {
  // Windows: Chrome from where its installer put it, brought up with no page. Chrome takes no chrome:// address from
  // its command line off ChromeOS, so it cannot be sent to the setting: the answer is always false, and the card shows
  // the address to paste (the Connectors row, where to go).
  if (process.platform === 'win32') {
    const exe = chromeExe();
    if (!exe) return resolve(false);
    try {
      const proc = spawn(exe, [], { detached: true, stdio: 'ignore' });
      proc.once('error', () => resolve(false));
      proc.once('spawn', () => { proc.unref(); resolve(false); });
    } catch { resolve(false); }
    return;
  }
  if (process.platform !== 'darwin') return resolve(false);
  execFile('/usr/bin/open', ['-b', 'com.google.Chrome', CHROME_SETUP_URL], { timeout: 5000 }, (error) => resolve(!error));
}));

handle('computer-use:status', async () => { if (!envInfo) await ensureEnv(); return envInfo?.codexPath ? computerUse.status() : null; });
handle('computer-use:pane', async (key) => computerUse.openPane(String(key ?? '')));
handle('computer-use:turn-on', async () => { const r = await computerUse.turnOn(); return { ...r, status: await computerUse.status() }; });
handle('computer-use:codex-app', async () => computerUse.openCodexApp());

// ---------- Telemetry: what the window may ask ----------
// The window's own events (a feature used, a setting changed, a widget, a connector added) are checked here in the
// main process against the same allowlist as everything else, and those four kinds are all the window may send: an
// error, a day's counts or a milestone can only come from main itself. The Settings page reads the status, flips the
// switch, sets the name and lists what was sent; every change is pushed back on 'telemetry:status'. The first-launch
// notice says when it is on screen and when it has been answered.
handle('telemetry:track', async (event, props) => { telemetry.trackFromWindow(event, props); return { ok: true }; });
handle('telemetry:status', async () => { await telemetry.init(); return telemetry.status(); });
handle('telemetry:set', async (patch) => {
  if (typeof patch?.name === 'string') telemetry.setName(patch.name);
  if (typeof patch?.enabled === 'boolean') telemetry.setEnabled(patch.enabled);
  await telemetry.init();
  return telemetry.status();
});
handle('telemetry:recent', async () => telemetry.recent());
handle('telemetry:notice-shown', async () => { telemetry.markNoticeShown(); await telemetry.init(); return telemetry.status(); });
// The window has put the first-launch notice up. A new install sends nothing until that notice has been answered, or
// has been on screen for ten minutes of Canopy being open (telemetry counts them from here, across launches).
handle('telemetry:notice-up', async () => { telemetry.noticeOnScreen(); return { ok: true }; });
telemetry.onStatus((status) => send('telemetry:status', status));

// ---------- Telemetry: the daily summary ----------
// One `day_summary` per finished local day: how many messages went out from Canopy and from the other tools people
// use Claude Code and Codex in (the terminal, the desktop apps, editors), counted from the history both keep on this
// Mac (src/telemetry/summary.mjs). It is the number telemetry is for: is Canopy becoming where this person works.
// The reading happens in a process of its own at low priority, at most once an hour, and nothing of a chat comes
// back from it but counts. The first run also sends the 30 days before it.
const daySummary = createSummaryScheduler({
  track: telemetry.track, state: telemetry.state,
  // A day's event has an id made from the install and the date, so a day sent twice (a quit at the wrong instant) is stored once.
  installId: () => telemetry.status().installId,
  activeMinutesFor: (date) => telemetry.activeMinutes(date),
  installedAt: () => canopySince,
  // Sharing off, an automated run, or nowhere to send: nothing is read, and those days are not sent afterwards.
  enabled: () => telemetry.status().sending,
  // A day on which sharing was off is never sent, also once it is back on; and after sharing has been off at all,
  // neither is the month from before Canopy.
  offDays: () => telemetry.offDays(),
  summarize: ({ fromDate, toDate, signal }) => summarizeDays({
    fromDate, toDate, signal,
    // Every folder Claude Code may keep its history in on this Mac: its usual one, and the one the shell points it to.
    claudeDirs: [path.join(app.getPath('home'), '.claude'), envInfo?.env?.CLAUDE_CONFIG_DIR].filter(Boolean),
    codexHome: envInfo?.env?.CODEX_HOME || path.join(app.getPath('home'), '.codex'),
    canopySessionIds: telemetry.canopySessions(),
    canopyChatsDir: looseChatsDir(),
    canopyBeforeIds: beforeTheList(),
    cacheFile: path.join(app.getPath('userData'), 'telemetry', 'summary-cache.json'),
  }),
  log: (m) => log(`telemetry: ${m}`),
});
// When Canopy first ran on this Mac (ms). For anyone who got Canopy with usage stats in it, that is telemetry's own
// first run. A Mac that had Canopy before then says so by the age of its data folder. Days before it are the summary's
// "before Canopy" baseline.
let canopySince = null;
async function findCanopySince() {
  const firstRun = Date.parse(telemetry.firstRunAt() ?? '');
  let made = NaN;
  try { made = (await stat(app.getPath('userData'))).birthtimeMs; } catch { /* no folder to ask */ }
  // A disk that keeps no creation time says 0, or a later time than the real one: only an earlier date is believed.
  canopySince = made > 0 && made < firstRun ? made : Number.isFinite(firstRun) ? firstRun : null;
}
// The stretch when Canopy was already in use here and not yet listing its conversations (the list began with usage
// stats): a chat it ran then is on no list, and is told by when it was written. Only a Mac that had Canopy before
// usage stats has such a stretch. On a first launch the data folder is made a moment before telemetry's files; that
// moment is not one. Both ends are saved once and never move: the summary's cache depends on them.
function beforeTheList() {
  const firstRun = Date.parse(telemetry.firstRunAt() ?? ''), until = Date.parse(telemetry.canopySessionsSince() ?? '');
  return canopySince && firstRun - canopySince > 60_000 && until > canopySince ? { from: canopySince, until } : undefined;
}

/** A project was opened: chats already open in it that were held back as untrusted start again, trusted. */
function projectsTrusted() {
  for (const s of chats?.manager.sessions() ?? []) { try { s.recheckTrust?.(); } catch (err) { log(`trust recheck: ${err?.message ?? err}`); } }
}

handle('folder:pick', async () => {
  const r = await pickDialog({ properties: ['openDirectory', 'createDirectory'] });
  const dir = r.filePaths[0];
  if (r.canceled || !dir) return null;
  await saveState({ lastFolder: dir, projects: [dir, ...(loadState().projects ?? []).filter((p) => p !== dir)] });
  projectsTrusted();
  return dir;
});

// "+" in the composer: native picker (fast, attached to the window). Images come back as data;
// other files come back as paths for @-mentions.
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
// An image is inlined up to about 5 MB once encoded for sending. A larger one goes as a path instead,
// and Claude Code reads it itself: nothing that size crosses to the page and back.
const MAX_IMAGE_BYTES = Math.floor(5 * 1024 * 1024 * 3 / 4);
handle('files:pick', async (cwd) => {
  // A chat with no project lives in Canopy's own (empty) chats folder: start where the user last was instead.
  const r = await pickDialog({ defaultPath: cwd && cwd !== (await chatsDir()) ? cwd : undefined, properties: ['openFile', 'multiSelections'] });
  if (r.canceled) return { images: [], paths: [] };
  const picked = await Promise.all(r.filePaths.map(async (f) => {
    const mediaType = IMAGE_TYPES[path.extname(f).slice(1).toLowerCase()];
    if (!mediaType) return { path: f };
    try {
      if ((await stat(f)).size > MAX_IMAGE_BYTES) return { path: f };
      return { image: { mediaType, data: (await readFile(f)).toString('base64'), name: path.basename(f) } };
    } catch { return { path: f }; }
  }));
  return { images: picked.flatMap((p) => (p.image ? [p.image] : [])), paths: picked.flatMap((p) => (p.path ? [p.path] : [])) };
});

/** Whether a chat's title is just its first message (whole or cut short with "…"). */
const samePrompt = (a, b) => {
  const n = (x) => String(x ?? '').replace(/…$/, '').replace(/\s+/g, ' ').trim();
  const x = n(a), y = n(b);
  return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
};

const importedChats = () => loadState().importedChats ?? {};
function updateImportedChat(id, fields) {
  const entries = importedChats();
  if (id && entries[id]) saveState({ importedChats: { ...entries, [id]: { ...entries[id], ...fields } } });
}

// Editing the first prompt or switching engines gives the same conversation a new session ID.
function inheritImport(previousId, id, engine) {
  const entries = importedChats();
  if (!entries[previousId] || !id || entries[id]) return;
  const row = { ...entries[previousId], id, updated: Date.now() };
  // A Claude chat's row names no engine; another engine's names its own.
  if (engine !== 'claude' && isEngine(engine)) row.engine = engine;
  else delete row.engine;
  saveState({ importedChats: { ...entries, [id]: row } });
}

function sidebarFolders() {
  // Resuming an imported chat opens its original folder without listing its neighbors as a new project.
  const currentImport = importedChats()[current?.sessionId ?? loadState().lastSession];
  return [...new Set([...(loadState().projects ?? []), looseChatsDir(), !currentImport && currentCwd].filter(Boolean))];
}

const FOLDER_SESSIONS_TTL_MS = 1500;
const FOLDER_SESSIONS_MAX = 64;
const SESSION_TAIL_CONCURRENCY = 16;
const folderSessionsCache = new Map(); // dir -> { at: number | null, promise: Promise<object[]> }

// Listing with worktrees makes the SDK shell out to git for every folder; only pay for that when linked worktrees exist.
async function hasWorktrees(dir) {
  try {
    const dotGit = path.join(dir, '.git');
    if ((await stat(dotGit)).isFile()) return true;
    return (await readdir(path.join(dotGit, 'worktrees'))).length > 0;
  } catch { return false; }
}

function invalidateFolderSessions() {
  folderSessionsCache.clear();
}

function listFolderSessions(dir) {
  const hit = folderSessionsCache.get(dir);
  if (hit && (hit.at === null || Date.now() - hit.at < FOLDER_SESSIONS_TTL_MS)) return hit.promise;
  const entry = { at: null, promise: null };
  entry.promise = (async () => {
    try {
      const rows = await listSessions({ dir, limit: 60, includeWorktrees: await hasWorktrees(dir) });
      return (Array.isArray(rows) ? rows : []).map((s) => ({ ...s, sessionCwd: typeof s.cwd === 'string' ? s.cwd : null, cwd: dir }));
    } catch { return []; }
  })().then((rows) => { entry.at = Date.now(); return rows; });
  folderSessionsCache.delete(dir);
  folderSessionsCache.set(dir, entry);
  while (folderSessionsCache.size > FOLDER_SESSIONS_MAX) folderSessionsCache.delete(folderSessionsCache.keys().next().value);
  return entry.promise;
}

async function folderSessions(dirs) {
  const unique = [...new Set((Array.isArray(dirs) ? dirs : []).filter((d) => typeof d === 'string' && d))];
  const lists = await Promise.all(unique.map((dir) => listFolderSessions(dir)));
  const byId = new Map();
  for (const row of lists.flat()) {
    if (!row?.sessionId) continue;
    const prev = byId.get(row.sessionId);
    if (!prev || (prev.sessionCwd !== prev.cwd && row.sessionCwd === row.cwd)) byId.set(row.sessionId, row);
  }
  return [[...byId.values()]];
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const historyImport = new ChatImport({
  claude: (since) => claudeImportRows(since, listSessions),
  codex: (since) => envInfo?.codexPath ? codexImportRows(since, codexService) : [],
  // agy's own chats, as agy lists them (never its files); Canopy's scratch sessions are not among them.
  antigravity: (since) => envInfo?.agyPath ? agyImportRows(since, agyService, { scratch: agyService.where() }) : [],
  known: async () => {
    const dirs = sidebarFolders();
    const claude = (await folderSessions(dirs)).flat().map((s) => s.sessionId);
    const codex = codexChats.rows(dirs, { chatsDir: looseChatsDir() }).map((s) => s.id);
    const agy = agyChats.rows(dirs, { chatsDir: looseChatsDir() }).map((s) => s.id);
    return new Set([...claude, ...codex, ...agy, ...superseded(), ...handoffs.hidden()]);
  },
  load: importedChats,
  save: async (entries) => {
    const previous = importedChats();
    try { await saveState({ importedChats: entries }, { reportFailure: true }); }
    catch (err) {
      // Keep any renames or messages on earlier imports that arrived while writing.
      const restored = { ...importedChats() };
      for (const id of Object.keys(entries)) if (!previous[id]) delete restored[id];
      await saveState({ importedChats: restored });
      throw err;
    }
    send('sessions:changed');
  },
});
handle('sessions:import-preview', (day, archived) => historyImport.preview(day, archived));
handle('sessions:import', (token) => historyImport.commit(token));

// All sessions across every project (or one project when cwd is given).
handle('sessions:list', async (cwd, ids) => {
  const heads = handoffs.headsByPreviousId();
  const { pinned, retained, previousIds } = resolveSidebarPins(cwd ? [] : ids, heads);
  if (!cwd) sidebarPins = retained;
  const dirs = cwd ? [cwd] : sidebarFolders();
  const gone = superseded();
  const hidden = new Set([...gone, ...heads.keys()]);
  const sessions = await includePinnedClaude((await folderSessions(dirs)).flat(), pinned, {
    hidden, known: id => codexChats.has(id) || agyChats.has(id) || !!importedChats()[id], getSessionInfo,
  });
  // "updated" = when you last wrote to the chat, so the sidebar only reorders when you send something: never because a
  // chat in the background replied or finished. Before your first message lands, its last message, then the file's
  // mtime (which Claude Code bumps with bookkeeping when a background chat's process starts or stops; last-active.mjs).
  const claude = await mapLimit(sessions.filter((s) => !gone.has(s.sessionId)), SESSION_TAIL_CONCURRENCY, async (s) => {
    // false: the title is still just your first message (the window waits for a name). Claude Code's first "summary" of a
    // new chat is that message itself (cut short), so it doesn't count.
    const named = !!(s.customTitle || (s.summary && !samePrompt(s.summary, s.firstPrompt)));
    const fileDir = s.sessionCwd || s.cwd;
    const [promptAt, preview] = await Promise.all([lastPrompt(s.sessionId, fileDir), lastReply(s.sessionId, fileDir)]);
    const updated = promptAt ?? (await lastActive(s.sessionId, fileDir)) ?? s.lastModified;
    return {
      id: s.sessionId,
      // never the digest a moved chat's first message carried. A name is shown in Title Case; your first message as you typed it.
      title: named ? titleCase(sessionTitle(s)) : sessionTitle(s),
      named,
      updated, branch: s.gitBranch ?? null, cwd: s.cwd ?? null,
      preview, // the sidebar's second line for a chat that isn't open
    };
  });
  // Codex chats, from Canopy's own lists (the ones started here, and the ones Codex lists from its app and the terminal):
  // no process is asked, so they add nothing to the wait. A Codex chat with no project is listed under Chats.
  const codex = codexChats.rows(dirs, { pinned, chatsDir: await chatsDir() }).map((r) => (r.named === false ? r : { ...r, title: titleCase(r.title) }));
  // Antigravity chats the same way (src/agy-chats.mjs): the ones started here and the ones agy lists from the terminal.
  const agy = agyChats.rows(dirs, { pinned, chatsDir: await chatsDir() }).map((r) => (r.named === false ? r : { ...r, title: titleCase(r.title) }));
  // A chat moved between makers is one row: the session it runs on now (src/handoffs.mjs).
  const drafts = Object.entries(loadState().chatForks ?? {}).filter(([id, f]) => id === f.draftId && (pinned.has(id) || dirs.includes(f.cwd)))
    .map(([id, f]) => ({ id, title: f.title, updated: f.at, named: true, cwd: f.cwd, branch: null, ...(f.engine !== 'claude' && isEngine(f.engine) && { engine: f.engine }) }));
  const rows = withImportedRows([...drafts, ...claude, ...codex, ...agy], importedChats(), {
    cwd, chatsDir: looseChatsDir(), hidden, codexEntry: id => codexChats.get(id), agyEntry: id => agyChats.get(id),
  });
  if (!cwd) {
    const roots = new Map();
    memoryRecents = rows.filter((r) => r.cwd && !r.loose && !hidden.has(r.id) && !r.id.startsWith('fork-draft-'))
      .sort((a, b) => b.updated - a.updated).slice(0, 400)
      .map(({ id, cwd, title, preview }) => {
        if (!roots.has(cwd)) roots.set(cwd, projectOf(cwd));
        return { id, cwd, project: roots.get(cwd), title: title?.slice(0, 200), preview: preview?.slice(0, 300) };
      });
    homeRecents = rows.filter(r => r.cwd).map(({ id, cwd: dir, title, updated }) => ({ id, dir, title, updated })).sort((a, b) => b.updated - a.updated);
    homeWindow?.webContents.send('home:recents', homeRecents);
  }
  return cwd ? rows : rows.map((row) => previousIds.has(row.id) ? { ...row, previousIds: previousIds.get(row.id) } : row);
});

// Projects is the user's sidebar list. Opening a pinned chat doesn't add its folder back.
handle('projects:list', async () => loadState().projects ?? []);
handle('projects:add', async (dir) => {
  const projects = [dir, ...(loadState().projects ?? []).filter((p) => p !== dir)];
  await saveState({ projects });
  projectsTrusted();
  return projects;
});
// Your own order, from dragging projects in the sidebar.
handle('projects:reorder', async (dirs) => {
  const projects = [...new Set((Array.isArray(dirs) ? dirs : []).filter((d) => typeof d === 'string' && d))];
  await saveState({ projects });
  return projects;
});
handle('projects:remove', async (dir) => {
  const projects = (loadState().projects ?? []).filter((p) => p !== dir);
  await saveState({ projects });
  return projects;
});

handle('session:fork', async ({ id: parentId, cwd, before, segment } = {}) => {
  try {
    if (typeof parentId !== 'string' || (before != null && typeof before !== 'string')) throw new Error('Choose a saved chat to fork.');
    const id = before && segment ? segment : parentId;
    if (id !== parentId && !handoffs.thread(parentId)?.ids.has(id)) throw new Error('That message no longer belongs to this chat.');
    const live = chats?.manager.find({ sessionId: id });
    const session = live?.session;
    cwd ??= chats?.status.get(live?.sid)?.cwd ?? session?.cwd;
    if (!cwd || !path.isAbsolute(cwd)) throw new Error('The chat’s project could not be found.');
    if (forkInfo(id)?.draftId === id) throw new Error('Send the first message before forking this draft.');
    const engine = engineToOpen(id);
    const account = session ? session.accountId ?? null : engine === 'codex' ? codexChats.accountOf(id) : engine === 'antigravity' ? agyChats.accountOf(id) : accounts.pin('claude');
    const parentEngine = engineToOpen(parentId);
    const parent = parentEngine === 'codex' ? codexChats.titleOf(parentId) : parentEngine === 'antigravity' ? agyChats.titleOf(parentId) : sessionTitle(await getSessionInfo(parentId, { dir: cwd }));
    const sourceTitle = importedChats()[parentId]?.title || parent || 'Chat';
    const title = `Fork of ${sourceTitle}`.slice(0, 120);
    const runCwd = session?.cwd ?? (engine === 'antigravity' ? agyChats.folderOf(id) : codexChats.folderOf(id)) ?? cwd;
    let result;
    let stitch = null; // an Antigravity fork: the messages of the chat it came from that it is shown with
    if (engine === 'claude') result = await forkClaudeChat({ id, cwd, before, session, title });
    else if (engine === 'antigravity') {
      // agy's own copy of the chat when it can make one that holds all of it, else a draft carrying a digest
      // (chat-forks.mjs). The copy is made on the helper, so only for a chat on the sign-in agy holds.
      if (!envInfo?.agyPath) throw new Error('Antigravity could not be found.');
      const events = await agyChats.history(id, { session });
      const helper = agyHelperFor(account);
      // A cut is counted in your messages as Canopy shows the chat; the ones ahead of its own session (an earlier edit's
      // kept part) are read from there, not copied, so agy is asked for the rest. A cut inside them takes the digest.
      const shown = events.filter((ev) => ev?.kind === 'user-text').length;
      const own = () => agyChats.ownCount(id, { session });
      const ownKeep = (keep, mine) => (mine == null ? 0 : keep - (shown - mine));
      result = await forkAgyChat({
        events, before, session, cwd: runCwd, mode: session?.mode ?? null, model: session?.model ?? agyChats.get(id)?.model ?? null,
        redact: (text) => makeRedactor(envInfo?.env)(text),
      }, helper ? {
        copy: async (cut) => {
          if (!cut) return forkAgySession(helper, id, { cwd: runCwd });
          const keep = ownKeep(cut.keep, await own());
          return keep >= 1 ? forkAgySession(helper, id, { cwd: runCwd, keep }) : { ok: false, code: 'nothing-kept' };
        },
        verify: async (copy, cut) => {
          const [theirs, mine] = await Promise.all([agyChats.ownCount(copy, { cwd: runCwd }), own()]);
          return theirs != null && mine != null && theirs === (cut ? ownKeep(cut.keep, mine) : mine);
        },
      } : {});
      stitch = result.copied ? agyChats.stitchOf(id) : result.kept ? await agyChats.stitchAt(id, result.kept) : null;
    }
    else if (engine !== 'codex') throw new Error('This chat can’t be forked yet.');
    else {
      if (!envInfo?.codexPath) throw new Error('Codex could not be found.');
      const launch = accounts.launchFor('codex', { account, base: codexEnv(envInfo.env) });
      // A dedicated helper owns only the new thread. Closing it releases its writer lock before opening the child.
      const proc = new CodexProcess({ codexPath: envInfo.codexPath, env: launch.env, config: launch.config, cwd: runCwd, appVersion: app.getVersion() }).start();
      try { result = await forkCodexChat({ id, cwd: runCwd, before, session, title, loadImage: async file => {
        if (typeof file !== 'string' || !path.isAbsolute(file)) return null;
        const info = await stat(file).catch(() => null);
        if (!info?.isFile() || info.size > MAX_IMAGE_BYTES) return null;
        const bytes = await readFile(file);
        const mediaType = pictureType(bytes);
        return mediaType ? { mediaType, data: bytes.toString('base64') } : null;
      } }, (method, params) => proc.request(method, params)); }
      finally { await proc.shutdown(); }
    }
    const child = result.id ?? `fork-draft-${randomUUID()}`;
    const settings = {};
    for (const key of ['permissionMode','model','effort','fast','codeMode','ultracode']) {
      const v = session?.settings?.[key];
      if (v != null) settings[key] = v;
    }
    settings.permissionMode = session?.mode ?? settings.permissionMode ?? (await userPrefs()).defaultMode;
    settings.model ??= session?.model ?? result.model ?? (engine === 'antigravity' ? agyChats.get(id)?.model : codexChats.get(id)?.model);
    const meta = {
      from: parentId, sourceTitle, title, cwd, runCwd, engine, account, settings, at: Date.now(), ...(!result.id && { draftId: child }),
      // An Antigravity draft's first message carries the digest; it is read with the messages it was forked with.
      ...(!result.id && typeof result.handoff === 'string' && { handoff: result.handoff }), ...(stitch && { stitch }),
    };
    const savedTools = loadState().chatTools;
    const chatTools = result.id && rememberTools(savedTools, child, startedWith(savedTools, id));
    const imported = importedChats()[parentId];
    await saveState({
      chatForks: { ...loadState().chatForks, [child]: meta },
      ...(chatTools && { chatTools }),
      ...(imported && { importedChats: { ...importedChats(), [child]: { ...imported, engine, id: child, title, named: true, updated: meta.at } } }),
    });
    if (engine === 'claude' && result.id) invalidateFolderSessions();
    if (engine === 'codex' && result.id) codexChats.rememberFork(child, meta);
    if (engine === 'antigravity' && result.id) agyChats.rememberFork(child, meta);
    send('sessions:changed');
    return { id: child, cwd, draft: result.draft };
  } catch (e) { return { error: String(e?.message || 'Could not fork this chat.') }; }
});

handle('session:rename', async (id, title, cwd) => {
  const fork = forkInfo(id);
  if (fork?.draftId === id) {
    updateImportedChat(id, { title });
    await saveState({ chatForks: { ...loadState().chatForks, [id]: { ...fork, title } } });
    return { ok: true };
  }
  if (codexChats.has(id)) {
    const r = await codexChats.rename(id, title, chats?.manager.find({ sessionId: id })?.session);
    if (!r.ok) log(`codex rename: ${r.message ?? r.code}`); // Canopy's own list has the name either way
    updateImportedChat(id, { title });
    chats?.setTitle(id, title);
    return { ok: true };
  }
  // ACP has no call to name a chat: the name is Canopy's own, and agy keeps its own in the terminal.
  if (agyChats.has(id)) {
    const r = await agyChats.rename(id, title, chats?.manager.find({ sessionId: id })?.session);
    if (!r.ok) log(`agy rename: ${r.message ?? r.code}`);
    updateImportedChat(id, { title });
    chats?.setTitle(id, title);
    return { ok: true };
  }
  // The chat's running Claude Code, if any, must hear it: it would write its old name back over a name saved behind its back.
  await renameChat(chats?.manager.find({ sessionId: id })?.session, id, title, cwd, renameSession);
  invalidateFolderSessions();
  updateImportedChat(id, { title });
  chats?.setTitle(id, title); // notifications, Home and the menu bar use the new name too
  return { ok: true };
});
handle('session:mcp', async () => (current ? current.mcpStatus() : []));
// Settings → Connectors → Sign In: the running Claude Code starts the sign-in and Canopy opens its page in the browser.
// No Claude chat running (or a Claude Code too old to do it): the window falls back to Claude Code's /mcp screen.
handle('session:mcp-signin', async (name) => {
  if (!current?.mcpSignIn) return { ok: false, code: 'no-session' };
  const r = await current.mcpSignIn(name);
  if (r.ok && r.authUrl) await shell.openExternal(r.authUrl);
  return r;
});
// Runs with the user's shell environment: a Dock launch only has the system PATH, and with it a different git.
const git = (cwd, args) => new Promise((resolve) => execFile('git', args, { cwd, timeout: 3000, env: envInfo?.env ?? process.env },
  (err, out) => resolve(err ? null : String(out).trim() || null)));
handle('git:info', async (cwd) => {
  const [symbolic, remote] = await Promise.all([git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']), git(cwd, ['config', '--get', 'remote.origin.url'])]);
  const branch = symbolic ?? await git(cwd, ['rev-parse', '--short', 'HEAD']); // detached HEAD: the commit, not "HEAD"
  // git@github.com:Owner/repo.git or https://github.com/Owner/repo(.git) → Owner/repo
  const repo = remote ? remote.replace(/\.git$/, '').replace(/^.*[:/]([^/:]+\/[^/]+)$/, '$1') : null;
  return { branch, repo, remote };
});
let restartAnswer = null;
// The page that was asked can no longer answer (it hung, crashed or reloaded): drop the question, so the next
// ⌘Q or close asks again instead of waiting on an answer that will never come.
const dropQuestion = () => { const a = restartAnswer; restartAnswer = null; a?.('cancel'); };
// The Dock badge: the window counts it from what its sidebar shows (chats waiting on you + unread ones); the host's own
// count is only a stand-in until the window has said.
let badgeFromWindow = false;
// On Windows there is no Dock: the same count shows as a small dot over Canopy's taskbar button (src/window-chrome.mjs).
let taskbarDot = null;
function setDockBadge(n) {
  try { app.dock?.setBadge(n > 0 ? String(n) : ''); } catch { /* no Dock */ }
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    taskbarDot ??= nativeImage.createFromBitmap(dotBitmap(32), { width: 32, height: 32, scaleFactor: 2 });
    win.setOverlayIcon(n > 0 ? taskbarDot : null, n > 0 ? dotLabel(n) : '');
  } catch (err) { log(`taskbar dot: ${err?.message ?? err}`); }
}
ipcMain.on('app:badge', (e, n) => {
  if (!fromApp(e) || !Number.isFinite(n)) return;
  badgeFromWindow = true;
  setDockBadge(Math.max(0, Math.floor(n)));
});
ipcMain.on('app:restart-choice', (e, choice) => {
  if (!fromApp(e) || !restartAnswer) return;
  const answer = restartAnswer; restartAnswer = null;
  answer(['wait', 'now', 'cancel'].includes(choice) ? choice : 'cancel');
});
ipcMain.on('app:quit-cancel', (e) => { if (fromApp(e)) quitPending = false; });
// Restart pressed (Update ready, Settings): now, or once nothing is going. Main decides, never the window.
ipcMain.on('dev:restart', (e) => { if (fromApp(e)) restartGate.request(); });
handle('app:pending-work', async () => pendingWork(chats, current));
// The Update ready card's state lives here, not in the window: a new UI build reloads the window, and the card (and a
// "Restart when done" already pressed) must come back as they were.
ipcMain.handle('dev:restart-state', (e) => (fromApp(e) ? { ready: engineUpdated, waiting: restartGate.has('asked') } : null));
ipcMain.on('dev:restart-cancel', (e) => { if (fromApp(e)) restartGate.disarm('asked'); });
const customizeCtx = () => ({ claudePath: envInfo?.claudePath, env: envInfo?.env ?? process.env, cwd: currentCwd });
registerCustomize(handle, customizeCtx, {
  // Connector sign-ins are kept per account, so the list is read as the account new chats use. Changes are made in
  // your own Claude Code setup, and Canopy's account folders are brought in line straight after.
  readCtx: async () => {
    if (!envInfo?.env) return customizeCtx();
    await accountFolders.syncAll();
    try { return { ...customizeCtx(), env: accounts.envFor('claude') }; }
    catch { return customizeCtx(); } // the account in use cannot be launched: the list as your own setup has it
  },
  afterWrite: () => accountFolders.syncAll(),
});

registerFileOpening(handle, {
  home: () => app.getPath('home'), cwd: () => currentCwd, shell,
  defaultAppName: (url) => app.getApplicationNameForProtocol(url),
  pickApp: async (ext) => {
    // Windows: a program (.exe), starting in Program Files, where most apps are; apps installed for one user (VS Code,
    // Cursor) are under AppData\Local\Programs, a click away.
    const result = await pickDialog(process.platform === 'win32'
      ? { title: `Open ${ext} files with`, buttonLabel: 'Choose', defaultPath: process.env.ProgramFiles || 'C:\\Program Files', properties: ['openFile'], filters: [{ name: 'Apps', extensions: ['exe'] }] }
      : { title: `Open ${ext} files with`, buttonLabel: 'Choose Application',
        defaultPath: '/Applications', properties: ['openFile'], filters: [{ name: 'Applications', extensions: ['app'] }] });
    return result.canceled ? null : result.filePaths[0];
  },
  load: () => loadState().fileApps,
  save: async (fileApps) => {
    const state = loadState();
    const previous = state.fileApps;
    try { await saveState({ fileApps }, { reportFailure: true }); }
    catch (err) {
      if (state.fileApps === fileApps) state.fileApps = previous;
      throw err;
    }
  },
});

// A picture Claude or Codex looked at, for its step: { mediaType, data }, or { missing } when it is gone or is not a
// picture. The file's first bytes say what it is, never its name, so only a PNG, JPEG, GIF or WebP is ever handed over.
const MAX_VIEWED_BYTES = 20 * 1024 * 1024;
const pictureType = (b) => (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 ? 'image/png'
  : b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6)) ? 'image/gif'
  : b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);
handle('image:read', async (p, cwd) => {
  // Never a path on another computer a chat named (Windows: even a stat hands it the user's sign-in; remote-path.mjs).
  const full = chatFile(p, { cwd: cwd || currentCwd, home: app.getPath('home') });
  if (!full) return { missing: true };
  const st = await stat(full).catch(() => null);
  if (!st?.isFile() || st.size > MAX_VIEWED_BYTES) return { missing: true };
  const bytes = await readFile(full).catch(() => null);
  const mediaType = bytes && pictureType(bytes);
  return mediaType ? { mediaType, data: bytes.toString('base64') } : { missing: true };
});

// A file's preview as Finder shows it (Quick Look: a PDF's first page, a document, a picture), for its attachment card.
// A PNG data URL, or null when there is none (a folder, a missing file, a kind Quick Look can't draw). Kept per path and
// modified time, so a card that re-renders doesn't ask again.
const thumbs = new Map(); // `${full}:${mtime}` -> data URL | null
handle('file:thumb', async (p, cwd) => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  // A file card is drawn as a reply arrives, with no click: never one on another computer (remote-path.mjs).
  const full = chatFile(p, { cwd: cwd || currentCwd, home: app.getPath('home') });
  if (!full) return null;
  const st = await stat(full).catch(() => null);
  if (!st?.isFile()) return null;
  const key = `${full}:${st.mtimeMs}`;
  if (thumbs.has(key)) return thumbs.get(key);
  let url = null;
  try {
    const img = await nativeImage.createThumbnailFromPath(full, { width: 192, height: 192 });
    if (!img.isEmpty()) url = img.toDataURL();
  } catch { /* no preview for this kind */ }
  if (thumbs.size > 200) thumbs.delete(thumbs.keys().next().value);
  thumbs.set(key, url);
  return url;
});

handle('files:list', async (cwd) => listFiles(cwd, envInfo?.env ?? process.env));

// Document preview (preview.mjs): the files a chat made, shown beside it. Main checks the files and keeps versions;
// the window draws them.
const preview = createPreview({
  dir: path.join(app.getPath('userData'), 'Preview'),
  run: (cmd, args, opts) => new Promise((ok, fail) => execFile(cmd, args, opts, (err, out) => (err ? fail(err) : ok(out)))),
  // Windows: an Office file is shown as the picture Windows' own thumbnail cache draws of it (preview.mjs office()).
  thumbnail: async (file, size) => { const img = await nativeImage.createThumbnailFromPath(file, size); return img.isEmpty() ? null : img.toPNG(); },
  send: (channel, payload) => send(channel, payload),
});
app.whenReady().then(() => {
  // Pages in the preview are framed from canopy-preview:// (preview.mjs serve()), never straight from file://.
  protocol.handle(PREVIEW_SCHEME, (req) => {
    const full = preview.serve(req.url);
    return full ? net.fetch(pathToFileURL(full).href) : new Response('Not found', { status: 404 });
  });
  setTimeout(() => { void preview.prune(); }, 60_000);
});
handle('preview:files', (list, cwd, since) => preview.files(list, cwd ?? currentCwd, since));
handle('preview:versions', (file) => preview.versions(file));
handle('preview:office', (file) => preview.office(file));
handle('preview:text', (file) => preview.text(file));
handle('preview:watch', (file) => preview.watch(file));


// `opts` (all optional): `engine: 'codex'` asks for a Codex chat when the chat is new (a saved chat keeps the engine
// it was started on); `replaceEmpty` lets go of the chat that was on screen if it was never used (picking the other
// maker's model in an empty chat swaps the chat instead of leaving a spare process behind); `move: { from, fromModel,
// toModel }` makes the new chat carry on from the chat `from` (the other maker's model was picked in a started chat).
// Every reply says which `engine` the chat really runs on: Claude when Codex was asked for but is not on this Mac.
// A chat is refused only when the tool of its own engine is missing: a Mac with only Codex opens Codex chats.
function cleanupMoveKey(key) {
  if (!key) return;
  handoffs.pending.delete(key);
  handoffs.texts.delete(key);
  rm(path.join(app.getPath('userData'), 'handoffs', key), { recursive: true, force: true }).catch(() => {});
}
function discardStaleOpen(r, resume, moveKey) {
  if (r && !r.reused && !resume) {
    if (chats?.activeSid === r.sid) chats.manager.setActive(null);
    if (current === r.session) current = null;
    chats?.discardIfUntouched(r.sid);
  }
  cleanupMoveKey(moveKey);
}
let openingChat = 0;
handle('session:open', async (cwd, resume, opts) => {
  const request = ++openingChat;
  const isCurrent = () => request === openingChat;
  const missing = missingTool(engineToOpen(resume, opts), envInfo);
  if (missing) return { error: missing };
  // Checked here: a missing folder otherwise fails inside the spawn and reads as "Claude Code could not start".
  if (!(await isDir(cwd))) return { error: `This folder no longer exists: ${cwd}` };
  if (!isCurrent()) return { error: 'Another chat was opened.' };
  const tooOld = codexGate(resume, opts) ?? agy.gate(engineToOpen(resume, opts)); if (tooOld) return tooOld;
  const unasked = await codexLoginKnown(resume); // before anything is saved for this open
  if (unasked) return unasked;
  if (!isCurrent()) return { error: 'Another chat was opened.' };
  const moved = await startMove(cwd, resume, opts);
  if (moved?.error) return moved; // refused (the old chat is working): nothing was opened, the old chat stays as it is
  if (!isCurrent()) { cleanupMoveKey(moved?.key); return { error: 'Another chat was opened.' }; }
  const back = await startBack(cwd, resume, opts);
  if (back?.error) return back;
  if (!isCurrent()) { cleanupMoveKey(moved?.key); return { error: 'Another chat was opened.' }; }
  // A slow first read of an old conversation must not reactivate it after a later click.
  await recoverPicks(engineToOpen(resume, opts), resume);
  if (!isCurrent()) { cleanupMoveKey(moved?.key); return { error: 'Another chat was opened.' }; }
  const before = opts?.replaceEmpty === true ? chats?.activeSid ?? null : null;
  const heldAsk = heldCheck(resume).catch(() => null);
  const r = await openSession(cwd, resume, {
    ...opts, ...(moved && { handoffKey: moved.key }), ...(back?.text && { handBack: back.text }), isCurrent,
  });
  if (!r || !isCurrent()) {
    discardStaleOpen(r, resume, moved?.key);
    return { error: 'Another chat was opened.' };
  }
  if (moved) handoffs.bind(moved.key, r.sid);
  if (back?.text && r.reused) r.session.handBack?.(back.text); // still open: told now, as a new session would be
  const engine = engineOf(r.session);
  // Remember exactly what's open (including "new, not sent yet") so a restart reopens it.
  saveState({ lastFolder: cwd, lastSession: resume || null, lastEngine: engine });
  if (before && before !== r.sid) chats.discardIfUntouched(before);
  const prefs = hostPrefs;
  const defaults = { picks: chatPicks(r.session.settings), mode: engine !== 'claude' ? r.session.mode : prefs.defaultMode ?? 'default' };
  if (r.reused) {
    // Still live (maybe mid-turn): hand back its state, like a reattach, instead of restarting it.
    const snap = { ...r.session.snapshot(), ...queueSnap(r.sid) };
    const [history, held] = await Promise.all([historyOf(snap.sessionId, cwd, r.sid), heldAsk]);
    if (!isCurrent()) return { error: 'Another chat was opened.' };
    if (!snap.settings.permissionMode) snap.settings.permissionMode = prefs.defaultMode ?? 'default';
    return { ok: true, sid: r.sid, reused: true, engine, live: { cwd, ...snap, engine, history }, defaults, held, ...keptFor(r.sid, snap.sessionId, history) };
  }
  const [history, held] = await Promise.all([historyOf(resume, cwd, r.sid), heldAsk]);
  if (!isCurrent()) {
    discardStaleOpen(r, resume, moved?.key);
    return { error: 'Another chat was opened.' };
  }
  // Open in another app: its conversation is shown, and no Codex is started for it until it is let go of there.
  if (!held) warmUp(r.session);
  // `accountId`: the account the chat is on (null: the login its tool finds on its own), as a live chat's snapshot says it.
  return { ok: true, sid: r.sid, engine, accountId: r.session.accountId ?? null, history, defaults, held, ...keptFor(r.sid, resume, history) };
});
// Messages queued in this chat that never surely went out (Canopy quit, or the chat closed, while they waited): handed
// to the window once, as `kept`, to go back in the chat's message box (src/chats.mjs takeKept). Never sent on their own.
function keptFor(sid, sessionId, history) {
  const kept = chats?.takeKept(sid, sessionId, history) ?? [];
  return kept.length ? { kept } : {};
}
// A Codex chat recorded before Canopy kept the login a chat began on, begun after a second login was added, may be on
// either: Codex carries a chat on with whichever login opens it, so it is not guessed. You are asked, once, and the
// answer is kept with the chat (src/codex-chats.mjs `setLogin`). Null: nothing to ask, or asked; { error }: not answered.
const loginAsks = new Map();
const codexLoginsFor = (id) => codexChats.loginsItMayBeOn(id, accounts.entries('codex').filter(isFolderLogin));
// What keeps a Codex chat's process from starting on the account `accountId`, or null: its login is in doubt (opening
// it asks), or the login it began on was chosen after it was made on another (it is made again when next opened).
function codexLoginDoubt(id, accountId) {
  if (codexLoginsFor(id).length) return 'Canopy needs to know which login this chat began on. Open it to choose.';
  const rec = codexChats.loginOf(id);
  if (rec && rec.login !== 'key' && (rec.account ?? null) !== (accountId ?? null)) return 'This chat was opened before its login was chosen. Open it again to carry on with that login.';
  return null;
}
function codexLoginKnown(resume) {
  if (!resume || !codexChats.has(resume) || forkInfo(resume)) return null;
  const could = codexLoginsFor(resume);
  if (!could.length) return null;
  if (loginAsks.has(resume)) return loginAsks.get(resume);
  const named = (a) => { const n = accounts.named('codex', a.id)?.label ?? 'Second login'; return a.email && !n.includes(a.email) ? `${n} (${a.email})` : n; };
  const own = accounts.get('codex', null);
  const options = [{ login: 'own', label: own ? `Codex’s own login: ${named(own)}` : 'Codex’s own login' }, ...could.map((a) => ({ login: 'folder', account: a.id, label: named(a) }))];
  const asked = (async () => {
    const title = codexChats.titleOf(resume);
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', message: 'Which login did this chat begin on?',
      detail: `${title ? `“${title}” was` : 'This chat was'} started before Canopy noted the login a chat begins on. It carries on with the login you choose, and Canopy remembers it.`,
      buttons: [...options.map((o) => o.label), 'Cancel'], cancelId: options.length, defaultId: options.length, noLink: true,
    }).catch(() => ({ response: options.length }));
    const pick = options[response];
    if (!pick) return { error: 'This chat wasn’t opened, because the login it began on wasn’t chosen. Open it again to choose.' };
    codexChats.setLogin(resume, pick);
    // Made before the answer (in the background, say), it was made on no login: let go, it is made again on this one.
    const stale = chats?.manager.find({ sessionId: resume });
    if (stale && !stale.session?.busy && codexLoginDoubt(resume, stale.session?.accountId ?? null)) await chats.manager.close(stale.sid).catch(() => {});
    return null;
  })().finally(() => loginAsks.delete(resume));
  loginAsks.set(resume, asked);
  return asked;
}
// Is the Codex chat about to be opened open in another app? Asked while its conversation is read, so opening waits
// for nothing more: { app, line, text } (as `codex:held` gives it), or null for any other chat.
async function heldCheck(resume) {
  if (!resume || !codexChats.has(resume)) return null;
  await codexHeld.fresh();
  return codexHeld.all()[resume] ?? null;
}
handle('codex:held', async () => codexHeld.all());

// ---------- Multi mode: chats in panes ----------
// Each pane holds its own chat, addressed by its id (sid), so the main screen's chat (`current`) stays as it was.
// Events for every chat in a pane reach the window (ChatHost.shown); the panes route them by sid.
// A chat's waiting messages, for the snapshot the window redraws from.
const queueSnap = (sid) => { const q = chats?.queueOf(sid) ?? { queue: [], v: 0 }; const s = chats?.manager.get(sid); return { queue: q.queue, queueV: q.v, ...(!s?.sessionId && s?.forkDraftId && { sessionId: s.forkDraftId }) }; };
const paneChat = (sid) => (typeof sid === 'string' ? chats?.manager.get(sid) ?? null : null);
// An Antigravity chat's side question is asked in a throwaway read-only session on the helper, with a digest of the
// chat's finished exchanges (src/core/side-questions.mjs agyAsker): ACP has no way to ask beside a conversation.
const sideQuestions = createSideQuestions((event) => send('side-question:changed', event), {
  antigravity: agyAsker({
    read: (s) => agyChats.history(s.sessionId, { session: s }),
    helperFor: (s) => agyHelperFor(s?.accountId ?? null),
    redact: (text) => makeRedactor(envInfo?.env)(text),
  }),
});
handle('side-question', (input) => sideQuestions(input?.sid == null ? current : paneChat(input.sid), input));
// What a chat opens with, as events, for either engine: its saved transcript and the notes a restart left in it, as
// its whole thread when it was moved between makers (src/handoffs.mjs; `sid`: the open chat, for one that was moved
// here and has no id yet, so the switch is there before its first message). Never throws: a failure is one notice.
async function historyOf(sessionId, cwd, sid) {
  const fork = forkInfo(sessionId ?? chats?.manager.get(sid)?.forkDraftId);
  // A draft has no conversation yet; an Antigravity one shows the messages it was forked with (src/agy-chats.mjs).
  const draft = fork && (!sessionId || fork.draftId === sessionId);
  const history = draft ? (fork.engine === 'antigravity' && fork.stitch ? await agyChats.keptFor(fork.stitch) : []) : await handoffs.notes({ sessionId, sid }, await ownHistory(sessionId, cwd));
  return fork ? [{ kind: 'fork-origin', from: fork.from, title: fork.sourceTitle, cwd: fork.cwd, draftId: fork.draftId, settings: fork.settings }, ...history] : history;
}
// One session's own events, with the notes a restart left in it.
async function ownHistory(sessionId, cwd) {
  let events = [];
  if (sessionId && codexChats.has(sessionId)) {
    // A Codex chat: its own live process if it has one (it knows about a turn in flight), else the shared helper.
    events = turnModels.stamp(sessionId, await codexChats.history(sessionId, { session: chats?.manager.find({ sessionId })?.session ?? null }));
  } else if (sessionId && agyChats.has(sessionId)) {
    // An Antigravity chat: its own live process if it has one, else agy replays it on the helper. Each message's time
    // and each turn's model are put back from what Canopy noted (agy keeps neither).
    events = await agyChats.history(sessionId, { session: chats?.manager.find({ sessionId })?.session ?? null });
  } else if (sessionId) {
    try {
      const rows = await getSessionMessages(sessionId, { dir: cwd });
      const session = chats?.manager.find({ sessionId })?.session;
      events = adaptHistory(rows, { inFlight: session?.turnInFlight?.() ?? false });
    }
    catch (err) { events = [{ kind: 'notice', level: 'warn', text: `Could not load history: ${err?.message ?? err}`, code: 'history-unavailable' }]; }
  }
  return sessionId ? withRestartNotes(sessionId, events) : events;
}
// `opts` as for session:open, with `replace` (the sid of the chat this pane held) in place of `replaceEmpty`.
handle('pane:open', async (cwd, resume, opts) => {
  const missing = missingTool(engineToOpen(resume, opts), envInfo);
  if (missing) return { error: missing };
  if (!(await isDir(cwd))) return { error: `This folder no longer exists: ${cwd}` };
  const tooOld = codexGate(resume, opts) ?? agy.gate(engineToOpen(resume, opts)); if (tooOld) return tooOld;
  const unasked = await codexLoginKnown(resume); // before anything is saved for this open
  if (unasked) return unasked;
  const moved = await startMove(cwd, resume, opts);
  if (moved?.error) return moved;
  const back = await startBack(cwd, resume, opts);
  if (back?.error) return back;
  hostPrefs = await userPrefs();
  const asked = engineToOpen(resume, opts);
  await recoverPicks(asked, resume);
  const r = await chatHost().openPane(cwd, resume, {
    ...(asked !== 'claude' && { engine: asked, startMode: opts?.permissionMode ?? hostPrefs.defaultMode }),
    ...(moved && { handoffKey: moved.key }), ...(back?.text && { handBack: back.text }),
  });
  if (back?.text && r.reused) r.session.handBack?.(back.text);
  if (!r.reused) engineEvents.onOpen({ sid: r.sid, kind: resume ? 'resumed' : 'new' });
  if (moved) handoffs.bind(moved.key, r.sid);
  const engine = engineOf(r.session);
  if (resume && engine === 'codex') chats.setTitle(resume, codexChats.titleOf(resume));
  else if (resume && engine === 'antigravity') chats.setTitle(resume, agyChats.titleOf(resume));
  else if (resume) nameChat(resume, cwd);
  if (typeof opts?.replace === 'string' && opts.replace !== r.sid) chats.discardIfUntouched(opts.replace, { pane: true });
  const defaults = { picks: chatPicks(r.session.settings), mode: engine !== 'claude' ? r.session.mode : hostPrefs.defaultMode ?? 'default' };
  const heldAsk = heldCheck(resume);
  if (r.reused) {
    // Still live (maybe mid-turn, maybe the chat on the main screen): its state as it is, like a reattach.
    const snap = { ...r.session.snapshot(), ...queueSnap(r.sid) };
    if (!snap.settings.permissionMode) snap.settings.permissionMode = defaults.mode;
    const history = await historyOf(snap.sessionId, cwd, r.sid);
    return { ok: true, sid: r.sid, reused: true, engine, live: { cwd, ...snap, engine, history }, defaults, held: await heldAsk, ...keptFor(r.sid, snap.sessionId, history) };
  }
  const history = await historyOf(resume, cwd, r.sid);
  const held = await heldAsk;
  if (!held) warmUp(r.session);
  return { ok: true, sid: r.sid, engine, accountId: r.session.accountId ?? null, history, defaults, held, ...keptFor(r.sid, resume, history) };
});
handle('pane:shown', async (sids, cached) => { chats?.setShown(Array.isArray(sids) ? sids : [], Array.isArray(cached) ? cached : undefined); return { ok: true }; });
handle('pane:send', async (sid, text, images, id) => {
  let s = paneChat(sid);
  if (!s) return { error: 'This chat isn’t open anymore.' };
  if (s.parked && termEntry?.closing) { await termEntry.closing; s = paneChat(sid); if (!s) return { error: 'This chat isn’t open anymore.' }; }
  const sent = s.send(text, images ?? [], sendId(id));
  chats?.noteSentTo(sid, text, sent?.ok === true);
  if (sent?.ok === false) return refused(sent);
  engineEvents.onSend({ sid, text, images }); // telemetry: the engine took it
  return { ok: true };
});
handle('pane:edit', async (sid, o) => editChat(typeof sid === 'string' ? sid : null, o));
handle('pane:edit-preview', async (sid, messageId) => (typeof sid === 'string' ? chats?.editPreview(sid, messageId) : null) ?? null);
handle('pane:queue', async (sid, text, images) => queueMessage(sid, text, images) ?? { error: 'This chat isn’t open anymore.' });
handle('pane:unqueue', async (sid, id) => { const r = chats?.queueRemove(sid, id); notePending(); return r ?? { ok: false, removed: false, queue: [], v: 0 }; });
handle('pane:requeue', async (sid, id, to) => chats?.queueMove(sid, id, to) ?? { ok: false, moved: false, queue: [], v: 0 });
handle('pane:interrupt', async (sid) => (paneChat(sid) ? chats.stop(sid) : { ok: true, returned: [] }));
handle('pane:set', async (sid, key, value) => { await paneChat(sid)?.set(key, value); return { ok: true }; });
handle('pane:respond', async (sid, id, answer) => { engineEvents.onPermissionAnswer({ sid, id, answer }); paneChat(sid)?.respond(id, answer); return { ok: true }; });
handle('pane:context', async (sid) => paneChat(sid)?.contextUsage() ?? null);
handle('pane:earlier', async (sid, sessionId, cwd, cursor) => earlierOf(sessionId || paneChat(sid)?.sessionId, cursor));
handle('pane:task-stop', async (sid, taskId) => paneChat(sid)?.stopTask(taskId) ?? { ok: false });
handle('pane:remote-control', async (sid, on, name) => paneChat(sid)?.remoteControl?.(on, name) ?? { ok: false, code: 'no-session' });

// UI reloaded (Cmd+R): reattach to the running session without restarting it.
handle('session:attach', async (permissionMode) => {
  // The page that showed the terminal is gone, and the new one doesn't know about it. Stop that
  // Claude Code before ours starts again: only one process may drive a session.
  await closeTerm();
  if ((!current || !currentCwd) && process.env.CANOPY_REOPEN) {
    // We were relaunched by the dev watcher: reopen where we were.
    delete process.env.CANOPY_REOPEN;
    const { lastFolder, lastSession } = loadState();
    // A new chat that had not started comes back on the engine it was on.
    const again = { engine: loadState().lastEngine, permissionMode };
    if (lastFolder && !missingTool(engineToOpen(lastSession ?? null, again), envInfo)) {
      // The folder may have been deleted meanwhile: come back in the chats folder rather than fail.
      if (await isDir(lastFolder)) {
        await recoverPicks(engineToOpen(lastSession, again), lastSession);
        await openSession(lastFolder, lastSession ?? null, again);
      }
      else await openSession(await chatsDir(), null, again);
    }
  }
  if (!current || !currentCwd) return null;
  if (!current.q && !current.closed) warmUp(current); // UI reloaded: make sure commands arrive
  return liveSnapshot();
});
// The chat on screen as the engine has it right now: its state and its saved conversation.
async function liveSnapshot() {
  if (!current || !currentCwd) return null;
  // The chat on screen is `current`: its own sid, which is what the window then names in every call it makes.
  const sid = chats?.sidOf(current) ?? chats?.activeSid ?? null;
  const snap = { ...current.snapshot(), ...queueSnap(sid) };
  const history = await historyOf(snap.sessionId, currentCwd, sid);
  const prefs = await userPrefs();
  if (!snap.settings.permissionMode) snap.settings.permissionMode = prefs.defaultMode ?? 'default';
  return { cwd: currentCwd, sid, ...snap, engine: engineOf(current), history };
}
// An edit that didn't go through: the window shows the chat as it really is again. Unlike attach, nothing is
// restarted or closed for it.
handle('session:snapshot', liveSnapshot);

// A send carries the id the window gave its message (a uuid), so the bubble knows which saved message it is and can
// be edited later. Anything else is left out and the engine makes one up.
const sendId = (id) => (typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? { id } : {});
// The main screen's calls name the chat they are for (`sid`, the last argument): the one its open handed back. A
// call for a chat that is no longer the one on screen (a newer open took the screen, or the chat it was for never
// opened) is refused with `stale`, never sent to whichever chat is on screen now; the window keeps what was typed.
const STALE = { ok: false, code: 'stale', error: 'Another chat is open now, so this didn’t go to it. Your message is back in the box.' };
const onScreen = (sid) => chats?.screenChat(sid, current) ?? (sid == null && current ? { session: current, sid: null } : null);
// A message the engine turned down (too long, a bad attachment): it said why in the chat already (`reported`). The
// window takes the bubble back out and puts the words back in the box.
const refused = (sent) => ({ ok: false, code: sent.code ?? 'refused', error: sent.message ?? 'That message couldn’t be sent.', reported: true });
handle('session:send', async (text, images, id, sid) => {
  if (!current) return { error: 'No session open.' };
  const chat = onScreen(sid);
  if (!chat) return STALE;
  const sent = chat.session.send(text, images ?? [], sendId(id));
  chats?.noteSentTo(chat.sid ?? chats.activeSid, text, sent?.ok === true);
  if (sent?.ok === false) return refused(sent);
  engineEvents.onSend({ sid: chat.sid ?? chats?.activeSid, text, images }); // telemetry: the engine took it
  return { ok: true };
});
// Edit and resend (src/chats.mjs; core's Session.edit, or CodexSession.edit in an OpenAI chat): the message and
// everything after it go, and the new text is answered instead. The window passes only what it may: which message,
// the new words, and whether to put files back too (Claude chats only: Codex keeps nothing to put them back from).
async function editChat(sid, o) {
  if (!sid || !chats) return { ok: false, message: 'No session open.' };
  // The terminal view has this conversation right now, and only one process may drive it.
  if (term && sid === chats.activeSid) return { ok: false, code: 'parked', message: 'Close the terminal to edit a message here.' };
  // An Antigravity edit starts the chat over in a new agy session: where the edited message was is noted first, so the
  // new session is shown with the messages before it (src/agy-chats.mjs).
  const was = chats.manager.get(sid);
  const agyId = engineOf(was) === 'antigravity' ? was?.sessionId ?? null : null;
  if (agyId) await agyChats.willEdit(agyId, o?.messageId, was);
  const r = await chats.edit(sid, {
    messageId: o?.messageId, text: o?.text, restoreFiles: o?.restoreFiles === true, ...sendId(o?.id),
    ...(Array.isArray(o?.images) && { images: o.images }),
  });
  // The chat's first message was replaced: a name Canopy gave it described the old one, so it is worked out again.
  // An OpenAI chat goes by its first message until it is named: one still called after the old words follows the new.
  if (r?.ok && r.first) {
    const sessionId = chats.manager.get(sid)?.sessionId;
    if (agyId) { agyChats.firstMessageEdited(agyId, r.replaced, o?.text); agyTitler.again(agyChats.latest(agyId)); }
    else if (sessionId && codexChats.has(sessionId)) { codexChats.firstMessageEdited(sessionId, r.replaced, o?.text); codexTitler.again(sessionId); }
    else titler.again(sessionId);
  }
  if (r?.ok) engineEvents.onSend({ sid, text: o?.text, images: o?.images }); // telemetry: an edited message is a message sent
  return r;
}
const screenSid = (sid) => { const chat = onScreen(sid); return chat ? chat.sid ?? chats?.activeSid ?? null : null; };
handle('session:edit', async (o, sid) => { const s = screenSid(sid); return s ? editChat(s, o) : { ok: false, code: 'stale', message: STALE.error }; });
handle('session:edit-preview', async (messageId, sid) => (screenSid(sid) ? chats.editPreview(screenSid(sid), messageId) : null) ?? null);
// A message typed while the chat works waits in main (src/chats.mjs) and goes out when its turn ends. Telemetry
// counts it when it goes out (onQueuedSent), not now: one steered into the reply, or taken back out to edit, is sent
// the normal way and counted there, and one deleted from the queue was never sent.
function queueMessage(sid, text, images) {
  const r = chats?.queueAdd(sid, text, images ?? []);
  notePending();
  return r;
}
handle('session:queue', async (text, images, sid) => (screenSid(sid) ? queueMessage(screenSid(sid), text, images) : sid != null ? STALE : null) ?? { error: 'No session open.' });
handle('session:unqueue', async (id, sid) => { const r = screenSid(sid) ? chats.queueRemove(screenSid(sid), id) : null; notePending(); return r ?? { ok: false, removed: false, queue: [], v: 0 }; });
handle('session:requeue', async (id, to, sid) => (screenSid(sid) ? chats.queueMove(screenSid(sid), id, to) : null) ?? { ok: false, moved: false, queue: [], v: 0 });
// Home: every chat's live status, and acting on any chat from there (answer its question, stop it).
// A reloaded window asks for every chat's status (the sidebar spinners), since it only hears changes after that.
// ⌘K: search what was said inside every chat (your projects and the loose-chats folder).
// A move to the maker `engine`: the session that maker already has in the chat's thread, to go back to (null: a move
// starts a new one). By the saved links, and by the maker each session really runs on (src/handoffs.mjs `target`).
handle('chats:move-target', async (from, engine) => handoffs.target(String(from ?? ''), String(engine ?? ''), (id) => engineToOpen(id, null)));
// A chat moved between makers is searched in every Claude part of it, and found as the one row it is listed by.
handle('chats:search', async (query) => searchChats(query, sidebarFolders(), { imported: Object.values(importedChats()), skip: new Set(superseded()), route: handoffs.headsByPreviousId() }));
handle('chats:list', async () => chats?.statusList() ?? []);
handle('home:list', async () => chats?.home() ?? []);
// Today in quarter hours for Home's strip: working time, cost and chats from the transcripts, plus what's running now.
const codexHistoryHome = () => codexFolders?.baseHome || envInfo?.env?.CODEX_HOME || path.join(app.getPath('home'), '.codex');
const usageHistory = usageHistoryReader(async () => {
  if (!envInfo) await ensureEnv();
  const canopyIds = telemetry.canopySessions();
  const spend = loadState().accountSpend;
  return {
    claudeDirs: [path.join(app.getPath('home'), '.claude'), envInfo?.env?.CLAUDE_CONFIG_DIR, claudeEnv()?.CLAUDE_CONFIG_DIR],
    codexHome: codexHistoryHome(), chatsDir: looseChatsDir(),
    agyTurns: agyActivityLedger.turns(),
    canopyIds: {
      claude: [...canopyIds.claude, ...Object.keys(spend?.chats ?? {})],
      codex: [...canopyIds.codex, ...Object.keys(spend?.codexChats ?? {})],
    },
  };
});
handle('usage:history', (refresh, days) => usageHistory(refresh === true, days));
function today() {
  const since = new Date(); since.setHours(0, 0, 0, 0);
  const extra = (chats?.home() ?? []).flatMap((c) => (c.spans ?? []).filter((x) => x.kind === 'work' && c.sessionId).map((x) => ({ chat: c.sessionId, from: x.from, to: x.to })));
  return dayActivity({ since: since.getTime(), codexHome: codexHistoryHome(), agy: agyActivityLedger, extra });
}
handle('home:day', today);
handle('home:respond', async (sid, id, answer) => { engineEvents.onPermissionAnswer({ sid, id, answer }); return chats?.respond(sid, id, answer) ?? { ok: false }; });
handle('home:stop', async (sid) => chats?.stop(sid) ?? { ok: false });
handle('home:stop-tasks', async (sid, ids) => chats?.stopTasks(sid, ids) ?? { ok: false });
// Stop: the reply ends, and what was queued behind it comes back (`returned`) for the message box (ChatHost.stop).
handle('session:interrupt', async (sid) => {
  if (!current) return { ok: true, returned: [] };
  const s = screenSid(sid);
  return s ? chats.stop(s) : STALE;
});
handle('session:set', async (key, value, sid) => { const chat = onScreen(sid); if (!chat) return STALE; await chat.session.set(key, value); return { ok: true }; });
handle('session:respond', async (id, answer, sid) => {
  const chat = onScreen(sid);
  if (!chat) return STALE; // an answer for a chat since left never answers another chat's question with the same number
  engineEvents.onPermissionAnswer({ sid: chat.sid ?? chats?.activeSid, id, answer }); chat.session.respond(id, answer); return { ok: true };
});
handle('session:context', async (sid) => onScreen(sid)?.session.contextUsage() ?? null);
// "Show earlier": the turns just older than the ones a very long chat opened with: { events } or { error }. Only an
// OpenAI chat has any (Codex hands a long chat out in pages); a Claude chat is always read whole, so it answers
// { events: [] }. `cwd` is not needed to find a chat by its id: it is in the call for a reader that will be.
// A chat moved between makers pages through its thread: the page is that session's, with the rest of the thread from
// the same stretch of time (src/handoffs.mjs; its cursor says where the part already shown begins).
async function earlierOf(sessionId, cursor) {
  const t = readThreadCursor(cursor);
  const r = await codexChats.earlier(sessionId, { session: chats?.manager.find({ sessionId })?.session ?? null, cursor: t ? t.cursor : cursor });
  return t && Array.isArray(r?.events) ? { events: await handoffs.notes({ sessionId, hi: t.hi }, r.events) } : r;
}
handle('session:earlier', async (sessionId, cwd, cursor) => earlierOf(sessionId || current?.sessionId, cursor));
// A chat's lifetime cost, working time and lines changed (Claude Code keeps them in the transcript).
async function sessionTotals(cwd, sessionId) {
  const id = sessionId || current?.sessionId;
  // Antigravity: only what Canopy counted while the chat ran here (agy's own files are never read).
  if (sessionId ? agyChats.has(sessionId) : engineOf(current) === 'antigravity') {
    // Its lifetime working time and cost come from Canopy's ledger of the turns it ran here (src/agy-activity.mjs).
    if (!id) return null;
    const live = chats?.totals(id);
    const counted = usage.spend.agyChat(id);
    const saved = agyActivity(agyActivityLedger, { thread: id });
    // The turn still running counts too: its time so far, and what agy says it has used so far.
    const session = chats?.manager.find({ sessionId: id })?.session ?? null;
    const running = session?.liveTurn?.() ?? null;
    if (!live && !counted && !saved.runs.length && !running) return null;
    const savedWork = saved.runs.reduce((total, x) => total + x.to - x.from, 0);
    const at = Date.now();
    const runningMs = running ? Math.max(0, at - running.since) : 0;
    const billing = agyBillingFor(accounts.view().list.find((a) => a.id === session?.accountId));
    const runningCost = running?.usage ? agyUsageCost(running.model, running.usage, at, billing) : 0;
    return { linesAdded: 0, linesRemoved: 0, cost: (counted?.amount ?? 0) + runningCost, agentCost: 0, workMs: Math.max(live?.workMs ?? 0, savedWork) + runningMs };
  }
  // Codex saves its turn durations and token usage in rollouts, including the turns before a compaction.
  if (sessionId ? codexChats.has(sessionId) : engineOf(current) === 'codex') {
    if (!id) return null;
    const live = chats?.totals(id);
    const counted = usage.spend.codexChat(id);
    const saved = await codexActivity(codexHistoryHome(), { thread: id });
    if (!live && !counted && !saved.runs.length && !saved.costs.length) return null;
    const savedCost = saved.costs.reduce((total, x) => total + (x.usd ?? 0), 0);
    const savedWork = saved.runs.reduce((total, x) => total + x.to - x.from, 0);
    return { linesAdded: 0, linesRemoved: 0, cost: Math.max(counted?.amount ?? 0, savedCost), agentCost: 0, workMs: Math.max(live?.workMs ?? 0, savedWork) };
  }
  // Claude Code's saved totals cover earlier runs; the live tally covers this run, even while the chat was off screen.
  // Cost: Claude Code's numbers miss agents that outlive a turn (workflows), so the transcript tally (chat + every
  // agent, priced per reply) is counted too, and the largest wins (Claude Code's own also has small side calls).
  const [file, live, priced] = await Promise.all([chatTotals(id, cwd || currentCwd), chats?.totals(id) ?? null, chatCost(id, cwd || currentCwd).catch(() => null)]);
  if (!file && !live && !priced) return null;
  return { ...(file ?? { linesAdded: 0, linesRemoved: 0 }), cost: Math.max(file?.cost ?? 0, live?.cost ?? 0, priced?.total ?? 0), agentCost: priced?.agents ?? 0, workMs: Math.max(file?.workMs ?? 0, live?.workMs ?? 0) };
}
handle('session:totals', sessionTotals);
// (A Codex or Antigravity chat has no workflows: Claude Code's files would be searched for an id they do not hold.)
handle('workflow:agents', async (cwd, sessionId, taskId) => (codexChats.has(sessionId) || agyChats.has(sessionId) ? null : workflowAgents(cwd || currentCwd, sessionId, { taskId })));
handle('agent:steps', async (cwd, sessionId, agentId, detailId) => {
  const id = sessionId || current?.sessionId;
  if (!id) return null;
  const session = chats?.manager.find({ sessionId: id })?.session;
  if (session?.agentSteps) return session.agentSteps(agentId, detailId);
  if (codexChats.has(id) || agyChats.has(id)) return null;
  return agentSteps(cwd || currentCwd, id, agentId, { detailId });
});
handle('session:task-stop', async (taskId, sid) => onScreen(sid)?.session.stopTask(taskId) ?? { ok: false });
// /rc: this chat on claude.ai/code and in the Claude app (Claude chats only; an OpenAI chat has no remoteControl).
handle('session:remote-control', async (on, name, sid) => { const s = onScreen(sid)?.session; return s?.remoteControl ? s.remoteControl(on, name) : { ok: false, code: 'no-session' }; });

// ---------- Terminal fallback: the real Claude Code TUI for the same session ----------
function unparkTermSession(session) {
  if (!session) return;
  if (chats) chats.unpark(session);
  else session.unpark?.();
}

function stopActiveTerm() {
  const entry = termEntry;
  if (!entry) return Promise.resolve();
  if (entry.closing) return entry.closing;
  const p = entry.pty;
  if (term === p) term = null;
  try { ptyKill(p, 'SIGHUP'); } catch { /* already gone */ }
  const killTimer = setTimeout(() => {
    if (termEntry === entry) {
      try { ptyKill(p, 'SIGKILL'); } catch { /* already gone */ }
    }
  }, 1500);
  killTimer.unref?.();
  const cap = new Promise((resolve) => { const t = setTimeout(resolve, 3500); t.unref?.(); });
  entry.closing = Promise.race([entry.exited, cap]).finally(() => {
    clearTimeout(killTimer);
    if (termEntry === entry) {
      termEntry = null;
      unparkTermSession(entry.session);
      signIn.terminalClosed();
    }
  });
  return entry.closing;
}

function closeTerm() {
  termSeq++;
  return stopActiveTerm();
}

handle('term:open', async (cols, rows) => {
  if (!currentCwd) return { error: 'Open a folder first.' };
  // The terminal runs Claude Code on the chat's id: another engine's chat id means nothing to it.
  if (engineOf(current) !== 'claude') return { error: 'The terminal view works in Claude chats.' };
  if (!envInfo?.claudePath) return { error: 'Claude Code could not be found.' };
  const target = current;
  const targetCwd = currentCwd;
  const initialSessionId = target?.sessionId ?? null;
  // The terminal carries on this chat, so it runs on the chat's own login. Worked out first: if that account cannot
  // be used, the chat is left running instead of being stopped for a terminal that will not open.
  const env = accounts.envFor('claude', { account: target ? target.accountId ?? null : undefined });
  const pty = require('node-pty');
  const req = ++termSeq;
  await stopActiveTerm();
  if (req !== termSeq || current !== target || currentCwd !== targetCwd || (target?.sessionId ?? null) !== initialSessionId) {
    return { error: 'Another chat was opened.' };
  }
  await target?.stop({ park: true }); // only one process may drive a session at a time
  const sessionId = target?.sessionId ?? null;
  if (req !== termSeq || current !== target || currentCwd !== targetCwd || target?.closed || (initialSessionId !== null && sessionId !== initialSessionId)) {
    unparkTermSession(target);
    return { error: 'Terminal closed before it could start.' };
  }
  const args = sessionId ? ['--resume', sessionId] : [];
  let p;
  try {
    p = pty.spawn(directPath(envInfo.claudePath, env), args, {
      name: 'xterm-256color', cols: cols || 100, rows: rows || 30, cwd: targetCwd,
      env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    });
  } catch (err) {
    unparkTermSession(target);
    throw err;
  }
  let resolveExit;
  const exited = new Promise((resolve) => { resolveExit = resolve; });
  const entry = { pty: p, session: target, sessionId, exited, closing: null };
  term = p;
  termEntry = entry;
  signIn.terminalOpened(); // you may sign in or out in there: Claude Code is asked again when it closes
  p.onData((d) => { if (term === p) send('term:data', d); });
  p.onExit(({ exitCode }) => {
    const active = term === p;
    if (active) term = null;
    if (termEntry === entry) {
      termEntry = null;
      unparkTermSession(entry.session);
      signIn.terminalClosed();
    }
    if (active) send('term:exit', { exitCode, sessionId });
    resolveExit();
  });
  return { ok: true, sessionId };
});
ipcMain.on('term:input', (e, data) => { if (!fromApp(e)) return; try { term?.write(data); } catch {} });
ipcMain.on('term:resize', (e, cols, rows) => { if (!fromApp(e)) return; try { term?.resize(cols, rows); } catch {} });
handle('term:close', async () => { await closeTerm(); return { ok: true }; });

// ---------- Window ----------
// Windows draws a window's icon at 16 to 256 pixels (title bar, taskbar, Alt+Tab): the .ico holds each size drawn for
// it, where one large PNG would be scaled down.
const ICON = path.join(ROOT, 'assets', process.platform === 'win32' ? 'Canopy.ico' : 'icon.png');
const UI_INDEX = path.join(ROOT, 'dist-ui', 'index.html');
const WIN_SIZE = { width: 1320, height: 880 };
const WIN_MIN = { width: 820, height: 520 };

// ---------- UI size (View ▸ Zoom In / Zoom Out / Actual Size) ----------
// The page draws at UI_BASE × the chosen size, so "100%" is a step larger than the CSS's own pixels
// (the CSS's own size is now 90%). Chromium zoom leaves the traffic lights alone, so they, the sheet
// offset and the minimum window size are recomputed to match the zoomed 44px toolbar.
const UI_BASE = 1 / 0.9;
const UI_SIZES = [80, 90, 100, 110, 120, 130, 140, 150]; // below 80% the lights run into the toolbar's 84px inset
const uiSize = () => { const s = loadState().uiSize; return UI_SIZES.includes(s) ? s : 100; };
const uiFactor = () => (UI_BASE * uiSize()) / 100;
function applyUiSize() {
  if (!win || win.isDestroyed()) return;
  const f = uiFactor();
  homeWindow?.webContents.setZoomFactor(f);
  win.webContents.setZoomFactor(f);
  if (process.platform === 'darwin') win.setWindowButtonPosition(lightsAt(f));
  if (process.platform === 'win32') win.setTitleBarOverlay(overlay(windowColors(), f)); // Windows' own buttons, as tall as the bar
  if (process.platform === 'darwin') win.setSheetOffset(Math.round(44 * f)); // sheets are the Mac's: Windows has none to place
  // Keep the layout's minimum (820×520 in CSS px) at any size, but never larger than the screen.
  const area = screen.getDisplayMatching(win.getBounds()).workAreaSize;
  const min = { width: Math.min(Math.round(WIN_MIN.width * f), area.width), height: Math.min(Math.round(WIN_MIN.height * f), area.height) };
  win.setMinimumSize(min.width, min.height);
  if (!win.isFullScreen() && !win.isMaximized()) {
    const [w, h] = win.getSize();
    if (w < min.width || h < min.height) win.setSize(Math.max(w, min.width), Math.max(h, min.height));
  }
}
function stepUiSize(dir) {
  const i = UI_SIZES.indexOf(uiSize());
  const next = dir === 0 ? 100 : UI_SIZES[Math.max(0, Math.min(UI_SIZES.length - 1, i + dir))];
  if (next === uiSize()) return;
  saveState({ uiSize: next });
  telemetry.track('setting_changed', { key: 'ui_size', value: String(next) }); // a percentage: 80 to 150
  applyUiSize();
  setAppMenu(); // Zoom In / Out grey out at the ends
}

// Appearance follows Canopy's own theme setting (renderer index.html), so the vibrancy material matches it.
handle('app:theme', async (pref) => { if (['system', 'light', 'dark'].includes(pref)) nativeTheme.themeSource = pref; return { ok: true }; });
// Windows: the minimise, maximise and close buttons take the title bar's colours, sent whenever the theme changes
// (renderer/src/lib/window-controls.ts), and remembered so the next start opens in them (src/window-chrome.mjs).
// What is drawn now can be dimmed by a dialog's scrim; only the undimmed title bar is remembered (splitColors).
let liveColors = null;
const windowColors = () => controlColors(liveColors ?? loadState().windowColors, nativeTheme.shouldUseDarkColors);
ipcMain.on('app:window-controls', (e, colors) => {
  if (!fromApp(e) || process.platform !== 'win32') return;
  const clean = cleanColors(colors);
  if (!clean) return;
  const { live, saved } = splitColors(clean);
  if (JSON.stringify(saved) !== JSON.stringify(loadState().windowColors)) saveState({ windowColors: saved });
  if (JSON.stringify(live) === JSON.stringify(liveColors)) return;
  liveColors = live;
  try {
    win?.setTitleBarOverlay(overlay(windowColors(), uiFactor()));
    win?.setBackgroundColor(windowColors().background); // what shows while the window is resized faster than it draws
  } catch (err) { log(`window controls: ${err?.message ?? err}`); }
});

// Links open in the browser, and only web and mail links: a reply must not be able to hand macOS a
// shortcuts://, ssh:// or file:// URL to act on.
function openExternalSafe(url) {
  try {
    const u = new URL(url);
    if (['https:', 'http:', 'mailto:'].includes(u.protocol)) shell.openExternal(u.href).catch(() => {});
  } catch { /* not a URL */ }
}

let startConfirmed = false; // the window has shown a usable screen once (see app:mounted)
// The window says so once it shows a screen someone can use (the app, a setup screen or the first run), not when the
// page has merely loaded: the boot logo is drawn by the page itself, so a window whose code fails before React draws
// anything would look started. This Canopy started: an update that was just installed is confirmed by that (the
// version before it is let go: a window that never gets this far is rolled back), and from here on Canopy looks for
// the next one.
function confirmStart() {
  if (startConfirmed) return;
  startConfirmed = true;
  appUpdate.confirmStarted().then(() => { if (!stopped) appUpdate.start(); }).catch(() => {});
  powerMonitor.on('resume', () => appUpdate.nudge());
  if (SELFTEST) selfTest();
}
ipcMain.on('app:mounted', (e) => { if (fromApp(e)) confirmStart(); });
// Runs the packaged app's checks of itself, prints what they found and exits with their verdict.
let selfTesting = false;
async function selfTest() {
  if (selfTesting) return;
  selfTesting = true;
  let code = 1;
  try {
    const { runSelfTest } = await import('./selftest.mjs');
    code = await runSelfTest({ app, Menu, win, isDev: IS_DEV, telemetryEnv: TELEMETRY_ENV, logFile: logFile(), engineClaude: ENGINE_CLAUDE, update: appUpdate.status().off ?? 'on', mounted: startConfirmed });
  } catch (err) { console.error(`self-test could not run: ${err?.stack ?? err}`); }
  shutdown();
  await flushWrites();
  app.exit(code);
}
let quitting = false;   // quitting for certain: the window closes without asking
function quitNow() { quitting = true; app.quit(); }
let quitPending = false; // "Quit when done": quit as soon as nothing is working
let uiHung = false;      // the page stopped responding: it can't answer a question
function maybeQuit() { if (quitPending && !anyWorking()) quitNow(); }

/**
 * Chats are working and you asked to quit or restart: wait for them, go now, or cancel. Asked in Canopy's own dialog
 * (the window answers on app:restart-choice), naming the chats it would stop; the macOS one only when the window
 * can't answer (it never loaded, or it hangs).
 * @param {'quit'|'restart'} kind
 * @returns {Promise<'wait'|'now'|'cancel'>}
 */
async function askWhileWorking(kind) {
  // Each chat a restart or quit would cut off, and where it stands: working (or helpers still running), or waiting
  // for you (it won't finish until you answer, so "when done" includes your answer).
  // A chat with follow-ups still to send is going too: they go out as soon as it is free.
  const going = pendingWork(chats, current).chats
    .map((c) => ({ title: c.title, helpers: c.helpers, state: c.state === 'waiting' && !(c.helpers > 0) ? 'waiting' : 'working' }));
  // The chat on screen can be busy a moment before its status says so.
  if (!going.length) going.push({ title: 'A chat', helpers: 0, state: 'working' });
  const working = going.filter((g) => g.state === 'working').length;
  if (win && !win.isDestroyed() && !loadFailed && !uiHung && !win.webContents.isCrashed()) {
    dropQuestion(); // a newer question replaces one still open
    return new Promise((resolve) => { restartAnswer = resolve; send('app:restart-ask', { kind, busy: going.length, names: going }); });
  }
  // The window can't ask (it failed to load or hung): the same question as a macOS alert.
  const verb = kind === 'quit' ? 'Quit' : 'Restart';
  const message = `${verb} Canopy?`;
  if (!working) {
    const { response } = await dialog.showMessageBox(...(win && !win.isDestroyed() ? [win] : []), {
      type: 'question', message, detail: going.length === 1 ? 'A chat is waiting for you. It picks up where you left off.' : `${going.length} chats are waiting for you. They pick up where you left off.`,
      buttons: [verb, 'Cancel'], defaultId: 0, cancelId: 1 });
    return response === 0 ? 'now' : 'cancel';
  }
  const { response } = await dialog.showMessageBox(...(win && !win.isDestroyed() ? [win] : []), {
    type: 'question', message,
    detail: `${going.length === 1 ? 'A chat is still working' : `${going.length} chats are still going`}. ${verb === 'Quit' ? 'Quitting' : 'Restarting'} now stops ${going.length === 1 ? 'it' : 'them'} mid-step.`,
    buttons: [`${verb} When Done`, `${verb} Now`, 'Cancel'], defaultId: 0, cancelId: 2 });
  return ['wait', 'now', 'cancel'][response];
}

// Where the window was last time, as long as enough of its title strip is on a connected display to grab.
function savedBounds(b = loadState().window, minimum = WIN_MIN) {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return null;
  for (const { workArea: a } of screen.getAllDisplays()) {
    if (Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) < 120 || b.y < a.y - 1 || b.y + 44 > a.y + a.height) continue;
    return {
      x: Math.round(b.x), y: Math.round(b.y),
      width: Math.round(Math.min(Math.max(b.width, minimum.width), a.width)), height: Math.round(Math.min(Math.max(b.height, minimum.height), a.height)),
    };
  }
  return null;
}
function saveBounds() {
  if (!win || win.isDestroyed()) return;
  const fullscreen = win.isFullScreen();
  // Full screen or minimized, the place to come back to is the one from before.
  const { x, y, width, height } = fullscreen || win.isMinimized() ? loadState().window ?? {} : win.getNormalBounds();
  saveState({ window: { x, y, width, height, fullscreen } });
}

// An independent window with its own monitor position. Only its top frame gets the read-only Home
// feed and the action to select a known chat. All session ownership stays in the primary window.
handle('home:detach', async () => {
  if (!homeWindow || homeWindow.isDestroyed()) {
    const minimum = { width: 420, height: 320 };
    const secondary = new BrowserWindow({
      title: 'Canopy Home', icon: ICON, show: false, width: 1060, height: 720,
      ...savedBounds(loadState().homeWindow ?? null, minimum), minWidth: minimum.width, minHeight: minimum.height,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#181715' : '#faf9f5',
      webPreferences: { preload: path.join(__dirname, 'home-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: IS_DEV },
    });
    homeWindow = secondary;
    // Windows would show Canopy's menu (src/window-chrome.mjs) as a menu bar on this framed window: it has no use here.
    if (process.platform === 'win32') secondary.removeMenu();
    const wc = secondary.webContents;
    wc.setZoomFactor(uiFactor());
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('will-attach-webview', e => e.preventDefault());
    wc.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
    const fromHome = (channel, fn) => wc.ipc.handle(channel, (event, ...args) => {
      if (event.senderFrame !== wc.mainFrame) throw new Error('Home window only');
      return fn(...args);
    });
    fromHome('home:list', () => chats?.home() ?? []);
    fromHome('home:day', today);
    fromHome('home:details', async () => ({
      userName: canopyAccount.view()?.name || await fullName(), chatsDir: looseChatsDir(), recents: homeRecents,
    }));
    fromHome('home:usage', () => usage.usage.read());
    fromHome('home:workflow', (sessionId, taskId) => {
      const row = chats?.home().find(c => c.sessionId === sessionId);
      return row?.work.some(w => w.kind === 'workflow' && w.id === taskId) ? workflowAgents(row.cwd, sessionId, { taskId }) : null;
    });
    fromHome('home:select', id => {
      const cwd = chats?.home().find(c => c.sessionId === id)?.cwd ?? homeRecents.find(c => c.id === id)?.dir;
      if (!cwd) return false;
      showWindow();
      send('chats:focus', { cwd, sessionId: id });
      return true;
    });
    secondary.on('close', () => saveState({ homeWindow: secondary.getNormalBounds() }));
    secondary.on('closed', () => { if (homeWindow === secondary) { homeWindow = null; homeWindowLoad = null; } });
    homeWindowLoad = secondary.loadFile(UI_INDEX).catch(err => {
      if (!secondary.isDestroyed()) secondary.destroy();
      throw err;
    });
  }
  const target = homeWindow;
  await homeWindowLoad;
  if (target.isDestroyed()) return { ok: false };
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  return { ok: true };
});

// The page as the window last loaded it (dev reloads compare against this), and whether that load failed.
let uiShown = null;
let loadFailed = false;
function loadUi() {
  if (!win || win.isDestroyed()) return;
  loadFailed = false;
  if (IS_DEV) { try { uiShown = readFileSync(UI_INDEX, 'utf8'); } catch { uiShown = null; } }
  // newLook: the first run is behind them, so the new look is news (renderer/index.html). CANOPY_NEW_LOOK=1 shows it again.
  const newLook = IS_DEV && process.env.CANOPY_NEW_LOOK === '1' ? 'force' : loadState().onboarded === true ? '1' : '0';
  // platform: which computer this is, so the title bar leaves room on the right side and shortcuts read Ctrl on Windows.
  win.loadFile(UI_INDEX, { query: { vibrancy: process.platform === 'darwin' ? '1' : '0', platform: process.platform, newLook } })
    .catch((err) => { if (err?.errno !== -3) loadFailed = true; }); // -3: replaced by a newer load
}

function createWindow() {
  // macOS: the window is an NSVisualEffectView ('sidebar' material). The page is clear only where the
  // notebook sidebar is translucent; every other surface paints opaque. Never changed at runtime.
  const mac = process.platform === 'darwin';
  win = new BrowserWindow({
    icon: ICON,
    ...WIN_SIZE, ...savedBounds(), minWidth: WIN_MIN.width, minHeight: WIN_MIN.height, // scaled by applyUiSize
    title: 'Canopy', backgroundColor: mac ? '#00000000' : (nativeTheme.shouldUseDarkColors ? '#181715' : '#ffffff'),
    ...(mac ? { vibrancy: 'sidebar', visualEffectState: 'followWindow' } : {}),
    // Mac: the traffic lights set into Canopy's toolbar. Windows: its own buttons over the toolbar's right end, in the
    // colours the window last had (and its background with them, so nothing flashes). src/window-chrome.mjs.
    ...windowFrame({ f: uiFactor(), dark: nativeTheme.shouldUseDarkColors, saved: loadState().windowColors }),
    // backgroundThrottling off: keep rendering and animations running while Canopy isn't the front app,
    // so replies that finish in the background are fully drawn when you come back.
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
      // Developer tools, and the page's own dev-only parts (the Playground), exist only when running from source.
      devTools: IS_DEV, additionalArguments: IS_DEV ? ['--canopy-dev'] : [] },
  });
  const wc = win.webContents;
  applyUiSize(); // also sets the sheet offset: Finder sheets attach below the toolbar, not over the traffic lights
  if (loadState().window?.fullscreen) win.setFullScreen(true);

  // Remember where the window is. Debounced: 'move' and 'resize' fire continuously during a drag.
  let boundsTimer = null;
  const saveBoundsSoon = () => { clearTimeout(boundsTimer); boundsTimer = setTimeout(saveBounds, 400); };
  for (const ev of ['resize', 'move', 'enter-full-screen', 'leave-full-screen']) win.on(ev, saveBoundsSoon);

  // Closing the window quits Canopy and stops Claude: ask first while a turn is running (this also holds ⌘Q).
  let asking = false;
  let closeAsked = 0; // when the window was last told to close
  win.on('close', (e) => {
    if (quitting || !anyWorking()) { closeAsked = Date.now(); saveBounds(); return; }
    e.preventDefault();
    if (asking) return;
    asking = true;
    askWhileWorking('quit').then((choice) => {
      asking = false;
      if (choice === 'now') return quitNow();
      if (choice !== 'wait') return;
      quitPending = true;
      send('app:quit-pending');
      maybeQuit(); // it may have finished while you were deciding
    });
  });
  win.on('closed', () => { clearTimeout(boundsTimer); projectTerminals.stopAll(); win = null; homeWindow?.close(); });

  // The window's console. From source, errors and warnings are written to the log, to be inspected later. Always, an
  // error from Canopy's own page is counted by telemetry (which sends its text only when the JavaScript engine worded
  // it: src/telemetry/errors.mjs). Never one from a frame inside the page: those are widgets, running code Claude or a
  // connector wrote, and what they log is theirs.
  wc.on('console-message', (e) => {
    if (e.level !== 'warning' && e.level !== 'error') return;
    if (IS_DEV) log(`ui ${e.level === 'error' ? 'ERROR' : 'warn'}: ${String(e.message).slice(0, 400)} (${String(e.sourceId).split('/').pop()}:${e.lineNumber})`);
    if (e.level !== 'error') return;
    let ownPage = false;
    try { ownPage = !!e.frame && e.frame.parent === null; } catch { /* the frame is already gone: can't tell, so not counted */ }
    if (ownPage) telemetry.error('ui', { message: String(e.message), source: String(e.sourceId) });
  });

  // The page could not load. From source that means no build yet (the dev poller loads it once one lands);
  // in a packaged app, say so instead of leaving an empty window.
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: a navigation we cancelled, or one a newer load replaced
    loadFailed = true;
    log(`ui failed to load: ${desc} (${code}) ${url}`);
    if (IS_DEV) return;
    dialog.showMessageBox(win, {
      type: 'error', message: 'Canopy could not open its window',
      detail: `${desc} (${code}). If this keeps happening, reinstall Canopy.`,
      buttons: ['Try Again', 'Quit'], defaultId: 0, cancelId: 1,
    }).then(({ response }) => { if (response === 1) quitNow(); else loadUi(); });
  });
  // Reapply the chosen UI size on every load (it also replaces any level Chromium kept for the page).
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) projectTerminals.stopAll(); });
  wc.on('did-finish-load', () => {
    applyUiSize(); dropQuestion();
    // Startup is confirmed by the window itself once it shows a usable screen (app:mounted). A self-test whose
    // window never gets there still reports, and fails, rather than waiting to be killed.
    if (SELFTEST && !startConfirmed) setTimeout(() => { if (!startConfirmed) selfTest(); }, 30_000).unref?.();
  });

  // If the UI process crashes, reload it. The session keeps running in main. A page that crashes every
  // time it loads would reload forever, so after three crashes in a minute, stop and ask.
  const crashes = [];
  wc.on('render-process-gone', (_e, d) => {
    log(`ui process gone: ${d.reason} (exit code ${d.exitCode})`);
    dropQuestion();
    projectTerminals.stopAll();
    if (d.reason === 'clean-exit' || !win || win.isDestroyed()) return;
    closeTerm(); // its terminal view went with it
    const now = Date.now();
    while (crashes.length && now - crashes[0] > 60_000) crashes.shift();
    crashes.push(now);
    const reload = () => { if (win && !win.isDestroyed()) wc.reload(); };
    if (crashes.length <= 3) { setTimeout(reload, 500); return; }
    crashes.length = 0;
    dialog.showMessageBox(win, {
      type: 'error', message: 'Canopy keeps crashing',
      detail: 'The window crashed several times in a row. Your chats are saved.',
      buttons: ['Reload', 'Quit'], defaultId: 0, cancelId: 1,
    }).then(({ response }) => { if (response === 1) quitNow(); else reload(); });
  });
  // A page that hangs never recovers on its own. Reload means ending its process: the handler above brings it back.
  let hung = null;
  win.on('unresponsive', () => {
    uiHung = true;
    dropQuestion();
    log('ui not responding');
    // Electron also reports this when a window told to close has not closed within 5 s. It is on its
    // way out: close it for real instead of asking, or the quit would never finish.
    if (Date.now() - closeAsked < 15_000) { win.destroy(); return; }
    if (hung) return;
    hung = new AbortController();
    dialog.showMessageBox(win, {
      type: 'warning', message: 'Canopy is not responding',
      detail: 'You can wait for it, or reload the window. Your chats keep working either way.',
      buttons: ['Wait', 'Reload'], defaultId: 0, cancelId: 0, signal: hung.signal,
    }).then(({ response }) => { hung = null; if (response === 1 && win && !win.isDestroyed()) wc.forcefullyCrashRenderer(); });
  });
  win.on('responsive', () => { uiHung = false; hung?.abort(); });

  // The window only ever shows Canopy's own page. Links (and anything else that tries to navigate it)
  // go to the browser; nothing gets embedded, and the page gets no web permission beyond copying text.
  wc.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e) => { if (e.url !== wc.getURL()) { e.preventDefault(); openExternalSafe(e.url); } });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  // Frames inside the page are widgets (renderer/src/components/canopy/widget-frame.tsx): HTML Claude or a connector
  // wrote, in a sandbox with a policy of its own that allows no loading at all. This is the second wall, held from
  // out here where nothing in the page can reach it: such a frame never goes anywhere, and never touches the network
  // or a file. (Its own page arrives as srcdoc, which is not a request.)
  wc.on('will-frame-navigate', (e) => { if (!e.isMainFrame && !/^about:(srcdoc|blank)$/.test(e.url)) e.preventDefault(); });
  wc.session.webRequest.onBeforeRequest((d, done) => {
    // Windows: a file address on another computer (file://host/share/x.png, in a reply's picture or a page) is never
    // loaded: Windows would connect to that computer and offer it the user's sign-in. Always false on a Mac.
    if (remoteFileUrl(d.url)) return done({ cancel: true });
    let inner = d.resourceType === 'subFrame';
    try { inner ||= !!d.frame?.parent; } catch { /* the frame is already gone */ }
    done({ cancel: inner && d.webContentsId === wc.id && !/^(data|blob|about|devtools|chrome-extension):/i.test(d.url) });
  });
  wc.session.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));

  // Right-click: spelling fixes, copy and paste, Look Up.
  wc.on('context-menu', (_e, p) => {
    const t = [];
    for (const s of p.dictionarySuggestions.slice(0, 5)) t.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (p.misspelledWord) t.push({ label: 'Learn Spelling', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    t.push({ type: 'separator' });
    if (p.linkURL) t.push({ label: 'Copy Link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    const selection = p.selectionText.trim();
    if (p.isEditable) {
      const f = p.editFlags;
      t.push({ role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste },
        { type: 'separator' }, { role: 'selectAll', enabled: f.canSelectAll });
    } else if (selection) {
      t.push({ role: 'copy' });
      // Look Up is the Mac's dictionary: Windows has nothing it opens.
      if (process.platform === 'darwin') t.push({ label: `Look Up “${selection.length > 24 ? `${selection.slice(0, 24)}…` : selection}”`, click: () => wc.showDefinitionForSelection() });
    }
    if (IS_DEV) t.push({ type: 'separator' }, { label: 'Inspect Element', click: () => wc.inspectElement(p.x, p.y) });
    // buildFromTemplate drops leading, trailing and doubled separators.
    if (t.some((item) => item.type !== 'separator')) Menu.buildFromTemplate(t).popup({ window: win });
  });

  whenUiBuilt().then(loadUi);
}

// Bring the window to the front from anywhere: hidden (⌘H), minimized, or behind other apps.
function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (process.platform === 'darwin') app.show();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
}

// The icon in the macOS menu bar (src/tray.mjs): what's running, and a way back into any chat.
// None in the Windows system tray. On a Mac the window can be hidden (⌘H) while Canopy keeps running, and the menu bar
// is where it is found again; on Windows closing the window quits Canopy, so while it runs its taskbar button is always
// there, and that button already carries what the icon would say (the dot when a chat wants you, setDockBadge). A tray
// icon beside it would only be a second, smaller copy, in an overflow menu most people never open.
const menuBarUsed = () => telemetry.track('feature_used', { name: 'menu_bar_used' });
function createMenuBar() {
  if (process.platform !== 'darwin' || menuBar) return;
  // From source the version number never moves, so the commit says which build this is.
  let version = app.getVersion();
  if (IS_DEV) execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, timeout: 3000 }, (err, out) => { if (!err && String(out).trim()) version = `${app.getVersion()} (${String(out).trim()})`; });
  try {
    menuBar = new MenuBar({
      electron: { Menu, Tray, nativeImage, systemPreferences }, assets: path.join(ROOT, 'assets', 'tray'), version: () => version,
      // Telemetry counts each pick from the menu bar's menu as one use of it, whichever item it was.
      onOpenChat: (c) => { menuBarUsed(); showWindow(); send('chats:focus', c); },
      onNewChat: () => { menuBarUsed(); showWindow(); send('app:new-chat'); },
      onShow: () => { menuBarUsed(); showWindow(); },
      onQuit: () => { menuBarUsed(); app.quit(); }, // through the window's close, so it still asks while Claude is working
      log,
    });
  } catch (err) { reportError('menu bar', err); }
}

// Canopy's own menu bar. Zoom is Canopy's UI size (see applyUiSize), not Chromium's; no Electron help
// links; Reload and the developer tools only when running from source.
function setAppMenu() {
  // Windows: no menu bar is shown, and the menu only answers Canopy's window keys (src/window-chrome.mjs).
  if (process.platform === 'win32') {
    Menu.setApplicationMenu(Menu.buildFromTemplate(windowsMenu({ isDev: IS_DEV, size: uiSize(), sizes: UI_SIZES, restart: () => restartFromMenu(), step: stepUiSize })));
    return;
  }
  const appMenu = { label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { label: 'Restart Canopy', accelerator: 'Alt+Command+R', icon: menuSymbol('arrow.clockwise'), click: () => restartFromMenu() }, { role: 'quit' }] };
  const size = uiSize();
  const dev = IS_DEV ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }] : [];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [appMenu] : []),
    { role: 'fileMenu' }, // Close Window (⌘W)
    { role: 'editMenu' },
    { label: 'View', submenu: [...dev,
      { label: 'Actual Size', enabled: size !== 100, click: () => stepUiSize(0) }, // no ⌘0: that's Home
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', enabled: size < UI_SIZES.at(-1), click: () => stepUiSize(1) },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', enabled: size < UI_SIZES.at(-1), visible: false, acceleratorWorksWhenHidden: true, click: () => stepUiSize(1) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', enabled: size > UI_SIZES[0], click: () => stepUiSize(-1) },
      { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
}

// ---------- Dev: UI rebuilds (only when running from source, never in a packaged app) ----------
// The UI always runs as a production build (fast React, nothing compiling in this process).
// In dev, a separate `vite build --watch` process rebuilds it and the window reloads on change.
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const watcherPidFile = () => path.join(app.getPath('userData'), 'ui-watcher.pid');
let uiWatcher = null;

// A run that died without quitting leaves its watcher behind, and two watchers keep emptying dist-ui
// under each other. Stop the old one, but only if that pid really is this checkout's watcher.
async function stopLeftoverWatcher() {
  let pid;
  try { pid = Number((await readFile(watcherPidFile(), 'utf8')).trim()); } catch { return; }
  if (!Number.isInteger(pid) || pid < 2) return;
  const cmd = await new Promise((resolve) => execFile('/bin/ps', ['-p', String(pid), '-o', 'command='], (err, out) => resolve(err ? '' : String(out))));
  if (!cmd.includes(`${VITE_BIN} build --watch`)) return;
  try { process.kill(pid); log(`stopped a leftover ui watcher (pid ${pid})`); } catch { /* already gone */ }
}

// The watcher's output: everything goes to the log, and a failed build also shows as a toast
// (otherwise it just looks as if edits are not landing).
let lastBuildNote = '';
function onBuildOutput(chunk) {
  const text = String(chunk).replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (!text) return;
  const failed = /error during build|Build failed|\[vite\].*error/i.test(text);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  // The same warnings come back on every rebuild: write them once.
  if (failed || text !== lastBuildNote) for (const l of lines.slice(0, 40)) log(`ui build: ${l}`);
  lastBuildNote = text;
  if (!failed) return;
  // "Build failed with 1 error:" / "[PARSE_ERROR] Unexpected token" / "╭─[ src/App.tsx:12:3 ]"
  const what = lines[lines.findIndex((l) => /Build failed|error during build/i.test(l)) + 1] ?? lines[0];
  const where = lines.find((l) => /^╭─\[ .+ \]$/.test(l))?.slice(4, -2);
  notify(`UI build failed: ${what}${where ? ` (${where})` : ''}`.slice(0, 300));
}

// Dev: the watcher rebuilds the UI every time Canopy starts, emptying and rewriting dist-ui. A window that loads
// during that rebuild can get half old, half new files: it crashed ("reading 'default'") and reloaded itself, or
// found no index.html at all. So the first load waits until that build has finished writing (index.html changed and
// then held still), with a 20s fallback so a stuck build never leaves the window blank.
let uiBuilt = !IS_DEV || process.env.CANOPY_NO_WATCH === '1';
const uiBuiltWaiters = [];
function markUiBuilt() { if (uiBuilt) return; uiBuilt = true; for (const f of uiBuiltWaiters.splice(0)) f(); }
function whenUiBuilt() {
  if (uiBuilt) return Promise.resolve();
  return new Promise((resolve) => {
    uiBuiltWaiters.push(resolve);
    setTimeout(() => { if (!uiBuilt) { log('first ui build is slow: loading the window anyway'); markUiBuilt(); } }, 20000);
  });
}
const indexStamp = () => { try { return statSync(UI_INDEX).mtimeMs; } catch { return 0; } };
function watchFirstBuild(before) {
  let seen = 0, still = 0;
  const id = setInterval(() => {
    const m = indexStamp();
    if (!m || m === before) return;
    still = m === seen ? still + 1 : 0; // index.html is written last; wait for it to hold still for ~200ms
    seen = m;
    if (still >= 2) { clearInterval(id); markUiBuilt(); }
  }, 100);
}

async function startRenderer() {
  if (!IS_DEV || process.env.CANOPY_NO_WATCH === '1') return markUiBuilt();
  await stopLeftoverWatcher();
  if (stopped) return markUiBuilt(); // quit while we were looking
  watchFirstBuild(indexStamp());
  // Rebuilds never delete: Vite's default empties dist-ui first, so a window loading mid-rebuild (a restart while files
  // are being saved) found its scripts gone and crashed ("reading 'default'", or no index.html at all). Old hashed files
  // are harmless leftovers; they're cleared here, once, before the first build (the window waits for that build).
  try { rmSync(path.join(path.dirname(UI_INDEX), 'assets'), { recursive: true, force: true }); } catch {}
  const child = spawn(process.execPath, [VITE_BIN, 'build', '--watch', '--logLevel', 'warn'], {
    cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true', CANOPY_DEV_WATCH: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  uiWatcher = child;
  child.stdout.on('data', onBuildOutput);
  child.stderr.on('data', onBuildOutput);
  child.on('error', (err) => { log(`ui watcher could not start: ${err.message}`); markUiBuilt(); });
  child.on('exit', (code, signal) => {
    log(`ui watcher exited (${signal ?? `code ${code}`})`);
    if (uiWatcher !== child) return; // we stopped it
    stopUiWatcher();
    notify('The UI build watcher stopped, so UI edits will not show up. Restart Canopy to bring it back.');
  });
  if (child.pid) { try { writeFileSync(watcherPidFile(), String(child.pid)); } catch {} }
}
function stopUiWatcher() {
  const child = uiWatcher;
  if (!child) return;
  uiWatcher = null;
  try { child.kill(); } catch {}
  try { rmSync(watcherPidFile(), { force: true }); } catch {}
}

// Show a new UI build. Reads the file again at reload time, so uiShown is what the window really loads.
function reloadUi() {
  if (!win || win.isDestroyed()) return;
  try { uiShown = readFileSync(UI_INDEX, 'utf8'); } catch { return; } // mid-build: the next poll retries
  win.webContents.reload();
}

/** An SF Symbol for a menu item, sized and tinted like the system's own menu icons (About, Quit…). */
function menuSymbol(name) {
  try {
    const img = nativeImage.createFromNamedImage(name);
    if (img.isEmpty()) return undefined;
    const { width, height } = img.getSize();
    const out = img.resize({ width: Math.round((width / height) * 15), height: 15, quality: 'best' });
    out.setTemplateImage(true);
    return out;
  } catch { return undefined; }
}

// A restart while chats are working stops them. Each one gets a line in its own transcript, at that moment, every time
// it loads: "Canopy restarted while this chat was working…". Kept in state.json (restartNotes: sessionId -> [{at, helpers}]).
function noteRestartedChats() {
  const hit = [...(chats?.status.values() ?? [])].filter((e) => e.sessionId && (e.state === 'working' || e.state === 'needs-you' || (e.helpers || 0) > 0));
  if (!hit.length) return;
  const notes = { ...(loadState().restartNotes ?? {}) };
  const at = Date.now();
  for (const e of hit) notes[e.sessionId] = [...(notes[e.sessionId] ?? []), { at, working: e.state !== 'idle' && e.state !== 'done', helpers: e.helpers || 0 }].slice(-5);
  const keep = Object.keys(notes).slice(-60); // the newest 60 chats
  saveState({ restartNotes: Object.fromEntries(keep.map((k) => [k, notes[k]])) });
}
function withRestartNotes(sessionId, history) {
  const notes = sessionId ? (loadState().restartNotes ?? {})[sessionId] : null;
  if (!notes?.length) return history;
  const out = history.slice();
  for (const n of notes) {
    const what = n.helpers ? ` · stopped ${n.helpers === 1 ? 'an agent' : `${n.helpers} agents and workflows`}` : '';
    const ev = { kind: 'notice', level: 'warn', brand: true, at: n.at, text: `Canopy restarted while this chat was working${what}. Ask it to continue.` };
    let i = out.findIndex((x) => typeof x.at === 'number' && x.at > n.at);
    if (i < 0) i = out.length;
    out.splice(i, 0, ev);
  }
  return out;
}

/** Canopy menu → Restart Canopy. Reopens right where you were. If chats are going, ask: wait for them, go now, or not. */
function restartFromMenu() { return restartGate.fromMenu(); }

// ---------- Dev auto-reload (only when running from source, never in a packaged app) ----------
let engineUpdated = false; // an engine file changed since start: a restart applies it (the Update ready card)
let relaunching = false;
// Every restart goes through here: the menu, the Update ready card, Settings, a required update (src/restart-gate.mjs).
const restartGate = new RestartGate({
  pending: () => pendingWork(chats, current), ask: (kind) => askWhileWorking(kind), log,
  relaunch: () => { void relaunchNow(); },
});
async function relaunchNow() {
  if (relaunching) return;
  relaunching = true;
  noteRestartedChats();
  // Save exactly where we are (the chat and the window) so the new instance reopens it.
  saveBounds();
  saveState({ lastFolder: currentCwd, lastSession: current?.sessionId ?? current?.forkDraftId ?? null, lastEngine: engineOf(current) });
  shutdown(); // also stops the UI watcher: the new instance starts its own
  log('relaunching');
  await Promise.all([flushWrites(), closeTelemetry()]); // app.exit below skips 'will-quit', so telemetry closes here
  // An update that is downloaded and ready goes in with any restart: the helper waits for this process to exit,
  // swaps the app and opens the new one. Otherwise Canopy opens itself again.
  if (!appUpdate.install({ relaunch: true })) {
    const args = process.argv.slice(1).filter((a) => a !== '--canopy-reopen');
    app.relaunch({ args: [...args, '--canopy-reopen'] });
  }
  else await appUpdate.launched;
  try { win?.destroy(); } catch {}
  app.exit(0);
}

// Poll engine files' timestamps. (fs.watch silently stopped reporting changes here.)
let devPoller = null;
function startDevWatcher() {
  if (!IS_DEV) return;
  // Every engine file, re-read each poll, so a new core module also offers the restart.
  const engineFiles = () => {
    const modules = (dir) => { try { return readdirSync(path.join(__dirname, dir)).filter((f) => f.endsWith('.mjs')).map((f) => `${dir}/${f}`); } catch { return []; } };
    return ['main.mjs', 'preload.cjs', 'home-preload.cjs', 'chats.mjs', 'customize.mjs', 'accounts-ipc.mjs', 'account-actions.mjs', 'secrets.mjs', 'usage-ipc.mjs', 'signin-ipc.mjs', 'accounts-codex-ipc.mjs', 'account-folders.mjs', 'account-home.mjs', 'codex-account-folders.mjs', 'codex-account-home.mjs', 'tray.mjs', ...modules('core'), ...modules('telemetry')].map((f) => path.join(__dirname, f));
  };
  let files = engineFiles();
  const stamp = async () => {
    const out = {};
    for (const f of files) { try { out[f] = (await stat(f)).mtimeMs; } catch { out[f] = 0; } }
    return out;
  };
  let last = null;
  let reloadTimer = null;
  devPoller = setInterval(async () => {
    // Dev: frame capture of the sidebar animation (touch /tmp/canopy-capture to trigger).
    try {
      await stat('/tmp/canopy-capture');
      await unlink('/tmp/canopy-capture');
      const dir = '/tmp/canopy-frames';
      await mkdir(dir, { recursive: true });
      for (const dirn of ['collapse', 'expand']) {
        send('dev:toggle-sidebar');
        const t0 = Date.now();
        for (let i = 0; i < 16; i++) {
          const img = await win.webContents.capturePage({ x: 0, y: 0, width: 760, height: 240 });
          await writeFile(path.join(dir, `${dirn}_${String(i).padStart(2, '0')}_${Date.now() - t0}ms.png`), img.toPNG());
        }
        await new Promise((r) => setTimeout(r, 600));
      }
      log('frames captured');
    } catch { /* no trigger */ }
    // A new UI build: compare what index.html says, not when it was written. Asset names carry a content
    // hash, so a rebuild that changed nothing (the watcher's first build on every start) yields the same
    // page and the window keeps its draft, queue and scroll position.
    try {
      if (!uiBuilt) throw 0; // the first load is still waiting for the startup build
      const html = await readFile(UI_INDEX, 'utf8');
      if (loadFailed) loadUi(); // there was no build when the window opened: there is one now
      else if (html !== uiShown && !dialogOpen && !reloadTimer) reloadTimer = setTimeout(() => { reloadTimer = null; reloadUi(); }, 250);
    } catch { /* mid-build */ }
    const now = await stamp();
    files = engineFiles();
    if (last && files.some((f) => last[f] !== undefined && now[f] !== last[f])) {
      // Never restart on its own (that looked like a crash/reset, e.g. right after stopping a chat).
      // Tell the UI; the user restarts when they choose.
      log('engine file changed, restart offered');
      engineUpdated = true;
      send('dev:engine-updated');
    }
    last = now;
  }, 1000);
  log('dev poller started');
}

// ---------- Start and quit ----------
// Telemetry starts in the background: its files, then app_opened once the first environment check has said what this
// Mac has. The window waits for none of it.
function startTelemetry() {
  telemetry.init();
  ensureEnv().then(trackAppOpened).catch(() => {}); // the same check startUpkeep waits for; if it fails, that is reported there
  // The daily summary, once telemetry's saved state is read and the shell has said where Claude Code and Codex keep
  // their history. It checks half a minute from now and then hourly; whether a check may read or send anything is
  // asked each time (its `enabled`), so it follows the switch without being restarted.
  Promise.all([telemetry.init(), ensureEnv()]).then(findCanopySince).then(() => { if (!stopped) daySummary.start(); }).catch(() => {});
  // The `live` heartbeat: every five minutes while Canopy is open, how much is going on right now (counts only, from
  // the chats' own status). It is what "who's using Canopy right now, and how hard" is read from. The first one goes
  // a minute after launch, once chats have had a moment to come back.
  const beat = () => { if (!stopped && chats) telemetry.track('live', chats.liveCounts()); };
  setTimeout(beat, 60_000);
  liveBeat = setInterval(beat, LIVE_EVERY_MS);
}
const LIVE_EVERY_MS = 5 * 60_000;
let liveBeat = null;
// Telemetry's last words, once, on every way out: how long Canopy was open and in use, then one try at sending what
// is queued. It never rejects and never takes more than two seconds, so it can't hold a quit; what isn't sent in
// time is on disk for the next launch.
let telemetryClosed = null;
function closeTelemetry() {
  return (telemetryClosed ??= (async () => {
    clearInterval(liveBeat);
    daySummary.stop(); // a scan under way is ended with its process; the days it had not sent go out next launch
    engineEvents.onQuit(); // what a chat still held (a message waiting to learn its model) goes out before app_closed
    telemetry.track('app_closed', telemetry.sessionMinutes());
    await telemetry.shutdown({ timeoutMs: 2000 });
  })());
}

// One cleanup path for every way out: ⌘Q, the Dock, closing the window, a dev restart.
let stopped = false;
function shutdown() {
  if (stopped) return;
  stopped = true;
  clearInterval(devPoller);
  appUpdate.stop();
  upkeep?.stop();
  accountFolders.stop();
  codexUpkeep?.stop();
  agy.close(); // a sign-in under way, and agy's upkeep
  menuBar?.destroy();
  menuBar = null;
  try { if (chats) chats.closeAll(); else current?.close(); } catch {}
  runs.stopAll(); // commands run from the chat end with the app, as a Terminal window's do
  projectTerminals.stopAll();
  codexService.close().catch(() => {}); // the shared Codex helper, if it is up
  codexKeyService.close().catch(() => {}); // and the one started for a pasted key
  agyTitler.close();                    // nothing more is asked about a chat's name
  agyService.close().catch(() => {});   // the shared agy helper, if it is up
  toolRelay.close().catch(() => {});    // and the socket Codex and Antigravity chats call Canopy's tools on
  chromeHost.close();
  closeTerm();
  signIn.stop(); // a sign-in still running in the window
  stopUiWatcher();
}

// Canopy can only keep itself up to date from the Applications folder: run from the disk image, or from Downloads
// (where macOS runs a downloaded app from a read-only copy), it can't replace itself, and every update would be a
// manual download. So when it starts anywhere else, it offers to move itself there, at most once a day. Electron's
// own move (app.moveToApplicationsFolder) does it: it replaces an older Canopy in Applications and starts the moved
// copy. Never from source, in an automated run or a self-test. Resolves true when this copy is on its way out.
const MOVE_ASK_EVERY_MS = 24 * 60 * 60_000;
async function offerMoveToApplications() {
  try {
    // CANOPY_TEST_MOVE=1: rehearse the offer in a run with its own data folder (docs/RELEASING.md).
    if (process.platform !== 'darwin' || IS_DEV || SELFTEST || (process.env.CANOPY_USER_DATA && process.env.CANOPY_TEST_MOVE !== '1')) return false;
    if (app.isInApplicationsFolder()) return false;
    const last = Number(loadState().moveAskedAt) || 0;
    if (Date.now() - last < MOVE_ASK_EVERY_MS) return false;
    saveState({ moveAskedAt: Date.now() });
    const st = appUpdate.status();
    telemetry.track('app_update', { action: 'move_offered', from: app.getVersion(), in_apps: false, can_install: st.canInstall !== false, required: !!st.required });
    const { response } = await dialog.showMessageBox({
      type: 'question', message: 'Move Canopy to your Applications folder?',
      detail: 'Canopy can only keep itself up to date from the Applications folder. It moves itself there and opens again.',
      buttons: ['Move to Applications', 'Not Now'], defaultId: 0, cancelId: 1,
    });
    if (response !== 0) { telemetry.track('app_update', { action: 'move_declined', from: app.getVersion(), in_apps: false }); return false; }
    telemetry.track('app_update', { action: 'moved', from: app.getVersion(), in_apps: false });
    await Promise.race([Promise.resolve(telemetry.flush()).catch(() => {}), new Promise((r) => setTimeout(r, 2000))]); // the move restarts Canopy: send first
    return app.moveToApplicationsFolder({ conflictHandler: () => true });
  } catch (err) {
    log(`move to Applications: ${err?.message ?? err}`);
    try { telemetry.track('app_update', { action: 'move_failed', from: app.getVersion(), in_apps: false }); } catch {}
    void dialog.showMessageBox({ type: 'warning', message: 'Canopy couldn’t move itself', detail: 'Drag Canopy into your Applications folder yourself, then open it from there. It can only keep itself up to date from Applications.' }).catch(() => {});
    return false;
  }
}

if (!PRIMARY) app.quit(); // Canopy is already running: that copy comes to the front instead
else {
  trimLog();
  app.on('second-instance', showWindow);

  app.whenReady().then(async () => {
    if (stopped) return; // asked to quit before we were ready
    startTelemetry();
    if (await offerMoveToApplications()) return; // moved: the copy in Applications starts instead
    try { app.dock?.setIcon(ICON); } catch {}
    if (process.argv.includes('--canopy-reopen')) process.env.CANOPY_REOPEN = '1';
    app.setAboutPanelOptions({ applicationName: 'Canopy', applicationVersion: app.getVersion() });
    setAppMenu();
    configureCodexPrices({
      cached: loadState().codexPrices, save: (codexPrices) => saveState({ codexPrices }),
      fetch: (url, init) => net.fetch(url, init),
      changed: () => usage.usage.turnEnded('codex', accounts.view().inUse?.codex),
      log: (message) => log(`codex prices: ${message}`),
    });
    // Read today's transcripts once in the background, so Home's first open finds them read (later reads are only new lines).
    setTimeout(() => today().catch(() => {}), 5000);
    // The window comes first: its loading view covers the environment check (login shell, claude
    // version, sign-in state), which runs meanwhile. app:init waits for it.
    ensureEnv().then(() => { startUpkeep(); startCodexUpkeep(); agy.startUpkeep(); }).catch((err) => reportError('environment check', err));
    canopyAccount.resume().catch(() => {}); // renews your Canopy session if it's close to running out
    // "Last seen" on your account stays true while Canopy is left open: every six hours, and when the Mac wakes.
    setInterval(() => { void canopyAccount.touch(); }, 6 * 60 * 60_000).unref?.();
    powerMonitor.on('resume', () => { void canopyAccount.touch(); });
    // Upkeep: count each sleep (a check the Mac slept through is not a failure), and on waking run a check that waited.
    powerMonitor.on('suspend', () => { macSleeps += 1; });
    powerMonitor.on('resume', () => { upkeep?.wake(); codexUpkeep?.wake(); agy.upkeep?.wake(); });
    createWindow();
    createMenuBar();
    startRenderer().catch((err) => reportError('ui watcher', err));
    startDevWatcher();
  });

  app.on('window-all-closed', () => { if (!relaunching) app.quit(); });
  // 'will-quit' runs however Canopy quits; 'window-all-closed' alone is skipped on ⌘Q.
  let flushed = false;
  app.on('will-quit', (e) => {
    shutdown();
    // Quitting with an update downloaded: it is installed once this process has gone, and the next launch is the new Canopy.
    if (!relaunching && appUpdate.installsOnQuit) appUpdate.install({ relaunch: false });
    if (flushed) return;
    // Hold the quit until queued writes land, then quit for real. On a later tick: with nothing to wait
    // for we would still be inside this event, where Electron ignores a second quit.
    // Telemetry closes alongside (two seconds at most, usually none); the log lines it wrote land after it.
    e.preventDefault();
    flushed = true;
    Promise.all([flushWrites(), closeTelemetry(), appUpdate.launched]).then(flushWrites).finally(() => setTimeout(() => app.quit(), 0));
  });
}
