// The Windows half of a release, on a Windows PC (the release-windows workflow runs it: .github/workflows/release-windows.yml):
//
//   node scripts/release-windows.mjs --version 0.1.6 [--feed latest.json] [--arch x64,arm64] [--out dist/release-win] [--skip-ui]
//
// For each kind of PC (x64, then arm64):
//   1. builds the app (scripts/build-app.mjs --platform win32), signed when signing is set up (scripts/lib/win-sign.mjs)
//   2. checks it: the app this PC can run checks itself (src/selftest.mjs, as on the Mac); for the other, Canopy.exe
//      must be built for that kind of PC, and signed when signing is set up
//   3. makes the installer (Canopy-Setup.exe, Canopy-Setup-arm64.exe: scripts/make-installer.mjs) and the zip a
//      running Canopy updates itself from (Canopy-<version>-win-<arch>.zip: the installed folder, as it is installed)
// Then writes windows.json (each zip's size and SHA-256), and with --feed (the release's latest.json, downloaded) the
// feed with this Windows app in it, as latest.json. Nothing is published here: the workflow uploads the files.
//
// The release workflow builds each kind of PC on a PC of that kind (so each app checks itself), then puts the feed
// together where no package was installed, since that is where the release token is:
//
//   node scripts/release-windows.mjs --check-feed latest.json --version 0.1.6     can this feed take Windows 0.1.6?
//   node scripts/release-windows.mjs --merge --version 0.1.6 --feed latest.json --builds dir-x64,dir-arm64 --out dir
//                                    each build's windows.json and zip (checked against it) into one latest.json
// Both run on any computer, with nothing installed: they import only Node and this repository's own files.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXE_NAME, FEED_NAME, PRODUCT_NAME, WINDOWS_ARCHES, setupName, winZipName } from '../src/app-info.mjs';
import { parseFeed, winTool } from '../src/core/app-update.mjs';
import { buildApp } from './build-app.mjs';
import { makeInstaller } from './make-installer.mjs';
import { windowsEntry, withWindows } from './release.mjs';
import { windowsSigning } from './lib/win-sign.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = (m) => console.log(m);
const step = (m) => console.log(`\n${m}`);

/** The kind of PC a Windows program is built for, from its PE header: 'x64', 'arm64', 'x86', or null when it is not one. */
export function peMachine(buf) {
  if (buf.length < 0x40 || buf.toString('latin1', 0, 2) !== 'MZ') return null;
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 6 > buf.length || buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') return null;
  return { 0x8664: 'x64', 0xaa64: 'arm64', 0x014c: 'x86' }[buf.readUInt16LE(pe + 4)] ?? null;
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});

// What the release's environment holds that the app under test has no use for: the signing secrets and tokens. The
// app is ours, but it runs plugins, node-pty and Electron's own code, and a check of itself needs none of them.
const SECRET_VAR = /^(?:AZURE_.*|CANOPY_WIN_CERT_.*|CANOPY_WIN_SIGN_.*|WINDOWS_CERT_.*|GH_TOKEN|GITHUB_TOKEN|ACTIONS_.*TOKEN.*|.*_SECRET|.*SECRET_.*|.*PASSWORD.*|.*_TOKEN)$/i;

/** `env` without the variables that hold a secret (SECRET_VAR), compared in any case as Windows does. */
export function withoutSecrets(env) {
  return Object.fromEntries(Object.entries(env ?? {}).filter(([k]) => !SECRET_VAR.test(k)));
}

/**
 * Runs a built Canopy.exe's check of itself in a throwaway data folder, and answers its report. Throws with what
 * failed. The report is read from selftest.json: a Windows app's printed output does not always reach a pipe. The app
 * gets this environment without its secrets (withoutSecrets): it runs in the same step as the signing.
 */
