// Makes a release of Canopy, start to finish (docs/RELEASING.md has the steps in plain words):
//
//   npm run release -- patch                       0.1.0 -> 0.1.1 (or: minor, major, or a version like 0.2.0)
//   npm run release -- patch --required "This update fixes sign-in. Restart to continue."
//                                                  the same, and every older Canopy must take it before it can be used
//   npm run release -- patch --dry-run             builds everything and publishes nothing: no commit, no tag, nothing online
//
// What it does, in order:
//   1. checks that a release can be made (a clean tree, room on the disk, and, unless --dry-run, gh signed in and a
//      public repository to publish to)
//   2. runs the tests
//   3. builds Canopy.app for that version and has the app check itself (src/selftest.mjs)
//   4. makes the three files of a release in dist/release:
//        Canopy.dmg              what people download. Always this name, so one link always gets the newest
//        Canopy-<v>-mac.zip      what a running Canopy updates itself from
//        latest.json             the update feed: the version, the zip's address, size and SHA-256, and the oldest
//                                version still allowed (minVersion). With --required that is this version; otherwise
//                                it is carried over from the release before, so a required update stays required
//   5. drafts the release notes from the commits since the last release (RELEASE_NOTES.md; --notes-file to use your own)
//   6. unless --dry-run: writes the version into package.json, commits and tags it, and publishes the release with gh
//
// An official release is built with the project's Canopy account (Google sign-in) and usage stats: their four values
// (src/build-config.mjs) are written into src/build-config.json, which git ignores. They come from the file named by
// CANOPY_BUILD_CONFIG, or from a src/build-config.json already there. Without them the release stops, so a build with
// no sign-in and no stats can never go out by mistake. --unofficial builds without them (a fork of one's own).
//
// Other options: --arch arm64 (Apple silicon only), --out <folder>, --skip-tests, --previous-feed <file or address>
// (where to read the release before from; the default is the published feed).
//
// Windows is a second step, on a Windows machine: once this release is published, the release-windows workflow
// (.github/workflows/release-windows.yml, scripts/release-windows.mjs) builds the Windows app and installer, adds them
// to the same release, and puts their entry into its latest.json (withWindows). Until then the feed keeps the Windows
// entry of the release before (makeFeed's `windows`), so Windows PCs stay on the version they have.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DMG_NAME, FEED_NAME, PRODUCT_NAME, RELEASE_REPO, UPDATE_ARCHES, WINDOWS_ARCHES, downloadUrl, feedUrl, winZipUrl, zipName, zipUrl } from '../src/app-info.mjs';
import { parseFeed } from '../src/core/app-update.mjs';
import { compareVersions } from '../src/core/upkeep.mjs';
import { readBuildFile } from '../src/build-config.mjs';
import { buildApp } from './build-app.mjs';
import { makeDmg } from './make-dmg.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = /^\d+\.\d+\.\d+$/;
const NEEDS_GB = 3; // the two halves of a universal app, the app, the zip and the disk image, all at once
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...opts }).toString().trim();
const attempt = (cmd, args, opts) => { try { return { ok: true, out: sh(cmd, args, opts) }; } catch (err) { return { ok: false, out: `${err?.stdout ?? ''}${err?.stderr ?? ''}`.trim() || String(err?.message ?? err) }; } };
const log = (m) => console.log(m);
const step = (m) => console.log(`\n${m}`);
/** A path as short as it can be said: from here when it is under here, else in full. */
const shown = (p) => { const rel = path.relative(process.cwd(), p); return rel && !rel.startsWith('..') ? rel : p; };

/** 0.1.0 + patch -> 0.1.1. A full version is taken as it is. */
export function nextVersion(current, how) {
  if (VERSION.test(how)) return how;
  const [major, minor, patch] = current.split('.').map(Number);
  if (how === 'major') return `${major + 1}.0.0`;
  if (how === 'minor') return `${major}.${minor + 1}.0`;
  if (how === 'patch') return `${major}.${minor}.${patch + 1}`;
  return null;
}

/**
 * Release notes from commit subjects, in plain words: what is new, what was fixed, what got faster. Commits that
 * change nothing a person would notice (chores, docs, tests, refactors, the release commits themselves) are left out.
 */
