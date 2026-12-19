// File modes in the tests, on every computer.
//
// On the Mac Canopy keeps what is private (keys, account folders, a moved chat's record, a sign-in script) to the
// user with POSIX modes: 0700 folders and 0600 files, and the tests check those bits. Windows has no such bits:
// Node reports 0o666 for every file and 0o777 for every folder whatever chmod was asked for, and what keeps a file
// private there is the access list of the user's own profile folder (%USERPROFILE%, AppData), which every one of
// these files lives under and inherits. So on Windows a mode is not checked here, and only there: on the Mac every
// check runs as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';

/** Does this computer have POSIX modes to check? */
export const HAS_MODES = process.platform !== 'win32';

/** The permission bits of `p` (not following a link when `lstat`), or null on a computer that has none. */
export function modeOf(p, { lstat = false } = {}) {
  if (!HAS_MODES) return null;
  return (lstat ? fs.lstatSync(p) : fs.statSync(p)).mode & 0o777;
}

/** `p` has exactly these permission bits. On Windows nothing is checked: see above. */
export function assertMode(p, want, message, { lstat = false } = {}) {
  if (!HAS_MODES) return;
  assert.equal(modeOf(p, { lstat }), want, message);
}
