import path from 'node:path';
import { stat, realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const extensionPattern = /^\.[a-z0-9][a-z0-9_+-]{0,31}$/;
const nameOf = (bundle) => path.basename(bundle).replace(/\.app$/i, '');
const isBundle = (p) => typeof p === 'string' && path.isAbsolute(p) && /\.app$/i.test(p);

// A click on a path must never run it. These are what macOS launches, installs or mounts rather than
// shows; so is any file whose default app is a terminal (a Unix executable always, and on many Macs
// every .sh). All of them are shown in Finder instead of being opened.
const LAUNCH = new Set([
  '.app', '.command', '.tool', '.terminal', '.workflow', '.action', '.service', '.pkg', '.mpkg', '.dmg', '.sparseimage', '.sparsebundle', '.iso',
  '.jar', '.scpt', '.scptd', '.applescript', '.shortcut', '.webloc', '.inetloc', '.fileloc', '.url', '.prefpane', '.saver', '.mobileconfig',
]);
const RUNNER_APP = /^(terminal|iterm2?|warp|ghostty|kitty|alacritty|wezterm|hyper|tabby|rio)$|launcher|installer/i;
async function wouldRun(full, st, defaultAppName) {
  const real = await realpath(full).catch(() => full); // a link is opened as whatever it points to
  if ([full, real].some((p) => LAUNCH.has(path.extname(p).toLowerCase()))) return true;
  if (!st.isFile()) return false;
  if (!path.extname(real) && (st.mode & 0o111)) return true;
  // The name of the app macOS would open this file with.
  try { return RUNNER_APP.test(defaultAppName(pathToFileURL(real).href)); } catch { return false; }
}

async function checkApplication(bundle) {
  if (!isBundle(bundle)) throw new Error('Choose a Mac application.');
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  const info = await run('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plist]).catch(() => null);
  if (!info?.stdout.trim()) throw new Error(`${nameOf(bundle)} is unavailable. Choose another application in Settings → Chats.`);
  if ([nameOf(bundle), info.stdout.trim()].some((name) => RUNNER_APP.test(name))) {
    throw new Error('Choose an application that opens documents.');
  }
}

// Canopy-only overrides. The renderer supplies an extension, and the native application picker supplies the bundle.
export function registerFileOpening(handle, { home, cwd, shell, defaultAppName, pickApp, load, save,
  openWith = (bundle, file) => run('/usr/bin/open', ['-a', bundle, file]).catch(() => {
    throw new Error(`${nameOf(bundle)} couldn’t open ${path.basename(file)}.`);
  }) }) {
  const rules = () => Object.fromEntries(Object.entries(load() ?? {}).filter(([ext, bundle]) => extensionPattern.test(ext) && isBundle(bundle)));
  const view = () => ({ apps: Object.fromEntries(Object.entries(rules()).map(([ext, bundle]) => [ext, nameOf(bundle)])) });
  handle('file-apps:list', view);
  handle('file-apps:set', async (extension, action) => {
    const ext = typeof extension === 'string' ? '.' + extension.trim().toLowerCase().replace(/^\./, '') : '';
    if (!extensionPattern.test(ext)) throw new Error('Enter a file extension, such as .pdf.');
    if (action !== 'choose' && action !== 'reset') throw new Error('Unknown file action.');
    if (action === 'choose' && LAUNCH.has(ext)) throw new Error('Canopy shows this file type in Finder.');
    let bundle;
    if (action === 'choose') {
      bundle = await pickApp(ext);
      if (!bundle) return { ...view(), canceled: true };
      await checkApplication(bundle);
    }
    const next = rules(); // another type may have changed while the picker was open
    if (bundle) next[ext] = bundle;
    else delete next[ext];
    await save(next);
    return view();
  });

  handle('shell:reveal', async (p) => {
    const st = await stat(p).catch(() => null);
    if (!st) return { ok: false, missing: p };
    if (!st.isDirectory() || LAUNCH.has(path.extname(p).toLowerCase())) { shell.showItemInFolder(p); return { ok: true }; }
    const err = await shell.openPath(p);
    return err ? { ok: false, error: err } : { ok: true };
  });
  handle('path:open', async (p, folder, reveal) => {
    const userHome = home();
    let full = String(p).replace(/^~(?=\/|$)/, userHome);
    if (!path.isAbsolute(full)) full = path.resolve(folder || cwd() || userHome, full);
    let st = await stat(full).catch(() => null);
    if (!st && /:\d+(?::\d+)?$/.test(full)) {
      // Agent links often end in :line or :line:column. A literal filename still takes precedence.
      full = full.replace(/:\d+(?::\d+)?$/, '');
      st = await stat(full).catch(() => null);
    }
    if (!st) return { ok: false, missing: full };
    if (reveal || await wouldRun(full, st, defaultAppName)) {
      shell.showItemInFolder(full);
      return { ok: true, path: full, revealed: true };
    }
    const bundle = st.isFile() && rules()[path.extname(full).toLowerCase()];
    if (bundle) {
      try {
        await checkApplication(bundle);
        await openWith(bundle, full);
      } catch (error) {
        return { ok: false, error: error.message };
      }
      return { ok: true, path: full };
    }
    const err = await shell.openPath(full);
    return err ? { ok: false, error: err } : { ok: true, path: full };
  });
}
