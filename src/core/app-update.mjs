// Canopy's own updater: keeps the app itself current, the way upkeep.mjs keeps Claude Code current.
//
// Electron's built-in updater needs an Apple Developer ID signature. Canopy ships without one for now, so this does
// the same job with plain files:
//
//   feed      one small JSON file on the newest GitHub release (latest.json):
//               { version, notes, zipUrl, zipSha256, zipSize, zips, minVersion, minMessage }
//             zipUrl is the universal app; zips holds one per kind of Mac ({ arm64: { url, sha256, size }, x64 }),
//             half the size, and is what this Canopy downloads when it is there (parseFeed's `arch`).
//             the newest version, where its zip is and what the zip must hash to, and the oldest version that may
//             still be used (minVersion, with the words to show for it: minMessage).
//   check     a minute after launch, then every hour, and when the Mac wakes or Canopy's window comes back to the
//             front (at most every half hour: nudge()). A newer version is downloaded in the background.
//   stage     the zip is checked against the feed's SHA-256 and size and unpacked with ditto into Canopy's own data
//             folder. The app inside must be Canopy (its bundle id), be the version the feed named, and be intact
//             (codesign --verify). When the running Canopy is signed by a developer team, the new one must be signed
//             by the same team.
//   install   on "Restart to update", or when Canopy is next quit: a small shell helper (app-update-swap.sh) waits
//             for Canopy to exit, renames the old app aside and the new one into its place, and opens it again. The
//             old app is kept until the new one has started; if it does not start, the old one is put back, and that
//             version is not downloaded again by itself: only when a person asks, or once a newer one is out.
//   withdraw  what is staged must be what the last feed read offers, the same version and the same zip (SHA-256). A
//             feed that names something else (the release was withdrawn, replaced, or a newer one is out) puts the
//             staged copy aside at once, and install() checks again right before it hands anything to the helper.
//   required  a running version older than minVersion shows "Update required" until the update is installed. Only a
//             feed read in this run can say so: offline, or a feed that cannot be read, never blocks anything.
//
// On Windows (platform 'win32') the steps are the same, with Windows' own tools:
//   feed      the feed's `windows` entry: { version, x64: { url, sha256, size }, arm64 }. It lives under a key of its
//             own so the Macs already in the field, which read zipUrl and zips[arch], see exactly what they saw before.
//             Its version can be behind the Mac's (the Windows app is built after the Mac release is out); a feed with
//             no Windows app for this PC offers nothing.
//   stage     the zip holds the installed folder (Canopy\Canopy.exe and the rest), unpacked with Windows' own tar.
//             Canopy.exe must say it is Canopy and the version the feed named, and its Authenticode signature must not
//             be broken; when the running Canopy is signed, the new one must be signed by the same publisher. Every
//             other file must be as the build made it (#verifyWindows says how each one is vouched for).
//   install   a PowerShell helper (app-update-swap.ps1) does what the shell one does on the Mac: waits for Canopy and
//             anything else running from its folder to exit (Windows will not rename a folder a running program is
//             in), renames the folders, opens the new Canopy, and puts the old one back if it does not start. If the
//             PC shuts down between its two renames, it puts the old one back at the next sign-in (repairCommand).
//   arch      the zip for the kind of PC this really is. An Arm PC that installed the x64 Canopy-Setup.exe runs it under
//             emulation, where process.arch says x64: there the next update is the Arm build (machineArch), which
//             replaces the same folder as any update does, with the same checks and the same way back if it does not
//             start. Until there is a newer version it stays as it is.
//   downloads are kept in %LOCALAPPDATA%\Canopy\updates, not with the settings in %APPDATA%: a roaming profile copies
//             %APPDATA% between PCs, and it must be on the same drive as the app for the rename (updatesFolder).
//
// Nothing here touches Electron: the host says how to fetch, where files go and how to report. Nothing exported throws.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { accessSync, closeSync, constants, createReadStream, createWriteStream, existsSync, openSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { winPsEnv } from './powershell.mjs';
import { compareVersions } from './upkeep.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const FIRST_CHECK_MS = MINUTE;
export const CHECK_EVERY_MS = HOUR;
/** A nudge (the Mac woke, the window came back to the front) checks only when the last check is older than this. */
export const NUDGE_AFTER_MS = 30 * MINUTE;
/** No zip larger than this is ever downloaded (the universal app is about a quarter of it). */
export const MAX_ZIP_BYTES = 1024 ** 3;
const MAX_FEED_BYTES = 64 * 1024;
const FEED_TIMEOUT_MS = 20_000;
const STALL_MS = 60_000; // a download that sends nothing for this long (its headers included) is given up
const DEADLINE_MS = 30 * MINUTE; // and one that is still not done after this long, however slowly it moves
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** What "Update required" says when the release gave no words of its own. */
export const REQUIRED_MESSAGE = 'This version of Canopy can no longer be used. Update to continue.';

let helper = null;
try { helper = readFileSync(new URL('./app-update-swap.sh', import.meta.url), 'utf8'); } catch { /* reported by install() */ }
/** The helper's source. It travels as an argument to /bin/sh, so it runs the same from a source tree and from inside an app bundle. */
export const SWAP_HELPER = helper;
let winHelper = null;
try { winHelper = readFileSync(new URL('./app-update-swap.ps1', import.meta.url), 'utf8'); } catch { /* reported by install() */ }
/**
 * The Windows helper's source. It travels on PowerShell's command line (-EncodedCommand), like the shell one, so it
 * runs from inside app.asar and is not a script file Windows' execution policy could refuse. What it is to do comes in
 * one environment variable (CANOPY_SWAP), never through the command line, so no path needs quoting.
 */
export const SWAP_HELPER_WIN = winHelper;
/** The helper without its comment lines and blank lines (it has no here-strings for this to cut into): what runs. */
export const helperSource = (source = SWAP_HELPER_WIN) => String(source ?? '').split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l)).join('\n');
/** A PowerShell script as -EncodedCommand takes it: UTF-16, base64. */
export const encodedHelper = (source = SWAP_HELPER_WIN) => Buffer.from(helperSource(source), 'utf16le').toString('base64');
/**
 * What PowerShell is told to run when Canopy starts the helper: the script in CANOPY_SWAP_SCRIPT. Encoded, the helper
 * is 14,000 characters, and it goes through two command lines (helperLauncher's, then its own); an environment variable
 * holds 32,767 and is handed down whole.
 */
export const HELPER_BOOT = '& ([ScriptBlock]::Create($env:CANOPY_SWAP_SCRIPT))';

