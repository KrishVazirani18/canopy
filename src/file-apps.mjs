// Opening a file from Canopy (a link in a chat, a file a turn changed), and the per-type app the user picked for it
// in Settings → Chats. On a Mac an app is an .app bundle, opened with `open -a`; on Windows it is a program (.exe),
// started with the file as its one argument and no shell in between. Everything that would run rather than show is
// revealed in Finder or File Explorer instead (LAUNCH, LAUNCH_WIN).
import path from 'node:path';
import { stat, realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { REMOTE_REFUSED, mayTouch } from './core/remote-path.mjs';

const run = promisify(execFile);
const extensionPattern = /^\.[a-z0-9][a-z0-9_+-]{0,31}$/;
// Programs whose own name says little: the name people know them by.
const KNOWN_EXE = { code: 'Visual Studio Code', 'code - insiders': 'Visual Studio Code - Insiders', 'notepad++': 'Notepad++', winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint', acrord32: 'Adobe Acrobat Reader', acrobat: 'Adobe Acrobat', sublime_text: 'Sublime Text', idea64: 'IntelliJ IDEA', pycharm64: 'PyCharm', webstorm64: 'WebStorm', msedge: 'Microsoft Edge' };
const nameOf = (bundle) => {
  if (/\.exe$/i.test(bundle)) {
    const base = path.win32.basename(bundle).replace(/\.exe$/i, '');
    return KNOWN_EXE[base.toLowerCase()] ?? base;
  }
  return path.basename(bundle).replace(/\.app$/i, '');
};
const isBundleFor = (platform) => (p) => typeof p === 'string' && (platform === 'win32'
  ? path.win32.isAbsolute(p) && /^[a-z]:\\/i.test(p) && /\.exe$/i.test(p)
  : path.isAbsolute(p) && /\.app$/i.test(p));

// A click on a path must never run it. These are what macOS launches, installs or mounts rather than
// shows; so is any file whose default app is a terminal (a Unix executable always, and on many Macs
// every .sh). All of them are shown in Finder instead of being opened.
const LAUNCH = new Set([
  '.app', '.command', '.tool', '.terminal', '.workflow', '.action', '.service', '.pkg', '.mpkg', '.dmg', '.sparseimage', '.sparsebundle', '.iso',
  '.jar', '.scpt', '.scptd', '.applescript', '.shortcut', '.webloc', '.inetloc', '.fileloc', '.url', '.prefpane', '.saver', '.mobileconfig',
]);
const RUNNER_APP = /^(terminal|iterm2?|warp|ghostty|kitty|alacritty|wezterm|hyper|tabby|rio)$|launcher|installer/i;
// Windows: what Windows runs, installs, mounts or hands to a script host when it is opened, rather than showing it.
// Opening any of these from a link would run it, so they are shown in File Explorer instead. (Windows has no
// executable bit: the type alone says what opening does.)
export const LAUNCH_WIN = new Set([
  '.exe', '.com', '.scr', '.pif', '.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.ps1xml', '.psc1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ws',
  '.hta', '.msi', '.msp', '.mst', '.msix', '.msixbundle', '.appx', '.appxbundle', '.appinstaller', '.application', '.appref-ms', '.msc', '.cpl',
  '.lnk', '.url', '.website', '.scf', '.reg', '.inf', '.jar', '.gadget', '.chm', '.xll', '.xbap', '.iso', '.img', '.vhd', '.vhdx', '.diagcab',
  '.library-ms', '.settingcontent-ms', '.search-ms', '.searchconnector-ms', '.theme', '.themepack', '.deskthemepack', '.sys', '.dll', '.ocx', '.drv',
  '.cab', '.shb', '.shs', '.mof', '.ins', '.isp', '.crt', '.cer', '.der', '.p7b', '.pfx', '.p12', '.sh',
  // Run by the program installed for them: Python's launcher, Perl, Ruby, Java Web Start, the script hosts.
  '.py', '.pyw', '.pyz', '.pyzw', '.pyc', '.pyo', '.pl', '.rb', '.jnlp', '.wsc', '.sct', '.vb',
  '.ps2', '.ps2xml', '.psc2', '.msh', '.msh1', '.msh2', '.mshxml', '.msh1xml', '.msh2xml',
]);
// Windows: the scripts among them. Opened by a click they run, so they are revealed too; but an editor the user chose
// for one of these types (VS Code for .js) only shows the file, so with a rule of their own they open in it.
const SCRIPT_WIN = new Set(['.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.ps1xml', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ws', '.hta', '.reg', '.inf', '.sh',
  '.py', '.pyw', '.pl', '.rb', '.wsc', '.sct', '.vb', '.ps2', '.ps2xml', '.psc2', '.msh', '.msh1', '.msh2', '.mshxml', '.msh1xml', '.msh2xml', '.jnlp']);
// Windows: programs that are a terminal, a shell or a script host. A file opened "with" one of these is run.
const RUNNER_WIN = /^(cmd|powershell|pwsh|powershell_ise|wt|windowsterminal|conhost|openconsole|wscript|cscript|mshta|rundll32|regsvr32|msiexec|bash|wsl|sh|python[0-9.]*|pythonw|py|pyw|node|java|javaw|explorer)$|launcher|installer|setup/i;
// Windows: the programs among those that run the file they are given: shells, script hosts and interpreters. A type
// Windows opens with one of these is revealed, as is one whose command is the file itself ("%1", as for .exe and .bat).
// (Not explorer or rundll32: viewers are opened through them too.)
const INTERPRETER_WIN = /^(cmd|powershell|pwsh|wscript|cscript|mshta|msiexec|regsvr32|bash|wsl|sh|python[0-9.]*|pythonw[0-9.]*|py|pyw|node|deno|bun|java|javaw|javaws|perl|wperl|ruby|rubyw|php|php-win|tclsh[0-9.]*|wish[0-9.]*|lua[0-9.]*|rscript|%1|%l)$/i;
// Windows: the program a type opens with, as the registry says (the user's own choice first, then the type's class):
// its name without .exe, lowercase, or null when Windows does not say (an app from the Store, no command). Read with
// reg.exe, which answers in tens of milliseconds, and remembered for a minute.
// A value that is not set prints as "(value not set)", in the system's language: anything in parentheses is none.
const regValue = (out) => String(out ?? '').split(/\r?\n/).map((l) => /\sREG_(?:EXPAND_)?SZ\s+(.*)$/.exec(l)?.[1]?.trim())
  .find((v) => v && !/^\(.*\)$/.test(v)) ?? null;
export function programOf(command, env = process.env) {
  const cmd = String(command ?? '').replace(/%([^%]+)%/g, (m, k) => env[k] ?? env[k.toUpperCase()] ?? m).trim();
  const exe = cmd.startsWith('"') ? cmd.slice(1, cmd.indexOf('"', 1) > 0 ? cmd.indexOf('"', 1) : undefined) : cmd.split(/\s+/)[0];
  return exe ? path.win32.basename(exe).replace(/\.exe$/i, '').toLowerCase() : null;
}
export function windowsOpener({ exec = execFile, env = process.env, now = Date.now } = {}) {
  const reg = path.win32.join(env.SystemRoot || env.SYSTEMROOT || env.windir || 'C:\\Windows', 'System32', 'reg.exe');
  const query = (key, value) => new Promise((resolve) => {
    try {
      exec(reg, ['query', key, ...(value ? ['/v', value] : ['/ve'])], { timeout: 3000, windowsHide: true, encoding: 'utf8' },
        (err, out) => resolve(err ? null : regValue(out)));
    } catch { resolve(null); }
  });
  const cache = new Map();
  const lookup = async (ext) => {
    const progId = await query(`HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ext}\\UserChoice`, 'ProgId')
      ?? await query(`HKCR\\${ext}`);
    if (!progId || !/^[\w.\-+ ]+(\\[\w.\-+ ]+)?$/.test(progId)) return null;
    const verb = (await query(`HKCR\\${progId}\\shell`))?.split(',')[0]?.trim() || 'open';
    if (!/^[\w ]+$/.test(verb)) return null;
    const command = await query(`HKCR\\${progId}\\shell\\${verb}\\command`);
    return command ? programOf(command, env) : null;
  };
  return async (ext) => {
    if (!extensionPattern.test(ext)) return null;
    const hit = cache.get(ext);
    if (hit && now() - hit.at < 60_000) return hit.name;
    const name = await lookup(ext).catch(() => null);
    cache.set(ext, { name, at: now() });
    return name;
  };
}

const launches = (platform) => (platform === 'win32' ? (ext) => LAUNCH_WIN.has(ext) || LAUNCH.has(ext) : (ext) => LAUNCH.has(ext));
async function wouldRun(full, st, defaultAppName, platform, opener) {
  const real = await realpath(full).catch(() => full); // a link is opened as whatever it points to
  if ([full, real].some((p) => launches(platform)(path.extname(p).toLowerCase()))) return true;
  if (!st.isFile()) return false;
  // Windows: no executable bit. A type off the list is run when the program Windows opens it with is an interpreter
  // (a Tcl or Lua installed for its files); when Windows does not say, it opens in its app.
  if (platform === 'win32') {
    const ext = path.extname(real).toLowerCase();
    const program = ext && opener ? await opener(ext).catch(() => null) : null;
    return !!program && INTERPRETER_WIN.test(program);
  }
  if (!path.extname(real) && (st.mode & 0o111)) return true;
  // The name of the app macOS would open this file with.
  try { return RUNNER_APP.test(defaultAppName(pathToFileURL(real).href)); } catch { return false; }
}

async function checkProgram(exe) {
  if (!isBundleFor('win32')(exe)) throw new Error('Choose an app (a program ending in .exe).');
  const st = await stat(exe).catch(() => null);
  if (!st?.isFile()) throw new Error(`${nameOf(exe)} is unavailable. Choose another app in Settings → Chats.`);
  if (RUNNER_WIN.test(path.win32.basename(exe).replace(/\.exe$/i, ''))) throw new Error('Choose an app that opens documents.');
}

async function checkApplication(bundle, platform = process.platform) {
  if (platform === 'win32') return checkProgram(bundle);
  if (!isBundleFor(platform)(bundle)) throw new Error('Choose a Mac application.');
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  const info = await run('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plist]).catch(() => null);
  if (!info?.stdout.trim()) throw new Error(`${nameOf(bundle)} is unavailable. Choose another application in Settings → Chats.`);
  if ([nameOf(bundle), info.stdout.trim()].some((name) => RUNNER_APP.test(name))) {
    throw new Error('Choose an application that opens documents.');
  }
}

// Windows: the program, with the file as its one argument, as File Explorer's "Open with" does. No shell: nothing in
// the file's name is ever read as a command. It answers once the program has started (or could not be).
function startProgram(exe, file, spawnFn = spawn) {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error(`${nameOf(exe)} couldn’t open ${path.win32.basename(file)}.`));
    try {
      const child = spawnFn(exe, [file], { detached: true, stdio: 'ignore', cwd: path.win32.dirname(file) });
      child.once('error', failed);
      child.once('spawn', () => { child.unref(); resolve(); });
    } catch { failed(); }
  });
}

