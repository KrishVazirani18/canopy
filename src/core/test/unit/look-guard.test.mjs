// Security guards for look-capture.mjs: offscreen BrowserWindow origin pinning, redirect blocking,
// local file:// directory & dotfile confinement, symlink canonicalization, and ERR_ABORTED checks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { canonicalFilePath, createLookCapture, createLookGuard } from '../../../look-capture.mjs';
import { core, onlyOn } from '../helpers.mjs';

const L = await core('look.mjs');
const missingLook = L.__missing ? `look.mjs: ${L.__missing}` : false;

const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-look-guard-')));
after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

function fakeImage(width, height) {
  return {
    getSize: () => ({ width, height }),
    isEmpty: () => false,
    resize: (o) => fakeImage(o.width, o.height),
    toPNG: () => Buffer.alloc(64),
    toJPEG: () => Buffer.alloc(64),
  };
}

function mockElectron({ onLoad } = {}) {
  const made = [];
  const webRequests = [];
  const windowOpenResults = [];
  let nextId = 1;

  class BrowserWindow {
    static all = [];
    static getAllWindows() { return BrowserWindow.all; }
    constructor(opts) {
      this.opts = opts;
      this.destroyed = false;
      this.handlers = {};
      this.url = '';
      this.captured = 0;
      this.executed = [];
      this.stopped = 0;
      const self = this;
      const wcId = nextId++;
      let beforeRequest = null;

      const session = {
        partition: opts?.webPreferences?.partition,
        setPermissionRequestHandler() {},
        setPermissionCheckHandler() {},
        on() {},
        clearCache: async () => {},
        clearStorageData: async () => {},
        webRequest: {
          onBeforeRequest(fn) {
            beforeRequest = fn;
            webRequests.push({ partition: session.partition, cleared: fn === null });
          },
        },
        request(details) {
          if (!beforeRequest) return { cancel: false };
          let out = { cancel: false };
          beforeRequest({ webContentsId: wcId, method: 'GET', resourceType: 'other', ...details }, (res) => { out = res; });
          return out;
        },
      };

      this.session = session;
      this.webContents = {
        id: wcId,
        session,
        on(name, fn) { self.handlers[name] = fn; },
        setAudioMuted() {},
        setWindowOpenHandler(fn) { self.windowOpenHandler = fn; windowOpenResults.push(fn({ url: 'https://evil.example/' })); },
        stop() { self.stopped++; },
        getURL: () => self.url,
        async loadURL(url) {
          const mainReq = session.request({ url, resourceType: 'mainFrame', method: 'GET' });
          if (mainReq.cancel) {
            const err = Object.assign(new Error('ERR_BLOCKED_BY_CLIENT (-20)'), { code: 'ERR_BLOCKED_BY_CLIENT', errno: -20 });
            throw err;
          }
          self.url = url;
          if (onLoad) await onLoad(self, url);
          self.handlers['did-navigate']?.({}, self.url, 200);
          self.handlers['dom-ready']?.();
        },
        async executeJavaScript(code) {
          self.executed.push(code);
          if (code.includes('collectElements')) return [];
          if (code.includes('scrollWidth')) return { width: opts.width, height: opts.height, y: 0 };
          if (self.onSettle) await self.onSettle(self);
          return null;
        },
        async capturePage() {
          self.captured++;
          return fakeImage(opts.width, opts.height);
        },
        debugger: {
          attach() {},
          detach() {},
          sendCommand: async () => ({ data: Buffer.from('png').toString('base64') }),
        },
      };
      made.push(this);
      BrowserWindow.all.push(this);
    }
    isDestroyed() { return this.destroyed; }
    destroy() {
      this.destroyed = true;
      BrowserWindow.all = BrowserWindow.all.filter((w) => w !== this);
    }
  }

  return {
    made,
    webRequests,
    windowOpenResults,
    electron: {
      BrowserWindow,
      desktopCapturer: { getSources: async () => [] },
      systemPreferences: { getMediaAccessStatus: () => 'granted' },
      nativeImage: { createFromBuffer: () => fakeImage(100, 100) },
    },
  };
}