/** Windows' own programs, by full path, so nothing earlier on PATH can stand in for them. */
const system32 = (env = process.env) => path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32');
export const winTool = {
  powershell: (env) => path.win32.join(system32(env), 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  tar: (env) => path.win32.join(system32(env), 'tar.exe'),
  reg: (env) => path.win32.join(system32(env), 'reg.exe'),
};
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-Command'];
// The environment Windows PowerShell is given (powershell.mjs): without PowerShell 7's module folders.
export { winPsEnv };

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

/**
 * What the Windows build wrote about itself at the root of app.asar (scripts/build-app.mjs, packWindows):
 *   signed  how it was signed ('azure', 'store', 'pfx'), or null: unsigned
 *   files   the SHA-256 of every file in the folder that neither Authenticode nor ASAR integrity covers (vouchedElsewhere)
 * Inside app.asar it is covered by ASAR integrity itself: the signed Canopy.exe does not start with a changed one.
 * Nothing on the Mac or from source: then it is {}.
 */
export const BUILD_INFO = 'build.json';
let built = null;
try { built = JSON.parse(readFileSync(new URL(`../../${BUILD_INFO}`, import.meta.url), 'utf8')); } catch { /* not a Windows build */ }
export const BUILD = isPlain(built) ? built : {};
const coded = (code, message = code) => Object.assign(new Error(message), { code });
const codeOf = (err) => (typeof err?.code === 'string' && /^[A-Z_]{2,40}$/.test(err.code) ? err.code : 'FAILED');
const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A zip's address, resolved against the feed's; null when it is not one Canopy downloads from (https only, but under test). */
function zipAddress(src, feedUrl, sameFolder) {
  try {
    let zip = new URL(src, feedUrl);
    if (sameFolder) zip = new URL(path.posix.basename(zip.pathname), feedUrl);
    else if (zip.protocol !== 'https:') return null;
    return zip.href;
  } catch { return null; }
}

/** The oldest version still allowed, never above `version`: the newest version is as far as "required" can ask. */
function floorOf(j, version) {
  let minVersion = typeof j.minVersion === 'string' && VERSION.test(j.minVersion) ? j.minVersion : null;
  if (minVersion && compareVersions(minVersion, version) === 1) minVersion = version;
  return { minVersion, minMessage: minVersion ? oneLine(j.minMessage, 300) : '' };
}

/**
 * The feed as a Windows PC reads it: the `windows` entry for this kind of PC. With none (the Windows app of this
 * release is not built yet, or there is none for this PC) zipUrl is null and nothing is offered or required. The
 * floor is the entry's own (scripts/release.mjs, withWindows), never the feed's: a Mac release's "required" and its
 * words are about a version this PC may not have yet, and would otherwise push it to an older one in their name.
 */
function windowsFeed(j, { feedUrl, sameFolder, arch }) {
  const w = isPlain(j.windows) ? j.windows : {};
  const version = typeof w.version === 'string' && VERSION.test(w.version) ? w.version : j.version;
  const own = isPlain(w[arch]) ? w[arch] : null;
  const ok = !!own && typeof own.url === 'string' && typeof own.sha256 === 'string' && SHA256.test(own.sha256.toLowerCase());
  const zipUrl = ok ? zipAddress(own.url, feedUrl, sameFolder) : null;
  if (ok && !zipUrl) return null;
  return {
    version, notes: version === j.version && typeof j.notes === 'string' ? j.notes.slice(0, 4000) : '',
    zipUrl, zipSha256: ok ? own.sha256.toLowerCase() : null, zipSize: ok && Number.isSafeInteger(own.size) && own.size > 0 ? own.size : null,
    ...floorOf(w, version),
  };
}

/**
 * The feed, read and checked: null when it is not one. `sameFolder` (a feed under test): the zip is taken from the
 * folder the feed is in, whatever address the feed gives, so a folder of release files can be served as it is.
 * `platform` 'win32' reads the Windows entry (windowsFeed); every other platform reads it as the Mac always has.
 */
export function parseFeed(text, { feedUrl, sameFolder = false, arch = process.arch, platform = process.platform } = {}) {
  let j;
  try { j = JSON.parse(String(text)); } catch { return null; }
  if (!isPlain(j) || typeof j.version !== 'string' || !VERSION.test(j.version) || typeof j.zipUrl !== 'string') return null;
  if (platform === 'win32') return windowsFeed(j, { feedUrl, sameFolder, arch });
  // The zip for this kind of Mac when the release has one (half the size of the universal app), else the universal one.
  // One that isn't complete (an address, a checksum) is passed over, never half used.
  const own = isPlain(j.zips) && isPlain(j.zips[arch]) ? j.zips[arch] : null;
  const ownOk = own && typeof own.url === 'string' && typeof own.sha256 === 'string' && SHA256.test(own.sha256.toLowerCase());
  const zipSrc = ownOk ? own.url : j.zipUrl;
  const zipSha256 = (ownOk ? own.sha256 : typeof j.zipSha256 === 'string' ? j.zipSha256 : '').toLowerCase();
  const rawSize = ownOk ? own.size : j.zipSize;
  if (!SHA256.test(zipSha256)) return null;
  const zipUrl = zipAddress(zipSrc, feedUrl, sameFolder);
  if (!zipUrl) return null;
  return {
    version: j.version, notes: typeof j.notes === 'string' ? j.notes.slice(0, 4000) : '', zipUrl, zipSha256,
    zipSize: Number.isSafeInteger(rawSize) && rawSize > 0 ? rawSize : null,
    ...floorOf(j, j.version),
  };
}

/**
 * The kind of PC this Windows PC really is: 'arm64' or 'x64', or null when it cannot be told. Not process.arch, nor
 * os.machine() (libuv asks GetSystemInfo): both say what the running program was built for, and an x64 program on an
 * Arm PC, which Windows 11 runs under emulation, is told x64. The machine's own PROCESSOR_ARCHITECTURE, as the
 * registry keeps it for the whole system, is not emulated. `run` is a test seam (run, above).
 */
export async function windowsMachine({ run: exec = run, env = process.env } = {}) {
  let r;
  try { r = await exec(winTool.reg(env), ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', '/v', 'PROCESSOR_ARCHITECTURE'], { timeoutMs: 10_000 }); } catch { return null; }
  const m = r?.ok ? /PROCESSOR_ARCHITECTURE\s+REG_\w+\s+(\S+)/i.exec(r.stdout) : null;
  return ({ ARM64: 'arm64', AMD64: 'x64' })[m?.[1]?.toUpperCase()] ?? null;
}

/**
 * The build an update fetches: the running one's kind (`arch`, process.arch), except an x64 Canopy on an Arm PC
 * (`machine`, windowsMachine), which takes the Arm build: faster, and the one the Arm installer would have given it.
 */
export const machineArch = (arch, machine) => (arch === 'x64' && machine === 'arm64' ? 'arm64' : arch);

/** What a feed means for the running version: is there a newer one, and may this one still be used. */
export function judge(current, feed) {
  // A feed with nothing to download for this computer (zipUrl null: no Windows app yet) offers nothing and requires nothing.
  const newer = !!feed?.zipUrl && compareVersions(feed?.version, current) === 1;
  return { newer, required: newer && !!feed.minVersion && compareVersions(current, feed.minVersion) === -1 };
}

/**
 * Can this user make a file in a folder? On Windows, fs.access(W_OK) only reads the read-only attribute, never the
 * folder's permissions, so a copy under C:\Program Files would pass it: a file is made there and removed again.
 */
export function writeProbe(dir) {
  const f = path.join(dir, `.canopy-write-${process.pid}-${Date.now()}`);
  closeSync(openSync(f, 'wx'));
  unlinkSync(f);
}

/**
 * Why Canopy cannot replace itself where it is, or null when it can: 'location' for a copy opened straight from the
 * disk image or from Downloads (macOS runs those from a read-only place), and for a folder this user may not change.
 * On Windows appPath is the folder Canopy.exe is in (%LOCALAPPDATA%\Programs\Canopy), and only the second applies:
 * there `check` is writeProbe (a file is really made in the folder and its parent), on the Mac fs.access.
 */
export function installProblem(appPath, check = null, platform = process.platform) {
  if (platform === 'win32') {
    if (typeof appPath !== 'string' || !path.win32.isAbsolute(appPath)) return 'location';
    try { (check ?? writeProbe)(path.dirname(appPath)); (check ?? writeProbe)(appPath); } catch { return 'location'; }
    return null;
  }
  if (typeof appPath !== 'string' || !appPath.endsWith('.app') || appPath.includes('/AppTranslocation/')) return 'location';
  const access = check ?? accessSync;
  try { access(path.dirname(appPath), constants.W_OK); access(appPath, constants.W_OK); } catch { return 'location'; }
  return null;
}

/** A test feed is only ever taken from this Mac: http://127.0.0.1:8765/latest.json. Anything else is not a test feed. */
export function localFeed(url) {
  try {
    const u = new URL(String(url ?? ''));
    return (u.protocol === 'http:' || u.protocol === 'https:') && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) ? u.href : null;
  } catch { return null; }
}

/** Runs a command and answers { ok, stdout, stderr }: never rejects. */
export function run(cmd, args, { timeoutMs = MINUTE, env, cwd } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, ...(env && { env }), ...(cwd && { cwd }) }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  });
}

