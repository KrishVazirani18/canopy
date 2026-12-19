// Where the pictures of Claude's look tool come from (src/core/look.mjs says what is asked of this file).
//
//  - a page: loaded in a window of Electron's own Chromium that is never shown, at the size asked for, and captured
//    once it has loaded and settled. Nothing has to be installed, and localhost works. The window shares nothing
//    with Canopy's: no preload, its own cookie jar, emptied before every look so no picture is of an old copy.
//  - Canopy's own windows: captured from their page, which needs no permission.
//  - other apps' windows: Electron's desktopCapturer, which needs macOS Screen Recording permission. It names a
//    window by its title only and takes seconds (it captures every window to give one), so the windows are found
//    in the Mac's own window list, which also says whose each is, and captured only once one is chosen.
//    Windows asks for no permission to capture. There the capturer's own list is the one gone by (it is front to
//    back, as Windows stacks them, and has every window); the app each belongs to comes from the processes that
//    own a main window, read through PowerShell at the same time (WINDOWS_LIST), so listing costs no extra wait.
// Electron comes in through createLookCapture, so the rest loads (and is tested) in plain Node.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPowerShell } from './core/powershell.mjs';
import { remoteFileUrl } from './core/remote-path.mjs';

const PARTITION = 'look'; // in memory only: nothing a page stores outlives Canopy
const LOAD_MS = 15_000;   // how long a page may take to load
const SETTLE_MS = 300;    // after it has loaded: late layout, fonts, a first effect
const TOTAL_MS = 40_000;  // one look, start to finish, whatever the page does
const SHOT_TRIES = 6;
const THUMB = 1600;       // the longest side of another app's window, as captured (look.mjs sends no more)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const coded = (code, message, extra) => Object.assign(new Error(message), { code, ...extra });
// "window:1234:0" -> 1234, the number the Mac's window list knows the window by.
const windowNumber = (sourceId) => { const m = /^window:(\d+)/.exec(String(sourceId ?? '')); return m ? Number(m[1]) : null; };

// Runs in the page: wait for its fonts (a moment at most), then a beat for layout to settle.
const SETTLE = `Promise.race([document.fonts ? document.fonts.ready : 0, new Promise((r) => setTimeout(r, 2000))]).then(() => new Promise((r) => setTimeout(r, ${SETTLE_MS})))`;
const MEASURE = '({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, y: Math.round(window.scrollY) })';

/**
 * Runs in the page (handed over as source, so it uses nothing from here): what is where in the picture, for a
 * widget that pins notes on it. Up to `max` visible elements a person would name (headings, buttons, links, fields,
 * images, labels, list items, paragraphs, anything with a role or an aria-label), each as
 * { x, y, w, h, tag, role, text, selector } in CSS px of the picture: the area `top` px down the document, `width`
 * by `height`. A wrapper that is only there to hold others, or anything not drawn, is left out.
 */
