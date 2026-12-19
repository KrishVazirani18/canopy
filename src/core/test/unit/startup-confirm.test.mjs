// Startup (and with it an update that was just installed) is confirmed only once the window says it shows a usable
// screen, never when the page has merely loaded: index.html draws the boot logo itself, so a window whose code
// breaks before React draws anything would otherwise pass for started and lose its rollback. Read from the sources:
// no unit test opens the real window.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('main confirms the start on the window’s word, not on page load', () => {
  const main = read('src/main.mjs');
  const at = main.indexOf("wc.on('did-finish-load'");
  const loaded = main.slice(at, main.indexOf('\n  });', at));
  assert.ok(loaded.length > 0);
  assert.ok(!/confirmStarted|confirmStart\(/.test(loaded), 'a loaded page confirms nothing');
  assert.equal([...main.matchAll(/appUpdate\.confirmStarted\(/g)].length, 1, 'one place confirms');
  assert.match(main, /ipcMain\.on\('app:mounted', \(e\) => \{ if \(fromApp\(e\)\) confirmStart\(\); \}\);/);
  assert.match(main, /function confirmStart\(\) \{\n  if \(startConfirmed\) return;\n  startConfirmed = true;\n  appUpdate\.confirmStarted\(\)/);
  assert.match(read('src/preload.cjs'), /appMounted: \(\) => ipcRenderer\.send\('app:mounted'\),/);
});

test('the window says so only once a screen someone can use is up, and the self-test asks for it', () => {
  const appTsx = read('renderer/src/App.tsx');
  assert.match(appTsx, /const usable = view\.name !== 'loading' \|\| firstRun;\n  useEffect\(\(\) => \{ if \(usable\) api\.appMounted\?\.\(\); \}, \[usable\]\);/);
  assert.ok(read('renderer/index.html').includes('<div id="boot"'), 'the logo the page draws by itself');
  const selftest = read('src/selftest.mjs');
  assert.match(selftest, /expect\(o\.mounted === true, /);
  assert.match(selftest, /expect\(page\.drawn > 0 && !page\.boot, /);
});