/** How Windows removes a folder for removeTree: Canopy's own program run as plain Node, whose fs knows nothing of app.asar. */
const RM_SCRIPT = 'require("node:fs").rmSync(process.argv[1], { recursive: true, force: true, maxRetries: 5 })';

/**
 * Removes a folder that may hold an app. Done by /bin/rm, never by Node's fs: inside Electron, fs takes every app.asar
 * for a folder it can look into but not empty, so removing a folder with an app in it fails there (and only there).
 * Windows has no /bin/rm, and its own `rmdir` would need cmd.exe and its quoting: there Canopy runs itself as plain
 * Node (the runAsNode fuse, which Code Mode needs too), whose fs has no app.asar in it. Only ever something inside
 * `within`. Answers whether it is gone.
 */
export async function removeTree(target, within, runFn = run, platform = process.platform) {
  const inside = path.relative(path.resolve(within), path.resolve(target));
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return false;
  if (platform === 'win32') await runFn(process.execPath, ['-e', RM_SCRIPT, path.resolve(target)], { timeoutMs: 5 * MINUTE, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  else await runFn('/bin/rm', ['-rf', path.resolve(target)], { timeoutMs: 5 * MINUTE });
  return !existsSync(target);
}

/**
 * Windows: is this file of the app folder (relative, either slash) vouched for by something other than build.json?
 * resources\app.asar by ASAR integrity (Canopy.exe carries its hash and does not start with a changed one), and every
 * program, library and native module outside app.asar.unpacked by its Authenticode signature (#signatures). The rest
 * (Electron's data files, and everything in app.asar.unpacked: Canopy's plugins, node-pty, which other programs open
 * and so cannot live inside app.asar) is listed in build.json, signed native modules in app.asar.unpacked included.
 */
export function vouchedElsewhere(rel) {
  const r = String(rel).replace(/\\/g, '/').toLowerCase();
  if (r === 'resources/app.asar') return true;
  if (r.startsWith('resources/app.asar.unpacked/')) return false;
  return /\.(exe|dll|node)$/.test(r);
}

/** Every file in a folder (relative paths with forward slashes, sorted), without descending into resources/app.asar. */
async function filesIn(dir) {
  const out = [];
  const walk = async (rel) => {
    for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      // Inside Electron, fs reads an .asar as a folder: it is listed as it is on disk, a file, and never opened.
      if (/\.asar$/i.test(e.name)) out.push(r);
      else if (e.isDirectory()) await walk(r);
      else out.push(r);
    }
  };
  await walk('');
  return out.sort();
}

const sha256File = (file) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});

/** What build.json lists for a folder: { 'relative/path': sha256 } for every file not vouchedElsewhere. */
export async function folderHashes(dir) {
  const files = {};
  for (const rel of await filesIn(dir)) if (!vouchedElsewhere(rel)) files[rel] = await sha256File(path.join(dir, ...rel.split('/')));
  return files;
}

/**
 * How a folder differs from what build.json lists: [] when every file it lists is there and unchanged and there is
 * no other file that nothing vouches for. Each difference is said in a few words, for the log.
 */
export async function unlistedChanges(dir, listed) {
  if (!isPlain(listed) || !Object.keys(listed).length) return ['build.json lists no files'];
  const problems = [];
  const have = await filesIn(dir);
  const seen = new Set();
  for (const rel of have) {
    if (vouchedElsewhere(rel)) continue;
    seen.add(rel);
    if (!Object.hasOwn(listed, rel)) problems.push(`${rel} is not listed`);
    else if (/\.asar$/i.test(rel) || await sha256File(path.join(dir, ...rel.split('/'))) !== listed[rel]) problems.push(`${rel} is changed`);
  }
  for (const rel of Object.keys(listed)) if (!seen.has(rel)) problems.push(`${rel} is missing`);
  return problems;
}

/** Windows: are two folders on the same drive (or share)? A folder can only be renamed within one. */
export const sameDrive = (a, b) => typeof a === 'string' && typeof b === 'string'
  && path.win32.parse(path.win32.resolve(a)).root.toLowerCase() === path.win32.parse(path.win32.resolve(b)).root.toLowerCase();

/**
 * Where downloads are kept: userData/updates, except on Windows, where userData is in %APPDATA%, which a roaming
 * profile copies from PC to PC and may keep on another drive. There they go to %LOCALAPPDATA%\Canopy\updates, on the
 * same drive as %LOCALAPPDATA%\Programs\Canopy, so the helper's renames work. A copy with its own data folder
 * (CANOPY_USER_DATA: tests, rehearsals) keeps everything in it.
 *
 * The helper's swap is two renames, and Windows renames a folder only within its drive. So on Windows, when the folder
 * chosen is on another drive than the app (`appPath`: a data folder on D:, a copy installed elsewhere, a redirected
 * %LOCALAPPDATA%), downloads go beside the app instead: <app>.updates, in the folder installProblem has checked it
 * may change.
 */
export function updatesFolder({ userData, platform = process.platform, localAppData = process.env.LOCALAPPDATA, ownDataFolder = false, appPath = null }) {
  let dir = path.join(userData, 'updates');
  if (platform !== 'win32') return dir;
  if (!ownDataFolder && typeof localAppData === 'string' && path.win32.isAbsolute(localAppData)) dir = path.win32.join(localAppData, 'Canopy', 'updates');
  if (typeof appPath === 'string' && path.win32.isAbsolute(appPath) && !sameDrive(dir, appPath)) {
    const app = path.win32.resolve(appPath);
    return path.win32.join(path.win32.dirname(app), `${path.win32.basename(app)}.updates`);
  }
  return dir;
}

/**
 * How long Canopy waits, at most, for the Windows helper to be under way: until the launcher has ended, or the helper
 * has said it started (its mark file), whichever comes first. Usually a second or two; Windows PowerShell's first
 * start on a slow or freshly scanned PC can take much longer.
 */
export const LAUNCH_WAIT_MS = 45_000;

/** The names the Windows helper reads its job by, in the order install() lists them. */
const WIN_JOB = ['pid', 'target', 'staged', 'previous', 'started', 'result', 'version', 'relaunch', 'exe', 'uninstallKey', 'from'];
/** The Windows helper's job, from install()'s list: what goes into CANOPY_SWAP. */
export const winJob = (args) => Object.fromEntries(WIN_JOB.map((k, i) => [k, String(args[i] ?? '')]));
/** All of CANOPY_SWAP: the job, where the helper writes, and where it leaves what finishes a swap cut short (REPAIR). */
export const winSwap = (args, { logFile, markFile, repair = REPAIR, env = process.env } = {}) => ({
  ...winJob(args), log: logFile ?? '', mark: markFile ?? '',
  repairKey: repair?.key ?? '', repairName: repair?.name ?? '', repairCommand: repair?.key ? repairCommand(winTool.powershell(env), repair.key) : '',
});

