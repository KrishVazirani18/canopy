// Paths on another computer, which Canopy never touches because a chat named them.
//
// On Windows a path that starts with two slashes is not a file on this computer: \\host\share\x.pdf (and
// \\host@SSL\share, \\host@8080\DavWWWRoot, //host/share, file://host/share/x.pdf) is a file on a server, and merely
// asking whether it exists (stat, a thumbnail, Chromium loading it as a picture) makes Windows connect to that server
// and offer it the user's Windows sign-in (NTLM), which the server can keep and crack or relay. The device forms
// (\\?\UNC\host\share, \\.\pipe\x, \\?\C:\..., \??\...) reach the same places, or raw devices, by another spelling.
// A reply, a tool's output or a page can name any of them, so main checks every path that came from a chat before it
// looks at it: a remote one is only ever touched when it is inside a folder the user chose themselves (the chat's
// project folder, their home folder), and so is on a server they already use. A mapped drive (Z:\) is a drive
// letter: Windows connected it when the user mapped it, and it is treated as the local path it reads as.
// A Mac has no such paths: //host/x is the folder /host/x there, so on a Mac every answer here is "not remote".
//
//   remotePath(p, platform)              a path Windows would read from another computer or a device
//   remoteFileUrl(url, platform)         a file: address that names another computer (file://host/share/x)
//   trustedRemote(full, roots, platform) a remote path inside one of `roots` that is itself remote: the user's own
//   mayTouch(full, roots, platform)      anything local; a remote path only when trustedRemote
//   chatFile(p, { cwd, home, platform }) a path a chat named, made absolute, or null when it must not be touched
//   REMOTE_REFUSED                       what a refused click says
import path from 'node:path';
import { isInside } from './path-keys.mjs';

// Two separators of either kind at the start (\\host, //host, \/host, \\?\, \\.\), or the NT object prefix \??\.
const REMOTE = /^(?:[\\/]{2}|[\\/]\?\?[\\/])/;

/** True for a path Windows reads from another computer or a device. Always false on a Mac. */
export function remotePath(p, platform = process.platform) {
  if (platform !== 'win32' || typeof p !== 'string') return false;
  const s = p.trim();
  if (/^file:/i.test(s)) return remoteFileUrl(s, platform);
  return REMOTE.test(s);
}

/**
 * True for a file: address that names another computer: one with a host (file://host/share/x.pdf, which Windows
 * reads as \\host\share\x.pdf), or one whose path starts with two slashes (file:////host/share). Always false on a Mac,
 * where Node refuses a file address with a host and Chromium does not go to the network for one.
 */
export function remoteFileUrl(url, platform = process.platform) {
  if (platform !== 'win32') return false;
  let u;
  try { u = url instanceof URL ? url : new URL(String(url)); } catch { return false; }
  if (u.protocol !== 'file:') return false;
  // 'localhost' is this computer, and the URL parser already turns file://localhost/ into no host at all.
  if (u.hostname !== '') return true;
  let p = u.pathname;
  try { p = decodeURIComponent(p); } catch { /* the address as written */ }
  return REMOTE.test(p) || /^\/[\\/]/.test(p);
}

/**
 * A remote path inside one of `roots` that is itself remote: the chat's project or the home folder is on a server
 * (\\fileserver\users\sam), and this file is in it. Compared as Windows compares paths (any case, either slash).
 */
export function trustedRemote(full, roots, platform = process.platform) {
  if (!remotePath(full, platform)) return false;
  const w = path.win32;
  const norm = (p) => w.normalize(String(p).replace(/\//g, '\\'));
  return (roots ?? []).some((r) => typeof r === 'string' && r && remotePath(r, platform) && !/^file:/i.test(r)
    && !/^[\\/]{2}[?.][\\/]|^[\\/]\?\?[\\/]/.test(r) && isInside(norm(full), norm(r), { platform }));
}

/** May main touch `full`, a path that came from a chat? Anything local; a remote one only inside a root (trustedRemote). */
export function mayTouch(full, roots, platform = process.platform) {
  return !remotePath(full, platform) || trustedRemote(full, roots, platform);
}

/**
 * A path a chat named (a picture a tool read, a file card's thumbnail), made absolute the way main always has (a
 * leading ~ is the home folder on a Mac; relative to the chat's folder, else home), or null when it is empty or on
 * another computer outside the chat's folder and home.
 */
export function chatFile(p, { cwd, home, platform = process.platform } = {}) {
  const rules = platform === 'win32' ? path.win32 : path.posix;
  let full = String(p ?? '').replace(/^~(?=\/|$)/, home ?? '');
  if (!full) return null;
  if (!rules.isAbsolute(full)) full = rules.resolve(cwd || home, full);
  // The path as written is judged too: however it resolves, one that reads as remote is not taken on trust.
  return mayTouch(full, [cwd, home], platform) && mayTouch(String(p).trim(), [cwd, home], platform) ? full : null;
}

export const REMOTE_REFUSED = 'This file is on another computer. Canopy doesn’t open network paths from a chat: open it from File Explorer if you trust where it is.';
