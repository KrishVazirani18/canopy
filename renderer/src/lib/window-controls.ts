// Windows only: the window's own minimise, maximise and close buttons are drawn by Windows over the right end of
// Canopy's title bar (titleBarOverlay in src/main.mjs), the way they sit in any Windows 11 app. Two things keep them
// at home there:
//  - the title bar keeps their width clear (--window-controls in index.css), measured here from the Window Controls
//    Overlay, which says where the page's own part of the title bar ends. It changes with Canopy's UI size and the
//    display's scale, so it is measured again whenever that area moves;
//  - Windows paints the buttons on a colour of their own, so that colour has to be whatever the page shows behind
//    them: the title bar in Canopy's theme (System, Light, Dark, a Monkeytype palette), and the same title bar dimmed
//    while a dialog's scrim is over the window. It is read from what is actually stacked at that corner, and told to
//    main whenever the theme changes or a dialog comes or goes, along with the undimmed colour main keeps for the next
//    start. The symbols are the theme's ink.
// On a Mac the traffic lights need neither, and none of this runs.
import { api } from './api';
import { controlsWidth, platform } from './platform';

type Overlay = EventTarget & { visible: boolean; getTitlebarAreaRect(): DOMRect };
type Rgb = [number, number, number];
type Rgba = [number, number, number, number]; // 0-255, alpha 0-1

let ctx: CanvasRenderingContext2D | null = null;
/** Any CSS colour (oklch, color-mix, a name) as the RGBA the page paints it in. */
function rgba(css: string): Rgba | null {
  ctx ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}
const hex = (c: Rgb) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
/** `top` painted over `under` at its own alpha. */
const over = (top: Rgba, under: Rgb): Rgb => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])) as Rgb;

/** The theme's colour for a CSS variable, resolved through every var() and color-mix() it is made of. */
function themeColor(variable: string): Rgba | null {
  const probe = document.createElement('span');
  probe.style.cssText = `position:fixed;width:0;height:0;color:var(${variable})`;
  document.documentElement.appendChild(probe); // not <body>: that is watched for dialogs coming and going (below)
  const value = getComputedStyle(probe).color;
  probe.remove();
  return rgba(value);
}

/** How see-through an element is drawn: its own opacity times every ancestor's. */
function opacity(el: Element | null): number {
  let o = 1;
  for (; el; el = el.parentElement) o *= Number(getComputedStyle(el).opacity);
  return o;
}

/** The colour the page shows at a point: every background stacked there, painted bottom to top on the page's own.
 *  `within` keeps only what is inside one element: the app itself, without the dialogs and scrims portalled to <body>. */
function colorAt(x: number, y: number, base: Rgb, within?: Element | null): Rgb {
  let c = base;
  for (const el of document.elementsFromPoint(x, y).reverse()) {
    if (within && !within.contains(el)) continue;
    const bg = rgba(getComputedStyle(el).backgroundColor);
    if (!bg || bg[3] === 0) continue;
    c = over([bg[0], bg[1], bg[2], bg[3] * opacity(el)], c);
  }
  return c;
}

let lastSent = '';
function sendColors() {
  if (!api.setWindowControls) return;
  const page = themeColor('--background');
  const ink = themeColor('--foreground');
  if (!page || !ink) return;
  const background = over(page, [255, 255, 255]);
  // Just inside the window's right edge, halfway down the title bar: where the close button sits.
  const x = window.innerWidth - 2, y = 22;
  const colors = {
    color: hex(colorAt(x, y, background)),
    symbol: hex(over(ink, background)),
    background: hex(background),
    // The same corner with no dialog over it: what main remembers for the next start, so a window closed while the
    // quit question is up doesn't open with its buttons dimmed.
    rest: hex(colorAt(x, y, background, document.getElementById('root'))),
  };
  const key = JSON.stringify(colors);
  if (key === lastSent) return;
  lastSent = key;
  // The page's background goes too: it is the window's own colour, which shows while it is resized faster than it draws.
  api.setWindowControls(colors);
}

export function installWindowControls() {
  if (platform() !== 'win32') return;
  const root = document.documentElement;
  const overlay = (navigator as Navigator & { windowControlsOverlay?: Overlay }).windowControlsOverlay;
  const measure = () => {
    // Full screen (F11) hides the buttons, and the title bar gives their room back.
    const width = controlsWidth(overlay?.visible ? overlay.getTitlebarAreaRect() : null, window.innerWidth, !!overlay && !overlay.visible);
    if (width != null) root.style.setProperty('--window-controls', `${width}px`);
  };
  measure();
  overlay?.addEventListener('geometrychange', measure);
  window.addEventListener('resize', measure);
  // After the theme is applied, and after ThemeProvider has set a Monkeytype palette's own colours (a layout effect).
  // A dialog's scrim fades in and out (about 150ms): the colour is read at once, and again when it has settled.
  let settle = 0;
  const soon = () => {
    requestAnimationFrame(() => requestAnimationFrame(sendColors));
    clearTimeout(settle);
    settle = window.setTimeout(sendColors, 260);
  };
  window.addEventListener('canopy:theme', soon);
  // Dialogs, menus and the scrim come and go as children of <body> (Radix portals).
  new MutationObserver(soon).observe(document.body, { childList: true });
  soon();
}
