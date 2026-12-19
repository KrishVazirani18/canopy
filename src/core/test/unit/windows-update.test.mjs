// Canopy on Windows: its update feed entry, its updater (src/core/app-update.mjs with platform 'win32'), the
// PowerShell helper that swaps the app, and what the build, installer and release scripts make for it. Everything
// runs on any computer with Windows' programs faked, except the last tests, which run the real helper and only run
// on Windows (the Windows workflow).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  AppUpdater, BUILD_INFO, HELPER_BOOT, LAUNCH_WAIT_MS, REPAIR, SWAP_HELPER_WIN, encodedHelper, folderHashes, helperLauncher, helperSource, installProblem, judge, parseFeed,
  machineArch, removeTree, repairCommand, run as runCommand, sameDrive, startHelper, unlistedChanges, updatesFolder, vouchedElsewhere, winJob, windowsMachine, winPsEnv, winSwap, winTool, writeProbe,
} from '../../app-update.mjs';
import { compareVersions } from '../../upkeep.mjs';
import * as info from '../../../app-info.mjs';
import { makeFeed, windowsEntry, withWindows } from '../../../../scripts/release.mjs';
import { fuseOptions, windowsMetadata } from '../../../../scripts/build-app.mjs';
import { innoScript } from '../../../../scripts/make-installer.mjs';
import { collectBuilds, feedFor, mergedFeed, peMachine, withoutSecrets } from '../../../../scripts/release-windows.mjs';
import { innoSignCommand, windowsSigning } from '../../../../scripts/lib/win-sign.mjs';
import { ICO_SIZES, encodeIco, readIco } from '../../../../scripts/lib/ico.mjs';
import { onlyOn } from '../helpers.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-windows-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const onWindows = process.platform === 'win32';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const ZIP = Buffer.from('the Windows zip of the installed folder');

/** A feed as the Mac release publishes it, then with this release's Windows app added. */
const macFeed = (o = {}) => makeFeed({ version: '0.1.6', notes: 'Fixed\n- A thing', zip: { sha256: 'a'.repeat(64), size: 230 }, zips: { arm64: { sha256: 'b'.repeat(64), size: 115 }, x64: { sha256: 'c'.repeat(64), size: 120 } }, previous: null, ...o });
const fullFeed = () => withWindows(macFeed(), { version: '0.1.6', builds: { x64: { sha256: sha(ZIP), size: ZIP.length }, arm64: { sha256: 'e'.repeat(64), size: 140 } } });

// ---- the feed ----

/**
 * parseFeed as Canopy 0.1.5 and older have it, copied word for word: what every Mac already in the field runs. A feed
 * with Windows in it must read exactly as before on those Macs.
 */
const SHA256 = /^[0-9a-f]{64}$/, VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
function fieldParseFeed(text, { feedUrl, sameFolder = false, arch = process.arch } = {}) {
  let j;
  try { j = JSON.parse(String(text)); } catch { return null; }
  if (!isPlain(j) || typeof j.version !== 'string' || !VERSION.test(j.version) || typeof j.zipUrl !== 'string') return null;
  const own = isPlain(j.zips) && isPlain(j.zips[arch]) ? j.zips[arch] : null;
  const ownOk = own && typeof own.url === 'string' && typeof own.sha256 === 'string' && SHA256.test(own.sha256.toLowerCase());
  const zipSrc = ownOk ? own.url : j.zipUrl;
  const zipSha256 = (ownOk ? own.sha256 : typeof j.zipSha256 === 'string' ? j.zipSha256 : '').toLowerCase();
  const rawSize = ownOk ? own.size : j.zipSize;
  if (!SHA256.test(zipSha256)) return null;
  let zip;
  try {
    zip = new URL(zipSrc, feedUrl);
    if (sameFolder) zip = new URL(path.posix.basename(zip.pathname), feedUrl);
    else if (zip.protocol !== 'https:') return null;
  } catch { return null; }
  let minVersion = typeof j.minVersion === 'string' && VERSION.test(j.minVersion) ? j.minVersion : null;
  if (minVersion && compareVersions(minVersion, j.version) === 1) minVersion = j.version;
  return {
    version: j.version, notes: typeof j.notes === 'string' ? j.notes.slice(0, 4000) : '', zipUrl: zip.href, zipSha256,
    zipSize: Number.isSafeInteger(rawSize) && rawSize > 0 ? rawSize : null,
    minVersion, minMessage: minVersion ? oneLine(j.minMessage, 300) : '',
  };
}

test('a Mac already in the field reads a feed with Windows in it exactly as it read the feed before', () => {
  for (const arch of ['arm64', 'x64', 'ia32']) {
    const before = fieldParseFeed(JSON.stringify(macFeed()), { arch });
    const after = fieldParseFeed(JSON.stringify(fullFeed()), { arch });
    assert.deepEqual(after, before, arch);
    assert.match(after.zipUrl, /-mac(-arm64|-x64)?\.zip$/, 'never a Windows zip');
    assert.deepEqual(parseFeed(JSON.stringify(fullFeed()), { arch, platform: 'darwin' }), before, 'and today\'s Mac reads it the same');
  }
});

test('Windows reads its own entry, for its own kind of PC, and never a Mac zip', () => {
  const text = JSON.stringify(fullFeed());
  const x64 = parseFeed(text, { platform: 'win32', arch: 'x64' });
  assert.equal(x64.version, '0.1.6');
  assert.equal(x64.zipUrl, 'https://github.com/KrishVazirani18/canopy/releases/download/v0.1.6/Canopy-0.1.6-win-x64.zip');
  assert.equal(x64.zipSha256, sha(ZIP));
  assert.equal(x64.zipSize, ZIP.length);
  assert.equal(x64.notes, 'Fixed\n- A thing');
  assert.equal(parseFeed(text, { platform: 'win32', arch: 'arm64' }).zipUrl, info.winZipUrl('0.1.6', undefined, 'arm64'));
  assert.equal(parseFeed(text, { platform: 'win32', arch: 'ia32' }).zipUrl, null, 'no app for this PC: nothing to download');
});

test('a release whose Windows app is not added yet offers Windows nothing, and requires nothing of it', () => {
  const required = macFeed({ required: 'This update fixes sign-in.' });
  const read = parseFeed(JSON.stringify(required), { platform: 'win32', arch: 'x64' });
  assert.equal(read.zipUrl, null);
  assert.deepEqual(judge('0.1.5', read), { newer: false, required: false }, 'a Mac-only release cannot lock Windows out');
  // Then the Windows app is added to that release: now it is offered, and required.
  const added = withWindows(required, { version: '0.1.6', builds: { x64: { sha256: sha(ZIP), size: 9 } } });
  assert.deepEqual(judge('0.1.5', parseFeed(JSON.stringify(added), { platform: 'win32', arch: 'x64' })), { newer: true, required: true });
});

test('the next Mac release keeps the Windows entry until its own Windows app is added', () => {
  const published = fullFeed();
  const next = makeFeed({ version: '0.1.7', notes: 'New', zip: { sha256: 'f'.repeat(64), size: 1 }, previous: null, windows: windowsEntry(published) });
  const read = parseFeed(JSON.stringify(next), { platform: 'win32', arch: 'x64' });
  assert.equal(read.version, '0.1.6', 'Windows stays on the version it can download');
  assert.equal(read.notes, '', 'the notes are the Mac release\'s, not this version\'s');
  assert.deepEqual(judge('0.1.6', read), { newer: false, required: false });
  assert.deepEqual(judge('0.1.5', read), { newer: true, required: false });
  assert.throws(() => withWindows(macFeed(), { version: '0.1.7', builds: { x64: { sha256: sha(ZIP), size: 1 } } }), /no release yet/, 'never ahead of the release');
});

test('a required Mac release asks nothing of Windows until its own Windows app is added, and never in its words for an older one', () => {
  const win = (feed) => parseFeed(JSON.stringify(feed), { platform: 'win32', arch: 'x64' });
  // 0.1.6 went out on both, not required. Then 0.1.7 is required on the Mac, and carries Windows 0.1.6 over.
  const published = fullFeed();
  const next = makeFeed({ version: '0.1.7', notes: 'Fixed', zip: { sha256: 'f'.repeat(64), size: 1 }, required: 'This update fixes sign-in.', previous: published, windows: windowsEntry(published) });
  const read = win(next);
  assert.equal(read.version, '0.1.6');
  assert.equal(read.minVersion, null, 'not the Mac release\'s floor, capped at the Windows version');
  assert.equal(read.minMessage, '');
  assert.deepEqual(judge('0.1.5', read), { newer: true, required: false });
  // Windows 0.1.7 is added: now that release's floor and words are Windows' too.
  const added = withWindows(next, { version: '0.1.7', builds: { x64: { sha256: sha(ZIP), size: 9 } } });
  assert.deepEqual([win(added).minVersion, win(added).minMessage], ['0.1.7', 'This update fixes sign-in.']);
  assert.deepEqual(judge('0.1.6', win(added)), { newer: true, required: true });
  // The next Mac release, not required, carries Windows 0.1.7 over with its own floor and words, unchanged.
  const after = makeFeed({ version: '0.1.8', notes: 'New', zip: { sha256: 'f'.repeat(64), size: 1 }, previous: added, windows: windowsEntry(added) });
  assert.deepEqual([win(after).version, win(after).minVersion, win(after).minMessage], ['0.1.7', '0.1.7', 'This update fixes sign-in.']);
  // A Windows app added late, older than the feed, keeps the floor its entry had, not the newer release's.
  const late = withWindows(next, { version: '0.1.6', builds: { x64: { sha256: sha(ZIP), size: 9 } } });
  assert.equal(win(late).minVersion, null);
  // The Mac reads every one of these exactly as before.
  assert.equal(parseFeed(JSON.stringify(next), { platform: 'darwin' }).minVersion, '0.1.7');
  assert.equal(parseFeed(JSON.stringify(after), { platform: 'darwin' }).minVersion, '0.1.7');
});

