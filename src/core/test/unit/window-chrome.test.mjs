// The window's frame on each system (src/window-chrome.mjs): on a Mac exactly what it always was, on Windows Canopy's
// toolbar with Windows' own buttons over its right end, in the toolbar's colours; Windows' invisible menu, the taskbar
// dot that stands in for the Dock badge, and where a refused notification is turned back on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BAR_HEIGHT, cleanColors, controlColors, dotBitmap, dotLabel, lightsAt, notificationSettingsUrl, overlay, splitColors, windowFrame, windowsMenu,
} from '../../../window-chrome.mjs';

test('Mac: the traffic lights set into the toolbar, as before, at every UI size', () => {
  assert.deepEqual(windowFrame({ platform: 'darwin', f: 1 / 0.9, dark: false }), { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 17 } });
  assert.deepEqual(lightsAt(1), { x: 16, y: 15 });
  assert.deepEqual(lightsAt(1.5), { x: 24, y: 26 });
  // The Mac never takes Windows' colours, even when some were saved.
  assert.equal(windowFrame({ platform: 'darwin', f: 1, dark: true, saved: { color: '#000000', symbol: '#ffffff' } }).titleBarOverlay, undefined);
});

test('Windows: its own buttons over the toolbar, down to its bottom border at the UI size, in the colours last sent', () => {
  const saved = { color: '#EFEDE6', symbol: '#292923', background: '#f9f7f1' };
  const frame = windowFrame({ platform: 'win32', f: 1 / 0.9, dark: true, saved });
  assert.equal(frame.titleBarStyle, 'hidden');
  assert.deepEqual(frame.titleBarOverlay, { color: '#efede6', symbolColor: '#292923', height: 47 });
  assert.equal(frame.backgroundColor, '#f9f7f1', 'opens in the page’s own colour: no flash of the system’s');
  assert.equal(frame.trafficLightPosition, undefined);
  // The border is the bar's last pixel row: the buttons always end above it, so the line runs the window's full width.
  for (const f of [0.8, 0.9, 1, 1 / 0.9, 1.1, 1.25, 1.5]) {
    const h = overlay(controlColors(null, false), f).height;
    assert.ok(h <= (BAR_HEIGHT - 1) * f && h > (BAR_HEIGHT - 2) * f, `at ${f}: ${h}`);
  }
  assert.equal(overlay(controlColors(null, false), 1).height, 43);
});