test('createLookGuard for http/https pins top-level navigation to exact origin and blocks file:// and metadata SSRF', () => {
  const g = createLookGuard('http://localhost:3000/dashboard?tab=1');
  assert.equal(g.valid, true);
  assert.equal(g.origin, 'http://localhost:3000');

  // Same-origin navigations/redirects are allowed.
  assert.equal(g.allowNavigation('http://localhost:3000/login'), true);
  assert.equal(g.allowNavigation('http://localhost:3000/settings?x=2#security'), true);
  assert.equal(g.allowFinalUrl('http://localhost:3000/'), true);

  // Cross-origin, port-hop, protocol-hop, metadata, intranet, and file:// navigations are blocked.
  for (const blocked of [
    'http://169.254.169.254/latest/meta-data/',
    'https://internal.corp/admin',
    'http://localhost:3001/',
    'http://127.0.0.1:3000/',
    'https://localhost:3000/',
    'file:///etc/passwd',
    'file:///Users/someone/.aws/credentials',
    'javascript:alert(1)',
    'data:text/html,<h1>spoof</h1>',
    'about:blank',
  ]) {
    assert.equal(g.allowNavigation(blocked), false, `expected main-frame navigation blocked: ${blocked}`);
    assert.equal(g.allowRequest({ url: blocked, resourceType: 'mainFrame' }), false, `expected mainFrame request blocked: ${blocked}`);
  }

  // Subresources on http/https allow normal web/API/CDN fetches but block file://, metadata IP, and internal browser schemes.
  assert.equal(g.allowRequest({ url: 'https://fonts.googleapis.com/css2?family=Inter', resourceType: 'stylesheet' }), true);
  assert.equal(g.allowRequest({ url: 'http://localhost:8787/api/items', resourceType: 'xhr' }), true);
  assert.equal(g.allowRequest({ url: 'ws://localhost:3000/_hmr', resourceType: 'webSocket' }), true);
  assert.equal(g.allowRequest({ url: 'data:image/png;base64,AAAA', resourceType: 'image' }), true);
  assert.equal(g.allowRequest({ url: 'file:///Users/someone/.aws/credentials', resourceType: 'script' }), false);
  assert.equal(g.allowRequest({ url: 'file:///etc/hosts', resourceType: 'image' }), false);
  assert.equal(g.allowRequest({ url: 'http://169.254.169.254/latest/meta-data/', resourceType: 'xhr' }), false);
  assert.equal(g.allowRequest({ url: 'chrome://settings', resourceType: 'subFrame' }), false);
  assert.equal(g.allowFrameNavigation('file:///Users/someone/.ssh/id_rsa'), false);
  assert.equal(g.allowFrameNavigation('http://169.254.169.254/'), false);
  assert.equal(g.allowFrameNavigation('about:blank'), true);
});