test('a Windows entry that is not whole is refused, and an http address is never downloaded from', () => {
  assert.equal(windowsEntry({ windows: { version: '0.1.6', x64: { url: 'http://x/y.zip', sha256: 'a'.repeat(64), size: 1 } } }), null);
  assert.equal(windowsEntry({ windows: { version: 'new', x64: { url: 'https://x/y.zip', sha256: 'a'.repeat(64), size: 1 } } }), null);
  assert.equal(windowsEntry({}), null);
  const feed = { ...fullFeed(), windows: { version: '0.1.6', x64: { url: 'http://example.com/x.zip', sha256: 'a'.repeat(64), size: 1 } } };
  assert.equal(parseFeed(JSON.stringify(feed), { platform: 'win32', arch: 'x64' }), null);
  const half = { ...fullFeed(), windows: { version: '0.1.6', x64: { url: 'https://example.com/x.zip', sha256: 'nope' } } };
  assert.equal(parseFeed(JSON.stringify(half), { platform: 'win32', arch: 'x64' }).zipUrl, null, 'passed over, never half used');
  const local = parseFeed(JSON.stringify(fullFeed()), { platform: 'win32', arch: 'x64', feedUrl: 'http://127.0.0.1:8765/latest.json', sameFolder: true });
  assert.equal(local.zipUrl, 'http://127.0.0.1:8765/Canopy-0.1.6-win-x64.zip', 'a feed under test: from its own folder');
});

test('the Windows names: one installer link per kind of PC, and the zips beside the Mac ones', () => {
  assert.equal(info.setupName(), 'Canopy-Setup.exe');
  assert.equal(info.setupName('arm64'), 'Canopy-Setup-arm64.exe');
  assert.equal(info.windowsDownloadUrl('x64'), 'https://github.com/KrishVazirani18/canopy/releases/latest/download/Canopy-Setup.exe');
  assert.equal(info.winZipName('0.1.6', 'arm64'), 'Canopy-0.1.6-win-arm64.zip');
  assert.equal(info.EXE_NAME, 'Canopy.exe');
  assert.equal(info.UNINSTALL_KEY, 'io.github.krishvazirani18.canopy_is1');
  assert.notEqual(info.winZipName('0.1.6', 'x64'), info.zipName('0.1.6', 'x64'));
});

// ---- where it lives ----

test('on Windows downloads are kept out of the roaming profile, beside the app; a copy with its own data folder keeps them there', () => {
  assert.equal(updatesFolder({ userData: 'C:\\Users\\k\\AppData\\Roaming\\Canopy', platform: 'win32', localAppData: 'C:\\Users\\k\\AppData\\Local' }), 'C:\\Users\\k\\AppData\\Local\\Canopy\\updates');
  assert.equal(updatesFolder({ userData: '/tmp/x', platform: 'win32', localAppData: 'C:\\Users\\k\\AppData\\Local', ownDataFolder: true }), path.join('/tmp/x', 'updates'));
  assert.equal(updatesFolder({ userData: '/Users/k/Library/Application Support/Canopy', platform: 'darwin', localAppData: 'C:\\x' }), path.join('/Users/k/Library/Application Support/Canopy', 'updates'), 'the Mac is as it was');
  assert.equal(updatesFolder({ userData: '/tmp/y', platform: 'win32', localAppData: '' }), path.join('/tmp/y', 'updates'));
});

test('on Windows downloads are always on the same drive as the app: the helper\'s renames cannot cross drives', () => {
  assert.equal(sameDrive('C:\\a', 'c:\\b\\c'), true, 'a drive letter in either case');
  assert.equal(sameDrive('C:\\a', 'D:\\a'), false);
  assert.equal(sameDrive('\\\\server\\share\\a', '\\\\server\\share\\b'), true);
  assert.equal(sameDrive('\\\\server\\share\\a', 'C:\\a'), false);
  const installed = 'C:\\Users\\k\\AppData\\Local\\Programs\\Canopy';
  // As installed: nothing changes.
  assert.equal(updatesFolder({ userData: 'C:\\Users\\k\\AppData\\Roaming\\Canopy', platform: 'win32', localAppData: 'C:\\Users\\k\\AppData\\Local', appPath: installed }), 'C:\\Users\\k\\AppData\\Local\\Canopy\\updates');
  // A data folder of its own on D: (a rehearsal on GitHub's machines), %LOCALAPPDATA% moved to D:, a copy installed on E:.
  assert.equal(updatesFolder({ userData: 'D:\\a\\_temp\\data', platform: 'win32', localAppData: 'C:\\Users\\k\\AppData\\Local', ownDataFolder: true, appPath: installed }), `${installed}.updates`);
  assert.equal(updatesFolder({ userData: 'C:\\x', platform: 'win32', localAppData: 'D:\\Local', appPath: installed }), `${installed}.updates`);
  assert.equal(updatesFolder({ userData: 'C:\\x', platform: 'win32', localAppData: 'C:\\Users\\k\\AppData\\Local', appPath: 'E:\\Apps\\Canopy' }), 'E:\\Apps\\Canopy.updates');
  assert.equal(updatesFolder({ userData: 'D:\\data', platform: 'win32', ownDataFolder: true, appPath: 'D:\\Apps\\Canopy' }), path.join('D:\\data', 'updates'), 'same drive: its own data folder');
  assert.equal(updatesFolder({ userData: '/Users/k/Canopy', platform: 'darwin', appPath: '/Volumes/X/Canopy.app' }), path.join('/Users/k/Canopy', 'updates'), 'the Mac is as it was');
  // And an updater handed a folder on another drive anyway says it cannot update, before anything is downloaded.
  const logged = [];
  const u = new AppUpdater({ platform: 'win32', current: '0.1.5', dir: 'D:\\data\\updates', appPath: installed, access: () => {}, log: (m) => logged.push(m) });
  assert.equal(u.status().canInstall, false);
  assert.match(logged.join('\n'), /another drive/);
  assert.equal(new AppUpdater({ platform: 'win32', current: '0.1.5', dir: 'c:\\Users\\k\\AppData\\Local\\Canopy\\updates', appPath: installed, access: () => {} }).status().canInstall, true);
});

test('on Windows Canopy replaces itself from any folder it may change, and not from one it may not', () => {
  const ok = () => {};
  const no = () => { throw new Error('EPERM'); };
  const dir = path.resolve(tmp, 'Programs', 'Canopy');
  assert.equal(installProblem(dir, ok, 'win32'), null);
  assert.equal(installProblem(dir, no, 'win32'), 'location');
  assert.equal(installProblem('Canopy', ok, 'win32'), 'location', 'never a relative path');
  assert.equal(installProblem(undefined, ok, 'win32'), 'location');
  assert.equal(installProblem(dir, ok, 'darwin'), 'location', 'the Mac still wants a .app');
  // Without a check given, Windows really makes a file in the folder and its parent (fs.access reads no permissions there).
  const probed = [];
  assert.equal(installProblem('C:\\Program Files\\Canopy', (d) => { probed.push(d); throw new Error('EPERM'); }, 'win32'), 'location');
  const real = fs.mkdtempSync(path.join(tmp, 'probe-'));
  fs.mkdirSync(path.join(real, 'Canopy'));
  assert.equal(installProblem(path.join(real, 'Canopy'), null, 'win32'), null);
  assert.deepEqual(fs.readdirSync(path.join(real, 'Canopy')), [], 'and leaves nothing behind');
  assert.throws(() => writeProbe(path.join(real, 'missing')));
});

