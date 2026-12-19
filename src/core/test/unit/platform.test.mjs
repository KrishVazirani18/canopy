// Which computer the window runs on, and what follows from it (renderer/src/lib/platform.ts): shortcuts written the
// Mac way read the Windows way on Windows, the shortcut key is ⌘ on a Mac and Ctrl on Windows, and the system's own
// things have their own names. The platform is a parameter, so both ways are checked on any computer. The file is
// plain TypeScript, so node runs it as it is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machineWord } from '../../machine.mjs';
import { keyLockedText } from '../../accounts.mjs';
import { controlsWidth, modKey, otherKey, platform, platformFrom, shortcut, shortcutKeys, systemWords, terminalKeeps } from '../../../../renderer/src/lib/platform.ts';

test('the platform is read from Electron’s word or a browser’s, and is the Mac when nothing says', () => {
  assert.equal(platformFrom('win32'), 'win32');
  assert.equal(platformFrom('darwin'), 'darwin');
  assert.equal(platformFrom('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Electron/45'), 'win32');
  assert.equal(platformFrom('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'), 'darwin');
  assert.equal(platformFrom('Mozilla/5.0 (X11; Linux x86_64)'), 'linux');
  assert.equal(platformFrom(''), null);
  assert.equal(platformFrom('Node.js/22'), null);
  // In node (the tests, on any computer) there is no page to say: Canopy's words stay the Mac's, as written.
  assert.equal(platform(), 'darwin');
});

test('a shortcut reads the Mac way on a Mac, unchanged, and the Windows way on Windows', () => {
  for (const k of ['⌘N', '⌘⇧M', '⇧↵', '⌘↵', 'Esc Esc', '⌘,', '⇧⇥', '⌘⇧↩']) assert.equal(shortcut(k, 'darwin'), k);
  assert.equal(shortcut('⌘N', 'win32'), 'Ctrl+N');
  assert.equal(shortcut('⌘⇧M', 'win32'), 'Ctrl+Shift+M');
  assert.equal(shortcut('⌘,', 'win32'), 'Ctrl+,');
  assert.equal(shortcut('⌘0', 'win32'), 'Ctrl+0');
  assert.equal(shortcut('⇧⇥', 'win32'), 'Shift+Tab');
  assert.equal(shortcut('⇧↵', 'win32'), 'Shift+Enter');
  assert.equal(shortcut('⌘⇧↩', 'win32'), 'Ctrl+Shift+Enter');
  assert.equal(shortcut('⌘⌥R', 'win32'), 'Ctrl+Alt+R');
  assert.equal(shortcut('Esc Esc', 'win32'), 'Esc Esc'); // two presses, one after the other
  assert.equal(shortcut('↵', 'win32'), 'Enter');
  assert.equal(shortcut('/', 'win32'), '/');
});

test('the keycaps of a shortcut, as Settings > Shortcuts draws them', () => {
  assert.deepEqual(shortcutKeys('⌘⇧M', 'darwin'), ['⌘', '⇧', 'M']);
  assert.deepEqual(shortcutKeys('⌘⇧M', 'win32'), ['Ctrl+Shift+M']); // one keycap per press, as Windows writes it
  assert.deepEqual(shortcutKeys('Esc Esc', 'darwin'), ['Esc', ' ', 'Esc']);
  assert.deepEqual(shortcutKeys('⌘↵', 'win32'), ['Ctrl+Enter']);
  assert.deepEqual(shortcutKeys('Esc Esc', 'win32'), ['Esc', ' ', 'Esc']);
  assert.deepEqual(shortcutKeys('@', 'win32'), ['@']);
});

test('the shortcut key is ⌘ on a Mac and Ctrl on Windows, and a Mac’s Ctrl or a PC’s Windows key is never it', () => {
  const k = (metaKey, ctrlKey) => ({ metaKey, ctrlKey });
  assert.equal(modKey(k(true, false), 'darwin'), true);
  assert.equal(modKey(k(false, true), 'darwin'), false);
  assert.equal(modKey(k(false, true), 'win32'), true);
  assert.equal(modKey(k(true, false), 'win32'), false);
  assert.equal(modKey(k(true, true), 'win32'), false);
  assert.equal(otherKey(k(false, true), 'darwin'), true);
  assert.equal(otherKey(k(true, false), 'win32'), true);
  assert.equal(otherKey(k(false, true), 'win32'), false);
});

test('on Windows a Ctrl shortcut typed into a terminal is the terminal’s; on a Mac Canopy keeps its shortcuts there', () => {
  const inside = (sel) => ({ target: { closest: (s) => (s === sel ? {} : null) } });
  assert.equal(terminalKeeps(inside('.xterm'), 'win32'), true);
  assert.equal(terminalKeeps(inside('.xterm'), 'darwin'), false);
  assert.equal(terminalKeeps(inside('textarea'), 'win32'), false);
  assert.equal(terminalKeeps({ target: null }, 'win32'), false);
});

test('the system’s own things by their names: Finder and the Mac, File Explorer and the computer', () => {
  // The Mac's words are the ones Canopy always said, byte for byte.
  assert.deepEqual(systemWords('darwin'), {
    files: 'Finder', showInFiles: 'Show in Finder', computer: 'Mac', altClick: '⌥-click', terminal: 'Terminal', enter: 'Return',
    keyLocked: 'Keychain is locked', keyRead: 'be read from the Keychain', keyKept: 'keeps it in your Keychain',
  });
  assert.deepEqual(systemWords('win32'), {
    files: 'File Explorer', showInFiles: 'Show in File Explorer', computer: 'computer', altClick: 'Alt-click', terminal: 'a terminal window', enter: 'Enter',
    keyLocked: 'Key can’t be unlocked', keyRead: 'be unlocked on this computer', keyKept: 'keeps it encrypted on this computer',
  });
  for (const p of ['win32', 'linux']) for (const w of Object.values(systemWords(p))) assert.doesNotMatch(w, /Mac|Finder|Keychain|Terminal|Return|⌥/);
  // The window and main's messages name the computer with one word (src/core/machine.mjs).
  for (const p of ['darwin', 'win32', 'linux']) assert.equal(systemWords(p).computer, machineWord(p));
  // A locked key reads as main says it (src/core/accounts.mjs keyLockedText), on each system.
  for (const p of ['darwin', 'win32']) assert.equal(`The key for Work could not ${systemWords(p).keyRead}.`, keyLockedText('Work', p));
});

test('Windows’ own buttons: the width they cover at the title bar’s right end, or nothing when the reading is off', () => {
  assert.equal(controlsWidth({ x: 0, width: 1182 }, 1320), 138);
  assert.equal(controlsWidth({ x: 0, width: 1195.6 }, 1320), 124); // at a larger UI size the same buttons are fewer page pixels
  assert.equal(controlsWidth(null, 1320), null);
  assert.equal(controlsWidth({ x: 0, width: 0 }, 1320), null);   // an empty reading: keep the last width
  assert.equal(controlsWidth(null, 1320, true), 0);                // the buttons are hidden (full screen): no room kept
  assert.equal(controlsWidth({ x: 0, width: 1320 }, 1320), null); // nothing covered: not a reading of the buttons
  assert.equal(controlsWidth({ x: 0, width: 200 }, 1320), null);  // half the window: a reading taken mid-resize
});
