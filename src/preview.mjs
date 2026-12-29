// Document preview: a file a chat made, shown beside the chat and reloaded each time it changes, so iterating on a
// case study, a résumé or a deck never means leaving for Finder.
//
// This is main's half. The window decides which files a turn made (from the turn's tool calls, see
// renderer/src/lib/preview.ts) and asks here which of them are real, showable and new; everything about how one is
// drawn lives in the window.
//
//   kindOf(file)                     what a file is shown as: 'pdf', 'image', 'office', 'html', 'markdown', 'table',
//                                    'text', 'video', 'audio', or null (code, archives, apps: never previewed)
//   createPreview({ dir, run, send })
//     .files(list, cwd, since)       the showable files of a turn: those named outright (an edit, show_file) when
//                                    they exist, and those only mentioned (a command's output, a script's text) when
//                                    they also changed since the turn began (`fresh`; `made` when it is new since
//                                    then). Each one seen is kept as a version
//     .versions(file)                the versions kept of one file, oldest first; the file as it is now is the last
//     .office(file)                  a Word, PowerPoint, Excel, Pages, Keynote or Numbers file as HTML, by macOS's
//                                    own Quick Look (qlmanage), cached by the file's path and time. On Windows, a
//                                    page holding the picture Windows itself draws of the file (`thumbnail`: the
//                                    same one File Explorer shows), first page only, when it is big enough to read
//     .text(file)                    a Markdown, CSV or text file's words (up to TEXT_CAP)
//     .watch(file)                   tells the window ('preview:changed') when the file on screen changes; one at a time
//     .serve(url)                    a canopy-preview:// address, as the file it stands for (or null):
//                                    canopy-preview://local/<path>, or canopy-preview://reply/?path=<path> for a
//                                    picture in a reply (pictures only, never one on another computer)
//
// Pages (HTML, and Office files as Quick Look's HTML) are framed from canopy-preview://local/<path>, an address of
// their own: a different origin from the window's file:// one, so a page can run its scripts and load its pictures
// beside it without reaching Canopy. Only folders the preview was asked to show are served (`allowed`).
// Versions are copies Canopy keeps in its own folder (<userData>/Preview), up to KEEP per file and only for files up
// to COPY_CAP: the agent overwrites the same file every turn, and stepping back to an earlier one has to show what it
// was then. A version is named by the file's modified time, so the same file seen twice is kept once.
// On Windows a path on another computer (\\host\share\x.pdf, and every other spelling: core/remote-path.mjs) is
// never looked at because a chat named it: even asking whether it exists hands that computer the user's Windows
// sign-in. Only one inside the chat's own folder or the home folder, when that is on a server, is shown.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat as fsStat, writeFile } from 'node:fs/promises';
import { watch as fsWatch } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mayTouch, remotePath } from './core/remote-path.mjs';

const KINDS = {
  pdf: 'pdf',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', avif: 'image',
  docx: 'office', doc: 'office', rtf: 'office', pptx: 'office', ppt: 'office', xlsx: 'office', xls: 'office',
  pages: 'office', key: 'office', numbers: 'office', odt: 'office', odp: 'office', ods: 'office',
  html: 'html', htm: 'html',
  md: 'markdown', markdown: 'markdown',
  csv: 'table', tsv: 'table',
  txt: 'text',
  mp4: 'video', mov: 'video', m4v: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', ogg: 'audio',
};

/** What a file is shown as, by its extension; null when it is never previewed. */
export function kindOf(file) {
  const ext = path.extname(String(file ?? '')).slice(1).toLowerCase();
  return Object.hasOwn(KINDS, ext) ? KINDS[ext] : null;
}

export const KEEP = 20;
export const COPY_CAP = 100 * 1024 * 1024;
export const TEXT_CAP = 2 * 1024 * 1024;
const SLACK_MS = 2000; // a file written in the second before the turn's own clock started still counts

export const PREVIEW_SCHEME = 'canopy-preview';
/** The canopy-preview:// address of a file on disk. */
export const frameUrl = (full) => `${PREVIEW_SCHEME}://local${pathToFileURL(full).pathname}`;

const hashOf = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);

/** Places a file mentioned in passing never comes from: scratch folders, app data, the agents' own folders (where
 *  the agents keep tool output, screenshots and working notes), dependencies. Generated images are the exception. */