test('on Windows a folder this user may not write to, by its permissions alone, cannot be updated in place', { skip: onlyOn('win32') }, (t) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'acl-'));
  const app = path.join(dir, 'Canopy');
  fs.mkdirSync(app);
  const who = '*S-1-1-0'; // Everyone: whichever account and shell the tests run under
  const deny = spawnSync('icacls', [app, '/deny', `${who}:(W,AD)`], { encoding: 'utf8' });
  assert.equal(deny.status, 0, `${deny.stdout}${deny.stderr}`);
  t.after(() => spawnSync('icacls', [app, '/remove:d', who]));
  assert.doesNotThrow(() => fs.accessSync(app, fs.constants.W_OK), 'fs.access says yes all the same');
  // Whether this process really may write there: in the full test run (npm test under Git Bash) the deny did not
  // stop this process, for reasons not yet pinned down. installProblem must agree with what really happens, whichever it is.
  let writable = true;
  try { fs.writeFileSync(path.join(app, 'try'), ''); fs.rmSync(path.join(app, 'try')); } catch { writable = false; }
  if (writable) t.diagnostic('this process may write past the deny: only agreement is checked');
  assert.equal(installProblem(app, null, 'win32'), writable ? null : 'location');
});

test('on Windows a folder is removed by Canopy running as plain Node, and only inside the updates folder', async () => {
  const within = fs.mkdtempSync(path.join(tmp, 'rm-'));
  const target = path.join(within, '0.1.6', 'app', 'Canopy', 'resources');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'app.asar'), 'Electron reads a file of this name as a folder');
  const ran = [];
  const spy = async (cmd, args, opts) => { ran.push({ cmd, args, env: opts.env?.ELECTRON_RUN_AS_NODE }); fs.rmSync(args[2], { recursive: true, force: true }); return { ok: true }; };
  assert.equal(await removeTree(path.join(within, '0.1.6'), within, spy, 'win32'), true);
  assert.equal(ran[0].cmd, process.execPath);
  assert.equal(ran[0].args[0], '-e');
  assert.equal(ran[0].env, '1', 'as Node, not a second Canopy');
  assert.equal(await removeTree(within, within, spy, 'win32'), false);
  assert.equal(await removeTree(path.join(within, '..'), within, spy, 'win32'), false);
  // And for real: the same script, run by this Node.
  fs.mkdirSync(path.join(within, '0.1.7', 'app'), { recursive: true });
  assert.equal(await removeTree(path.join(within, '0.1.7'), within, undefined, 'win32'), true);
});

// ---- downloading, checking and installing ----

/**
 * What a built Canopy folder holds, as the zip has it: Canopy.exe (covered by its signature), app.asar (here a folder of
 * that name, which plain Node reads as Electron reads the real one) with build.json, and files only build.json covers.
 * `tamper(dir)` changes the folder after build.json was written.
 */
async function builtFolder(dir, { exe = 'the new one', manifest = true, tamper } = {}) {
  const asar = path.join(dir, 'resources', 'app.asar');
  fs.mkdirSync(asar, { recursive: true });
  fs.mkdirSync(path.join(dir, 'resources', 'app.asar.unpacked', 'resources', 'kit'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'build', 'Release'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Canopy.exe'), exe);
  fs.writeFileSync(path.join(dir, 'ffmpeg.dll'), 'a library');
  fs.writeFileSync(path.join(dir, 'v8_context_snapshot.bin'), 'Electron\'s data');
  fs.writeFileSync(path.join(asar, 'main.js'), 'Canopy\'s code');
  fs.writeFileSync(path.join(dir, 'resources', 'app.asar.unpacked', 'resources', 'kit', 'SKILL.md'), 'a plugin');
  fs.writeFileSync(path.join(dir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'build', 'Release', 'conpty.node'), 'a native module');
  if (manifest) fs.writeFileSync(path.join(asar, BUILD_INFO), JSON.stringify({ signed: null, files: await folderHashes(dir) }));
  await tamper?.(dir);
}

/** A Windows updater in a folder of its own, with tar, PowerShell and the helper faked. `world.exe` is what Canopy.exe says about itself. */
function make(o = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, o.prefix ?? 'u-'));
  const world = {
    feed: fullFeed(), zip: ZIP, exe: { product: 'Canopy', original: 'Canopy.exe', version: '0.1.6', status: 'NotSigned', signer: null }, mine: null,
    fetched: [], ran: [], helpers: [], ...o.world,
  };
  const appPath = path.join(dir, 'Programs', 'Canopy');
  fs.mkdirSync(appPath, { recursive: true });
  fs.writeFileSync(path.join(appPath, 'Canopy.exe'), 'the running one');
  const updater = new AppUpdater({
    platform: 'win32', current: '0.1.5', bundleId: info.APP_ID, feedUrl: 'https://github.com/o/r/releases/latest/download/latest.json',
    dir: path.join(dir, 'updates'), appPath, exeName: 'Canopy.exe', uninstallKey: info.UNINSTALL_KEY, downloadUrl: info.windowsDownloadUrl('x64'),
    fetch: async (url) => {
      world.fetched.push(String(url));
      if (String(url).endsWith('latest.json')) return new Response(JSON.stringify(world.feed));
      return new Response(world.zip, { headers: { 'content-length': String(world.zip.length) } });
    },
    run: async (cmd, args, opts = {}) => {
      const name = path.win32.basename(cmd);
      world.ran.push(name);
      if (name === 'tar.exe' && world.realTar) return runCommand(cmd, args, opts);
      if (name === 'tar.exe') {
        // No absolute path: tar reads paths in the ANSI code page, so it runs in the download's folder.
        assert.deepEqual(args, ['-xf', 'update.zip', '-C', 'app']);
        assert.ok(fs.existsSync(path.join(opts.cwd, 'update.zip')), `run in the download's folder (${opts.cwd})`);
        const into = path.join(opts.cwd, 'app', 'Canopy');
        fs.mkdirSync(into, { recursive: true });
        if (!world.emptyZip) await builtFolder(into, world.built);
        return { ok: true, stdout: '', stderr: '' };
      }
      if (cmd === process.execPath) { fs.rmSync(args[2], { recursive: true, force: true }); return { ok: true, stdout: '', stderr: '' }; } // removeTree
      if (name === 'powershell.exe' && opts.env?.CANOPY_DIR) {
        // Every program, library and native module in a folder, and its signature (#signatures).
        const mineDir = opts.env.CANOPY_DIR === appPath;
        const files = mineDir ? world.mineFiles ?? (world.mine ? [{ file: 'Canopy.exe', status: world.mine.status, signer: world.mine.signer ?? null }] : null)
          : 'files' in world ? world.files : (world.exe ? [{ file: 'Canopy.exe', status: world.exe.status, signer: world.exe.signer ?? null }] : null);
        return files ? { ok: true, stdout: `${JSON.stringify(files)}\r\n`, stderr: '' } : { ok: false, stdout: '', stderr: 'no' };
      }
      if (name === 'powershell.exe') {
        const exe = opts.env?.CANOPY_EXE;
        const said = exe === path.join(appPath, 'Canopy.exe') ? world.mine : world.exe;
        // As Windows PowerShell answers when its output is not a console: progress as CLIXML around the one line of JSON.
        return said ? { ok: true, stdout: `#< CLIXML\r\n${JSON.stringify(said)}\r\n<Objs Version="1.1.0.1"><Obj S="progress"/></Objs>\r\n`, stderr: '' } : { ok: false, stdout: '', stderr: 'no' };
      }
      return { ok: true, stdout: '', stderr: '' };
    },
    startHelper: (args, opts) => { world.helpers.push({ args, opts }); return true; },
    arch: 'x64',
    ...o.opts,
  });
  return { updater, world, dir, appPath };
}

test('at start on Windows, a download that is ready and still offered is kept, and everything older or unfinished is cleared away', async () => {
  const offered = { version: '0.1.6', sha256: sha(ZIP) };
  const { updater } = make({ opts: { load: () => ({ offered }), save: () => {} } });
  // As an earlier run left them: the staged folder holds Canopy.exe, and ready.json names the zip it came from.
  const stage = (v, ready) => {
    fs.mkdirSync(path.join(updater.dir, v, 'app', 'Canopy'), { recursive: true });
    fs.writeFileSync(path.join(updater.dir, v, 'app', 'Canopy', 'Canopy.exe'), 'x');
    if (ready) fs.writeFileSync(path.join(updater.dir, v, 'ready.json'), JSON.stringify({ version: v, sha256: sha(ZIP) }));
  };
  stage('0.1.4', true); stage('0.1.5', true); stage('0.1.6', true); stage('0.1.7', false);
  await updater.start();
  updater.stop();
  assert.equal(updater.status().ready, '0.1.6');
  assert.equal(updater.installsOnQuit, true);
  assert.deepEqual(fs.readdirSync(updater.dir).filter((n) => /^\d/.test(n)).sort(), ['0.1.6']);
});