export function collectElements({ top = 0, width, height, max = 400 }) {
  const MEANT = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button', 'a', 'input', 'select', 'textarea', 'img', 'svg', 'video', 'canvas', 'label', 'li', 'p', 'figcaption', 'blockquote', 'td', 'th', 'summary', 'legend', 'dt', 'dd', 'pre', 'code']);
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'title', 'br', 'option']);
  const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^A-Za-z0-9_-]/g, (c) => `\\${c}`));
  const simpleClass = (c) => /^[A-Za-z_-][A-Za-z0-9_-]{0,40}$/.test(c);
  function step(el) {
    const tag = el.tagName.toLowerCase();
    const cls = [...el.classList].filter(simpleClass).slice(0, 2).map((c) => `.${c}`).join('');
    const parent = el.parentElement;
    if (!parent) return tag + cls;
    const same = [...parent.children].filter((c) => c.tagName === el.tagName);
    return same.length > 1 ? `${tag}${cls}:nth-of-type(${same.indexOf(el) + 1})` : tag + cls;
  }
  function selectorOf(el) {
    if (el.id && /^[A-Za-z][\w-]{0,60}$/.test(el.id) && document.querySelectorAll(`#${esc(el.id)}`).length === 1) return `#${el.id}`;
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      if (n !== el && n.id && /^[A-Za-z][\w-]{0,60}$/.test(n.id)) { parts.unshift(`#${n.id}`); break; }
      parts.unshift(step(n));
      if (n.tagName === 'BODY') break;
    }
    let sel = parts.join(' > ');
    while (sel.length > 120 && parts.length > 1) { parts.shift(); sel = parts.join(' > '); }
    return sel.length > 120 ? sel.slice(0, 120) : sel;
  }
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim();
  function textOf(el, tag) {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria;
    if (tag === 'img') return el.getAttribute('alt') || '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'password') return el.getAttribute('placeholder') || '';
      return el.getAttribute('placeholder') || (['submit', 'button', 'reset'].includes(type) ? el.value : '') || el.getAttribute('name') || '';
    }
    return el.innerText || el.textContent || el.getAttribute('title') || '';
  }
  function meant(el, tag) {
    if (MEANT.has(tag)) return true;
    if (el.getAttribute('role') || el.getAttribute('aria-label')) return true;
    // A leaf that carries words of its own (a span or a div with text and nothing else) is something you would name.
    return el.children.length === 0 ? !!ownText(el) : !!ownText(el) && ownText(el).length > 2;
  }
  const out = [];
  const docTop = window.scrollY;
  const all = document.body ? document.body.getElementsByTagName('*') : [];
  for (let i = 0; i < all.length && out.length < max; i++) {
    const el = all[i];
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag) || (el.closest && el.closest('svg') && el.closest('svg') !== el)) continue;
    if (!meant(el, tag)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const x = r.left, y = r.top + docTop - top;
    if (x + r.width <= 0 || y + r.height <= 0 || x >= width || y >= height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') continue;
    out.push({ x, y, w: r.width, h: r.height, tag, role: el.getAttribute('role') || null, text: clip(textOf(el, tag), 80) || null, selector: selectorOf(el) });
  }
  return out;
}
const elementsScript = (opts) => `(${collectElements.toString()})(${JSON.stringify(opts)})`;

// Every window on screen with the app it belongs to, front to back, as JSON. JavaScript for Automation, which is
// part of macOS; it reads the window list and sends no Apple events, so it asks the user for nothing.
const WINDOW_LIST = `ObjC.import('CoreGraphics');
function run() {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID))) || [];
  const real = (w) => w.kCGWindowLayer === 0 && w.kCGWindowBounds && w.kCGWindowBounds.Width > 50 && w.kCGWindowBounds.Height > 50;
  return JSON.stringify(list.filter(real).map((w) => ({ id: w.kCGWindowNumber, app: w.kCGWindowOwnerName || '', title: w.kCGWindowName || '' })));
}`;

// Windows: every top-level window, as the same JSON rows, through UI Automation (part of Windows; loading it compiles
// nothing). A window is known by its handle, the number in the capturer's "window:<handle>:0"; the app by the program's
// own description ("Google Chrome", "Visual Studio Code"), else the program's name. Every window a program has is
// listed, not only its main one. A Store app (Calculator, Settings, Photos) is drawn in a frame that Application
// Frame Host owns: its app is the program of the CoreWindow inside the frame. A frame whose inside is gone (the app
// is suspended) is left to parseWindowList, which names it by its title.
export const WINDOWS_LIST = `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [Windows.Automation.AutomationElement]
$procs = @{}; foreach ($p in Get-Process) { $procs[[int]$p.Id] = $p }
$core = New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Windows.UI.Core.CoreWindow')
$rows = foreach ($w in $A::RootElement.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)) {
  $c = $w.Current
  if ($c.NativeWindowHandle -eq 0) { continue }
  $owner = [int]$c.ProcessId
  if ($c.ClassName -eq 'ApplicationFrameWindow') { $inner = $w.FindFirst([Windows.Automation.TreeScope]::Children, $core); if ($inner) { $owner = [int]$inner.Current.ProcessId } }
  $p = $procs[$owner]
  $app = if (-not $p) { '' } elseif ($p.Description) { [string]$p.Description } else { [string]$p.ProcessName }
  [pscustomobject]@{ id = [int64]$c.NativeWindowHandle; app = $app; title = [string]$c.Name }
}
ConvertTo-Json -Compress -InputObject @($rows)`;

