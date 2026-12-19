// The window's words on Windows: nothing in the renderer says "this Mac", the Keychain, Finder or the Applications
// folder by itself. Those words go through renderer/src/lib/platform.ts (systemWords), which says the Mac's on a Mac
// and each system's own elsewhere, and the platform is read in that one place (not sniffed again from the user agent
// somewhere else). A few words belong to features that only exist on a Mac and are hidden everywhere else: they may
// stay as written, in the files listed below, each with the reason it never shows on Windows. A new file that writes
// one of these words fails here until it goes through platform.ts or is added to the list with its reason.
//
// Comments are left out of the reading: they describe the code, and "this Mac" in one is not on screen.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { HERE } from '../helpers.mjs';
import { computerUseGlance } from '../../../../renderer/src/lib/codex-settings-words.ts';
import { accountLine as usageLine, attentionText } from '../../../../renderer/src/lib/usage-rules.ts';
import { keySheetWords } from '../../../../renderer/src/lib/account-rules.ts';
import { updateLine } from '../../../../renderer/src/lib/app-update-words.ts';

const ROOT = path.resolve(HERE, '..', '..', '..');
const SRC = path.join(ROOT, 'renderer', 'src');

/** Every word that names a Mac thing, and the files where it may be written as it is, each with why. */
const MAC_ONLY = {
  'this Mac': {
    // Codex's Computer Use drives a Mac helper app (Codex Computer Use.app); main answers null off a Mac
    // (src/computer-use.mjs status, tested in computer-use.test.mjs), and with null the Computer Use section and its
    // glance are left out of Settings (settings/computer-use-section.tsx, computerUseGlance below).
    'renderer/src/lib/codex-settings-words.ts': 'Computer Use is Mac only',
    // The texts it reads are the Mac helper app's own errors; no step on Windows can fail with them.
    'renderer/src/lib/computer-use-fix.ts': 'Computer Use is Mac only',
  },
  'your Mac': {},
  Keychain: {},
  Finder: {},
  'Applications folder': {
    // Shown only when main's status is not Windows' (moveHint picks REINSTALL_HINT there; app-update-words.test.mjs).
    'renderer/src/lib/app-update-words.ts': 'moving the app into Applications is the Mac’s way to install it',
  },
  'System Settings': {
    // The Computer Use section's permission panes: left out off a Mac, as above.
    'renderer/src/components/canopy/settings/computer-use-section.tsx': 'Computer Use is Mac only',
  },
};

/** The renderer's own source, without the Playground (sample screens drawn over made-up data) and platform.ts. */
function files(dir = SRC, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'playground' && e.name !== 'node_modules') files(p, out); }
    else if (/\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
/** The code without its comments: block comments (JSX's {/* … *\/} too) and line comments. A "//" inside an address
 *  ("https://") is kept: the character before it is a colon. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

const sources = files().filter((f) => rel(f) !== 'renderer/src/lib/platform.ts').map((f) => ({ file: rel(f), text: code(readFileSync(f, 'utf8')) }));

test('the renderer is read, comments and all left out of it', () => {
  assert.ok(sources.length > 100, `only ${sources.length} files found under ${SRC}`);
  assert.equal(code('a // this Mac\nb /* this Mac */ c'), 'a \nb  c');
  assert.equal(code("const u = 'https://example.com'; // this Mac"), "const u = 'https://example.com'; ");
});

for (const [word, allowed] of Object.entries(MAC_ONLY)) {
  test(`"${word}" is said through lib/platform.ts, or only by a Mac-only feature`, () => {
    const found = sources.filter((s) => s.text.includes(word)).map((s) => s.file);
    const stray = found.filter((f) => !Object.hasOwn(allowed, f));
    assert.deepEqual(stray, [], `"${word}" is written in ${stray.join(', ')}: say it through systemWords() in lib/platform.ts, or add the file to MAC_ONLY with why it never shows off a Mac`);
    // The list stays honest: a file that no longer says the word comes off it.
    const stale = Object.keys(allowed).filter((f) => !found.includes(f));
    assert.deepEqual(stale, [], `MAC_ONLY lists ${stale.join(', ')} for "${word}", which no longer say it`);
  });
}

test('which computer the window is on is read in lib/platform.ts only, not sniffed from the user agent elsewhere', () => {
  const sniffing = sources.filter((s) => /navigator\.(userAgent|platform)\b|userAgentData/.test(s.text)).map((s) => s.file);
  assert.deepEqual(sniffing, []);
});

test('the Mac-only Computer Use is left out when main has nothing to say about it (off a Mac)', () => {
  assert.equal(computerUseGlance(null), null);
});

test('a pasted key that can’t be read, and where it is kept: the Keychain on a Mac, this computer on Windows', () => {
  const locked = { engine: 'claude', shape: 'attention', account: { engine: 'claude', kind: 'key', state: 'locked', label: 'Work' } };
  assert.equal(usageLine(locked, 'darwin'), 'Work · Keychain is locked');
  assert.equal(usageLine(locked, 'win32'), 'Work · Key can’t be unlocked');
  assert.equal(attentionText(locked, 'darwin'), 'Its key could not be read from the Keychain, so its usage can’t be read.');
  assert.equal(attentionText(locked, 'win32'), 'Its key could not be unlocked on this computer, so its usage can’t be read.');
  assert.equal(keySheetWords('claude', null, 'darwin').note, 'Canopy checks it with Anthropic, then keeps it in your Keychain. Only its last four characters are shown.');
  assert.equal(keySheetWords('claude', null, 'win32').note, 'Canopy checks it with Anthropic, then keeps it encrypted on this computer. Only its last four characters are shown.');
});

test('an update that didn’t start names this Mac on a Mac, this computer on Windows, and the Mac when main does not say', () => {
  const s = { state: 'idle', available: '1.2.0', canInstall: true, failed: '1.2.0' };
  assert.equal(updateLine(s), 'Canopy 1.2.0 didn’t start on this Mac. Check again to retry.'); // in node the window is a Mac's
  assert.equal(updateLine({ ...s, platform: 'darwin' }), 'Canopy 1.2.0 didn’t start on this Mac. Check again to retry.');
  assert.equal(updateLine({ ...s, platform: 'win32' }), 'Canopy 1.2.0 didn’t start on this computer. Check again to retry.');
});
