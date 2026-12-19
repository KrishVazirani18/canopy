// Which computer the window runs on, and the few things that follow from it: how a shortcut is written, which key is
// the shortcut key, and what the system's own places are called. Canopy is written Mac-first (⌘N, Finder, the Dock);
// on Windows the same shortcut is Ctrl+N, the same place is File Explorer. One helper says each, so a label and the
// key handler that answers it can never disagree.
//
// The platform is read once from <html data-platform>, which renderer/index.html sets before the first paint from the
// address main loads the window with (?platform=win32, the way ?vibrancy=1 comes in), falling back to the browser's
// own word for it. The harness (scripts/ui-harness.mjs) passes the address through, so ?platform=win32 shows the
// Windows window in a browser on a Mac. The functions take the platform as a parameter so both ways are tested on any
// computer (src/core/test/unit/platform.test.mjs); the file is plain TypeScript, so node runs it as it is.

import { machineWord } from '../../../src/core/machine.mjs';

export type Platform = 'darwin' | 'win32' | 'linux';

/** Reads a platform out of a word for one: Electron's ('win32'), or a browser's user agent ('Windows NT 10.0'). */
export function platformFrom(word: string | null | undefined): Platform | null {
  if (!word) return null;
  if (word === 'darwin' || word === 'win32' || word === 'linux') return word;
  if (/Windows/i.test(word)) return 'win32';
  if (/Mac|iPhone|iPad/i.test(word)) return 'darwin';
  if (/Linux|X11|CrOS/i.test(word)) return 'linux';
  return null;
}

let known: Platform | null = null;
/** The platform this window runs on. Mac when nothing says otherwise: that is what Canopy was written for. */
export function platform(): Platform {
  if (known) return known;
  const doc = typeof document === 'undefined' ? null : document.documentElement;
  known = platformFrom(doc?.dataset.platform) ?? platformFrom(typeof navigator === 'undefined' ? null : navigator.userAgent) ?? 'darwin';
  return known;
}
export const isMac = (p: Platform = platform()) => p === 'darwin';

// The Mac's glyphs, and what each is called on a PC keyboard.
const PC_KEYS: Record<string, string> = { '⌘': 'Ctrl', '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift', '↵': 'Enter', '↩': 'Enter', '⇥': 'Tab', '⌫': 'Backspace', '⎋': 'Esc' };
const GLYPH = /([⌘⌃⌥⇧↵↩⇥⌫⎋])/;

const pcChord = (chord: string) => chord.split(GLYPH).filter(Boolean).map((k) => PC_KEYS[k] ?? k).join('+');

/** One shortcut as a line of text: '⌘⇧M' on a Mac, 'Ctrl+Shift+M' on Windows (the way Windows menus write it).
 *  A space separates presses made one after another ('Esc Esc'). Modifiers keep the order they are written in, which
 *  is already the order each system uses. */
export function shortcut(mac: string, p: Platform = platform()): string {
  return isMac(p) ? mac : mac.split(' ').map(pcChord).join(' ');
}

/**
 * The keycaps to draw for one shortcut, as Settings > Shortcuts shows them: each key on a Mac (['⌘', '⇧', 'M']), each
 * press on Windows (['Ctrl+Shift+M']), the way each system writes them. Presses one after another are kept apart by a
 * ' ' part ('Esc Esc' is ['Esc', ' ', 'Esc']).
 */
export function shortcutKeys(mac: string, p: Platform = platform()): string[] {
  return mac.split(' ').flatMap((chord, i) => [...(i ? [' '] : []), ...(isMac(p) ? chord.split(GLYPH).filter(Boolean) : [pcChord(chord)])]);
}

type Mods = { metaKey: boolean; ctrlKey: boolean };
/** The shortcut key is held: ⌘ on a Mac, Ctrl on Windows and Linux. Without the other one, so a Mac's Ctrl-click
 *  and a PC's Windows key are never read as it. */
export const modKey = (e: Mods, p: Platform = platform()) => (isMac(p) ? e.metaKey : e.ctrlKey && !e.metaKey);
/** The other one is held as well: Ctrl on a Mac, the Windows key on a PC. A shortcut that must be exact checks it. */
export const otherKey = (e: Mods, p: Platform = platform()) => (isMac(p) ? e.ctrlKey : e.metaKey);
/** Typed into a terminal (Claude Code's own, the project terminal), a Ctrl shortcut belongs to the terminal on Windows:
 *  Ctrl+D, Ctrl+J, Ctrl+K and Ctrl+B mean something to a shell and to Claude Code. On a Mac ⌘ never reaches a shell, so
 *  Canopy's shortcuts work everywhere there, as before. */
export const terminalKeeps = (e: { target: EventTarget | null }, p: Platform = platform()) =>
  !isMac(p) && !!(e.target as Element | null)?.closest?.('.xterm');

/** What the system's own things are called: the computer, its file manager, the click that shows a file in it, the
 *  app a script opens in, the key that confirms a line, and where a pasted key is kept. The computer's name comes from
 *  the same place main's messages take it (src/core/machine.mjs), so both say one word.
 *
 *  The Mac's words are the ones Canopy always said, byte for byte. Elsewhere each says what is true there: a sign-in
 *  script opens in a console window (Windows Terminal or the older console host, depending on the computer), so it is
 *  "a terminal window", not an app's name; the key is Enter; and a pasted key is locked by Windows to the user's own
 *  sign-in (DPAPI), which has no name people know, so the words say what happened on this computer, as main's own
 *  messages do (src/core/accounts.mjs keyLockedText). */
export function systemWords(p: Platform = platform()) {
  const computer = machineWord(p);
  if (isMac(p)) return {
    files: 'Finder', showInFiles: 'Show in Finder', computer, altClick: '⌥-click', terminal: 'Terminal', enter: 'Return',
    keyLocked: 'Keychain is locked', keyRead: 'be read from the Keychain', keyKept: 'keeps it in your Keychain',
  };
  const files = p === 'win32' ? 'File Explorer' : 'Files';
  return {
    files, showInFiles: `Show in ${files}`, computer, altClick: 'Alt-click', terminal: 'a terminal window', enter: 'Enter',
    keyLocked: 'Key can’t be unlocked', keyRead: `be unlocked on this ${computer}`, keyKept: `keeps it encrypted on this ${computer}`,
  };
}

/** Windows: how much of the title bar's right end the window's buttons cover, in this page's pixels: none while they
 *  are hidden (full screen), null when it can't tell (a reading taken mid-change: keep the last one). */
export function controlsWidth(area: { x: number; width: number } | null, pageWidth: number, hidden = false): number | null {
  if (hidden) return 0;
  if (!area || area.width <= 0 || pageWidth <= 0) return null;
  const covered = pageWidth - (area.x + area.width);
  // Three caption buttons are never nothing and never half the window: anything else is a reading taken mid-change.
  return covered >= 40 && covered <= pageWidth / 2 ? Math.round(covered) : null;
}