test('Windows downloads its own zip, unpacks it with Windows\' tar, checks Canopy.exe and makes it ready', async () => {
  const { updater, world } = make();
  const s = await updater.check();
  assert.equal(s.available, '0.1.6');
  assert.equal(s.ready, '0.1.6', s.error);
  assert.equal(updater.signedBuild, false, 'from source, or built unsigned: no build.json says it was signed');
  assert.deepEqual(world.fetched.slice(1), [info.winZipUrl('0.1.6', undefined, 'x64')], 'the zip for this kind of PC, never a Mac one');
  assert.ok(world.ran.includes('tar.exe') && !world.ran.includes('ditto') && !world.ran.includes('xattr'), world.ran.join(' '));
  assert.ok(fs.existsSync(path.join(updater.dir, '0.1.6', 'app', 'Canopy', 'Canopy.exe')));
  assert.ok(!fs.existsSync(path.join(updater.dir, '0.1.6', 'update.zip')), 'the zip is not kept');
});

test('on Windows what is not Canopy, not the version named, broken, or from another publisher is refused', async () => {
  const cases = [
    [{ exe: { product: 'Other', original: 'Canopy.exe', version: '0.1.6', status: 'NotSigned' } }, 'NOT_CANOPY'],
    [{ exe: { product: 'Canopy', original: 'evil.exe', version: '0.1.6', status: 'NotSigned' } }, 'NOT_CANOPY'],
    [{ emptyZip: true }, 'NOT_CANOPY'],
    [{ exe: null }, 'NOT_CANOPY'],
    [{ exe: { product: 'Canopy', original: 'Canopy.exe', version: '0.1.7', status: 'NotSigned' } }, 'WRONG_VERSION'],
    [{ exe: { product: 'Canopy', original: 'Canopy.exe', version: '0.1.6', status: 'HashMismatch' } }, 'BROKEN'],
    [{ mine: { status: 'Valid', signer: 'CN=Krish Vazirani, O=Krish Vazirani' }, exe: { product: 'Canopy', original: 'Canopy.exe', version: '0.1.6', status: 'NotSigned' } }, 'OTHER_SIGNER'],
    [{ mine: { status: 'Valid', signer: 'CN=Krish Vazirani, O=Krish Vazirani' }, exe: { product: 'Canopy', original: 'Canopy.exe', version: '0.1.6', status: 'Valid', signer: 'CN=Someone Else' } }, 'OTHER_SIGNER'],
    [{ zip: Buffer.from('not what the feed promised') }, 'WRONG_SIZE'],
  ];
  for (const [w, code] of cases) {
    const { updater } = make({ world: w });
    const s = await updater.check();
    assert.equal(s.error, code, JSON.stringify(w));
    assert.equal(s.ready, null);
    assert.ok(!fs.existsSync(path.join(updater.dir, '0.1.6')), 'what was downloaded is thrown away');
  }
  // Signed by the same publisher (a renewed certificate, the same name), and 0.1.6.0 for 0.1.6: taken.
  // (and below: every other program, library and native module in the folder is held to the same.)
  const { updater } = make({ world: { mine: { status: 'Valid', signer: 'CN=Krish Vazirani' }, exe: { product: 'Canopy', original: 'CANOPY.EXE', version: '0.1.6.0', status: 'Valid', signer: 'CN=Krish Vazirani' } } });
  assert.equal((await updater.check()).ready, '0.1.6');
});

test('on Windows every program, library and native module in the new folder is checked, not Canopy.exe alone', async () => {
  const me = 'CN=Krish Vazirani';
  const signed = { product: 'Canopy', original: 'Canopy.exe', version: '0.1.6', status: 'Valid', signer: me };
  const ms = 'CN=Microsoft Corporation, O=Microsoft Corporation';
  const mine = { status: 'Valid', signer: me };
  const mineFiles = [{ file: 'Canopy.exe', status: 'Valid', signer: me }, { file: 'd3dcompiler_47.dll', status: 'Valid', signer: ms }];
  const cases = [
    // Unsigned Canopy: nothing may be broken, unsigned is fine.
    [{ files: [{ file: 'Canopy.exe', status: 'NotSigned' }, { file: 'ffmpeg.dll', status: 'HashMismatch' }] }, 'BROKEN'],
    [{ files: null }, 'BROKEN'],
    // Signed Canopy: every file signed, by Canopy's publisher or one the installed copy already has.
    [{ mine, mineFiles, exe: signed, files: [{ file: 'Canopy.exe', status: 'Valid', signer: me }, { file: 'resources\\app.asar.unpacked\\node_modules\\node-pty\\build\\Release\\pty.node', status: 'NotSigned' }] }, 'OTHER_SIGNER'],
    [{ mine, mineFiles, exe: signed, files: [{ file: 'Canopy.exe', status: 'Valid', signer: me }, { file: 'ffmpeg.dll', status: 'Valid', signer: 'CN=Someone Else' }] }, 'OTHER_SIGNER'],
  ];
  for (const [w, code] of cases) {
    const { updater } = make({ world: w });
    const s = await updater.check();
    assert.equal(s.error, code, JSON.stringify(w));
    assert.equal(s.ready, null);
  }
  for (const w of [
    { files: [{ file: 'Canopy.exe', status: 'NotSigned' }, { file: 'ffmpeg.dll', status: 'NotSigned' }] },
    { mine, mineFiles, exe: signed, files: [{ file: 'Canopy.exe', status: 'Valid', signer: me }, { file: 'ffmpeg.dll', status: 'Valid', signer: me }, { file: 'd3dcompiler_47.dll', status: 'Valid', signer: ms }] },
  ]) {
    const { updater } = make({ world: w });
    assert.equal((await updater.check()).ready, '0.1.6', JSON.stringify(w));
  }
});

test('on Windows the files no signature covers are held to build.json, which is inside app.asar', async () => {
  // What covers what: app.asar by ASAR integrity, programs and libraries by Authenticode, the rest by build.json.
  assert.equal(vouchedElsewhere('resources\\app.asar'), true);
  assert.equal(vouchedElsewhere('Canopy.exe'), true);
  assert.equal(vouchedElsewhere('ffmpeg.dll'), true);
  assert.equal(vouchedElsewhere('v8_context_snapshot.bin'), false, 'Electron\'s data files are code too');
  assert.equal(vouchedElsewhere('resources/app.asar.unpacked/node_modules/node-pty/build/Release/conpty.node'), false, 'a native module beside app.asar is listed as well');
  assert.equal(vouchedElsewhere('resources/app.asar.unpacked/resources/kit/SKILL.md'), false);
  const dir = fs.mkdtempSync(path.join(tmp, 'listed-'));
  await builtFolder(dir);
  const listed = JSON.parse(fs.readFileSync(path.join(dir, 'resources', 'app.asar', BUILD_INFO), 'utf8')).files;
  assert.deepEqual(Object.keys(listed), ['resources/app.asar.unpacked/node_modules/node-pty/build/Release/conpty.node', 'resources/app.asar.unpacked/resources/kit/SKILL.md', 'v8_context_snapshot.bin']);
  assert.deepEqual(await unlistedChanges(dir, listed), []);
  assert.deepEqual(await unlistedChanges(dir, {}), ['build.json lists no files']);
  assert.deepEqual(await unlistedChanges(dir, null), ['build.json lists no files']);

  const unpacked = (d) => path.join(d, 'resources', 'app.asar.unpacked');
  const cases = [
    [{ tamper: (d) => fs.appendFileSync(path.join(unpacked(d), 'resources', 'kit', 'SKILL.md'), ' and more') }, /SKILL\.md is changed/],
    [{ tamper: (d) => fs.writeFileSync(path.join(unpacked(d), 'node_modules', 'node-pty', 'build', 'Release', 'conpty.node'), 'another module') }, /conpty\.node is changed/],
    [{ tamper: (d) => fs.rmSync(path.join(d, 'v8_context_snapshot.bin')) }, /v8_context_snapshot\.bin is missing/],
    [{ tamper: (d) => fs.writeFileSync(path.join(unpacked(d), 'resources', 'kit', 'extra.js'), 'added') }, /extra\.js is not listed/],
    [{ tamper: (d) => fs.writeFileSync(path.join(d, 'resources', 'other.asar'), 'another archive') }, /other\.asar is not listed/],
    [{ manifest: false }, /build\.json lists no files/],
  ];
  for (const [built, said] of cases) {
    const logged = [];
    const { updater } = make({ world: { built } });
    updater.log = (m) => logged.push(m);
    const s = await updater.check();
    assert.equal(s.error, 'BROKEN', String(built.tamper ?? 'no build.json'));
    assert.equal(s.ready, null);
    assert.match(logged.join('\n'), said);
    assert.ok(!fs.existsSync(path.join(updater.dir, '0.1.6')), 'what was downloaded is thrown away');
  }
  // A changed program or library is left to its signature (the test above), never to build.json.
  const { updater } = make({ world: { built: { tamper: (d) => fs.writeFileSync(path.join(d, 'ffmpeg.dll'), 'changed') } } });
  assert.equal((await updater.check()).ready, '0.1.6');
});