export async function selfTestExe(exe, { timeoutMs = 180_000, keep, env = process.env } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-selftest-'));
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(exe, [], { env: { ...withoutSecrets(env), CANOPY_USER_DATA: data, CANOPY_SELFTEST: '1' }, stdio: 'ignore', windowsHide: true });
      const timer = setTimeout(() => { child.kill(); reject(new Error('the app did not finish checking itself within three minutes')); }, timeoutMs);
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      child.on('exit', () => { clearTimeout(timer); resolve(); });
    });
    // `keep`: a copy of the report and the app's log, for the release's records (and the workflow's artifacts).
    if (keep) for (const [from, to] of [['selftest.json', keep], ['canopy.log', keep.replace(/\.json$/, '.log')]]) { try { fs.copyFileSync(path.join(data, from), to); } catch { /* not written */ } }
    let report;
    try { report = JSON.parse(fs.readFileSync(path.join(data, 'selftest.json'), 'utf8')); } catch {
      let tail = '';
      try { tail = fs.readFileSync(path.join(data, 'canopy.log'), 'utf8').split('\n').slice(-30).join('\n'); } catch { /* no log either */ }
      throw new Error(`the app started but did not report (it may have crashed on the way up)${tail ? `. The end of its log:\n${tail}` : ''}`);
    }
    const failed = report.checks.filter((c) => !c.ok);
    if (failed.length) throw Object.assign(new Error(failed.map((c) => `${c.name}: ${c.detail}`).join('\n  ')), { report });
    return report;
  } finally { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
}

/** The release's feed, read from `file`, when Windows `version` can be added to it. Throws with why not. */
export function feedFor(file, version) {
  const text = fs.readFileSync(path.resolve(file), 'utf8');
  if (!parseFeed(text, { platform: 'darwin' })) throw new Error(`${file} is not a feed Canopy accepts.`);
  const feed = JSON.parse(text);
  withWindows(feed, { version, builds: { x64: { sha256: '0'.repeat(64), size: 1 } } }); // throws if it cannot take this version
  return feed;
}

/**
 * `feed` with the Windows app in it, checked the way a Windows Canopy reads it. `builds` is { x64: { sha256, size },
 * arm64 }; every arch in it must come back from the merged feed as this version and this zip.
 */
export function mergedFeed(feed, version, builds) {
  const merged = withWindows(feed, { version, builds });
  if (!windowsEntry(merged) || !parseFeed(JSON.stringify(merged), { platform: 'darwin' })) throw new Error('The merged feed is not one Canopy accepts.');
  for (const arch of Object.keys(builds)) {
    const read = parseFeed(JSON.stringify(merged), { platform: 'win32', arch });
    if (read?.version !== version || read.zipSha256 !== builds[arch].sha256) throw new Error(`A Windows ${arch} Canopy would not read ${version} from the merged feed.`);
  }
  return merged;
}

/**
 * The builds in `dirs` (each a release-windows output: windows.json and the zips it names), as one { x64, arm64 },
 * each zip checked against what its windows.json says. Throws unless every kind of PC is there once, at `version`.
 */
export async function collectBuilds(dirs, version) {
  const builds = {};
  for (const dir of dirs) {
    const listed = JSON.parse(fs.readFileSync(path.join(dir, 'windows.json'), 'utf8'));
    if (listed?.version !== version) throw new Error(`${dir} holds ${listed?.version ?? 'no version'}, not ${version}.`);
    for (const arch of WINDOWS_ARCHES) {
      if (!listed[arch]) continue;
      if (builds[arch]) throw new Error(`Two builds for ${arch}.`);
      const zip = path.join(dir, winZipName(version, arch));
      const got = { sha256: await sha256(zip), size: fs.statSync(zip).size };
      if (got.sha256 !== listed[arch].sha256 || got.size !== listed[arch].size) throw new Error(`${path.basename(zip)} is not the zip its windows.json describes.`);
      builds[arch] = got;
    }
  }
  const lacking = WINDOWS_ARCHES.filter((a) => !builds[a]);
  if (lacking.length) throw new Error(`There is no build for ${lacking.join(', ')}.`);
  return builds;
}