export function draftNotes(subjects) {
  const groups = { New: [], Fixed: [], Faster: [] };
  for (const subject of subjects) {
    const m = /^(feat|fix|perf)(?:\([^)]*\))?!?:\s*(.+)$/.exec(subject.trim());
    if (!m) continue;
    const text = m[2].replace(/^./, (c) => c.toUpperCase()).replace(/\.$/, '');
    groups[m[1] === 'feat' ? 'New' : m[1] === 'fix' ? 'Fixed' : 'Faster'].push(text);
  }
  const parts = Object.entries(groups).filter(([, lines]) => lines.length).map(([title, lines]) => `${title}\n${lines.map((l) => `- ${l}`).join('\n')}`);
  return parts.join('\n\n') || 'Small fixes and improvements.';
}

/**
 * The feed for a release. `previous`: the feed of the release before (or null), whose floor is carried over.
 * `windows`: the Windows entry to keep (the release before's, until this release's Windows app is added).
 */
export function makeFeed({ version, notes, zip, zips, required, previous, repo, windows }) {
  const floor = required ? { minVersion: version, minMessage: required }
    : previous?.minVersion ? { minVersion: previous.minVersion, minMessage: previous.minMessage || null }
    : { minVersion: null, minMessage: null };
  // zipUrl is the universal app, for every Canopy that came before per-Mac zips; `zips` is one per kind of Mac, half the size.
  const perMac = zips && Object.keys(zips).length
    ? { zips: Object.fromEntries(Object.entries(zips).map(([arch, z]) => [arch, { url: zipUrl(version, repo, arch), sha256: z.sha256, size: z.size }])) }
    : {};
  return { version, notes: notes.slice(0, 4000), zipUrl: zipUrl(version, repo), zipSha256: zip.sha256, zipSize: zip.size, ...perMac, ...floor, ...(windows && { windows }), publishedAt: new Date().toISOString() };
}

/**
 * A feed's Windows entry, checked: { version, minVersion?, minMessage?, x64?: { url, sha256, size }, arm64? }, or null
 * when there is none or it is not whole. It is a key of its own: the Canopy for Mac already in the field reads zipUrl
 * and zips[arch] and never looks at it. Its floor (minVersion, minMessage) is its own, set when a Windows app was added
 * (withWindows), and kept as it is when a Mac release carries the entry over: a Mac release's "required" asks nothing
 * of Windows until that release's Windows app is there to take.
 */
export function windowsEntry(feed) {
  const w = feed && typeof feed === 'object' ? feed.windows : null;
  if (!w || typeof w !== 'object' || typeof w.version !== 'string' || !VERSION.test(w.version)) return null;
  const builds = {};
  for (const arch of WINDOWS_ARCHES) {
    const b = w[arch];
    if (b && typeof b.url === 'string' && /^https:\/\//.test(b.url) && /^[0-9a-f]{64}$/.test(String(b.sha256)) && Number.isSafeInteger(b.size) && b.size > 0) builds[arch] = { url: b.url, sha256: b.sha256, size: b.size };
  }
  if (!Object.keys(builds).length) return null;
  const floor = typeof w.minVersion === 'string' && VERSION.test(w.minVersion) ? { minVersion: w.minVersion, minMessage: typeof w.minMessage === 'string' ? w.minMessage : null } : {};
  return { version: w.version, ...floor, ...builds };
}

/**
 * The feed with this release's Windows app in it: `builds` is { x64: { sha256, size }, arm64 }, the zips made by
 * scripts/release-windows.mjs. The Windows app can be the feed's version or older (a Mac release went out and its
 * Windows build is still to come), never newer: there would be no release for it.
 *
 * The entry's floor: when the Windows app is the feed's own version, the release's floor (its "required", or the one
 * it carried over), since this is that release on Windows. When it is older, the floor the Windows entry already had,
 * unchanged: the newer release's floor and words are about a version Windows cannot download.
 */
export function withWindows(feed, { version, builds, repo }) {
  if (!VERSION.test(String(version))) throw new Error(`"${version}" is not a version like 0.1.0.`);
  if (compareVersions(version, feed.version) === 1) throw new Error(`The feed is for ${feed.version}: it cannot offer Windows ${version}, which has no release yet.`);
  const before = windowsEntry(feed);
  const own = version === feed.version ? feed : before;
  const entry = { version };
  if (own?.minVersion && VERSION.test(own.minVersion)) Object.assign(entry, { minVersion: own.minVersion, minMessage: own.minMessage || null });
  for (const arch of WINDOWS_ARCHES) if (builds[arch]) entry[arch] = { url: winZipUrl(version, repo, arch), sha256: builds[arch].sha256, size: builds[arch].size };
  if (!windowsEntry({ windows: entry })) throw new Error('There is no whole Windows build to add to the feed.');
  return { ...feed, windows: entry };
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});