test('on Windows a Canopy built signed refuses an update when its own signature cannot be read, and never takes it as unsigned', async () => {
  const exe = { product: 'Canopy', original: 'Canopy.exe', version: '0.1.6', status: 'NotSigned', signer: null };
  for (const mine of [null, { status: 'NotSigned', signer: null }, { status: 'UnknownError', signer: null }]) {
    const logged = [];
    const { updater } = make({ world: { mine, exe }, opts: { signedBuild: true } });
    updater.log = (m) => logged.push(m);
    const s = await updater.check();
    assert.equal(s.error, 'OTHER_SIGNER', JSON.stringify(mine));
    assert.match(logged.join('\n'), /built signed/);
  }
  // Built unsigned (or from source), a signature that cannot be read is what it always was: none.
  const { updater } = make({ world: { mine: null, exe } });
  assert.equal((await updater.check()).ready, '0.1.6');
  // Built signed, and read: held to its publisher as before.
  const me = 'CN=Krish Vazirani';
  const { updater: signed } = make({ world: { mine: { status: 'Valid', signer: me }, exe: { ...exe, status: 'Valid', signer: me } }, opts: { signedBuild: true } });
  assert.equal((await signed.check()).ready, '0.1.6');
});

test('the Windows build has Canopy.exe check app.asar against the hash it carries; the Mac\'s fuses are as they were', () => {
  const FuseV1Options = { RunAsNode: 0, EnableCookieEncryption: 1, EnableNodeOptionsEnvironmentVariable: 2, EnableNodeCliInspectArguments: 3, EnableEmbeddedAsarIntegrityValidation: 4, OnlyLoadAppFromAsar: 5 };
  assert.deepEqual(fuseOptions({ FuseV1Options }), { 0: true, 2: false, 3: false, 5: true }, 'the Mac');
  assert.deepEqual(fuseOptions({ FuseV1Options }, { asarIntegrity: true }), { 0: true, 2: false, 3: false, 4: true, 5: true }, 'Windows');
});