/**
 * The Windows launcher: a PowerShell that starts the helper as a process of its own, hidden, and ends. See startHelper.
 * What it says goes to swap.log, so progress is off before anything else: Start-Process is the first command of its
 * module, and Windows PowerShell shows "Preparing modules for first use" as progress, which it writes to a file as
 * CLIXML (and -OutputFormat Text keeps anything else it says plain text).
 * @param {string} powershell  the full path of Windows PowerShell
 */
export const helperLauncher = (powershell) => `$ProgressPreference = 'SilentlyContinue'; Start-Process -FilePath '${powershell.replace(/'/g, "''")}' -WindowStyle Hidden -WorkingDirectory $HOME -ArgumentList '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', '${encodedHelper(HELPER_BOOT)}'`;

/**
 * Where the helper leaves what it needs to finish a swap the PC cut short (shut down, signed out, or the helper was
 * stopped between its two renames, when Canopy's folder is not there at all): a key under HKCU with the helper and its
 * job, and an entry under RunOnce that runs it at the next sign-in. Run so, the helper only puts the old Canopy back
 * if the folder is missing, and then removes both (it is harmless to run again). The helper removes them itself once
 * Canopy's folder is whole again.
 */
export const REPAIR = { key: 'Software\\Canopy\\UpdateRepair', name: 'CanopyUpdateRepair' };
/**
 * What RunOnce runs. Windows runs a RunOnce entry only when it is at most 260 characters, so the helper itself (14,000)
 * is read from the key, as Canopy hands it over in an environment variable (HELPER_BOOT).
 */
export const repairCommand = (powershell, key = REPAIR.key) => `"${powershell}" -NoProfile -NonInteractive -WindowStyle Hidden -Command "& ([ScriptBlock]::Create((Get-ItemProperty -LiteralPath 'HKCU:\\${key}').Script))"`;

/**
 * Starts the helper on its own, so it outlives Canopy: its output goes to `logFile`. On Windows `onLaunched(how)` is
 * called once the helper is under way ('exit': the launcher ended; 'mark': the helper wrote `markFile`) or Canopy has
 * waited LAUNCH_WAIT_MS ('timeout'); on the Mac at once ('started').
 *
 * On Windows that takes care, and each of these was tried on GitHub's Windows machines. Node puts every child it
 * starts into a job that Windows ends with Node, so an ordinary child ends with Canopy before it has swapped anything.
 * Started `detached` it is outside that job but has no console at all, and Windows PowerShell then quits without
 * running anything (and through the console host, conhost --headless, it is not reliably kept alive). What works:
 * Node's job lets the processes its children start leave it, so an ordinary child PowerShell (it has a hidden console)
 * starts the helper with Start-Process, hidden, and ends at once; the helper is then on its own. Both run in the home
 * folder: a process's current folder cannot be renamed, and Canopy's may be the one being replaced.
 */
export function startHelper(args, { logFile, markFile, env = process.env, platform = process.platform, onLaunched, waitMs = LAUNCH_WAIT_MS, repair = REPAIR } = {}) {
  let out = 'ignore';
  try { out = openSync(logFile, 'a'); } catch { /* it runs without a log */ }
  try {
    const win = platform === 'win32';
    if (win && markFile) { try { rmSync(markFile, { force: true }); } catch { /* it is looked for all the same */ } }
    const child = win
      // The helper writes its log itself, a line at a time (PowerShell holds back what it prints to a file until it
      // ends). What the launcher says (Start-Process refusing, say) goes to the same log.
      ? spawn(winTool.powershell(env), ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encodedHelper(helperLauncher(winTool.powershell(env)))],
        { windowsHide: true, cwd: os.homedir(), stdio: ['ignore', out, out], env: winPsEnv(env, { CANOPY_SWAP_SCRIPT: helperSource(), CANOPY_SWAP: JSON.stringify(winSwap(args, { logFile, markFile, repair, env })) }) })
      : spawn('/bin/sh', ['-c', SWAP_HELPER, 'canopy-update', ...args], { detached: true, stdio: ['ignore', out, out], env });
    if (win) {
      // The launcher ends with Canopy if Canopy quits first, before it has started the helper: Canopy waits for it,
      // or for the helper's own word that it is running.
      let done = false;
      const launched = (how) => { if (!done) { done = true; clearTimeout(timer); clearInterval(poll); onLaunched?.(how); } };
      const timer = setTimeout(() => launched('timeout'), waitMs);
      const poll = setInterval(() => { if (markFile && existsSync(markFile)) launched('mark'); }, 200);
      poll.unref?.(); // the timer is not unref'd: a process with nothing else to do still waits for the launcher
      child.once('exit', () => launched('exit'));
      child.once('error', () => launched('exit'));
    } else onLaunched?.('started');
    child.unref();
    return true;
  } catch { return false; }
  finally { if (typeof out === 'number') { try { closeSync(out); } catch { /* already closed */ } } }
}

/**
 * @param {object} o
 * @param {string} o.current      the running version ("0.1.0")
 * @param {string} o.bundleId     what the new app's bundle id must be
 * @param {string} o.feedUrl      where latest.json is
 * @param {boolean} [o.sameFolder] a feed under test: the zip comes from the folder the feed is in
 * @param {string} o.dir          where downloads are kept and unpacked (userData/updates)
 * @param {string} o.appPath      the app to replace (/Applications/Canopy.app; on Windows the folder Canopy.exe is in)
 * @param {string} [o.platform]   'darwin' or 'win32' (process.platform): which tools stage and install the update
 * @param {string} [o.arch]       the kind of computer (process.arch): which zip the feed offers it
 * @param {() => Promise<string|null>} [o.machine] Windows: the kind of PC this really is (windowsMachine, asked once
 *                                when `arch` is not given), so an x64 Canopy on an Arm PC moves to the Arm build
 * @param {string} [o.exeName]    Windows: the program in that folder (Canopy.exe)
 * @param {string} [o.uninstallKey] Windows: the installer's key in Installed apps, whose version the helper keeps current
 * @param {string} [o.downloadUrl] where a person can download Canopy by hand, for a copy that cannot replace itself
 * @param {typeof fetch} o.fetch
 * @param {'source'|'automated'|'platform'|null} [o.off]  why this copy never updates itself; null: it does
 * @param {() => object|null} [o.load]  what was saved: { auto, failed, lastCheck, offered }
 * @param {(s: object) => void} [o.save]
 * @param {(status: object, note?: object) => void} [o.onChange]  note: { kind: 'updated' | 'rolled-back', version }
 * @param {(msg: string) => void} [o.log]
 */