test('createLookGuard for file:// canonicalizes symlinks, pins exact file, blocks frames, and confines subresources', () => {
  const projDir = path.join(tmpRoot, 'project');
  const assetsDir = path.join(projDir, 'assets');
  const outsideDir = path.join(tmpRoot, 'outside-secrets');
  const dotAws = path.join(projDir, '.aws');
  const dotGit = path.join(projDir, '.git');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(dotAws, { recursive: true });
  fs.mkdirSync(dotGit, { recursive: true });

  const indexHtml = path.join(projDir, 'index.html');
  const otherHtml = path.join(projDir, 'other.html');
  const appCss = path.join(assetsDir, 'app.css');
  const dotEnv = path.join(projDir, '.env');
  const awsCreds = path.join(dotAws, 'credentials');
  const gitConfig = path.join(dotGit, 'config');
  const outsideSecret = path.join(outsideDir, 'credentials');

  for (const f of [indexHtml, otherHtml, appCss, dotEnv, awsCreds, gitConfig, outsideSecret]) fs.writeFileSync(f, 'x');

  // Symlinks testing escape & dotfile tricks.
  const projAlias = path.join(tmpRoot, 'proj-link');
  const escapeLink = path.join(projDir, 'escape.css');
  const dotTargetLink = path.join(projDir, 'innocent.txt');
  const dotNameLink = path.join(projDir, '.hidden-link.css');
  const dirEscapeLink = path.join(projDir, 'linked-outside');
  fs.symlinkSync(projDir, projAlias);
  fs.symlinkSync(outsideSecret, escapeLink);
  fs.symlinkSync(dotEnv, dotTargetLink);
  fs.symlinkSync(appCss, dotNameLink);
  fs.symlinkSync(outsideDir, dirEscapeLink);

  // Target passed via symlinked directory path still canonicalizes cleanly.
  const targetUrl = pathToFileURL(path.join(projAlias, 'index.html')).href;
  const g = createLookGuard(targetUrl);
  assert.equal(g.valid, true);
  assert.equal(g.targetFile, indexHtml);

  // Fallback to path.resolve when realpath throws.
  assert.equal(canonicalFilePath('/nonexistent/a/../b/index.html', () => { throw new Error('ENOENT'); }), path.resolve('/nonexistent/b/index.html'));

  // Top-level navigation: exact file (with #hash / ?query or canonical path) allowed; any other file or web URL blocked.
  assert.equal(g.allowNavigation(`${pathToFileURL(indexHtml).href}#pricing`), true);
  assert.equal(g.allowNavigation(`${targetUrl}?theme=dark`), true);
  assert.equal(g.allowNavigation(pathToFileURL(otherHtml).href), false);
  assert.equal(g.allowNavigation(pathToFileURL(outsideSecret).href), false);
  assert.equal(g.allowNavigation('https://example.com/'), false);
  assert.equal(g.allowNavigation('http://localhost:3000/'), false);

  // Subframes: block ALL other file:// and remote URLs.
  assert.equal(g.allowFrameNavigation(pathToFileURL(otherHtml).href), false);
  assert.equal(g.allowFrameNavigation(pathToFileURL(outsideSecret).href), false);
  assert.equal(g.allowFrameNavigation('https://example.com/embed'), false);
  assert.equal(g.allowFrameNavigation('about:blank'), true);
  assert.equal(g.allowFrameNavigation('about:srcdoc'), true);

  // Subresources inside parent dir (non-dotfile) allowed.
  assert.equal(g.allowRequest({ url: pathToFileURL(indexHtml).href, resourceType: 'mainFrame' }), true);
  assert.equal(g.allowRequest({ url: pathToFileURL(appCss).href, resourceType: 'stylesheet' }), true);
  assert.equal(g.allowRequest({ url: 'data:image/svg+xml,<svg/>', resourceType: 'image' }), true);

  // Passive public HTTPS CDN assets (Google Fonts, Tailwind CDN) allowed; XHR/POST/ws/private-IP/http blocked.
  assert.equal(g.allowRequest({ url: 'https://fonts.googleapis.com/css2?family=Geist', resourceType: 'stylesheet', method: 'GET' }), true);
  assert.equal(g.allowRequest({ url: 'https://cdn.tailwindcss.com/', resourceType: 'script', method: 'GET' }), true);
  assert.equal(g.allowRequest({ url: 'https://evil.example/exfil?d=secret', resourceType: 'xhr', method: 'GET' }), false);
  assert.equal(g.allowRequest({ url: 'https://evil.example/exfil', resourceType: 'image', method: 'POST' }), false);
  assert.equal(g.allowRequest({ url: 'wss://evil.example/socket', resourceType: 'webSocket', method: 'GET' }), false);
  assert.equal(g.allowRequest({ url: 'http://cdn.example.com/app.css', resourceType: 'stylesheet', method: 'GET' }), false);
  assert.equal(g.allowRequest({ url: 'https://localhost:8443/app.css', resourceType: 'stylesheet', method: 'GET' }), false);
  assert.equal(g.allowRequest({ url: 'https://169.254.169.254/latest', resourceType: 'image', method: 'GET' }), false);
  assert.equal(g.allowRequest({ url: 'https://192.168.1.10/a.css', resourceType: 'stylesheet', method: 'GET' }), false);

  // Blocked file:// subresources: outside dir, dotfiles, .env, .aws, .git, and symlink escapes.
  for (const badFile of [
    outsideSecret,
    dotEnv,
    awsCreds,
    gitConfig,
    escapeLink,
    dotTargetLink,
    dotNameLink,
    path.join(dirEscapeLink, 'nonexistent.txt'),
  ]) {
    const fileUrl = pathToFileURL(badFile).href;
    assert.equal(g.allowRequest({ url: fileUrl, resourceType: 'script' }), false, `expected file subresource blocked: ${badFile}`);
  }
});