const SCRATCH = process.platform === 'win32' ? [os.tmpdir()] : [os.tmpdir(), '/tmp', '/private/tmp', '/private/var/folders', '/var/folders'];
// Where apps keep their own data in the home folder: ~/Library on a Mac, AppData (Roaming and Local) on Windows.
const APP_DATA = { darwin: 'Library', win32: 'AppData' };
const MADE_THERE = [
  /\/\.codex\/generated_images\//,
  /\/\.gemini\/antigravity\/brain\/[^/]+\/(?!uploaded_|media_)[^/]+_\d{13}\.png$/,
];
function scratch(full, home, tmp, platform) {
  const sep = platform === 'win32' ? '\\' : '/';
  // Windows does not tell C:\Users from c:\users, so neither does this there.
  const same = platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const under = (folder) => same(full).startsWith(same(folder.endsWith(sep) ? folder : `${folder}${sep}`));
  if (tmp.some(under)) return true;
  if (home && [APP_DATA[platform] ?? 'Library', '.claude', '.codex', '.gemini'].some((d) => under(path.join(home, d)))) {
    const portable = platform === 'win32' ? full.replaceAll('\\', '/').toLowerCase() : full;
    return !MADE_THERE.some((re) => re.test(portable));
  }
  // Windows paths are written with backslashes, so either kind of slash marks a folder there.
  return platform === 'win32'
    ? /[\\/](node_modules|\.git|\.next|dist|build|\.venv|__pycache__)[\\/]/i.test(full)
    : /\/(node_modules|\.git|\.next|dist|build|\.venv|__pycache__)\//.test(full);
}

// Windows: the smallest picture of an Office file worth showing as its first page, on its long side, in pixels.
// Smaller ones (a thumbnail saved in the file) are too small to read: the window says there is no preview instead.
export const MIN_PICTURE = 400;
/** A PNG's width and height, from its header, or null when the bytes are not a PNG. */
export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || buf.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n' || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// The page an Office file is shown as on Windows: the picture Windows drew of it, and a quiet line saying it is the
// first page only, so nobody takes it for the whole document.
const picturePage = (name) => `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(name)}</title><style>
html,body{margin:0;background:#fff;font:12px system-ui,"Segoe UI",sans-serif;color:#6b6b6b}
img{display:block;max-width:100%;height:auto;margin:16px auto 8px;box-shadow:0 0 0 1px rgba(0,0,0,.08)}
p{text-align:center;margin:0 0 16px}
</style></head><body><img src="page.png" alt=""><p>The first page. Open it to see all of it.</p></body></html>`;

/**
 * `thumbnail(file, { width, height })` (Windows): the picture Windows draws of a file, as PNG bytes, or null when it
 * has none. main.mjs passes Electron's nativeImage.createThumbnailFromPath, which asks Windows' own thumbnail cache
 * and gives nothing (never a file-type icon) for a file no installed app knows how to draw.
 */
