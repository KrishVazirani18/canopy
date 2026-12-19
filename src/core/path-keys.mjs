// Comparing folders the way the computer does.
//
// Two spellings of one folder must compare equal before Canopy can say "this chat is in that project". On a Mac the
// spelling is the folder: an absolute, resolved path. On Windows it is not: the file system ignores case, so
// C:\Users\Sam\proj, c:\users\sam\PROJ and C:/Users/Sam/proj/ are one folder, and each agent spells it its own way
// (Codex and Antigravity hand back what their process saw, Claude Code what it was started in, the user what the
// folder picker gave). A plain === then splits one project into several, or loses a chat from the sidebar.
//
//   pathKey(p, { platform })              the folder's key: resolved, and on Windows in one case. Only for comparing:
//                                         never shown, stored or opened (the user's own spelling is what they see)
//   samePath(a, b, { platform })          one folder?
//   isInside(child, parent, { platform }) the folder itself, or anywhere under it
//   fromFolder(file, cwd, platform)       a file named from a folder (src/a.ts) when it is inside it, else whole
//   fileName(p, platform)                 the last part of a path: on Windows after either slash
//
// Nothing here touches the disk, so a link or a short 8.3 name (RUNNER~1) is not followed: that is realpath's job,
// where the caller wants it. `platform` defaults to the computer's own, and is a parameter so both rules are tested
// on any computer: it picks Node's path rules too (path.win32 or path.posix), so C:\ and \\server\share are read
// as Windows reads them on a Mac as well.
import path from 'node:path';

const rules = (platform) => (platform === 'win32' ? path.win32 : path.posix);

const str = (v) => (typeof v === 'string' && v ? v : null);

/** The key a folder is compared by: path.resolve, and on Windows lower case. Null for anything that is not a path. */
export function pathKey(p, { platform = process.platform } = {}) {
  const s = str(p);
  if (!s) return null;
  const resolved = rules(platform).resolve(s);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Are a and b the same folder, by their keys? */
export function samePath(a, b, { platform = process.platform } = {}) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a === b) return true;
  const ka = pathKey(a, { platform });
  return ka !== null && ka === pathKey(b, { platform });
}

/** Is child the folder parent or anywhere under it? A sibling that only starts with the same letters is not. */
export function isInside(child, parent, { platform = process.platform } = {}) {
  const c = pathKey(child, { platform });
  const p = pathKey(parent, { platform });
  if (c === null || p === null) return false;
  if (c === p) return true;
  // A root (/ or C:\) already ends in the separator.
  const { sep } = rules(platform);
  return c.startsWith(p.endsWith(sep) ? p : p + sep);
}

/**
 * A file as a chat's notes and steps name it: from the chat's folder when it is inside it, else its whole path. On
 * Windows a path may be written with either slash and in any case (the file system ignores case), so both are
 * compared that way, and the part inside the folder is named with forward slashes: src/a.ts, as on the Mac, which
 * every agent reads.
 */
export function fromFolder(file, cwd, platform = process.platform) {
  if (!cwd) return file;
  if (platform !== 'win32') return file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;
  const f = file.replaceAll('\\', '/');
  const c = cwd.replaceAll('\\', '/').replace(/\/+$/, '');
  return c && f.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? f.slice(c.length + 1) : file;
}

/** The last part of a path, for a few words about a step ("Editing auth.js"). On Windows either slash ends a part. */
export const fileName = (p, platform = process.platform) => String(p ?? '').split(platform === 'win32' ? /[\\/]/ : '/').pop();