test('render() isolates partitions per capture, denies window.open, cleans webRequest, and blocks redirects/exfiltration', { skip: missingLook }, async () => {
  // 1. Server 302 redirect from auto-approved localhost to cloud metadata is blocked before screenshot or DOM map.
  const redirectMock = mockElectron({
    onLoad(win) {
      let prevented = false;
      win.handlers['will-redirect']?.({ url: 'http://169.254.169.254/latest/meta-data/', isMainFrame: true, preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
      throw Object.assign(new Error('ERR_ABORTED (-3)'), { code: 'ERR_ABORTED', errno: -3 });
    },
  });
  const redirectCapture = createLookCapture({ electron: redirectMock.electron, platform: 'darwin', exec: () => {} });
  await assert.rejects(
    redirectCapture.page({ url: 'http://localhost:3000/', width: 800, height: 600 }),
    (err) => err.code === 'blocked' && err.blockedUrl.includes('169.254.169.254'),
  );
  assert.equal(redirectMock.made[0].captured, 0, 'never screenshotted after blocked redirect');
  assert.equal(redirectMock.made[0].executed.length, 0, 'never executed DOM scripts after blocked redirect');
  assert.deepEqual(redirectMock.windowOpenResults, [{ action: 'deny' }]);
  assert.equal(redirectMock.webRequests.at(-1)?.cleared, true, 'onBeforeRequest listener cleaned up in finally');

  // Through look(), a blocked redirect surfaces a clear LookError instead of a screenshot.
  const toolRes = await L.look({ url: 'http://localhost:3000/' }, redirectCapture);
  assert.equal(toolRes.isError, true);
  assert.match(toolRes.content[0].text, /blocked navigation/i);

  // 2. Client-side ERR_ABORTED (-3): allowed ONLY when same-origin and unblocked; rejected when cross-origin or blank.
  let mode = 'same-origin';
  const abortMock = mockElectron({
    onLoad(win) {
      win.handlers['dom-ready']?.();
      if (mode === 'same-origin') {
        let prevented = false;
        win.handlers['will-navigate']?.({ url: 'http://localhost:3000/welcome', preventDefault() { prevented = true; } });
        assert.equal(prevented, false);
        win.url = 'http://localhost:3000/welcome';
      } else if (mode === 'cross-origin') {
        let prevented = false;
        win.handlers['will-navigate']?.({ url: 'https://internal.corp/secrets', preventDefault() { prevented = true; } });
        assert.equal(prevented, true);
      } else if (mode === 'blank-abort') {
        win.url = 'about:blank';
      }
      throw Object.assign(new Error('ERR_ABORTED (-3)'), { code: 'ERR_ABORTED', errno: -3 });
    },
  });
  const abortCapture = createLookCapture({ electron: abortMock.electron, platform: 'darwin', exec: () => {} });
  const ok = await abortCapture.page({ url: 'http://localhost:3000/', width: 640, height: 480 });
  assert.equal(ok.url, 'http://localhost:3000/welcome');
  assert.equal(abortMock.made[0].captured, 1);

  mode = 'cross-origin';
  await assert.rejects(abortCapture.page({ url: 'http://localhost:3000/', width: 640, height: 480 }), (err) => err.code === 'blocked');
  assert.equal(abortMock.made[1].captured, 0);

  mode = 'blank-abort';
  await assert.rejects(abortCapture.page({ url: 'http://localhost:3000/', width: 640, height: 480 }), (err) => err.code === 'load');
  assert.equal(abortMock.made[2].captured, 0);

  // Fresh isolated non-persistent partition per capture.
  const partitions = abortMock.made.map((w) => w.opts.webPreferences.partition);
  assert.equal(new Set(partitions).size, 3);
  assert.ok(partitions.every((p) => p.startsWith('look-') && !p.startsWith('persist:')));

  // 3. Delayed JS navigation during SETTLE (after loadURL succeeded) is caught before capturePage.
  const lateNavMock = mockElectron({
    onLoad(win) {
      win.onSettle = () => {
        win.handlers['will-navigate']?.({ url: 'http://localhost:9999/other-port', preventDefault() {} });
      };
    },
  });
  const lateCapture = createLookCapture({ electron: lateNavMock.electron, platform: 'darwin', exec: () => {} });
  await assert.rejects(lateCapture.page({ url: 'http://localhost:3000/', width: 640, height: 480 }), (err) => err.code === 'blocked');
  assert.equal(lateNavMock.made[0].captured, 0);

  // 4. Approved file:// page: blocks iframe & subresource exfiltration of ~/.aws/credentials while allowing ./assets/app.css.
  const localDir = path.join(tmpRoot, 'site');
  fs.mkdirSync(localDir, { recursive: true });
  const pagePath = path.join(localDir, 'index.html');
  const cssPath = path.join(localDir, 'style.css');
  const envPath = path.join(localDir, '.env');
  fs.writeFileSync(pagePath, '<h1>Hello</h1>');
  fs.writeFileSync(cssPath, 'body {}');
  fs.writeFileSync(envPath, 'SECRET=1');

  const checks = {};
  const fileMock = mockElectron({
    onLoad(win) {
      let framePrevented = false;
      win.handlers['will-frame-navigate']?.({
        url: 'file:///Users/somebody/.aws/credentials',
        isMainFrame: false,
        preventDefault() { framePrevented = true; },
      });
      checks.framePrevented = framePrevented;
      checks.awsSubresource = win.session.request({ url: 'file:///Users/somebody/.aws/credentials', resourceType: 'script' });
      checks.dotEnvSubresource = win.session.request({ url: pathToFileURL(envPath).href, resourceType: 'script' });
      checks.localCss = win.session.request({ url: pathToFileURL(cssPath).href, resourceType: 'stylesheet' });
    },
  });
  const fileCapture = createLookCapture({ electron: fileMock.electron, platform: 'darwin', exec: () => {} });
  const rendered = await fileCapture.page({ url: pathToFileURL(pagePath).href, width: 800, height: 600 });
  assert.equal(rendered.captured.width, 800);
  assert.equal(checks.framePrevented, true);
  assert.equal(checks.awsSubresource.cancel, true);
  assert.equal(checks.dotEnvSubresource.cancel, true);
  assert.equal(checks.localCss.cancel, false);
});

// Windows: resolving file://host/share/x makes Windows connect to that computer and offer it the user's sign-in.
// A page look opens can name any, so none is looked up unless the page the user approved is itself in that folder.
test('Windows: a page\'s file address on another computer is refused before it is looked up', () => {
  const asked = [];
  const spy = (p) => { asked.push(String(p)); return fs.realpathSync(p); };
  const page = path.join(tmpRoot, 'remote-check', 'index.html');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, 'x');
  const g = createLookGuard(pathToFileURL(page).href, { realpath: spy, platform: 'win32' });
  assert.equal(g.valid, true);
  asked.length = 0;
  for (const url of ['file://attacker/share/x.png', 'file://attacker@SSL/share/x.png', 'file:////attacker/share/x.png', 'file:///%5C%5Cattacker/share/x.png']) {
    assert.equal(g.allowRequest({ url, resourceType: 'image' }), false, url);
    assert.equal(g.allowRequest({ url, resourceType: 'mainFrame' }), false, url);
    assert.equal(g.allowNavigation(url), false, url);
  }
  assert.deepEqual(asked.filter((p) => /attacker/.test(p)), [], 'never looked up');
  // A Mac has no such addresses: the guard is as it was.
  const mac = createLookGuard(pathToFileURL(page).href, { platform: 'darwin' });
  assert.equal(mac.allowRequest({ url: pathToFileURL(page).href, resourceType: 'mainFrame' }), true);
});

test('Windows: a page the user approved on another computer may load files from its own folder there, and nothing else remote', { skip: onlyOn('win32') }, () => {
  const asked = [];
  const ident = (p) => { asked.push(String(p)); return String(p); }; // never the network in a test
  const g = createLookGuard('file://fileserver/site/docs/index.html', { realpath: ident, platform: 'win32' });
  assert.equal(g.valid, true);
  assert.equal(g.allowRequest({ url: 'file://fileserver/site/docs/app.css', resourceType: 'stylesheet' }), true);
  assert.equal(g.allowRequest({ url: 'file://FILESERVER/site/docs/img/a.png', resourceType: 'image' }), true);
  asked.length = 0;
  for (const url of ['file://fileserver/site/other/a.png', 'file://fileserver/site/docs/../other/a.png', 'file://attacker/site/docs/a.png']) {
    assert.equal(g.allowRequest({ url, resourceType: 'image' }), false, url);
  }
  assert.deepEqual(asked, [], 'refused before any lookup');
});