async function main(argv) {
  const option = (name) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
  const version = option('--version') ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  if (option('--check-feed')) {
    const feed = feedFor(option('--check-feed'), version);
    log(`${option('--check-feed')}: ${feed.version} for Mac; it can take Windows ${version}`);
    return;
  }
  if (argv.includes('--merge')) {
    if (!option('--feed') || !option('--builds') || !option('--out')) throw new Error('--merge needs --feed, --builds and --out.');
    const feed = feedFor(option('--feed'), version);
    const builds = await collectBuilds(option('--builds').split(',').map((d) => path.resolve(d.trim())), version);
    const out = path.resolve(option('--out'));
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'windows.json'), `${JSON.stringify({ version, ...builds }, null, 2)}\n`);
    fs.writeFileSync(path.join(out, FEED_NAME), `${JSON.stringify(mergedFeed(feed, version, builds), null, 2)}\n`);
    log(`${FEED_NAME}: ${feed.version} for Mac, ${version} for Windows (${Object.keys(builds).join(', ')})`);
    return;
  }
  if (process.platform !== 'win32') throw new Error('The Windows app is built on Windows (the release-windows workflow).');
  const arches = (option('--arch') ?? WINDOWS_ARCHES.join(',')).split(',').map((a) => a.trim()).filter(Boolean);
  for (const a of arches) if (!WINDOWS_ARCHES.includes(a)) throw new Error(`There is no Windows app for ${a}.`);
  const outDir = path.resolve(ROOT, option('--out') ?? path.join('dist', 'release-win'));
  const feedFile = option('--feed');
  // Read first: a feed this cannot add to stops it before anything is built.
  const feed = feedFile ? feedFor(feedFile, version) : null;
  console.log(`Canopy ${version} for Windows (${arches.join(', ')})${windowsSigning() ? `, signed (${windowsSigning().kind})` : ', unsigned'}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const builds = {};
  let uiBuilt = argv.includes('--skip-ui');
  for (const arch of arches) {
    step(`Building for ${arch === 'arm64' ? 'Arm' : 'x64'} PCs`);
    const built = await buildApp({ platform: 'win32', version, arch, outDir: path.join(ROOT, 'dist', `win-${arch}`), skipUi: uiBuilt, log: (m) => log(`  ${m}`) });
    uiBuilt = true;
    const machine = peMachine(fs.readFileSync(built.exe).subarray(0, 4096));
    if (machine !== arch) throw new Error(`The ${arch} ${EXE_NAME} is built for ${machine ?? 'nothing Windows runs'}.`);
    if (arch === process.arch) {
      step('The app checks itself');
      const report = await selfTestExe(built.exe, { keep: path.join(outDir, `selftest-${arch}.json`) });
      log(`  ${report.checks.length} checks passed on ${report.arch} (Electron ${report.electron})`);
    } else log(`  ${arch} only (this PC cannot run it to check it)${built.signed !== 'unsigned' ? ', signed' : ''}`);

    step(`The ${arch} installer and update zip`);
    const { setup } = makeInstaller({ app: built.app, version, arch, out: outDir, log: (m) => log(`  ${m}`) });
    const zip = path.join(outDir, winZipName(version, arch));
    // Windows' own tar writes zips (-a picks the format from the name). The zip holds the folder Canopy, as installed.
    execFileSync(winTool.tar(), ['-a', '-c', '-f', zip, '-C', path.dirname(built.app), path.basename(built.app)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const listed = execFileSync(winTool.tar(), ['-t', '-f', zip], { maxBuffer: 64 * 1024 * 1024 }).toString().split(/\r?\n/).map((l) => l.replace(/\\/g, '/'));
    if (!listed.includes(`${PRODUCT_NAME}/${EXE_NAME}`)) throw new Error(`${path.basename(zip)} does not hold ${PRODUCT_NAME}/${EXE_NAME}.`);
    builds[arch] = { sha256: await sha256(zip), size: fs.statSync(zip).size };
    log(`  ${path.basename(setup)} (${Math.round(fs.statSync(setup).size / 1024 / 1024)} MB), ${path.basename(zip)} (${Math.round(builds[arch].size / 1024 / 1024)} MB)`);
  }

  step('The update feed');
  fs.writeFileSync(path.join(outDir, 'windows.json'), `${JSON.stringify({ version, ...builds }, null, 2)}\n`);
  if (feed) {
    const merged = mergedFeed(feed, version, builds);
    fs.writeFileSync(path.join(outDir, FEED_NAME), `${JSON.stringify(merged, null, 2)}\n`);
    log(`  ${FEED_NAME}: ${feed.version} for Mac, ${version} for Windows`);
  } else log('  windows.json only (no --feed): the release\'s latest.json is unchanged');
  step(`Done: the files are in ${outDir}`);
  for (const f of fs.readdirSync(outDir)) log(`  ${f}`);
  log(`  The download links: ${arches.map((a) => setupName(a)).join(', ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => { console.error(`\nThe Windows release was not made: ${err?.message ?? err}`); process.exit(1); });
}