/** The feed of the release before this one: from a file, an address, or what is published now. Null when there is none. */
async function previousFeed(from, { dryRun }) {
  const where = from ?? feedUrl();
  try {
    let text;
    if (/^https?:/.test(where)) {
      const res = await fetch(where, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
      if (res.status === 404) return null; // nothing published yet
      if (!res.ok) throw new Error(`${where} answered ${res.status}`);
      text = await res.text();
    } else text = fs.readFileSync(path.resolve(where), 'utf8');
    const feed = parseFeed(text, { feedUrl: /^https?:/.test(where) ? where : 'https://localhost/', sameFolder: !/^https:/.test(where), platform: 'darwin' });
    if (!feed) throw new Error(`${where} is not a feed`);
    // Its Windows entry is kept as it is, so Windows PCs stay on their version until this release's Windows app is added.
    let windows = null;
    try { windows = windowsEntry(JSON.parse(text)); } catch { /* none */ }
    return { ...feed, windows };
  } catch (err) {
    // Not knowing the release before could drop a required update's floor: only a dry run goes on without it.
    if (!dryRun) throw new Error(`The feed of the release before could not be read (${err?.message ?? err}). Try again, or name it with --previous-feed.`);
    log(`  (the feed of the release before could not be read: ${err?.message ?? err}. A dry run goes on without it.)`);
    return null;
  }
}

const BUILD_CONFIG = path.join(ROOT, 'src', 'build-config.json');

/**
 * The project's sign-in and stats values for this build, from the file named by CANOPY_BUILD_CONFIG or the
 * src/build-config.json already there. Throws when an official release would go out without all four.
 * `unofficial`: build without them. Returns the four values, or null for an unofficial build. Writes nothing.
 */
export function loadBuildConfig({ unofficial = false, source = process.env.CANOPY_BUILD_CONFIG, target = BUILD_CONFIG } = {}) {
  if (unofficial) return null;
  const from = source ? path.resolve(source) : target;
  let text;
  try { text = fs.readFileSync(from, 'utf8'); } catch {
    throw new Error(`An official release needs the project's sign-in and stats values, and ${source ? `${shown(from)} could not be read` : 'none were found'}.\n  Point CANOPY_BUILD_CONFIG at the file that holds them (src/build-config.mjs lists the four), or pass --unofficial for a build without them.`);
  }
  const values = readBuildFile(() => text);
  const missing = Object.entries(values).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`${shown(from)} is missing ${missing.join(', ')}. An official release needs all four (src/build-config.mjs).`);
  return values;
}

/**
 * Puts the values in place for the build (src/build-config.json; null: no file, so no stale one rides along) and
 * returns how to put things back as they were. Done only around the build: the tests run without the file, as in a
 * copy built from source.
 */
export function placeBuildConfig(values, target = BUILD_CONFIG) {
  const before = fs.existsSync(target) ? fs.readFileSync(target) : null;
  if (values) fs.writeFileSync(target, `${JSON.stringify(values, null, 2)}\n`, { mode: 0o600 });
  else fs.rmSync(target, { force: true });
  return () => { if (before) fs.writeFileSync(target, before, { mode: 0o600 }); else fs.rmSync(target, { force: true }); };
}

/** Is `file` (a path inside the app, like src/build-config.json) packed into the app's app.asar? */
async function asarHas(app, file) {
  try {
    const asar = await import('@electron/asar');
    const list = (asar.listPackage ?? asar.default?.listPackage)(path.join(app, 'Contents', 'Resources', 'app.asar'), { isPack: false });
    return list.some((p) => p.replace(/^[/\\]+/, '') === file);
  } catch { return false; }
}