// Windows: the names Application Frame Host goes by. A row with one of them is a Store app's frame whose app was not
// found: the frame's title is the app's name ("Calculator"), so that is what it is called.
const FRAME_HOST = /^(application frame host|applicationframehost)$/i;

/** The window list's answer as rows, or [] for anything else. */
export function parseWindowList(stdout) {
  try {
    const rows = JSON.parse(String(stdout ?? '').trim().replace(/^\uFEFF/, ''));
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r.id === 'number').map((r) => {
      const title = String(r.title ?? ''), app = String(r.app ?? '');
      return { id: r.id, app: FRAME_HOST.test(app) && title ? title : app, title };
    }) : [];
  } catch { return []; }
}

/**
 * What desktopCapturer saw, joined with the window list: other apps' windows, front to back, each with its app and
 * its picture. `sources` are DesktopCapturerSources, `rows` parseWindowList's, `ownIds` the window numbers of this
 * app's own. A window the list does not know keeps its title and goes last.
 */
export function joinWindows(sources, rows, ownIds = new Set(), { capturerOrder = false } = {}) {
  // `capturerOrder` (Windows): the capturer's list is already front to back, and `rows` only say whose each is.
  const order = new Map(rows.map((r, i) => [r.id, { ...r, at: i }]));
  return sources
    .map((s, i) => ({ s, i, id: windowNumber(s.id) }))
    .filter(({ id }) => !ownIds.has(id))
    .map(({ s, i, id }) => { const row = order.get(id); return { app: row?.app ?? '', title: s.name || row?.title || '', image: s.thumbnail, at: capturerOrder ? i : row?.at ?? Infinity }; })
    .sort((a, b) => a.at - b.at)
    .map(({ app, title, image }) => ({ app, title, image }));
}

const SENSITIVE_SEGMENTS = new Set([
  '.env', '.git', '.ssh', '.aws', '.gnupg', '.npmrc', '.netrc', '.docker', '.kube', '.claude', '.codex',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', 'authorized_keys',
]);
const PASSIVE_FILE_NET_TYPES = new Set(['stylesheet', 'font', 'image', 'media', 'script']);

function parseUrl(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try { return new URL(raw); } catch { return null; }
}

/** Resolve symlinks when possible (walking up to the nearest existing ancestor if the leaf does not exist), falling back to path.resolve. */
export function canonicalFilePath(rawPath, realpath = realpathSync) {
  const resolved = path.resolve(String(rawPath));
  try { return realpath(resolved); } catch { /* fall through to ancestor walk */ }
  const tail = [];
  let cur = resolved;
  while (true) {
    const parent = path.dirname(cur);
    if (parent === cur) return resolved;
    tail.unshift(path.basename(cur));
    cur = parent;
    try { return path.join(realpath(cur), ...tail); } catch { /* keep walking up */ }
  }
}

function hasBlockedPathSegment(relPath) {
  for (const seg of String(relPath).split(/[\\/]+/)) {
    if (!seg) continue;
    if (seg.startsWith('.') || SENSITIVE_SEGMENTS.has(seg.toLowerCase())) return true;
  }
  return false;
}

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname ?? '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h.startsWith('[') && h.endsWith(']')) {
    const v6 = h.slice(1, -1);
    return v6 === '::1' || v6 === '::' || v6.startsWith('::ffff:') || /^fe[89ab][0-9a-f]:/.test(v6) || /^f[cd][0-9a-f]{2}:/.test(v6);
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