// `stat` is a test seam: which paths the preview asks the disk about.
export function createPreview({ dir, run, send, thumbnail = null, home = os.homedir(), platform = process.platform, scratchDirs = SCRATCH, stat = fsStat } = {}) {
  const versionsDir = path.join(dir, 'versions');
  const officeDir = path.join(dir, 'office');

  const allowed = new Set([path.normalize(dir)]);
  const allow = (folder) => { allowed.add(path.normalize(folder)); };

  // Windows: remote files files() let through (inside the chat's folder or home), by their key. The calls that follow
  // for one (versions, office, text, watch) name no folder, so they go by this.
  const vetted = new Set();
  const keyOf = (full) => (platform === 'win32' ? full.toLowerCase() : full);
  const touchable = (full, cwd) => {
    if (mayTouch(full, [cwd, home], platform)) return true;
    return vetted.has(keyOf(full));
  };

  const resolve = (p, cwd) => {
    let full = String(p ?? '').trim();
    // A file:// address on Windows has the drive after a slash (file:///C:/Users/…): Node's own reading of it is
    // the only one that gives the path back. A Mac keeps the plain cut it always had.
    if (platform === 'win32' && /^file:\/\//i.test(full)) { try { full = fileURLToPath(full, { windows: true }); } catch { return null; } }
    full = full.replace(/^file:\/\//, '').replace(platform === 'win32' ? /^~(?=[\\/]|$)/ : /^~(?=\/|$)/, home);
    if (!full) return null;
    // Another computer's path is absolute as written: kept in Windows' own spelling, for touchable() to judge.
    if (remotePath(full, platform)) return path.win32.normalize(full);
    if (!path.isAbsolute(full)) full = path.resolve(cwd || home, full);
    return path.normalize(full);
  };

  // Keeps a copy of the file as it is now, unless one of this moment is kept already. Never throws.
  async function keep(full, st) {
    if (st.size > COPY_CAP) return;
    const folder = path.join(versionsDir, hashOf(full));
    const name = `${Math.round(st.mtimeMs)}${path.extname(full).toLowerCase()}`;
    try {
      await mkdir(folder, { recursive: true });
      const have = await readdir(folder);
      if (have.includes(name)) return;
      await copyFile(full, path.join(folder, name));
      await writeFile(path.join(folder, 'file.txt'), full);
      const old = have.filter((f) => f !== 'file.txt').sort((a, b) => parseInt(a) - parseInt(b));
      for (const f of old.slice(0, Math.max(0, old.length + 1 - KEEP))) await rm(path.join(folder, f), { force: true });
    } catch { /* a version not kept only means one fewer to step back to */ }
  }

  /**
   * `list`: [{ path, named }] — named: an edit or show_file gave this exact file, so it counts whenever it exists.
   * The rest only count when they changed after `since` (ms) and are not in a scratch folder.
   */
  async function files(list, cwd, since = 0) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(list) ? list.slice(0, 200) : []) {
      const full = resolve(item?.path, cwd);
      if (!full || seen.has(full)) continue;
      seen.add(full);
      const kind = kindOf(full);
      if (!kind) continue;
      if (!mayTouch(full, [cwd, home], platform)) continue;
      const st = await stat(full).catch(() => null);
      if (!st?.isFile()) continue;
      if (remotePath(full, platform)) vetted.add(keyOf(full));
      const fresh = st.mtimeMs >= since - SLACK_MS;
      if (!item.named && (!fresh || scratch(full, home, scratchDirs, platform))) continue;
      await keep(full, st);
      out.push({ path: full, name: path.basename(full), kind, mtime: Math.round(st.mtimeMs), size: st.size, fresh, made: fresh && st.birthtimeMs >= since - SLACK_MS });
    }
    return out;
  }

  async function versions(file) {
    const full = resolve(file);
    if (!full || !kindOf(full) || !touchable(full)) return [];
    const st = await stat(full).catch(() => null);
    if (st?.isFile()) await keep(full, st);
    const folder = path.join(versionsDir, hashOf(full));
    const names = (await readdir(folder).catch(() => [])).filter((f) => f !== 'file.txt').sort((a, b) => parseInt(a) - parseInt(b));
    allow(path.dirname(full));
    const list = names.map((f) => ({ mtime: parseInt(f), file: path.join(folder, f), url: pathToFileURL(path.join(folder, f)).href, frame: frameUrl(path.join(folder, f)) }));
    // The file itself stands in for its newest copy, so relative links (an HTML page's pictures) keep working.
    const now = st?.isFile() ? Math.round(st.mtimeMs) : null;
    if (now != null) {
      const last = list.at(-1);
      const current = { mtime: now, file: full, url: pathToFileURL(full).href, frame: frameUrl(full) };
      if (last && last.mtime === now) list[list.length - 1] = current;
      else list.push(current);
    }
    return list;
  }

  const converting = new Map();
  // Office files once at a time each, whichever way they are drawn; older drawings of the same file are let go.
  function convertOnce(full, out, make) {
    if (!converting.has(out)) {
      converting.set(out, (async () => {
        await mkdir(out, { recursive: true });
        await make();
        const prefix = `${hashOf(full)}-`;
        for (const f of await readdir(officeDir).catch(() => [])) {
          if (f.startsWith(prefix) && path.join(officeDir, f) !== out) await rm(path.join(officeDir, f), { recursive: true, force: true });
        }
      })().finally(() => converting.delete(out)));
    }
    return converting.get(out);
  }

  // Windows has no Quick Look that turns a document into a page. What it does have is the picture File Explorer
  // shows of a file. For .docx, .pptx and .xlsx that is the thumbnail saved inside the file (docProps/thumbnail):
  // PowerPoint saves one of about 256 pixels by default; Word and Excel only with "Save thumbnail" on, which is off by
  // default. So most Word and Excel files have none, and a deck's is small. A picture big enough to read (MIN_PICTURE
  // on its long side) is shown, on a page of Canopy's own, as the first page; anything smaller, or none: null, and
  // the window says there is no preview and offers to open the file. (Unchecked on real hardware: what Word, Excel
  // and PowerPoint files from Office 365 give.)
  async function officePicture(full, st) {
    if (typeof thumbnail !== 'function') return null;
    const out = path.join(officeDir, `${hashOf(full)}-${Math.round(st.mtimeMs)}`);
    const page = path.join(out, 'Preview.html');
    if (await stat(page).catch(() => null)) return frameUrl(page);
    await convertOnce(full, out, async () => {
      const png = await Promise.resolve().then(() => thumbnail(full, { width: 1600, height: 1600 })).catch(() => null);
      const size = Buffer.isBuffer(png) ? pngSize(png) : null;
      if (!size || Math.max(size.width, size.height) < MIN_PICTURE) return;
      await writeFile(path.join(out, 'page.png'), png);
      await writeFile(page, picturePage(path.basename(full)));
    });
    return (await stat(page).catch(() => null)) ? frameUrl(page) : null;
  }

  async function office(file) {
    if (platform === 'win32') {
      const full = resolve(file);
      if (!full || kindOf(full) !== 'office' || !touchable(full)) return null;
      const st = await stat(full).catch(() => null);
      return st?.isFile() ? officePicture(full, st) : null;
    }
    if (platform !== 'darwin') return null;
    const full = resolve(file);
    if (!full || kindOf(full) !== 'office') return null;
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) return null;
    const out = path.join(officeDir, `${hashOf(full)}-${Math.round(st.mtimeMs)}`);
    const page = path.join(out, `${path.basename(full)}.qlpreview`, 'Preview.html');
    if (await stat(page).catch(() => null)) return frameUrl(page);
    await convertOnce(full, out, () => run('/usr/bin/qlmanage', ['-p', '-o', out, full], { timeout: 30_000 }).catch(() => null));
    return (await stat(page).catch(() => null)) ? frameUrl(page) : null;
  }

  /** The file a canopy-preview:// address stands for, if it is inside a folder the preview showed; else null. */
  function serve(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== `${PREVIEW_SCHEME}:`) return null;
    if (u.host === 'reply') {
      const asked = u.searchParams.get('path') ?? '';
      // Windows: looking at \\server\share offers that server the user's sign-in, so a reply can't make it happen.
      if (platform === 'win32' && /^\s*(?:[\\/]{2}|[\\/]\?\?[\\/]|file:)/i.test(asked)) return null;
      const file = /^(?:[\\/]|~[\\/]|[a-z]:[\\/])/i.test(asked) ? resolve(asked) : null;
      return file && !remotePath(file, platform) && kindOf(file) === 'image' ? file : null;
    }
    if (u.host !== 'local') return null;
    let full;
    // On Windows the address's path is /C:/Users/…: read back as a file address, it is the path it was made from.
    try { full = platform === 'win32' ? fileURLToPath(`file://${u.pathname}`) : path.normalize(decodeURIComponent(u.pathname)); } catch { return null; }
    for (const folder of allowed) if (full === folder || full.startsWith(folder + path.sep)) return full;
    return null;
  }

  async function text(file) {
    const full = resolve(file);
    const kind = kindOf(full);
    if (!full || !['markdown', 'table', 'text'].includes(kind ?? '') || !touchable(full)) return null;
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) return null;
    const buf = await readFile(full);
    return { text: buf.subarray(0, TEXT_CAP).toString('utf8'), cut: buf.length > TEXT_CAP };
  }

  // The one file on screen. fs.watch on the folder, not the file: an export that replaces the file (write to a temp
  // name, rename over) would end a watch on the file itself.
  let watcher = null;
  let timer = null;
  function watch(file) {
    watcher?.close(); watcher = null; clearTimeout(timer);
    const full = resolve(file);
    if (!full || !kindOf(full) || !touchable(full)) return false;
    const base = path.basename(full);
    try {
      watcher = fsWatch(path.dirname(full), (_ev, name) => {
        if (name && name !== base) return;
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const st = await stat(full).catch(() => null);
          if (st?.isFile()) await keep(full, st);
          send('preview:changed', { path: full, mtime: st ? Math.round(st.mtimeMs) : null });
        }, 250);
      });
      watcher.on('error', () => { watcher?.close(); watcher = null; });
      return true;
    } catch { return false; }
  }

  /** Copies of files not looked at in `days`: removed, so the folder never grows without end. */
  async function prune(days = 30) {
    const cutoff = Date.now() - days * 86400_000;
    for (const sub of [versionsDir, officeDir]) {
      for (const f of await readdir(sub).catch(() => [])) {
        const st = await stat(path.join(sub, f)).catch(() => null);
        if (st && st.mtimeMs < cutoff) await rm(path.join(sub, f), { recursive: true, force: true });
      }
    }
  }

  return { files, versions, office, text, watch, prune, resolve, serve };
}