test('installing on Windows hands the PowerShell helper the folder, the program, the Installed apps entry and the version to put back', async () => {
  const { updater, world, appPath } = make();
  await updater.check();
  assert.equal(updater.install({ relaunch: true, pid: 4242 }), true);
  const { args, opts } = world.helpers[0];
  assert.deepEqual(args, ['4242', appPath, path.join(updater.dir, '0.1.6', 'app', 'Canopy'), path.join(updater.dir, 'previous', 'Canopy'),
    path.join(updater.dir, 'started.json'), path.join(updater.dir, 'result.json'), '0.1.6', '1', 'Canopy.exe', info.UNINSTALL_KEY, '0.1.5']);
  assert.equal(opts.platform, 'win32');
  assert.equal(opts.markFile, path.join(updater.dir, 'helper-started'), 'the helper says it is running here');
  assert.deepEqual(winJob(args), { pid: '4242', target: appPath, staged: args[2], previous: args[3], started: args[4], result: args[5], version: '0.1.6', relaunch: '1', exe: 'Canopy.exe', uninstallKey: info.UNINSTALL_KEY, from: '0.1.5' });
  // Canopy waits for the launcher before it exits: the launcher ends with Canopy if Canopy goes first.
  let waited = false;
  const wait = updater.launched.then(() => { waited = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(waited, false, 'not until the helper is under way');
  const logged = [];
  updater.log = (m) => logged.push(m);
  opts.onLaunched('timeout');
  await wait;
  assert.equal(waited, true);
  assert.match(logged.join('\n'), /no sign of starting/, 'a wait that ran out is said in the log');
  assert.ok(LAUNCH_WAIT_MS >= 45_000, 'Windows PowerShell can be slow to start the first time');
});

test('after a restart on Windows: the new one says it started, and the previous folder goes', async () => {
  const { updater } = make({ opts: { current: '0.1.6' } });
  fs.mkdirSync(path.join(updater.dir, 'previous', 'Canopy'), { recursive: true });
  fs.writeFileSync(path.join(updater.dir, 'previous', 'Canopy', 'Canopy.exe'), 'old');
  fs.writeFileSync(path.join(updater.dir, 'result.json'), JSON.stringify({ ok: true, version: '0.1.6', reason: 'installed', at: 1 }));
  const notes = [];
  updater.onChange = (_, note) => { if (note) notes.push(note); };
  await updater.confirmStarted();
  assert.deepEqual(notes, [{ kind: 'updated', version: '0.1.6' }]);
  assert.ok(!fs.existsSync(path.join(updater.dir, 'previous')));
});

// ---- the helper ----

test('the PowerShell helper waits, swaps by renaming, puts the old folder back if the new one does not start, and fits a command line', () => {
  assert.ok(SWAP_HELPER_WIN.startsWith('# Canopy'));
  assert.match(SWAP_HELPER_WIN, /\$Swap = \$env:CANOPY_SWAP;/, 'its job comes in the environment, not the command line');
  assert.match(SWAP_HELPER_WIN, /\$job = \$Swap \| ConvertFrom-Json/);
  assert.match(SWAP_HELPER_WIN, /Remove-Item Env:CANOPY_SWAP, Env:CANOPY_SWAP_SCRIPT/, 'and neither it nor the script is handed on to the new Canopy');
  assert.ok(helperSource().length < 30_000, 'the script fits the environment variable it travels in');
  assert.equal(Buffer.from(encodedHelper(HELPER_BOOT), 'base64').toString('utf16le'), '& ([ScriptBlock]::Create($env:CANOPY_SWAP_SCRIPT))', 'the command line only says where it is');
  const launcher = helperLauncher("C:\\Win'dows\\powershell.exe");
  assert.match(launcher, /^\$ProgressPreference = 'SilentlyContinue'; Start-Process -FilePath 'C:\\Win''dows\\powershell\.exe' -WindowStyle Hidden -WorkingDirectory \$HOME /, 'progress off first (swap.log stays plain text), then started on its own, hidden, outside Canopy\'s folder');
  assert.ok(launcher.length < 1000, 'and short');
  assert.match(SWAP_HELPER_WIN, /Get-Process -Id \$CanopyPid/, 'it waits for Canopy to exit');
  assert.match(SWAP_HELPER_WIN, /Move-Folder \$Target \$Previous/);
  assert.match(SWAP_HELPER_WIN, /Move-Folder \$Staged \$Target/);
  assert.match(SWAP_HELPER_WIN, /Move-Folder \$Previous \$Target/, 'the way back');
  assert.match(SWAP_HELPER_WIN, /\[IO\.File\]::WriteAllText/, 'the result is written without a byte-order mark');
  assert.match(SWAP_HELPER_WIN, /'--canopy-reopen'/);
  assert.doesNotMatch(SWAP_HELPER_WIN, /Invoke-WebRequest|Invoke-Expression|\biex\b|RunAs|Start-BitsTransfer/i, 'it downloads nothing, runs no text as code and asks for no administrator');
  // The same reasons as the Mac's helper, which confirmStarted() reads.
  for (const reason of ['still-running', 'nothing-staged', 'moved', 'not-allowed', 'installed', 'could-not-open', 'quit-on-start', 'did-not-start', 'interrupted']) assert.ok(SWAP_HELPER_WIN.includes(`'${reason}'`), reason);
  // A swap cut short between its two renames is finished at the next sign-in, by RunOnce.
  const first = SWAP_HELPER_WIN.indexOf('Move-Folder $Target $Previous');
  assert.ok(SWAP_HELPER_WIN.lastIndexOf('Set-Repair', first) > SWAP_HELPER_WIN.indexOf('function Set-Repair'), 'the repair is left just before the first rename');
  assert.match(SWAP_HELPER_WIN, /if \(\$Repairing\) \{ [^}]*Repair-Install; Clear-Repair; exit 0 \}/, 'run from RunOnce it only repairs, then removes itself');
  assert.match(SWAP_HELPER_WIN, /if \(Test-Path -LiteralPath \$Target\) \{ Say 'Canopy''s folder is there: nothing to repair' \}/, 'and never touches a Canopy folder that is there');
  const ps = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const cmd = repairCommand(ps);
  assert.ok(cmd.length <= 260, `RunOnce runs nothing longer than 260 characters (${cmd.length})`);
  assert.ok(cmd.startsWith(`"${ps}" -NoProfile`), cmd);
  assert.match(cmd, /\(Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Canopy\\UpdateRepair'\)\.Script/);
  assert.deepEqual(REPAIR, { key: 'Software\\Canopy\\UpdateRepair', name: 'CanopyUpdateRepair' });
  const swap = winSwap(['1', 'T', 'S', 'P', 'st', 'r', '0.1.6', '1', 'Canopy.exe', 'k', '0.1.5'], { logFile: 'L', markFile: 'M', env: { SystemRoot: 'C:\\Windows' } });
  assert.deepEqual([swap.target, swap.log, swap.mark, swap.repairKey, swap.repairName, swap.repairCommand], ['T', 'L', 'M', REPAIR.key, REPAIR.name, cmd]);
  assert.equal(winSwap([], { repair: null }).repairKey, '', 'a job may go without');
  const encoded = encodedHelper();
  assert.ok(encoded.length < 30_000, `${encoded.length} characters`);
  const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.ok(!decoded.split('\n').some((l) => /^\s*#/.test(l)), 'comment lines are left out');
  assert.match(decoded, /Move-Folder \$Staged \$Target/);
  assert.equal(path.win32.basename(winTool.powershell({ SystemRoot: 'C:\\Windows' })), 'powershell.exe');
  assert.equal(winTool.tar({ SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\tar.exe', 'by full path, never from PATH');
  const env = winPsEnv({ PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules', Path: 'x' }, { CANOPY_EXE: 'y' });
  assert.deepEqual(env, { Path: 'x', CANOPY_EXE: 'y' }, 'Windows PowerShell finds its own modules, never PowerShell 7\'s');
});

// ---- what the scripts make ----

test('Canopy.exe says it is Canopy, in the words the updater checks', () => {
  const m = windowsMetadata();
  assert.equal(m.ProductName, 'Canopy');
  assert.equal(m.OriginalFilename, 'Canopy.exe');
  assert.equal(m['requested-execution-level'], 'asInvoker', 'never asks for an administrator');
});

test('the installer installs for one person, with no administrator, lists Canopy, and keeps its uninstaller out of the app\'s folder', () => {
  const iss = innoScript({ version: '0.1.6', arch: 'x64', appDir: 'D:\\a\\dist\\app\\Canopy', outDir: 'D:\\a\\out', icon: 'D:\\a\\assets\\Canopy.ico' });
  assert.match(iss, /^PrivilegesRequired=lowest$/m);
  assert.match(iss, /^DefaultDirName=\{autopf\}\\Canopy$/m, '%LOCALAPPDATA%\\Programs\\Canopy for one person');
  assert.match(iss, /^AppId=io\.github\.krishvazirani18\.canopy$/m, 'so the Installed apps entry is the one the updater keeps current');
  assert.match(iss, /^UninstallFilesDir=\{localappdata\}\\Canopy\\Uninstall$/m);
  assert.match(iss, /^ArchitecturesAllowed=x64compatible$/m);
  assert.match(iss, /^OutputBaseFilename=Canopy-Setup$/m);
  assert.match(iss, /AppUserModelID: "io\.github\.krishvazirani18\.canopy"/, 'the Start menu entry carries the app id Canopy sets');
  assert.match(iss, /^Filename: "\{app\}\\Canopy\.exe"; WorkingDir: "\{%USERPROFILE\}"; Flags: nowait skipifsilent$/m, 'Canopy opens when it is installed, outside its own folder');
  assert.match(iss, /^CloseApplications=force$/m);
  assert.doesNotMatch(iss, /SignTool=/, 'unsigned unless signing is set up');
  assert.doesNotMatch(iss, /\{(user|common)appdata\}/, 'chats, settings and accounts are never removed');
  const uninstall = iss.split('[UninstallDelete]')[1];
  assert.match(uninstall, /^Type: filesandordirs; Name: "\{localappdata\}\\Canopy\\updates"$/m, 'downloads go with the app');
  assert.match(uninstall, /^Type: filesandordirs; Name: "\{app\}\.updates"$/m, 'and so do the ones kept beside it (updatesFolder)');
  assert.match(iss, /^Root: HKCU; Subkey: "Software\\Canopy\\UpdateRepair"; Flags: dontcreatekey uninsdeletekey$/m, 'a repair left by the helper goes too, and installing writes none');
  assert.match(iss, /ValueName: "CanopyUpdateRepair"; Flags: dontcreatekey uninsdeletevalue$/m);
  const arm = innoScript({ version: '0.1.6', arch: 'arm64', appDir: 'D:\\a\\Can"opy{x', outDir: 'D:\\o', icon: 'D:\\i.ico', signed: true });
  assert.match(arm, /^ArchitecturesAllowed=arm64$/m);
  assert.match(arm, /^OutputBaseFilename=Canopy-Setup-arm64$/m);
  assert.match(arm, /^SignTool=canopy$/m);
  assert.match(arm, /^SignedUninstaller=yes$/m);
  assert.match(arm, /Source: "D:\\a\\Can""opy\{\{x\\\*"/, 'a path is quoted the way Inno reads it');
  assert.throws(() => innoScript({ version: '0.1', arch: 'x64', appDir: 'a', outDir: 'b', icon: 'c' }));
  assert.throws(() => innoScript({ version: '0.1.6', arch: 'ia32', appDir: 'a', outDir: 'b', icon: 'c' }));
});

test('Windows signing is switched on by the environment alone, and timestamped', () => {
  assert.equal(windowsSigning({}), null);
  assert.equal(innoSignCommand({}), null);
  const azure = windowsSigning({ CANOPY_WIN_SIGN_DLIB: 'C:\\ts\\Azure.CodeSigning.Dlib.dll', CANOPY_WIN_SIGN_METADATA: 'C:\\ts\\metadata.json' });
  assert.equal(azure.kind, 'azure');
  assert.deepEqual(azure.args, ['sign', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256', '/dlib', 'C:\\ts\\Azure.CodeSigning.Dlib.dll', '/dmdf', 'C:\\ts\\metadata.json']);
  assert.equal(windowsSigning({ CANOPY_WIN_SIGN_DLIB: 'x' }), null, 'half a set is none');
  assert.deepEqual(windowsSigning({ CANOPY_WIN_CERT_SHA1: 'ABC' }).args.slice(-2), ['/sha1', 'ABC']);
  const pfx = windowsSigning({ CANOPY_WIN_CERT_FILE: 'C:\\c.pfx', CANOPY_WIN_CERT_PASSWORD: 'p$w', CANOPY_WIN_TIMESTAMP_URL: 'http://ts.example' });
  assert.deepEqual(pfx.args, ['sign', '/fd', 'SHA256', '/tr', 'http://ts.example', '/td', 'SHA256', '/f', 'C:\\c.pfx', '/p', 'p$w']);
  const cmd = innoSignCommand({ CANOPY_SIGNTOOL: 'C:\\Program Files (x86)\\Windows Kits\\signtool.exe', CANOPY_WIN_CERT_FILE: 'C:\\c.pfx', CANOPY_WIN_CERT_PASSWORD: 'p$w' });
  assert.equal(cmd, '$qC:\\Program Files (x86)\\Windows Kits\\signtool.exe$q sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f C:\\c.pfx /p p$$w $f');
});

test('the Windows icon holds every size Windows asks for, as PNGs', () => {
  const ico = fs.readFileSync(new URL('../../../../assets/Canopy.ico', import.meta.url));
  const images = readIco(ico);
  assert.deepEqual(images.map((i) => i.size), ICO_SIZES);
  for (const i of images) {
    assert.equal(i.bits, 32);
    assert.equal(ico.readUInt32BE(i.offset), 0x89504e47, `${i.size} px is a PNG`);
    assert.equal(ico.readUInt32BE(i.offset + 16), i.size, `${i.size} px is that wide`);
  }
  const png = ico.subarray(images[0].offset, images[0].offset + images[0].length);
  assert.deepEqual(readIco(encodeIco([{ size: 256, png }, { size: 16, png }])).map((i) => i.size), [16, 256], 'smallest first');
  assert.throws(() => encodeIco([{ size: 300, png }]));
  assert.throws(() => encodeIco([{ size: 16, png: Buffer.from('nope') }]));
});

test('the app checking itself in a release gets none of the signing secrets or tokens, in any case', () => {
  const env = { Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', AZURE_CLIENT_ID: 'id', azure_client_secret: 's', AZURE_TENANT_ID: 't',
    CANOPY_WIN_CERT_FILE: 'x.pfx', CANOPY_WIN_CERT_PASSWORD: 'p', CANOPY_WIN_SIGN_DLIB: 'd', WINDOWS_CERT_PFX_BASE64: 'b', WINDOWS_CERT_PASSWORD: 'p',
    GH_TOKEN: 'g', github_token: 'g', ACTIONS_RUNTIME_TOKEN: 'r', ACTIONS_ID_TOKEN_REQUEST_URL: 'u', NPM_TOKEN: 'n', SOME_SECRET: 's', DbPassword: 'p', CANOPY_SELFTEST: '1' };
  assert.deepEqual(Object.keys(withoutSecrets(env)).sort(), ['CANOPY_SELFTEST', 'Path', 'SystemRoot']);
});

test('the release feed is put together from each kind of PC\'s build, each zip checked against what its build said', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'merge-'));
  const build = (arch, body) => {
    const d = path.join(dir, arch);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, info.winZipName('0.1.6', arch)), body);
    fs.writeFileSync(path.join(d, 'windows.json'), JSON.stringify({ version: '0.1.6', [arch]: { sha256: sha(body), size: body.length } }));
    return d;
  };
  const x64 = build('x64', ZIP), arm = build('arm64', Buffer.from('the Arm zip'));
  const feedFile = path.join(dir, 'latest.json');
  fs.writeFileSync(feedFile, JSON.stringify(macFeed()));
  const builds = await collectBuilds([x64, arm], '0.1.6');
  assert.deepEqual(builds.x64, { sha256: sha(ZIP), size: ZIP.length });
  const merged = mergedFeed(feedFor(feedFile, '0.1.6'), '0.1.6', builds);
  for (const arch of ['x64', 'arm64']) assert.equal(parseFeed(JSON.stringify(merged), { platform: 'win32', arch }).zipSha256, builds[arch].sha256);
  await assert.rejects(collectBuilds([x64], '0.1.6'), /no build for arm64/);
  await assert.rejects(collectBuilds([x64, arm], '0.1.7'), /not 0\.1\.7/);
  await assert.rejects(collectBuilds([x64, x64, arm], '0.1.6'), /Two builds/);
  fs.appendFileSync(path.join(arm, info.winZipName('0.1.6', 'arm64')), 'changed');
  await assert.rejects(collectBuilds([x64, arm], '0.1.6'), /not the zip its windows.json describes/);
  assert.throws(() => feedFor(feedFile, '0.1.7'), /no release yet/);
});

test('a Windows program\'s kind of PC is read from its header', () => {
  const pe = (machine) => { const b = Buffer.alloc(0x100); b.write('MZ', 0, 'latin1'); b.writeUInt32LE(0x80, 0x3c); b.write('PE\0\0', 0x80, 'latin1'); b.writeUInt16LE(machine, 0x84); return b; };
  assert.equal(peMachine(pe(0x8664)), 'x64');
  assert.equal(peMachine(pe(0xaa64)), 'arm64');
  assert.equal(peMachine(Buffer.from('#!/bin/sh\n'.padEnd(100))), null);
  if (onWindows) assert.equal(peMachine(fs.readFileSync(path.join(process.env.SystemRoot, 'System32', 'where.exe')).subarray(0, 4096)), process.arch === 'arm64' ? 'arm64' : 'x64');
});

// ---- the real helper, on Windows ----

/** A Canopy folder whose Canopy.exe is a copy of Windows' where.exe: a program that starts and quits at once. */
function fakeCanopy(dir, mark) {
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe'), path.join(dir, 'Canopy.exe'));
  fs.writeFileSync(path.join(dir, mark), mark);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { const v = fn(); if (v) return v; }
  throw new Error(`${typeof what === 'function' ? what() : what} did not happen within ${ms / 1000}s`); // a function: said as it is at the end
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function helperJob(name, relaunch) {
  const root = fs.mkdtempSync(path.join(tmp, `${name}-`));
  const j = { root, target: path.join(root, 'Programs', 'Canopy'), updates: path.join(root, 'updates') };
  fakeCanopy(j.target, 'old.txt');
  fakeCanopy(path.join(j.updates, '0.1.6', 'app', 'Canopy'), 'new.txt');
  // Canopy, still quitting when the helper starts.
  const canopy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'ignore' });
  j.args = [String(canopy.pid), j.target, path.join(j.updates, '0.1.6', 'app', 'Canopy'), path.join(j.updates, 'previous', 'Canopy'),
    path.join(j.updates, 'started.json'), path.join(j.updates, 'result.json'), '0.1.6', relaunch ? '1' : '0', 'Canopy.exe', '', '0.1.5'];
  j.log = () => { try { return fs.readFileSync(path.join(j.updates, 'swap.log'), 'utf8'); } catch { return ''; } };
  // A repair entry of its own, never the real Canopy's.
  j.repair = { key: `Software\\CanopyTest\\${name}-${process.pid}`, name: `CanopyTest-${name}-${process.pid}` };
  j.opts = { logFile: path.join(j.updates, 'swap.log'), markFile: path.join(j.updates, 'helper-started'), platform: 'win32', repair: j.repair };
  return j;
}

/** Windows PowerShell, with values in the environment (no quoting): its trimmed output. */
const ps = (script, env = {}) => String(spawnSync(winTool.powershell(), ['-NoProfile', '-NonInteractive', '-Command', script], { env: winPsEnv(process.env, env), encoding: 'utf8', timeout: 30_000, windowsHide: true }).stdout ?? '').trim();
const RUN_ONCE = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
const runOnceEntry = (name) => ps(`(Get-ItemProperty -LiteralPath '${RUN_ONCE}' -ErrorAction SilentlyContinue).($env:N)`, { N: name });
const repairValue = (key, value) => ps('(Get-ItemProperty -LiteralPath ("HKCU:\\" + $env:K) -ErrorAction SilentlyContinue).($env:V)', { K: key, V: value });
const clearRepair = (j) => ps(`Remove-ItemProperty -LiteralPath '${RUN_ONCE}' -Name $env:N -ErrorAction SilentlyContinue; Remove-Item -LiteralPath ("HKCU:\\" + $env:K) -Recurse -Force -ErrorAction SilentlyContinue`, { N: j.repair.name, K: j.repair.key });

test('on Windows the real helper runs in Windows PowerShell, and says why when there is nothing to install', { skip: onlyOn('win32'), timeout: 60_000 }, () => {
  const j = helperJob('nothing', false);
  fs.rmSync(path.join(j.updates, '0.1.6'), { recursive: true, force: true });
  const r = spawnSync(winTool.powershell(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedHelper()], { env: { ...process.env, CANOPY_SWAP: JSON.stringify(winJob(j.args)) }, timeout: 50_000, windowsHide: true });
  const said = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, said);
  assert.match(said, /nothing to install/, said);
  assert.deepEqual(readJson(path.join(j.updates, 'result.json'))?.reason, 'nothing-staged', said);
});

test('on Windows the real helper waits for Canopy to quit, then swaps the folders', { skip: onlyOn('win32'), timeout: 90_000 }, async () => {
  const j = helperJob('swap', false);
  let how = null;
  assert.equal(startHelper(j.args, { ...j.opts, onLaunched: (h) => { how = h; } }), true);
  await waitFor(() => how, 60_000, 'the launch');
  assert.ok(['exit', 'mark'].includes(how), `under way by itself, not by the wait running out (${how})`);
  await waitFor(() => fs.existsSync(j.opts.markFile), 30_000, () => `the helper's mark (log: ${j.log()})`);
  const result = await waitFor(() => readJson(path.join(j.updates, 'result.json')), 60_000, () => `the swap (log: ${j.log()})`);
  assert.deepEqual([result.ok, result.version, result.reason], [true, '0.1.6', 'installed'], j.log());
  assert.ok(fs.existsSync(path.join(j.target, 'new.txt')), 'the new folder is in place');
  assert.ok(fs.existsSync(path.join(j.updates, 'previous', 'Canopy', 'old.txt')), 'the old one is kept until the new one starts');
  assert.match(j.log(), /waiting for Canopy/);
  assert.equal(runOnceEntry(j.repair.name), '', 'nothing is left to repair at the next sign-in');
  assert.equal(repairValue(j.repair.key, 'Job'), '');
});

test('on Windows a swap cut short between its two renames is put right at the next sign-in, once', { skip: onlyOn('win32'), timeout: 120_000 }, async (t) => {
  const j = helperJob('cut', false);
  t.after(() => clearRepair(j));
  // The new folder cannot be renamed while a process is in it: the helper keeps trying its second rename for ten
  // seconds, with Canopy's folder moved aside. Stopped there, it is a PC shut down at the worst moment.
  const staged = path.join(j.updates, '0.1.6', 'app', 'Canopy');
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: staged, stdio: 'ignore' });
  t.after(() => holder.kill());
  assert.equal(startHelper(j.args, j.opts), true);
  await waitFor(() => !fs.existsSync(j.target) && runOnceEntry(j.repair.name), 60_000, () => `the first rename and the repair entry (log: ${j.log()})`);
  const helperPid = Number(fs.readFileSync(j.opts.markFile, 'utf8'));
  process.kill(helperPid);
  holder.kill();
  await sleep(500);
  assert.ok(!fs.existsSync(j.target) && fs.existsSync(path.join(j.updates, 'previous', 'Canopy', 'old.txt')), 'Canopy\'s folder is missing: Canopy cannot be opened to put it right');
  const command = runOnceEntry(j.repair.name);
  assert.equal(command, repairCommand(winTool.powershell(), j.repair.key));
  const script = repairValue(j.repair.key, 'Script'), job = repairValue(j.repair.key, 'Job');
  // What Windows does at the next sign-in: remove the entry, then run it.
  ps(`Remove-ItemProperty -LiteralPath '${RUN_ONCE}' -Name $env:N`, { N: j.repair.name });
  const r = spawnSync(command, { shell: true, timeout: 60_000, windowsHide: true, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(fs.existsSync(path.join(j.target, 'old.txt')), `the old Canopy is back (log: ${j.log()})`);
  assert.equal(readJson(path.join(j.updates, 'result.json'))?.reason, 'interrupted', j.log());
  assert.equal(repairValue(j.repair.key, 'Job'), '', 'and the repair is gone');
  // Run again (left over, or a second sign-in before it was removed): Canopy's folder is there, so nothing moves.
  ps('New-Item -Path ("HKCU:\\" + $env:K) -Force | Out-Null; Set-ItemProperty -LiteralPath ("HKCU:\\" + $env:K) -Name Script -Value $env:S; Set-ItemProperty -LiteralPath ("HKCU:\\" + $env:K) -Name Job -Value $env:J', { K: j.repair.key, S: script, J: job });
  fakeCanopy(path.join(j.updates, 'previous', 'Canopy'), 'still.txt'); // an old Canopy it could put back, and must not
  const again = spawnSync(command, { shell: true, timeout: 60_000, windowsHide: true, encoding: 'utf8' });
  assert.equal(again.status, 0, `${again.stdout}${again.stderr}`);
  assert.ok(fs.existsSync(path.join(j.target, 'old.txt')) && !fs.existsSync(path.join(j.target, 'still.txt')), 'Canopy\'s folder is left as it is');
  assert.match(j.log(), /nothing to repair/);
  assert.equal(repairValue(j.repair.key, 'Job'), '');
});

test('on Windows an update unpacks into a user folder whose name the PC\'s code page cannot spell', { skip: onlyOn('win32'), timeout: 120_000 }, async () => {
  // Under %TEMP%, in a folder named in scripts no Windows ANSI code page holds together.
  const src = fs.mkdtempSync(path.join(tmp, 'zip-'));
  await builtFolder(path.join(src, 'Canopy'));
  const zip = path.join(src, 'update.zip');
  const made = await runCommand(winTool.tar(), ['-a', '-c', '-f', 'update.zip', 'Canopy'], { cwd: src });
  assert.ok(made.ok, made.stderr);
  const bytes = fs.readFileSync(zip);
  const feed = withWindows(macFeed(), { version: '0.1.6', builds: { x64: { sha256: sha(bytes), size: bytes.length }, arm64: { sha256: 'e'.repeat(64), size: 140 } } });
  const { updater } = make({ prefix: 'Пользователь-日本語-Ω-', world: { realTar: true, zip: bytes, feed } });
  assert.match(updater.dir, /日本語/);
  const s = await updater.check();
  assert.equal(s.ready, '0.1.6', s.error);
  assert.ok(fs.existsSync(path.join(updater.dir, '0.1.6', 'app', 'Canopy', 'resources', 'app.asar.unpacked', 'resources', 'kit', 'SKILL.md')));
  assert.equal(await removeTree(path.join(updater.dir, '0.1.6'), updater.dir, undefined, 'win32'), true, 'and is cleared away from there');
});

test('on Windows the real helper outlives the Canopy that started it', { skip: onlyOn('win32'), timeout: 90_000 }, async () => {
  const j = helperJob('outlive', false);
  // A Canopy that starts the helper and quits the moment it is under way, as one does on "install on quit". It is an
  // ordinary child, as Canopy is to whatever opened it; what it says and how it ends go into the failure message.
  const url = new URL('../../app-update.mjs', import.meta.url).href;
  const parent = `import(${JSON.stringify(url)}).then((m) => { const ok = m.startHelper(${JSON.stringify(j.args)}, { ...${JSON.stringify(j.opts)}, onLaunched: (how) => { console.error('launched: ' + how); process.exit(0); } }); if (!ok) { console.error('startHelper said no'); process.exit(3); } }, (e) => { console.error(e); process.exit(2); });`;
  const child = spawn(process.execPath, ['-e', parent], { stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '', code = null;
  child.stdout.on('data', (d) => { said += d; });
  child.stderr.on('data', (d) => { said += d; });
  child.once('exit', (c) => { code = c; });
  const why = () => `parent exited ${code}, said: ${said.trim() || 'nothing'}; log: ${j.log() || 'empty'}`;
  const result = await waitFor(() => readJson(path.join(j.updates, 'result.json')), 60_000, () => `the swap after Canopy quit (${why()})`);
  assert.equal(result.reason, 'installed', why());
  assert.ok(fs.existsSync(path.join(j.target, 'new.txt')));
});

test('on Windows the real helper opens the new Canopy and lets the old one go once it has started', { skip: onlyOn('win32'), timeout: 90_000 }, async () => {
  const j = helperJob('start', true);
  assert.equal(startHelper(j.args, j.opts), true);
  await waitFor(() => readJson(path.join(j.updates, 'result.json'))?.ok === true, 60_000, () => `the swap (log: ${j.log()})`);
  // What Canopy does once its window is up (confirmStarted).
  fs.writeFileSync(path.join(j.updates, 'started.json'), JSON.stringify({ version: '0.1.6', pid: 1, at: Date.now() }));
  await waitFor(() => /Canopy 0\.1\.6 started/.test(j.log()), 30_000, () => `the start (log: ${j.log()})`);
  await waitFor(() => !fs.existsSync(path.join(j.updates, 'previous', 'Canopy')), 10_000, 'the old folder going');
  assert.ok(fs.existsSync(path.join(j.target, 'new.txt')));
});

test('on Windows the real helper puts the old Canopy back when the new one quits on the way up', { skip: onlyOn('win32'), timeout: 120_000 }, async () => {
  const j = helperJob('rollback', true);
  assert.equal(startHelper(j.args, j.opts), true);
  const result = await waitFor(() => { const r = readJson(path.join(j.updates, 'result.json')); return r?.ok === false ? r : null; }, 100_000, () => `the way back (log: ${j.log()})`);
  assert.equal(result.reason, 'quit-on-start', j.log());
  assert.ok(fs.existsSync(path.join(j.target, 'old.txt')), 'the old folder is back where Canopy is installed');
  assert.ok(!fs.existsSync(path.join(j.target, 'new.txt')));
  assert.ok(!fs.existsSync(`${j.target}.failed`), 'and the one that failed is gone');
});

// ---- the kind of PC an update is for ----

test('an x64 Canopy on an Arm PC updates to the Arm build; every other one keeps its own kind', async () => {
  assert.equal(machineArch('x64', 'arm64'), 'arm64');
  for (const [arch, machine] of [['x64', 'x64'], ['arm64', 'arm64'], ['x64', null], ['arm64', 'x64'], ['ia32', 'arm64']]) assert.equal(machineArch(arch, machine), arch, `${arch} on ${machine}`);
  // The registry's answer, as reg.exe prints it.
  const reg = (stdout, ok = true) => ({ run: async (cmd, args) => { assert.equal(path.win32.basename(cmd), 'reg.exe'); assert.ok(args.includes('PROCESSOR_ARCHITECTURE')); return { ok, stdout, stderr: '' }; } });
  const said = (v) => `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment\r\n    PROCESSOR_ARCHITECTURE    REG_SZ    ${v}\r\n\r\n`;
  assert.equal(await windowsMachine(reg(said('ARM64'))), 'arm64');
  assert.equal(await windowsMachine(reg(said('AMD64'))), 'x64');
  assert.equal(await windowsMachine(reg(said('x86'))), null);
  assert.equal(await windowsMachine(reg('', false)), null);
  assert.equal(await windowsMachine({ run: async () => { throw new Error('no'); } }), null);
});

test('the updater of an x64 Canopy on an Arm PC fetches the Arm zip, and the x64 one when a release has no Arm build', async () => {
  const logged = [];
  const arm = make({ opts: { machine: async () => 'arm64', log: (m) => logged.push(m) } });
  assert.equal((await arm.updater.check()).available, '0.1.6');
  assert.equal(arm.world.fetched[1], info.winZipUrl('0.1.6', undefined, 'arm64'));
  assert.ok(logged.some((m) => /x64 Canopy runs on an arm64 PC: it updates to the arm64 build/.test(m)), logged.join('\n'));
  const x64Only = withWindows(macFeed(), { version: '0.1.6', builds: { x64: { sha256: sha(ZIP), size: ZIP.length } } });
  const fallback = make({ world: { feed: x64Only }, opts: { machine: async () => 'arm64' } });
  assert.equal((await fallback.updater.check()).available, '0.1.6');
  assert.equal(fallback.world.fetched[1], info.winZipUrl('0.1.6', undefined, 'x64'));
  // The machine cannot be read: this Canopy's own kind, as before.
  const unknown = make({ opts: { machine: async () => { throw new Error('no reg.exe'); } } });
  await unknown.updater.check();
  assert.equal(unknown.world.fetched[1], info.winZipUrl('0.1.6', undefined, 'x64'));
});

test('on Windows the registry says what kind of PC this is, and on a PC that is not emulating, it is the running kind', { skip: onlyOn('win32') }, async () => {
  assert.equal(await windowsMachine(), process.arch);
});
