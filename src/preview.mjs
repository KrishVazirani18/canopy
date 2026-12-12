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
//                                    own Quick Look (qlmanage), cached by the file's path and time
//     .text(file)                    a Markdown, CSV or text file's words (up to TEXT_CAP)
//     .watch(file)                   tells the window ('preview:changed') when the file on screen changes; one at a time
//     .serve(url)                    a canopy-preview:// address, as the file it stands for (or null)
//
// Pages (HTML, and Office files as Quick Look's HTML) are framed from canopy-preview://local/<path>, an address of
// their own: a different origin from the window's file:// one, so a page can run its scripts and load its pictures
// beside it without reaching Canopy. Only folders the preview was asked to show are served (`allowed`).
// Versions are copies Canopy keeps in its own folder (<userData>/Preview), up to KEEP per file and only for files up
// to COPY_CAP: the agent overwrites the same file every turn, and stepping back to an earlier one has to show what it
// was then. A version is named by the file's modified time, so the same file seen twice is kept once.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { watch as fsWatch } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

/** Places a file mentioned in passing never comes from: scratch folders, app data, dependencies. */
const SCRATCH = [os.tmpdir(), '/tmp', '/private/tmp', '/private/var/folders', '/var/folders'];
function scratch(full, home, tmp) {
  if (tmp.some((t) => full.startsWith(t.endsWith('/') ? t : `${t}/`))) return true;
  if (home && full.startsWith(path.join(home, 'Library') + path.sep)) return true;
  return /\/(node_modules|\.git|\.next|dist|build|\.venv|__pycache__)\//.test(full);
}

export function createPreview({ dir, run, send, home = os.homedir(), platform = process.platform, scratchDirs = SCRATCH } = {}) {
  const versionsDir = path.join(dir, 'versions');
  const officeDir = path.join(dir, 'office');

  const allowed = new Set([path.normalize(dir)]);
  const allow = (folder) => { allowed.add(path.normalize(folder)); };

  const resolve = (p, cwd) => {
    let full = String(p ?? '').trim().replace(/^file:\/\//, '').replace(/^~(?=\/|$)/, home);
    if (!full) return null;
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
      const st = await stat(full).catch(() => null);
      if (!st?.isFile()) continue;
      const fresh = st.mtimeMs >= since - SLACK_MS;
      if (!item.named && (!fresh || scratch(full, home, scratchDirs))) continue;
      await keep(full, st);
      out.push({ path: full, name: path.basename(full), kind, mtime: Math.round(st.mtimeMs), size: st.size, fresh, made: fresh && st.birthtimeMs >= since - SLACK_MS });
    }
    return out;
  }

  async function versions(file) {
    const full = resolve(file);
    if (!full || !kindOf(full)) return [];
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
  async function office(file) {
    if (platform !== 'darwin') return null;
    const full = resolve(file);
    if (!full || kindOf(full) !== 'office') return null;
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) return null;
    const out = path.join(officeDir, `${hashOf(full)}-${Math.round(st.mtimeMs)}`);
    const page = path.join(out, `${path.basename(full)}.qlpreview`, 'Preview.html');
    if (await stat(page).catch(() => null)) return frameUrl(page);
    if (!converting.has(out)) {
      converting.set(out, (async () => {
        await mkdir(out, { recursive: true });
        await run('/usr/bin/qlmanage', ['-p', '-o', out, full], { timeout: 30_000 }).catch(() => null);
        // Older conversions of the same file are no longer needed.
        const prefix = `${hashOf(full)}-`;
        for (const f of await readdir(officeDir).catch(() => [])) {
          if (f.startsWith(prefix) && path.join(officeDir, f) !== out) await rm(path.join(officeDir, f), { recursive: true, force: true });
        }
      })().finally(() => converting.delete(out)));
    }
    await converting.get(out);
    return (await stat(page).catch(() => null)) ? frameUrl(page) : null;
  }

  /** The file a canopy-preview:// address stands for, if it is inside a folder the preview showed; else null. */
  function serve(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== `${PREVIEW_SCHEME}:` || u.host !== 'local') return null;
    let full;
    try { full = path.normalize(decodeURIComponent(u.pathname)); } catch { return null; }
    for (const folder of allowed) if (full === folder || full.startsWith(folder + path.sep)) return full;
    return null;
  }

  async function text(file) {
    const full = resolve(file);
    const kind = kindOf(full);
    if (!full || !['markdown', 'table', 'text'].includes(kind ?? '')) return null;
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
    if (!full || !kindOf(full)) return false;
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