function isMetadataHost(hostname) {
  const h = String(hostname ?? '').toLowerCase();
  return /^169\.254\.\d{1,3}\.\d{1,3}$/.test(h) || h.startsWith('[::ffff:a9fe:') || h.startsWith('[::ffff:169.254.');
}

/**
 * Pure URL & subresource security policy for a single `look` page render:
 *  - `http:` / `https:` targets may only navigate/redirect top-level to the exact same origin, and may never load `file:`.
 *  - `file:` targets are pinned to that exact canonical file (allowing `#hash`/`?query` on the same file), block all
 *    frame navigations to other files or remote origins, and restrict `file:` subresources to non-hidden files inside
 *    the approved file's parent directory (plus passive public `https:` CDN assets / `data:` / `blob:`).
 *  - Windows: a `file:` address on another computer (file://host/share/x.png) is refused before it is looked up at
 *    all: even resolving it makes Windows connect to that computer and offer it the user's sign-in, and a page can
 *    name any. Only when the page the user approved is itself on such a computer, a file in its own folder there
 *    (compared as written, before any lookup) is let through like any other.
 */
export function createLookGuard(targetUrl, { realpath = realpathSync, platform = process.platform } = {}) {
  let target = parseUrl(targetUrl);
  const protocol = target?.protocol ?? '';
  const isWeb = protocol === 'http:' || protocol === 'https:';
  const isFile = protocol === 'file:';
  let rawTargetFile = null;
  let rawTargetDir = null;
  let targetFile = null;
  let targetDir = null;
  let targetDirIsRoot = false;
  const remote = (u) => remoteFileUrl(u, platform);
  const targetRemote = isFile && remote(target);

  // A remote file: address the page names, as written, inside the approved remote page's folder (or that file itself).
  function remoteInside(u, exact) {
    if (!targetRemote || !rawTargetFile) return false;
    let p;
    try { p = path.win32.normalize(fileURLToPath(u, { windows: true })).toLowerCase(); } catch { return false; }
    if (exact) return p === path.win32.normalize(rawTargetFile).toLowerCase();
    const dir = path.win32.normalize(rawTargetDir).toLowerCase();
    return p.startsWith(dir.endsWith('\\') ? dir : `${dir}\\`);
  }

  if (isFile) {
    try {
      rawTargetFile = path.resolve(fileURLToPath(target));
      rawTargetDir = path.dirname(rawTargetFile);
      targetFile = canonicalFilePath(rawTargetFile, realpath);
      targetDir = path.dirname(targetFile);
      targetDirIsRoot = targetDir === path.parse(targetDir).root;
    } catch {
      target = null;
    }
  } else if (!isWeb || !target.hostname) {
    target = null;
  }

  function sameTargetFile(u) {
    if (!target || !isFile || u?.protocol !== 'file:') return false;
    if (remote(u) && !remoteInside(u, true)) return false;
    try { return canonicalFilePath(fileURLToPath(u), realpath) === targetFile; } catch { return false; }
  }

  function allowFrameNavigation(candidateUrl) {
    const u = parseUrl(candidateUrl);
    if (!target || !u) return false;
    if (u.href === 'about:blank' || u.href === 'about:srcdoc') return true;
    if (isWeb) {
      if (isMetadataHost(u.hostname)) return false;
      return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'data:' || u.protocol === 'blob:';
    }
    return false;
  }

  function allowNavigation(candidateUrl, { isMainFrame = true } = {}) {
    if (!isMainFrame) return allowFrameNavigation(candidateUrl);
    const u = parseUrl(candidateUrl);
    if (!target || !u) return false;
    if (isWeb) return (u.protocol === 'http:' || u.protocol === 'https:') && u.origin === target.origin;
    return sameTargetFile(u);
  }

  function allowFileSubresource(u) {
    if (remote(u) && !remoteInside(u, false)) return false;
    let rawCandidate = null;
    try { rawCandidate = path.resolve(fileURLToPath(u)); } catch { return false; }
    const canon = canonicalFilePath(rawCandidate, realpath);
    if (canon === targetFile) return true;
    if (targetDirIsRoot) return false;
    const relCanon = path.relative(targetDir, canon);
    if (!relCanon || relCanon === '..' || relCanon.startsWith(`..${path.sep}`) || path.isAbsolute(relCanon)) return false;
    if (hasBlockedPathSegment(relCanon)) return false;
    if (path.basename(rawCandidate).startsWith('.')) return false;
    const relRaw = path.relative(rawTargetDir, rawCandidate);
    if (relRaw && !relRaw.startsWith('..') && !path.isAbsolute(relRaw) && hasBlockedPathSegment(relRaw)) return false;
    return true;
  }

  function allowRequest(input) {
    const rawUrl = typeof input === 'string' ? input : input?.url;
    const resourceType = typeof input === 'object' && input ? input.resourceType : undefined;
    const method = String((typeof input === 'object' && input?.method) || 'GET').toUpperCase();
    const u = parseUrl(rawUrl);
    if (!target || !u) return false;
    if (resourceType === 'mainFrame') return allowNavigation(u.href, { isMainFrame: true });
    if (resourceType === 'subFrame') return allowFrameNavigation(u.href);
    if (isMetadataHost(u.hostname)) return false;

    if (isWeb) {
      return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'ws:' || u.protocol === 'wss:'
        || u.protocol === 'data:' || u.protocol === 'blob:' || u.href === 'about:blank' || u.href === 'about:srcdoc';
    }

    if (u.protocol === 'file:') return allowFileSubresource(u);
    if (u.protocol === 'data:' || u.protocol === 'blob:') return resourceType !== 'object';
    if (u.protocol === 'https:') {
      if (method !== 'GET' && method !== 'HEAD') return false;
      if (isPrivateOrLocalHost(u.hostname)) return false;
      return PASSIVE_FILE_NET_TYPES.has(resourceType);
    }
    return false;
  }

  return {
    valid: Boolean(target),
    protocol: target ? protocol : null,
    origin: target && isWeb ? target.origin : null,
    targetFile,
    targetDir,
    allowNavigation,
    allowFrameNavigation,
    allowRequest,
    allowFinalUrl: (currentUrl) => allowNavigation(currentUrl, { isMainFrame: true }),
  };
}