export class AppUpdater {
  constructor(o = {}) {
    this.current = o.current; this.bundleId = o.bundleId; this.feedUrl = o.feedUrl; this.sameFolder = o.sameFolder === true;
    this.dir = o.dir; this.appPath = o.appPath; this.downloadUrl = o.downloadUrl ?? null;
    this.notesUrl = typeof o.notesUrl === 'function' ? o.notesUrl : null; // a version's release notes ("What's new")
    this.fetch = o.fetch; this.run = o.run ?? run; this.startHelper = o.startHelper ?? startHelper;
    this.load = o.load ?? (() => null); this.save = o.save ?? (() => {});
    this.onChange = o.onChange ?? (() => {}); this.log = o.log ?? (() => {}); this.now = o.now ?? Date.now;
    this.firstCheckMs = o.firstCheckMs ?? FIRST_CHECK_MS; this.checkEveryMs = o.checkEveryMs ?? CHECK_EVERY_MS; this.nudgeAfterMs = o.nudgeAfterMs ?? NUDGE_AFTER_MS;
    this.maxZipBytes = o.maxZipBytes ?? MAX_ZIP_BYTES; this.stallMs = o.stallMs ?? STALL_MS; this.deadlineMs = o.deadlineMs ?? DEADLINE_MS;
    this.off = o.off ?? null;
    this.platform = o.platform ?? process.platform; this.win = this.platform === 'win32'; this.arch = o.arch ?? process.arch;
    this.machine = o.machine ?? (this.win && o.arch == null ? () => windowsMachine({ run: this.run }) : null); this.updateArch = null;
    this.exeName = o.exeName ?? 'Canopy.exe'; this.uninstallKey = o.uninstallKey ?? null;
    // Windows: this Canopy was built signed (build.json). Then the publisher of the installed copy is known to be
    // there, and a copy whose signature cannot be read is not taken as unsigned (#verifyWindows).
    this.signedBuild = o.signedBuild ?? (this.win && !!BUILD.signed);
    let saved = null;
    try { saved = this.load(); } catch { /* start as new */ }
    this.auto = saved?.auto !== false;
    this.failed = isPlain(saved?.failed) && VERSION.test(saved.failed.version) ? { version: saved.failed.version, at: Number(saved.failed.at) || 0 } : null;
    this.lastCheck = isPlain(saved?.lastCheck) && Number.isFinite(saved.lastCheck.at) ? { at: saved.lastCheck.at, result: String(saved.lastCheck.result) } : null;
    // What the last feed that could be read offered: { version, sha256 }. Only that may be installed.
    this.offered = isPlain(saved?.offered) && VERSION.test(saved.offered.version) && SHA256.test(saved.offered.sha256) ? { version: saved.offered.version, sha256: saved.offered.sha256 } : null;
    this.state = 'idle'; this.progress = null; this.available = null; this.ready = null; this.required = null; this.error = null;
    this.staged = null; // the ready version's { version, sha256 }, as its ready.json has them
    this.feed = null; this.problem = this.off ? null : installProblem(this.appPath, o.access, this.platform);
    // The swap renames folders, which Windows does only within a drive: downloads elsewhere could never go in.
    if (!this.problem && !this.off && this.win && !sameDrive(this.dir, this.appPath)) {
      this.problem = 'location';
      this.log(`downloads (${this.dir}) are on another drive than Canopy (${this.appPath}): this copy cannot update itself`);
    }
    this.busy = null; this.abort = null; this.timers = []; this.stopped = false; this.installing = false;
    /** Resolves once the helper install() started is under way on its own; the caller waits for it before it exits. */
    this.launched = Promise.resolve();
  }

  /** Everything the window shows about updates. */
  status() {
    return {
      supported: !this.off, off: this.off, current: this.current, auto: this.auto,
      state: this.state,             // 'idle' | 'checking' | 'downloading' | 'installing'
      progress: this.progress,       // 0 to 1 while downloading, else null
      available: this.available,     // a newer version the feed named
      ready: this.ready,             // the version unpacked and waiting for a restart
      required: this.required,       // { version, message } while this version may not be used
      platform: this.win ? 'win32' : 'darwin', // which words the window uses for what to do
      error: this.error,             // why the last check or download failed, as a code
      failed: this.failed?.version ?? null, // a version that was installed and did not start
      canInstall: !this.problem,     // false: this copy cannot replace itself where it is
      lastCheck: this.lastCheck,     // { at, result: 'current' | 'available' | 'failed' }
      downloadUrl: this.downloadUrl,
      // The notes of the version on offer (required, downloaded or available), for "What's new". null: none on offer.
      notesUrl: (() => { const v = this.required?.version ?? this.ready ?? this.available; return v && this.notesUrl ? this.notesUrl(v) : null; })(),
    };
  }

