// The window's frame on each system, and the parts of it that Windows does differently from the Mac.
//
// On a Mac the window is Canopy's own toolbar with the traffic lights set into it (titleBarStyle 'hiddenInset'), and the
// app menu lives in the menu bar. Windows 11 apps look different, and Canopy should look like one of them there:
//  - the title bar is still Canopy's own 44px toolbar, but Windows draws its minimise, maximise and close buttons over
//    its right end (titleBarOverlay), in the toolbar's colours, down to just above its bottom border. Those follow Canopy's theme, not the system's: the window
//    tells main its colours whenever the theme changes (renderer/src/lib/window-controls.ts), and they are remembered,
//    so the next start opens in them instead of flashing the system's;
//  - there is no menu bar to show. The application menu is still set, invisibly, because it is what answers Canopy's
//    window-level keys (Ctrl+= and Ctrl+- for the UI size, Ctrl+W, Ctrl+Shift+R to restart, F11), and from source the
//    developer tools. Everything else is in the window itself (Settings is Ctrl+, or the sidebar);
//  - the Dock's badge becomes a small dot over Canopy's taskbar button, which is how Windows says an app wants you.
// The window stays opaque on Windows: Mica is left off for now. It would only show where the Mac's sidebar is
// see-through, and how it looks behind titleBarOverlay's buttons is untested on a real Windows 11.
//
// Electron comes in through the arguments, and the platform is a parameter, so all of it is tested in plain Node on any
// computer (src/core/test/unit/window-chrome.test.mjs).

/** The toolbar's height in CSS pixels (renderer: the title bar is h-11). Windows' buttons stop one pixel short: its border. */
export const BAR_HEIGHT = 44;

/** Where the Mac's traffic lights sit at a UI size: 14px buttons centred in the 44px bar, 16px in from the left. */
export const lightsAt = (f) => ({ x: Math.round(16 * f), y: Math.round(22 * f - 7) });

// The colours before the window has said (the Light and Dark themes' own sidebar, background and ink).
const FALLBACK = {
  light: { color: '#f7f6f2', symbol: '#1d1c1a', background: '#faf9f5' },
  dark: { color: '#1c1b19', symbol: '#e8e6e1', background: '#181715' },
};

const HEX = /^#[0-9a-f]{6}$/i;
/** The colours the window sent, kept only if each is a plain #rrggbb; anything else is ignored. */
export function cleanColors(c) {
  if (!c || typeof c !== 'object') return null;
  const out = {};
  for (const key of ['color', 'symbol', 'background', 'rest']) {
    if (c[key] === undefined && (key === 'background' || key === 'rest')) continue;
    if (typeof c[key] !== 'string' || !HEX.test(c[key])) return null;
    out[key] = c[key].toLowerCase();
  }
  return out;
}

/**
 * The window's colours split in two: what to draw the buttons in now (`live`, dimmed while a dialog's scrim covers the
 * window), and what to remember for the next start (`saved`: the title bar with no dialog over it, sent as `rest`). A
 * window closed while a dialog is up, such as the quit question, must not open next time with the buttons dimmed.
 */
export function splitColors(clean) {
  const { rest, ...live } = clean;
  return { live, saved: rest ? { ...live, color: rest } : live };
}

/** The colours to draw Windows' buttons in: the window's last word on them, else the theme's own for light or dark. */
export function controlColors(saved, dark) {
  return { ...FALLBACK[dark ? 'dark' : 'light'], ...(cleanColors(saved) ?? {}) };
}

/** The toolbar's bottom border in CSS pixels (renderer: border-b), the last pixel row of its BAR_HEIGHT. */
export const BAR_BORDER = 1;

/**
 * titleBarOverlay for Windows: the toolbar's colour behind the buttons, its ink for their symbols, and the toolbar's
 * height above its bottom border. Windows paints the buttons' area solid, so an overlay as tall as the whole bar hid
 * the border under the buttons and the line stopped short of the window's right edge. Rounded down, so at a UI size
 * whose border falls between pixels the overlay still ends above it.
 */
export function overlay(colors, f) {
  return { color: colors.color, symbolColor: colors.symbol, height: Math.floor((BAR_HEIGHT - BAR_BORDER) * f) };
}

/**
 * The frame part of the main window's options. Mac: exactly as before. Windows: Canopy's toolbar with Windows' own
 * buttons over its right end, opening in the colours it last had. Linux keeps the system's frame.
 * @param {{ platform?: string, f: number, dark: boolean, saved?: unknown }} o
 */
export function windowFrame({ platform = process.platform, f, dark, saved }) {
  if (platform === 'win32') {
    const colors = controlColors(saved, dark);
    return { titleBarStyle: 'hidden', titleBarOverlay: overlay(colors, f), backgroundColor: colors.background };
  }
  return { titleBarStyle: 'hiddenInset', trafficLightPosition: lightsAt(f) };
}

/**
 * The application menu on Windows: never shown (the window has no menu bar), only there for its keys. Mirrors the
 * Mac's menus, without what has no meaning on Windows (Services, Hide, the app menu itself).
 * @param {{ isDev: boolean, size: number, sizes: number[], restart: () => void, step: (dir: number) => void }} o
 */
export function windowsMenu({ isDev, size, sizes, restart, step }) {
  const dev = isDev ? [{ role: 'reload' }, { role: 'forceReload', accelerator: 'Ctrl+F5' }, { role: 'toggleDevTools' }, { type: 'separator' }] : [];
  return [
    { label: 'File', submenu: [
      // Ctrl+Shift, never Ctrl+Alt: Windows reports AltGr as Ctrl+Alt, so AltGr+R (® on US-International) would restart.
      { label: 'Restart Canopy', accelerator: 'Ctrl+Shift+R', click: restart },
      { type: 'separator' },
      { role: 'close', label: 'Close Window', accelerator: 'Ctrl+W' },
      { role: 'quit', label: 'Exit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [...dev,
      { label: 'Actual Size', enabled: size !== 100, click: () => step(0) }, // no Ctrl+0: that's Home
      { label: 'Zoom In', accelerator: 'Ctrl+=', enabled: size < sizes.at(-1), click: () => step(1) },
      { label: 'Zoom In', accelerator: 'Ctrl+Plus', enabled: size < sizes.at(-1), visible: false, acceleratorWorksWhenHidden: true, click: () => step(1) },
      { label: 'Zoom Out', accelerator: 'Ctrl+-', enabled: size > sizes[0], click: () => step(-1) },
      { type: 'separator' }, { role: 'togglefullscreen', accelerator: 'F11' }] },
    { role: 'windowMenu' },
  ];
}

/**
 * The dot over the taskbar button, as raw BGRA pixels for nativeImage.createFromBitmap: a filled circle, its edge
 * smoothed, on a clear square. Windows draws overlay icons at 16px; `size` is that times the display's scale.
 */
export function dotBitmap(size = 16, rgb = [0xc4, 0x2b, 0x1c]) {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  const r = size * 0.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const a = Math.max(0, Math.min(1, r + 0.5 - d)); // one pixel of soft edge
      const i = (y * size + x) * 4;
      buf[i] = rgb[2]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[0]; buf[i + 3] = Math.round(a * 255);
    }
  }
  return buf;
}

/** What a screen reader says about the dot. */
export const dotLabel = (n) => (n === 1 ? 'One chat to look at' : `${n} chats to look at`);

/** Where a refused notification is turned on again: the system's own Notifications settings. */
export const notificationSettingsUrl = (platform = process.platform) =>
  platform === 'win32' ? 'ms-settings:notifications' : 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