/** Runs the built app's check of itself. Throws with what failed. `official`: it must have sign-in and stats. */
async function selfTest(app, { official = false } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-selftest-'));
  try {
    const out = await new Promise((resolve, reject) => {
      const child = spawn(path.join(app, 'Contents', 'MacOS', PRODUCT_NAME), [], { env: { ...process.env, CANOPY_USER_DATA: data, CANOPY_SELFTEST: '1', ...(official ? { CANOPY_SELFTEST_OFFICIAL: '1' } : {}) }, stdio: ['ignore', 'pipe', 'ignore'] });
      let text = '';
      child.stdout.on('data', (d) => { text += d; });
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('the app did not finish checking itself within three minutes')); }, 180_000);
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      child.on('exit', () => { clearTimeout(timer); resolve(text); });
    });
    let report;
    try { report = JSON.parse(out.slice(out.indexOf('{'))); } catch { throw new Error('the app started but did not report (it may have crashed on the way up)'); }
    const failed = report.checks.filter((c) => !c.ok);
    if (failed.length) throw new Error(failed.map((c) => `${c.name}: ${c.detail}`).join('\n  '));
    return report;
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
}

async function main(argv) {
  const flag = (name) => argv.includes(name);
  const option = (name) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
  const unofficial = flag('--unofficial');
  const valued = ['--required', '--notes-file', '--arch', '--out', '--previous-feed'];
  const how = argv.find((a, i) => !a.startsWith('--') && !valued.includes(argv[i - 1]));
  const dryRun = flag('--dry-run');
  const required = option('--required')?.replace(/\s+/g, ' ').trim();
  const outDir = path.resolve(ROOT, option('--out') ?? path.join('dist', 'release'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = how ? nextVersion(pkg.version, how) : null;
  if (!version) throw new Error('Say which release to make: patch, minor, major, or a version like 0.2.0.\n  npm run release -- patch [--required "message"] [--dry-run]');
  if (flag('--required') && !required) throw new Error('--required needs the words people will read, for example:\n  --required "This update fixes sign-in. Restart to continue."');
  if (required && required.length > 300) throw new Error('The --required message is longer than 300 characters. One or two short sentences.');
  const tag = `v${version}`;
  console.log(`Canopy ${version}${required ? ' (required)' : ''}${dryRun ? ' · dry run: nothing is committed, tagged or published' : ''}`);

  // ---- 1. can a release be made ----
  step('Checking');
  if (process.platform !== 'darwin') throw new Error('Releases are made on a Mac.');
  const free = fs.statfsSync(ROOT);
  const freeGb = (free.bavail * free.bsize) / 1024 ** 3;
  if (freeGb < NEEDS_GB) throw new Error(`Only ${freeGb.toFixed(1)} GB free on this disk. A release needs about ${NEEDS_GB} GB while it builds.`);
  if (compareVersions(version, pkg.version) !== 1 && !dryRun) throw new Error(`${version} is not newer than ${pkg.version}, the version in package.json.`);
  const dirty = sh('git', ['status', '--porcelain']);
  const tagExists = attempt('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).ok;
  const origin = attempt('git', ['remote', 'get-url', 'origin']).out;
  const originIsReleaseRepo = new RegExp(`[:/]${RELEASE_REPO.replace('/', '\\/')}(\\.git)?$`, 'i').test(origin);
  if (!dryRun) {
    if (dirty) throw new Error('There are changes that are not committed. Commit them (or put them aside) first:\n' + dirty);
    if (tagExists) throw new Error(`The tag ${tag} already exists. Pick the next version.`);
    if (!attempt('gh', ['auth', 'status']).ok) throw new Error('gh is not signed in. Run: gh auth login');
    const repo = attempt('gh', ['repo', 'view', RELEASE_REPO, '--json', 'visibility', '--jq', '.visibility']);
    if (!repo.ok) throw new Error(`${RELEASE_REPO} could not be found on GitHub. Releases are published there (src/app-info.mjs).`);
    if (repo.out !== 'PUBLIC') throw new Error(`${RELEASE_REPO} is ${repo.out.toLowerCase()}. Nobody could download a release from it, and the update feed would not be readable. Releases start once the public repository exists (docs/RELEASING.md, "The launch").`);
    if (attempt('gh', ['release', 'view', tag, '--repo', RELEASE_REPO]).ok) throw new Error(`${RELEASE_REPO} already has a release ${tag}.`);
  } else if (dirty) log('  (there are uncommitted changes: fine for a dry run, a real release refuses)');
  log(`  ${freeGb.toFixed(1)} GB free · publishing to ${RELEASE_REPO}${dryRun ? ' (not today)' : ''}`);
  const buildConfig = loadBuildConfig({ unofficial });
  const official = !!buildConfig;
  log(official ? '  with the Canopy account (Google sign-in) and usage stats' : '  unofficial: no Canopy account and no usage stats in this build');

  const previous = await previousFeed(option('--previous-feed'), { dryRun });
  if (previous && compareVersions(version, previous.version) !== 1 && !dryRun) throw new Error(`${version} is not newer than ${previous.version}, which is already published.`);
  log(previous ? `  the release before: ${previous.version}${previous.minVersion ? `, oldest allowed ${previous.minVersion}` : ''}` : '  no release before this one');

  // ---- 2. tests ----
  if (!flag('--skip-tests')) {
    step('Running the tests');
    for (const script of ['typecheck', 'test']) {
      const r = attempt('npm', ['run', '--silent', script]);
      if (!r.ok) throw new Error(`npm run ${script} failed:\n${r.out.split('\n').slice(-30).join('\n')}`);
      log(`  npm run ${script}: passed`);
    }
    // Names used but defined nowhere fail only when their line runs, which can be at startup (scripts/check-names.mjs).
    const names = attempt(process.execPath, [path.join(ROOT, 'scripts', 'check-names.mjs')]);
    if (!names.ok) throw new Error(names.out);
    log('  no undefined names: passed');
  }

  // ---- 3. the app ----
  step('Building');
  const restore = placeBuildConfig(buildConfig);
  let built;
  try { built = await buildApp({ version, arch: option('--arch'), log: (m) => log(`  ${m}`) }); } finally { restore(); }
  step('The app checks itself');
  const report = await selfTest(built.app, { official });
  log(`  ${report.checks.length} checks passed on ${report.arch} (Electron ${report.electron})`);
  // One app per kind of Mac as well, for updates half the size (a universal release only: --arch builds one already).
  // Each is built, signed and notarized on its own. The one for this Mac checks itself like the universal one; the
  // other is checked for its architecture and its signature (it can't be started here without Rosetta).
  const thin = {};
  if (!option('--arch')) {
    for (const arch of UPDATE_ARCHES) {
      step(`Building the ${arch === 'arm64' ? 'Apple silicon' : 'Intel'} app`);
      const back = placeBuildConfig(buildConfig); // the same sign-in and stats values as the universal app
      let b;
      try { b = await buildApp({ version, arch, outDir: path.join(ROOT, 'dist', `thin-${arch}`), skipUi: true, log: (m) => log(`  ${m}`) }); } finally { back(); }
      if (official && !(await asarHas(b.app, 'src/build-config.json'))) throw new Error(`The ${arch} app was built without the sign-in and stats values.`);
      const archs = sh('/usr/bin/lipo', ['-archs', path.join(b.app, 'Contents', 'MacOS', PRODUCT_NAME)]);
      const lipoName = { arm64: 'arm64', x64: 'x86_64' }[arch]; // what macOS calls each architecture
      if (archs !== lipoName) throw new Error(`The ${arch} app holds ${archs || 'nothing'}, not ${lipoName} alone.`);
      if (!attempt('/usr/bin/codesign', ['--verify', '--deep', '--strict', b.app]).ok) throw new Error(`The ${arch} app's signature does not check out.`);
      if (arch === process.arch) { const r = await selfTest(b.app, { official }); log(`  ${r.checks.length} checks passed on ${r.arch}`); }
      else log(`  ${arch} only, signature intact`);
      thin[arch] = b.app;
    }
  }

  // ---- 4. the files of a release ----
  step('Making the release files');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const zipFile = path.join(outDir, zipName(version));
  sh('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', built.app, zipFile]);
  const zip = { sha256: await sha256(zipFile), size: fs.statSync(zipFile).size };
  log(`  ${path.basename(zipFile)} (${Math.round(zip.size / 1024 / 1024)} MB)`);
  const zips = {}, thinZips = [];
  for (const [arch, app] of Object.entries(thin)) {
    const f = path.join(outDir, zipName(version, arch));
    sh('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, f]);
    zips[arch] = { sha256: await sha256(f), size: fs.statSync(f).size };
    thinZips.push(f);
    log(`  ${path.basename(f)} (${Math.round(zips[arch].size / 1024 / 1024)} MB)`);
  }
  const { dmg } = makeDmg({ app: built.app, out: path.join(outDir, DMG_NAME), log: (m) => log(`  ${m}`) });

  // ---- 5. notes and the feed ----
  const lastTag = attempt('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*']);
  const subjects = sh('git', ['log', '--no-merges', '--pretty=%s', ...(lastTag.ok ? [`${lastTag.out}..HEAD`] : ['-n', '200'])]).split('\n').filter(Boolean);
  const notesFile = option('--notes-file');
  const notes = notesFile ? fs.readFileSync(path.resolve(notesFile), 'utf8').trim() : lastTag.ok ? draftNotes(subjects) : 'The first release of Canopy.';
  const feed = makeFeed({ version, notes, zip, zips, required, previous, windows: previous?.windows ?? null });
  if (!parseFeed(JSON.stringify(feed), { platform: 'darwin' })) throw new Error('The feed this would publish is not one Canopy accepts. Nothing was published.');
  const feedFile = path.join(outDir, FEED_NAME);
  fs.writeFileSync(feedFile, `${JSON.stringify(feed, null, 2)}\n`);
  // Until Canopy is signed with a Developer ID, the release says how to open it the first time.
  const firstOpen = built.signed === 'adhoc'
    ? '\n\n---\n\nOpening Canopy for the first time: macOS will say it cannot check Canopy for malicious software. Click Done, open System Settings > Privacy & Security, scroll down to "Canopy was blocked" and click Open Anyway. After that Canopy opens normally and keeps itself up to date.'
    : '';
  const body = `${notes}${required ? `\n\nThis update is required: older versions of Canopy ask to update before they can be used.` : ''}${firstOpen}\n`;
  const notesOut = path.join(outDir, 'RELEASE_NOTES.md');
  fs.writeFileSync(notesOut, body);
  step('Release notes');
  log(notes.split('\n').map((l) => `  ${l}`).join('\n'));
  step('The update feed');
  log(JSON.stringify(feed, null, 2).split('\n').map((l) => `  ${l}`).join('\n'));

  // ---- 6. publish ----
  const assets = [dmg, zipFile, ...thinZips, feedFile];
  const create = ['release', 'create', tag, ...assets, '--repo', RELEASE_REPO, '--title', `${PRODUCT_NAME} ${version}`, '--notes-file', notesOut, '--latest',
    ...(originIsReleaseRepo ? ['--verify-tag'] : [])];
  if (dryRun) {
    step('Dry run: stopping here');
    log(`  Not done: package.json to ${version}, the commit "release: ${tag}", the tag ${tag}${originIsReleaseRepo ? ', git push' : ''}`);
    log(`  Not run:  gh ${create.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
    log(`  The files are in ${shown(outDir)}. To rehearse the update with them, see docs/RELEASING.md ("Rehearse an update").`);
    return;
  }
  step('Publishing');
  sh('npm', ['version', version, '--no-git-tag-version']);
  sh('git', ['commit', '-am', `release: ${tag}`]);
  sh('git', ['tag', tag]);
  log(`  committed and tagged ${tag}`);
  // The tag has to exist where the release is made. When this checkout's origin is the release repository, push the
  // commit and the tag there; otherwise GitHub makes the tag itself on that repository's default branch.
  if (originIsReleaseRepo) { sh('git', ['push', 'origin', 'HEAD']); sh('git', ['push', 'origin', tag]); log('  pushed'); }
  try { sh('gh', create); } catch (err) {
    throw new Error(`The release was built, committed and tagged, but publishing failed:\n${err?.stderr ?? err}\nTo try publishing again:\n  gh ${create.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
  }
  log(`  published: https://github.com/${RELEASE_REPO}/releases/tag/${tag}`);
  log(`  download:  ${downloadUrl()}`);
  log(`  Windows:   run the release-windows workflow for ${version} to add the Windows app (docs/RELEASING.md, "Windows")`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => { console.error(`\nNo release was made: ${err?.message ?? err}`); process.exit(1); });
}