/**
 * The capture backend for look.mjs. `electron` is { BrowserWindow, desktopCapturer, systemPreferences, nativeImage };
 * `appName` is what the app is called in System Settings.
 */
export function createLookCapture({ electron, appName = 'Canopy', platform = process.platform, exec = execFile, powershell = runPowerShell, log = () => {} } = {}) {
  const { BrowserWindow, desktopCapturer, systemPreferences, nativeImage } = electron;
  const hidden = new Set();      // the windows pages are rendered in: never listed as Canopy's own
  let queue = Promise.resolve(); // one page at a time
  const prepared = new WeakSet();
  let partitionSeq = 0;          // fresh non-persistent in-memory session partition per capture
  let downloads = 0;             // how many times a page turned out to be a download

  const alive = (w) => !w.isDestroyed();
  const ownWindows = () => BrowserWindow.getAllWindows().filter((w) => alive(w) && !hidden.has(w));

  // The hidden window's session: asks for nothing, saves nothing.
  function prepare(session) {
    if (!session || prepared.has(session)) return;
    prepared.add(session);
    session.setPermissionRequestHandler?.((_wc, _permission, cb) => cb(false));
    session.setPermissionCheckHandler?.(() => false);
    session.on?.('will-download', (e) => { downloads++; e.preventDefault(); });
  }

  // The picture of what a window shows now. Right after a load, or in a window that is not on screen, there may be
  // no frame to copy yet, so it is asked for a few times. `stayHidden` is for the window that is never shown.
  async function shot(wc, stayHidden = false) {
    let last = null;
    for (let i = 0; i < SHOT_TRIES; i++) {
      try {
        const image = await wc.capturePage(undefined, { stayHidden });
        if (!image.isEmpty()) return image;
      } catch (err) { last = err; }
      await sleep(120);
    }
    throw last ?? new Error('the page drew nothing');
  }

  // The page from its top down to `height`, beyond what the window shows, without resizing the window: resizing
  // would change the layout of anything sized by the viewport (a 100vh hero), and the picture would be of a page
  // nobody sees.
  async function fullShot(wc, width, height) {
    wc.debugger.attach('1.3');
    try {
      const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
      return nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
    } finally { try { wc.debugger.detach(); } catch { /* the window is gone */ } }
  }

  async function render({ url, width, height, fullPage, fullHeight = 4000, scrollY = 0, signal }) {
    if (signal?.aborted) throw coded('aborted', 'stopped');
    const guard = createLookGuard(url);
    if (!guard.valid) throw coded('blocked', `blocked navigation to ${String(url ?? '')}`, { blockedUrl: String(url ?? ''), reason: 'ERR_BLOCKED_BY_CLIENT' });
    const partition = `${PARTITION}-${++partitionSeq}`;
    const win = new BrowserWindow({
      show: false, width, height, useContentSize: true, frame: false, focusable: false, skipTaskbar: true,
      // Offscreen: the page is drawn at 1x whatever the display, with no window on screen. disableDialogs: an alert()
      // must not put a dialog in front of the user.
      webPreferences: { offscreen: true, partition, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true, backgroundThrottling: false },
    });
    hidden.add(win);
    const wc = win.webContents;
    let onAbort = null;
    let timer = null;
    let loadTimer = null;
    try {
      // Whatever the page does (a script that never ends), the look ends: the window goes, and what waits on it fails.
      const gone = new Promise((_, reject) => {
        onAbort = () => reject(coded('aborted', 'stopped'));
        signal?.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => reject(coded('timeout', 'took too long')), TOTAL_MS);
      });
      gone.catch(() => {});
      const within = (p) => Promise.race([p, gone]);

      prepare(wc.session);
      wc.setAudioMuted(true);
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      // Each look starts from an empty browser: an old copy from the cache or a service worker would be a picture
      // of something that is no longer there.
      await within(Promise.all([wc.session.clearCache(), wc.session.clearStorageData()]).catch(() => {}));

      let blockedNavigation = null;
      let notifyBlocked = null;
      const onBlocked = new Promise((r) => { notifyBlocked = r; });
      const blockMain = (targetUrl) => {
        const bad = String(targetUrl ?? '');
        if (!blockedNavigation) blockedNavigation = bad || 'disallowed URL';
        notifyBlocked?.('blocked');
        try { wc.stop?.(); } catch { /* ignore */ }
      };
      const blockedError = (bad = blockedNavigation) => coded('blocked', `blocked navigation to ${bad}`, { blockedUrl: bad, reason: 'ERR_BLOCKED_BY_CLIENT' });

      wc.on('will-navigate', (event, urlArg) => {
        const nextUrl = typeof urlArg === 'string' ? urlArg : event?.url;
        if (!guard.allowNavigation(nextUrl, { isMainFrame: true })) {
          event?.preventDefault?.();
          blockMain(nextUrl);
        }
      });
      wc.on('will-redirect', (event, urlArg, _isInPlace, isMainArg) => {
        const nextUrl = typeof urlArg === 'string' ? urlArg : event?.url;
        const isMainFrame = (typeof isMainArg === 'boolean' ? isMainArg : event?.isMainFrame) !== false;
        if (!guard.allowNavigation(nextUrl, { isMainFrame })) {
          event?.preventDefault?.();
          if (isMainFrame) blockMain(nextUrl);
        }
      });
      wc.on('will-frame-navigate', (details, urlArg) => {
        const nextUrl = typeof details?.url === 'string' ? details.url : urlArg;
        const isMainFrame = details?.isMainFrame === true;
        if (!guard.allowNavigation(nextUrl, { isMainFrame })) {
          details?.preventDefault?.();
          if (isMainFrame) blockMain(nextUrl);
        }
      });
      wc.session?.webRequest?.onBeforeRequest?.((details, cb) => {
        if (details?.webContentsId != null && wc.id != null && details.webContentsId !== wc.id) {
          cb({ cancel: false });
          return;
        }
        const ok = guard.allowRequest(details);
        if (!ok && details?.resourceType === 'mainFrame') blockMain(details?.url);
        cb({ cancel: !ok });
      });

      const errors = [];
      let status = null;
      let ready = false;
      const downloadsBefore = downloads;
      wc.on('console-message', (e) => { if (e?.level === 'error' && errors.length < 50) errors.push(String(e.message ?? '')); });
      wc.on('did-navigate', (_e, _url, code) => { status = typeof code === 'number' ? code : null; });
      wc.on('dom-ready', () => { ready = true; });

      let slow = false;
      const loading = wc.loadURL(url).then(() => null, (err) => err);
      const failed = await within(Promise.race([
        loading,
        onBlocked,
        new Promise((r) => { loadTimer = setTimeout(() => r('slow'), LOAD_MS); }),
      ]));
      if (blockedNavigation || failed === 'blocked') throw blockedError();
      if (failed === 'slow') {
        // Still loading (a stream that never closes, an image that never arrives). If there is a page, look at it.
        if (!ready) throw coded('timeout', 'did not load');
        slow = true;
        wc.stop();
      } else if (failed) {
        // A download fails the load a moment before the session hears of the download.
        if (!ready) await within(sleep(100));
        if (blockedNavigation) throw blockedError();
        if (downloads > downloadsBefore) throw coded('download', 'a download');
        // -3 is "aborted": only proceed when no navigation was blocked and the reached page still satisfies the target guard.
        const currentUrl = wc.getURL();
        if (failed.errno === -3) {
          if (currentUrl && currentUrl !== 'about:blank' && !guard.allowFinalUrl(currentUrl)) throw blockedError(currentUrl);
          if (!(ready && guard.allowFinalUrl(currentUrl))) throw coded('load', String(failed.message ?? failed), { reason: failed.code ?? 'ERR_FAILED' });
        } else {
          throw coded('load', String(failed.message ?? failed), { reason: failed.code ?? 'ERR_FAILED' });
        }
      }
      if (blockedNavigation) throw blockedError();
      const landedUrl = wc.getURL();
      if (!guard.allowFinalUrl(landedUrl)) throw blockedError(landedUrl || 'about:blank');

      await within(wc.executeJavaScript(SETTLE));
      if (blockedNavigation) throw blockedError();
      const settledUrl = wc.getURL();
      if (!guard.allowFinalUrl(settledUrl)) throw blockedError(settledUrl || 'about:blank');
      if (scrollY > 0 && !fullPage) {
        await within(wc.executeJavaScript(`window.scrollTo(0, ${Number(scrollY)})`));
        await within(sleep(150));
      }
      if (blockedNavigation || !guard.allowFinalUrl(wc.getURL())) throw blockedError(blockedNavigation ?? wc.getURL());
      const size = await within(wc.executeJavaScript(MEASURE));
      const tall = Math.max(1, Math.min(size.height, fullHeight));
      const image = await within(fullPage ? fullShot(wc, width, tall) : shot(wc, true));
      const captured = { width, height: fullPage ? tall : height };
      // What is where in the picture, read once it is taken. A page that will not say gives a picture without a map.
      const elements = await within(wc.executeJavaScript(elementsScript({ top: fullPage ? 0 : size.y, ...captured, max: 400 })))
        .catch((err) => { if (err?.code) throw err; log(`look: element map failed: ${err?.message ?? err}`); return null; });
      if (blockedNavigation || !guard.allowFinalUrl(wc.getURL())) throw blockedError(blockedNavigation ?? wc.getURL());
      return {
        image, captured, page: { width: size.width, height: size.height },
        scrollY: fullPage ? 0 : size.y, url: wc.getURL(), status, errors, slow, elements: Array.isArray(elements) ? elements : null,
      };
    } finally {
      clearTimeout(timer);
      clearTimeout(loadTimer);
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      try { wc.session?.webRequest?.onBeforeRequest?.(null); } catch { /* session mock or already torn down */ }
      hidden.delete(win);
      if (alive(win)) win.destroy();
    }
  }

  // The app each window on screen belongs to. Without it windows are still found by their titles.
  function windowRows() {
    if (platform === 'win32') {
      return Promise.resolve(powershell(WINDOWS_LIST, { timeout: 5000 })).then((out) => {
        if (out == null) log('look: window list failed');
        return parseWindowList(out);
      }, () => []);
    }
    if (platform !== 'darwin') return Promise.resolve([]);
    return new Promise((resolve) => {
      exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', WINDOW_LIST], { timeout: 5000 }, (err, stdout) => {
        if (err) log(`look: window list failed: ${err?.message ?? err}`);
        resolve(err ? [] : parseWindowList(stdout));
      });
    });
  }

  /** macOS Screen Recording permission for this app. Other systems have none to give. */
  function screenAccess() {
    if (platform !== 'darwin') return 'granted';
    try { return systemPreferences.getMediaAccessStatus('screen'); } catch { return 'unknown'; }
  }

  // Every window desktopCapturer can see, each with its picture.
  const sources = () => desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: THUMB, height: THUMB }, fetchWindowIcons: false })
    .catch((err) => { log(`look: window capture failed: ${err?.message ?? err}`); return []; });

  return {
    appName,
    platform,
    /** Render a page and capture it. One at a time; a second call waits for the first. */
    page(opts) {
      const run = queue.then(() => render(opts));
      queue = run.catch(() => {});
      return run;
    },
    ownWindows() {
      return ownWindows().map((w) => ({
        app: appName, title: w.getTitle() || appName, own: true,
        // A minimized window may never draw: give up rather than wait for it.
        capture: () => Promise.race([shot(w.webContents), sleep(5000).then(() => { throw new Error('the window did not draw'); })]),
      }));
    },
    /** Other apps' windows, front to back. Listing them is quick; `capture()` is what takes the picture. */
    async otherWindows() {
      const ownIds = new Set(ownWindows().map((w) => windowNumber(w.getMediaSourceId())));
      if (platform === 'win32') {
        const [seen, names] = await Promise.all([sources(), windowRows()]);
        return joinWindows(seen, names, ownIds, { capturerOrder: true }).map(({ image, ...w }) => ({ ...w, capture: async () => image }));
      }
      const rows = screenAccess() === 'granted' ? await windowRows() : [];
      if (rows.length) {
        return rows.filter((r) => !ownIds.has(r.id)).map((r) => ({
          app: r.app, title: r.title,
          capture: async () => (await sources()).find((s) => windowNumber(s.id) === r.id)?.thumbnail ?? null,
        }));
      }
      // No list to go by (the permission is missing, or this is not a Mac): the capturer's own. On a Mac without
      // the permission, this first try to capture is also what makes macOS ask the user for it.
      const [seen, names] = await Promise.all([sources(), windowRows()]);
      return joinWindows(seen, names, ownIds).map(({ image, ...w }) => ({ ...w, capture: async () => image }));
    },
    screenAccess,
  };
}