  #persist() { try { this.save({ auto: this.auto, failed: this.failed, lastCheck: this.lastCheck, offered: this.offered }); } catch { /* kept in memory */ } }
  #set(patch, note) { Object.assign(this, patch); try { this.onChange(this.status(), note); } catch { /* the window is gone */ } }
  #stage(version) { return path.join(this.dir, version); }
  #remove(target) { return removeTree(target, this.dir, this.run, this.platform); }
  /** The app's name inside a zip: Canopy.app, or on Windows the folder Canopy (whatever the installed folder is called). */
  get #appName() { return this.win ? path.basename(this.exeName, '.exe') : path.basename(this.appPath ?? 'Canopy.app'); }
  #stagedApp(version) { return path.join(this.#stage(version), 'app', this.#appName); }
  /** An app that is all there: its Info.plist, or on Windows its program. */
  #whole(app) { return existsSync(this.win ? path.join(app, this.exeName) : path.join(app, 'Contents', 'Info.plist')); }
  get previousApp() { return path.join(this.dir, 'previous', this.#appName); }
  get startedFile() { return path.join(this.dir, 'started.json'); }
  get resultFile() { return path.join(this.dir, 'result.json'); }
  /** Windows: written by the helper as the first thing it does, so Canopy knows it may exit. */
  get helperMark() { return path.join(this.dir, 'helper-started'); }

  /** Looks at what an earlier run left, then checks a minute from now and every hour. */
  async start() {
    if (this.off || this.stopped || this.timers.length) return;
    await this.#tidy();
    if (this.stopped) return;
    const first = setTimeout(() => { this.check(); }, this.firstCheckMs);
    const every = setInterval(() => { this.check(); }, this.checkEveryMs);
    first.unref?.(); every.unref?.();
    this.timers = [first, every];
  }

  /**
   * Someone is back (the Mac woke, the window came to the front): check, unless a check ran in the last half hour or
   * the first one hasn't had its turn yet. So a required update reaches people about when they next look at Canopy.
   */
  nudge() {
    if (this.off || this.stopped || !this.timers.length) return;
    const at = this.lastCheck?.at;
    if (Number.isFinite(at) && this.now() - at < this.nudgeAfterMs) return;
    void this.check();
  }

  /** Stops checking and gives up a download under way (what it had is thrown away at the next start). */
  stop() {
    this.stopped = true;
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    this.timers = [];
    this.abort?.abort();
  }

  /**
   * Downloads from an earlier run: the one that is ready, newer than this version, and still what the last feed read
   * offered (version and zip) is kept. The rest is cleared away, a download the feed has since withdrawn included.
   */
  async #tidy() {
    let staged = null;
    try {
      for (const e of await fs.readdir(this.dir, { withFileTypes: true })) {
        if (!e.isDirectory() || !VERSION.test(e.name)) continue;
        const mark = this.#readyMark(e.name);
        if (mark && this.#offeredNow(mark)) staged = mark;
      }
      for (const e of await fs.readdir(this.dir, { withFileTypes: true })) {
        if (e.isDirectory() && VERSION.test(e.name) && e.name !== staged?.version) await this.#remove(this.#stage(e.name));
      }
    } catch { /* no updates folder yet */ }
    if (staged) { this.log(`${staged.version} is downloaded and ready`); this.#set({ ready: staged.version, staged, available: staged.version }); }
  }

  /** A finished download's ready.json, as { version, sha256 }: null when it is not one, or its app is not all there. */
  #readyMark(version) {
    try {
      const mark = JSON.parse(readFileSync(path.join(this.#stage(version), 'ready.json'), 'utf8'));
      const sha256 = typeof mark?.sha256 === 'string' ? mark.sha256.toLowerCase() : '';
      if (mark?.version !== version || !SHA256.test(sha256)) return null;
      if (!this.#whole(this.#stagedApp(version))) return null; // its Info.plist, or on Windows its program
      return { version, sha256 };
    } catch { return null; } // a download that never finished
  }

  /** May this staged copy go in: newer than this version, and exactly what the last feed read offers. */
  #offeredNow(mark) {
    return !!mark && !!this.offered && mark.version === this.offered.version && mark.sha256 === this.offered.sha256
      && compareVersions(mark.version, this.current) === 1;
  }

  /** The staged copy is no longer what the feed offers: it is put aside now (never installed) and its folder removed. */
  async #withdraw(why) {
    const version = this.staged?.version ?? this.ready;
    if (!version) return;
    this.log(`${version} ${why}: put aside, not installed`);
    this.#set({ ready: null, staged: null });
    await this.#remove(this.#stage(version));
  }

  /**
   * This Canopy got as far as showing its window. Says so where the helper is watching, reads what the helper left
   * about the last install, and lets the previous version go: it was only kept in case this one did not start.
   */
  async confirmStarted() {
    if (this.off) return;
    try {
      await fs.mkdir(this.dir, { recursive: true });
      await fs.writeFile(this.startedFile, JSON.stringify({ version: this.current, pid: process.pid, at: this.now() }));
    } catch (err) { this.log(`could not write started.json: ${err?.message ?? err}`); }
    let result = null;
    try { result = JSON.parse(await fs.readFile(this.resultFile, 'utf8')); } catch { /* no install since the last start */ }
    await fs.rm(this.resultFile, { force: true }).catch(() => {});
    if (isPlain(result) && VERSION.test(result.version)) {
      const reason = oneLine(result.reason, 40);
      if (result.ok === true && result.version === this.current) {
        this.log(`updated to ${this.current}`);
        if (this.failed) { this.failed = null; this.#persist(); }
        this.#set({}, { kind: 'updated', version: this.current });
      } else if (result.ok === false && ['could-not-open', 'quit-on-start', 'did-not-start'].includes(reason)) {
        // The new version was put in place and did not start: it is not tried again by itself.
        this.log(`${result.version} did not start (${reason}): back on ${this.current}`);
        this.failed = { version: result.version, at: this.now() };
        this.#persist();
        this.#set({}, { kind: 'rolled-back', version: result.version });
      } else if (result.ok === false) this.log(`the update to ${result.version} was not installed (${reason})`);
    }
    // The version before this one was kept only in case this one did not start.
    if (existsSync(path.dirname(this.previousApp))) await this.#remove(path.dirname(this.previousApp));
  }

  /** Turns "Install updates automatically" on or off. */
  setAuto(on) {
    this.auto = on === true;
    this.#persist();
    this.#set({});
    if (this.auto && this.available && this.ready !== this.available) this.check();
    return this.status();
  }

  /**
   * Reads the feed, and downloads a newer version when updates install automatically, when the update is required,
   * or when asked to (`download`). One at a time: a call while one runs gets the same answer.
   *
   * A version that was installed and did not start is never downloaded again by a check on its own, a required one
   * included: only when a person asks for it (`retry`; Check for Updates is that too), or once a newer one is out.
   * @param {{manual?: boolean, download?: boolean, retry?: boolean}} [opts]
   *   manual: Check for Updates was pressed (a retry too). download: get it even with automatic updates off.
   *   retry: a person asked for this attempt, so a version that failed before is tried again.
   */
  check(opts = {}) {
    if (this.off || this.stopped || this.installing) return Promise.resolve(this.status());
    this.busy ??= this.#check(opts)
      .catch((err) => { this.log(`check failed: ${err?.message ?? err}`); this.#set({ state: 'idle', progress: null, error: codeOf(err) }); })
      .finally(() => { this.busy = null; this.abort = null; })
      .then(() => this.status());
    return this.busy;
  }

  /**
   * "Update required" wants its update: downloads it unless it is ready, failed to download (until a retry), or is
   * the version that did not start here. `retry`: a person pressed the button, so this is a fresh attempt whatever
   * failed before; the screen opening by itself is not one, and then a version that did not start stays held back.
   */
  async fetchRequired({ retry = false } = {}) {
    if (this.off || this.stopped || this.installing) return this.status();
    const settled = () => !this.required || !!this.ready || !!this.error || (!retry && this.failed?.version === this.required.version);
    if (retry || !settled()) await this.check({ download: true, retry });
    // A check already under way may not have been one that downloads: ask once more when it left nothing ready.
    if (!settled()) await this.check({ download: true, retry });
    return this.status();
  }

  async #check({ manual = false, download = false, retry = false }) {
    this.abort = new AbortController();
    this.#set({ state: 'checking', error: null });
    let feed;
    try { feed = await this.#readFeed(this.abort.signal); } catch (err) {
      // Offline, or no feed to read: nothing changes, and nothing is required because of it.
      this.lastCheck = { at: this.now(), result: 'failed' };
      this.#persist();
      this.log(`the feed could not be read (${codeOf(err)})`);
      this.#set({ state: 'idle', error: codeOf(err) });
      return;
    }
    this.feed = feed;
    const { newer, required } = judge(this.current, feed);
    this.lastCheck = { at: this.now(), result: newer ? 'available' : 'current' };
    this.offered = { version: feed.version, sha256: feed.zipSha256 };
    this.#persist();
    // What is staged must be what this feed offers. Withdrawn (the feed went back), replaced (same version, another
    // zip) or passed by (a newer one is out): it never goes in, and what the feed offers now is downloaded instead.
    if (this.ready && !this.#offeredNow(this.staged)) await this.#withdraw(newer ? `is not what the feed offers now (${feed.version})` : 'was withdrawn');
    this.#set({ available: newer ? feed.version : null, required: required ? { version: feed.version, message: feed.minMessage || REQUIRED_MESSAGE } : null });
    if (!newer || this.ready === feed.version) { this.#set({ state: 'idle' }); return; }
    const failedBefore = this.failed?.version === feed.version;
    const wanted = (download || this.auto || required) && (!failedBefore || manual || retry);
    if (!wanted || this.problem) { this.#set({ state: 'idle' }); return; }
    try {
      await this.#download(feed, this.abort.signal);
      this.log(`${feed.version} is downloaded and ready`);
      this.#set({ state: 'idle', progress: null, ready: feed.version, staged: { version: feed.version, sha256: feed.zipSha256 } });
    } catch (err) {
      await this.#remove(this.#stage(feed.version));
      throw err;
    }
  }

  // The build to fetch (machineArch), the machine asked once a run. Asking can fail, and then this Canopy's own kind.
  async #updateArch() {
    if (this.updateArch) return this.updateArch;
    let machine = null;
    if (this.machine) { try { machine = await this.machine(); } catch { /* as it runs */ } }
    this.updateArch = machineArch(this.arch, machine);
    if (this.updateArch !== this.arch) this.log(`this ${this.arch} Canopy runs on an ${machine} PC: it updates to the ${this.updateArch} build`);
    return this.updateArch;
  }

  async #readFeed(signal) {
    const timer = setTimeout(() => this.abort?.abort(), FEED_TIMEOUT_MS);
    try {
      const res = await this.fetch(this.feedUrl, { signal, cache: 'no-store', redirect: 'follow' });
      if (!res.ok) throw coded(res.status === 404 ? 'NO_FEED' : 'FEED_HTTP');
      const text = await res.text();
      if (text.length > MAX_FEED_BYTES) throw coded('BAD_FEED');
      const arch = await this.#updateArch();
      let feed = parseFeed(text, { feedUrl: this.feedUrl, sameFolder: this.sameFolder, platform: this.platform, arch });
      // A release with no Arm build: the x64 one, which this PC runs already.
      if (feed && !feed.zipUrl && arch !== this.arch) feed = parseFeed(text, { feedUrl: this.feedUrl, sameFolder: this.sameFolder, platform: this.platform, arch: this.arch });
      if (!feed) throw coded('BAD_FEED');
      return feed;
    } catch (err) {
      throw typeof err?.code === 'string' && /^[A-Z_]+$/.test(err.code) ? err : coded('OFFLINE', String(err?.message ?? err));
    } finally { clearTimeout(timer); }
  }

  /** Downloads the zip, checks it, unpacks it and checks the app inside. Throws with a code when any of it is not right. */
  async #download(feed, signal) {
    const stage = this.#stage(feed.version);
    if (existsSync(stage)) await this.#remove(stage);
    await fs.mkdir(path.join(stage, 'app'), { recursive: true });
    const zip = path.join(stage, 'update.zip');
    this.#set({ state: 'downloading', progress: 0 });

    const { got, digest } = await this.#receive(feed, signal, zip);
    if (feed.zipSize && got !== feed.zipSize) throw coded('WRONG_SIZE');
    if (digest !== feed.zipSha256) throw coded('WRONG_CHECKSUM');
    this.#set({ progress: 0.99 });

    // Windows 10 and 11 come with tar, which reads zips: nothing to ship for it. It reads the paths it is given in the
    // PC's ANSI code page, which cannot spell every user folder (a name in another script than the PC's language), so
    // it is given none: it runs in the download's folder, with names relative to it (the zip's own are plain ASCII).
    const unzip = this.win
      ? await this.run(winTool.tar(), ['-xf', path.basename(zip), '-C', 'app'], { timeoutMs: 10 * MINUTE, cwd: stage })
      : await this.run('/usr/bin/ditto', ['-x', '-k', zip, path.join(stage, 'app')], { timeoutMs: 10 * MINUTE });
    if (!unzip.ok) throw coded('UNPACK');
    await fs.rm(zip, { force: true });
    const app = this.#stagedApp(feed.version);
    if (this.win) {
      if (!this.#whole(app)) throw coded('NOT_CANOPY');
      await this.#verifyWindows(app, feed);
    } else {
      // Nothing Canopy downloads itself is quarantined, but a proxy or a tool in between may have marked it.
      await this.run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', app]);
      await this.#verify(app, feed);
    }
    await fs.writeFile(path.join(stage, 'ready.json'), JSON.stringify({ version: feed.version, sha256: feed.zipSha256, at: this.now() }));
  }

  /**
   * Fetches the zip into `zip`, hashing it on the way: { got, digest }. Given up when nothing arrives for stallMs
   * (waiting for the headers counts) and when it is not done by deadlineMs however slowly it moves, so a server that
   * holds the line open never holds the download (or the "Update required" screen waiting on it) for ever. Either
   * way it ends as OFFLINE (what telemetry and the window already know), and Try Again starts over.
   */
  async #receive(feed, signal, zip) {
    let stall = null, stalled = false;
    const giveUp = () => { stalled = true; this.abort?.abort(); };
    const arm = () => { clearTimeout(stall); stall = setTimeout(giveUp, this.stallMs); };
    const deadline = setTimeout(giveUp, this.deadlineMs);
    const failure = (err) => (typeof err?.code === 'string' && /^[A-Z_]+$/.test(err.code) && err.code !== 'ABORT_ERR' ? err
      : coded(signal.aborted && !stalled ? 'STOPPED' : 'OFFLINE', String(err?.message ?? err)));
    try {
      let res;
      arm();
      try { res = await this.fetch(feed.zipUrl, { signal, cache: 'no-store', redirect: 'follow' }); } catch (err) { throw failure(err); }
      if (!res.ok || !res.body) throw coded('DOWNLOAD_HTTP');
      const announced = Number(res.headers?.get?.('content-length')) || 0;
      const limit = Math.min(this.maxZipBytes, feed.zipSize ?? this.maxZipBytes);
      if (announced > limit) throw coded('TOO_BIG');
      const total = feed.zipSize ?? (announced || null);

      const hash = createHash('sha256');
      const file = createWriteStream(zip);
      const reader = res.body.getReader();
      let got = 0, said = 0;
      try {
        for (;;) {
          arm();
          const { done, value } = await reader.read();
          if (done) break;
          got += value.byteLength;
          if (got > limit) throw coded('TOO_BIG');
          hash.update(value);
          if (!file.write(value)) await once(file, 'drain');
          if (total && this.now() - said > 250) { said = this.now(); this.#set({ progress: Math.min(0.99, got / total) }); }
        }
      } catch (err) {
        try { await reader.cancel(); } catch { /* already closed */ }
        throw failure(err);
      } finally {
        await new Promise((resolve) => file.end(resolve));
      }
      return { got, digest: hash.digest('hex') };
    } finally { clearTimeout(stall); clearTimeout(deadline); }
  }

  async #verify(app, feed) {
    const plist = path.join(app, 'Contents', 'Info.plist');
    const read = async (key) => { const r = await this.run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist]); return r.ok ? r.stdout.trim() : null; };
    if (await read('CFBundleIdentifier') !== this.bundleId) throw coded('NOT_CANOPY');
    if (await read('CFBundleShortVersionString') !== feed.version) throw coded('WRONG_VERSION');
    const seal = await this.run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { timeoutMs: 10 * MINUTE });
    if (!seal.ok) throw coded('BROKEN');
    // A Canopy signed by a developer team only ever replaces itself with one signed by the same team.
    const mine = await this.#team(this.appPath);
    if (mine && await this.#team(app) !== mine) throw coded('OTHER_SIGNER');
  }

  /**
   * Windows: Canopy.exe must say it is Canopy (its version information, written by the build) and the version the
   * feed named, and its signature must not be broken. Unsigned is allowed only while the running Canopy is unsigned
   * too: a Canopy signed by a publisher only ever replaces itself with one signed by the same publisher (the
   * certificate's subject: Azure Trusted Signing renews the certificate itself every few days, the name stays).
   */
  //
  // Canopy.exe alone is not all of Canopy, and every other file in the folder is vouched for in one of three ways:
  //   - resources\app.asar, Canopy's code, by Canopy.exe: the build turns on Electron's embedded ASAR integrity check,
  //     so a changed app.asar does not start (and the helper then puts the old Canopy back)
  //   - every other program, library and native module, by its own signature: none may be broken, and when the running
  //     Canopy is signed, each must be signed by Canopy's publisher or by one the installed copy already trusts in the
  //     same way (Microsoft, for the few files of theirs Electron ships signed)
  //   - everything else (Electron's data files, and app.asar.unpacked: Canopy's plugins and node-pty, which other
  //     programs open and so are real files beside app.asar), by the SHA-256 the build listed in build.json, which is
  //     inside app.asar and so as good as it. A file that is changed, missing or not listed is refused.
  // Unsigned (a build with no signing set up), only the first and last hold, and they rest on the zip's SHA-256.
  async #verifyWindows(app, feed) {
    const info = await this.#exeInfo(app);
    if (!info || info.product !== path.basename(this.exeName, '.exe') || String(info.original ?? '').toLowerCase() !== this.exeName.toLowerCase()) throw coded('NOT_CANOPY');
    if (![feed.version, `${feed.version}.0`].includes(String(info.version ?? '').trim())) throw coded('WRONG_VERSION');
    if (info.status !== 'Valid' && info.status !== 'NotSigned') throw coded('BROKEN');
    const files = await this.#signatures(app);
    if (!files) throw coded('BROKEN');
    if (files.some((f) => f.status !== 'Valid' && f.status !== 'NotSigned')) throw coded('BROKEN');
    let listed = null;
    try { listed = JSON.parse(await fs.readFile(path.join(app, 'resources', 'app.asar', BUILD_INFO), 'utf8'))?.files; } catch { /* said below */ }
    const changes = await unlistedChanges(app, listed);
    if (changes.length) { this.log(`the new Canopy is not as it was built: ${changes.slice(0, 5).join('; ')}${changes.length > 5 ? ` and ${changes.length - 5} more` : ''}`); throw coded('BROKEN'); }
    const mine = await this.#exeInfo(this.appPath);
    // Built signed: a signature that cannot be read now (PowerShell failing, the file held) is not taken as none.
    if (this.signedBuild && !(mine?.status === 'Valid' && mine.signer)) {
      this.log(`this Canopy was built signed, and its own signature reads ${mine ? mine.status : 'as nothing'}: the publisher cannot be compared`);
      throw coded('OTHER_SIGNER');
    }
    if (mine?.status === 'Valid' && mine.signer) {
      if (info.status !== 'Valid' || info.signer !== mine.signer) throw coded('OTHER_SIGNER');
      const trusted = new Set([mine.signer]);
      for (const f of await this.#signatures(this.appPath) ?? []) if (f.status === 'Valid' && f.signer) trusted.add(f.signer);
      if (files.some((f) => f.status !== 'Valid' || !trusted.has(f.signer))) throw coded('OTHER_SIGNER');
    }
  }

  /**
   * The signature of every program, library and native module in a folder (what the build signs: signableFiles in
   * scripts/lib/win-sign.mjs): [{ file, status, signer }], file relative to the folder. Null when it cannot say.
   */
  async #signatures(dir) {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      '$root = (Get-Item -LiteralPath $env:CANOPY_DIR).FullName.TrimEnd([char]92) + [char]92',
      '$list = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force | Where-Object { $_.Extension -in ".exe", ".dll", ".node" } | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_.FullName; [pscustomobject]@{ file = $_.FullName.Substring($root.Length); status = [string]$s.Status; signer = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { $null } } })',
      'ConvertTo-Json -Compress -InputObject $list',
    ].join('; ');
    const r = await this.run(winTool.powershell(), [...PS_ARGS, script], { timeoutMs: 5 * MINUTE, env: winPsEnv(process.env, { CANOPY_DIR: dir }) });
    const line = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('[')).at(-1);
    try { const j = JSON.parse(line ?? ''); if (r.ok && Array.isArray(j)) return j.filter(isPlain); } catch { /* said below */ }
    this.log(`the signatures in ${dir} could not be read: ${oneLine(`${r.stderr} ${r.stdout}`, 300) || 'no answer'}`);
    return null;
  }

  /** What Windows says about the Canopy.exe in a folder: its version information and its signature. Null when it cannot say. */
  async #exeInfo(app) {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'", // else "Preparing modules for first use" comes out with the answer
      '$f = $env:CANOPY_EXE',
      '$v = (Get-Item -LiteralPath $f).VersionInfo',
      '$s = Get-AuthenticodeSignature -LiteralPath $f',
      '$signer = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { $null }',
      '[pscustomobject]@{ product = $v.ProductName; original = $v.OriginalFilename; version = $v.ProductVersion; status = [string]$s.Status; signer = $signer } | ConvertTo-Json -Compress',
    ].join('; ');
    const r = await this.run(winTool.powershell(), [...PS_ARGS, script], { timeoutMs: 2 * MINUTE, env: winPsEnv(process.env, { CANOPY_EXE: path.join(app, this.exeName) }) });
    // The answer is the one line of JSON; anything PowerShell says around it (progress, as CLIXML) is passed over.
    const line = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).at(-1);
    try { const j = JSON.parse(line ?? ''); if (r.ok && isPlain(j)) return j; } catch { /* said below */ }
    this.log(`${this.exeName} in ${app} could not be read: ${oneLine(`${r.stderr} ${r.stdout}`, 300) || 'no answer'}`);
    return null;
  }

  /** The developer team that signed an app, or null (not signed, or signed without one). */
  async #team(app) {
    const r = await this.run('/usr/bin/codesign', ['-dv', '--verbose=2', app]);
    const m = /^TeamIdentifier=(\S+)$/m.exec(`${r.stdout}\n${r.stderr}`);
    return m && m[1] !== 'not' ? m[1] : null;
  }

  /**
   * True when quitting now should install what is ready: updates install automatically, and something is ready that
   * the last feed read still offers.
   */
  get installsOnQuit() { return !this.off && this.auto && !!this.ready && this.#offeredNow(this.staged) && !this.problem && !this.installing; }

  /**
   * Starts the helper that replaces the app once this process has exited. The caller then quits. False when there is
   * nothing to install, or it cannot be installed here.
   * @param {{relaunch: boolean, pid?: number, env?: object}} o  relaunch: open the new Canopy afterwards
   */
  install({ relaunch, pid = process.pid, env } = {}) {
    if (this.off || !this.ready || this.problem || this.installing || !SWAP_HELPER) return false;
    // Checked again right before the swap: the copy on disk is the one that was verified (its ready.json), and it is
    // still exactly what the last feed read offers. Anything else is put aside, never handed to the helper.
    const mark = this.#readyMark(this.ready);
    if (!mark || mark.sha256 !== this.staged?.sha256 || !this.#offeredNow(mark)) {
      void this.#withdraw(mark ? 'is no longer what the feed offers' : 'is not all there');
      return false;
    }
    const staged = this.#stagedApp(this.ready);
    const args = [String(pid), this.appPath, staged, this.previousApp, this.startedFile, this.resultFile, this.ready, relaunch ? '1' : '0'];
    // Windows: the program to open, the Installed apps entry to keep at the right version, and the version to put back.
    if (this.win) args.push(this.exeName, this.uninstallKey ?? '', this.current);
    let onLaunched;
    const launched = new Promise((resolve) => { onLaunched = resolve; });
    const done = (how) => { if (how === 'timeout') this.log(`the update helper gave no sign of starting within ${LAUNCH_WAIT_MS / 1000}s: quitting all the same`); onLaunched(how); };
    if (!this.startHelper(args, { logFile: path.join(this.dir, 'swap.log'), env, onLaunched: done, ...(this.win && { platform: this.platform, markFile: this.helperMark }) })) return false;
    this.launched = launched;
    this.log(`installing ${this.ready} (${relaunch ? 'restart' : 'on quit'})`);
    this.installing = true;
    this.abort?.abort();
    this.#set({ state: 'installing' });
    return true;
  }
}