// Canopy-only overrides. The renderer supplies an extension, and the native application picker supplies the bundle
// (on Windows, the program). `system` in what the window gets names the system whose default the rest keep.
export function registerFileOpening(handle, { home, cwd, shell, defaultAppName, pickApp, load, save, platform = process.platform,
  opener = platform === 'win32' ? windowsOpener() : null,
  openWith = platform === 'win32' ? (exe, file) => startProgram(exe, file) : (bundle, file) => run('/usr/bin/open', ['-a', bundle, file]).catch(() => {
    throw new Error(`${nameOf(bundle)} couldn’t open ${path.basename(file)}.`);
  }) }) {
  const isBundle = isBundleFor(platform);
  const win = platform === 'win32';
  const rules = () => Object.fromEntries(Object.entries(load() ?? {}).filter(([ext, bundle]) => extensionPattern.test(ext) && isBundle(bundle)));
  const view = () => ({ apps: Object.fromEntries(Object.entries(rules()).map(([ext, bundle]) => [ext, nameOf(bundle)])), ...(win && { system: 'Windows' }) });
  handle('file-apps:list', view);
  handle('file-apps:set', async (extension, action) => {
    const ext = typeof extension === 'string' ? '.' + extension.trim().toLowerCase().replace(/^\./, '') : '';
    if (!extensionPattern.test(ext)) throw new Error('Enter a file extension, such as .pdf.');
    if (action !== 'choose' && action !== 'reset') throw new Error('Unknown file action.');
    if (action === 'choose' && launches(platform)(ext) && !(win && SCRIPT_WIN.has(ext))) throw new Error(`Canopy shows this file type in ${win ? 'File Explorer' : 'Finder'}.`);
    let bundle;
    if (action === 'choose') {
      bundle = await pickApp(ext);
      if (!bundle) return { ...view(), canceled: true };
      await checkApplication(bundle, platform);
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
    if (!st.isDirectory() || launches(platform)(path.extname(p).toLowerCase())) { shell.showItemInFolder(p); return { ok: true }; }
    const err = await shell.openPath(p);
    return err ? { ok: false, error: err } : { ok: true };
  });
  handle('path:open', async (p, folder, reveal) => {
    const userHome = home();
    let full = String(p).replace(win ? /^~(?=[\\/]|$)/ : /^~(?=\/|$)/, userHome);
    if (!path.isAbsolute(full)) full = path.resolve(folder || cwd() || userHome, full);
    // A link in a reply can name a file on another computer (\\host\share\x.pdf). On Windows even looking at one
    // offers that computer the user's sign-in, so a click on one is refused, unless it is inside the chat's own folder
    // or home on a server the user chose (core/remote-path.mjs). Always allowed on a Mac.
    const roots = [folder || cwd(), userHome];
    if (!mayTouch(full, roots, platform) || !mayTouch(String(p).trim(), roots, platform)) return { ok: false, error: REMOTE_REFUSED };
    let st = await stat(full).catch(() => null);
    if (!st && /:\d+(?::\d+)?$/.test(full)) {
      // Agent links often end in :line or :line:column. A literal filename still takes precedence.
      full = full.replace(/:\d+(?::\d+)?$/, '');
      st = await stat(full).catch(() => null);
    }
    if (!st) return { ok: false, missing: full };
    // Windows: a script with an editor chosen for its type opens in that editor; with none, it is revealed.
    const chosen = st.isFile() && rules()[path.extname(full).toLowerCase()];
    const edited = win && chosen && SCRIPT_WIN.has(path.extname(full).toLowerCase())
      && SCRIPT_WIN.has(path.extname(await realpath(full).catch(() => full)).toLowerCase());
    if (reveal || (!edited && await wouldRun(full, st, defaultAppName, platform, opener))) {
      shell.showItemInFolder(full);
      return { ok: true, path: full, revealed: true };
    }
    const bundle = chosen;
    if (bundle) {
      try {
        await checkApplication(bundle, platform);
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