test('Windows, before the window has said: the light or dark theme’s own colours', () => {
  const light = controlColors(undefined, false), dark = controlColors(undefined, true);
  for (const c of [light, dark]) for (const v of Object.values(c)) assert.match(v, /^#[0-9a-f]{6}$/);
  assert.notEqual(light.color, dark.color);
  assert.equal(windowFrame({ platform: 'win32', f: 1, dark: true }).backgroundColor, dark.background);
});

test('only plain #rrggbb colours from the window are taken', () => {
  assert.deepEqual(cleanColors({ color: '#AABBCC', symbol: '#000000' }), { color: '#aabbcc', symbol: '#000000' });
  assert.deepEqual(cleanColors({ color: '#aabbcc', symbol: '#000000', background: '#ffffff' }), { color: '#aabbcc', symbol: '#000000', background: '#ffffff' });
  for (const bad of [null, 'red', {}, { color: 'red', symbol: '#000000' }, { color: '#abc', symbol: '#000000' },
    { color: '#aabbcc', symbol: 'url(x)' }, { color: '#aabbcc', symbol: '#000000', background: 'transparent' }]) assert.equal(cleanColors(bad), null);
  // A bad message changes nothing: the colours already in use stay.
  assert.deepEqual(controlColors({ color: 'nope' }, false), controlColors(null, false));
});

test('a dialog dims the buttons now, but the next start opens in the undimmed title bar', () => {
  const dimmed = cleanColors({ color: '#7a7a78', symbol: '#1d1c1a', background: '#faf9f5', rest: '#F7F6F2' });
  assert.equal(dimmed.rest, '#f7f6f2');
  const { live, saved } = splitColors(dimmed);
  assert.deepEqual(live, { color: '#7a7a78', symbol: '#1d1c1a', background: '#faf9f5' });
  assert.deepEqual(saved, { color: '#f7f6f2', symbol: '#1d1c1a', background: '#faf9f5' });
  // Without a dialog (or from an older window that never sends rest) both are what was sent.
  const plain = cleanColors({ color: '#f7f6f2', symbol: '#1d1c1a' });
  assert.deepEqual(splitColors(plain), { live: plain, saved: plain });
  assert.equal(cleanColors({ color: '#f7f6f2', symbol: '#1d1c1a', rest: 'red' }), null);
});

test('Windows’ menu answers the window’s keys and shows nothing that means nothing there', () => {
  const calls = [];
  const menu = windowsMenu({ isDev: false, size: 100, sizes: [80, 100, 150], restart: () => calls.push('restart'), step: (d) => calls.push(d) });
  const items = menu.flatMap((m) => [m, ...(m.submenu ?? [])]);
  const keys = items.map((i) => i.accelerator).filter(Boolean);
  for (const k of ['Ctrl+=', 'Ctrl+Plus', 'Ctrl+-', 'Ctrl+W', 'Ctrl+Shift+R', 'F11']) assert.ok(keys.includes(k), k);
  assert.ok(keys.every((k) => !/Command|Cmd/.test(k)), 'no Mac keys');
  assert.ok(keys.every((k) => !/Ctrl\+Alt|Alt\+Ctrl/.test(k)), 'no Ctrl+Alt: that is AltGr on many keyboards');
  assert.ok(!items.some((i) => ['services', 'hide', 'hideOthers', 'unhide', 'about', 'reload', 'toggleDevTools'].includes(i.role)));
  assert.ok(!keys.includes('Ctrl+0'), 'Ctrl+0 is Home');
  items.find((i) => i.label === 'Restart Canopy').click();
  items.find((i) => i.label === 'Zoom Out').click();
  assert.deepEqual(calls, ['restart', -1]);
  assert.equal(items.find((i) => i.label === 'Actual Size').enabled, false);
  // From source: reload and the developer tools as well.
  const dev = windowsMenu({ isDev: true, size: 150, sizes: [80, 100, 150], restart() {}, step() {} }).flatMap((m) => m.submenu ?? []);
  assert.ok(dev.some((i) => i.role === 'toggleDevTools'));
  const devKeys = dev.map((i) => i.accelerator).filter(Boolean);
  assert.equal(new Set(devKeys).size, devKeys.length, 'no two items share a key');
  assert.equal(dev.find((i) => i.role === 'forceReload').accelerator, 'Ctrl+F5', 'its own Ctrl+Shift+R is Restart');
  assert.equal(dev.find((i) => i.label === 'Zoom In').enabled, false, 'at the largest size');
});

test('the taskbar dot: a round, smooth-edged dot on a clear square, with words for a screen reader', () => {
  const size = 32, px = dotBitmap(size, [0x10, 0x20, 0x30]);
  assert.equal(px.length, size * size * 4);
  const at = (x, y) => [...px.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
  assert.deepEqual(at(16, 16), [0x30, 0x20, 0x10, 255], 'the middle is the colour, in BGRA, opaque');
  assert.equal(at(0, 0)[3], 0, 'the corners are clear');
  const edge = [...Array(size).keys()].map((x) => at(x, 16)[3]).filter((a) => a > 0 && a < 255);
  assert.ok(edge.length >= 2, 'a soft edge, not a jagged one');
  assert.equal(dotLabel(1), 'One chat to look at');
  assert.equal(dotLabel(3), '3 chats to look at');
});

test('a refused notification is turned on in the system’s own settings', () => {
  assert.equal(notificationSettingsUrl('win32'), 'ms-settings:notifications');
  assert.equal(notificationSettingsUrl('darwin'), 'x-apple.systempreferences:com.apple.Notifications-Settings.extension');
});
