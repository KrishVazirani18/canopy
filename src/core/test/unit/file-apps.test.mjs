import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { localReplyPath, rehypeLocalFileLinks } from '../../../../renderer/src/lib/reply-file-links.ts';
import { programOf, registerFileOpening, windowsOpener } from '../../../file-apps.mjs';
import { onlyOn } from '../helpers.mjs';

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'canopy-file-apps-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'Meeting notes.MD');
  await writeFile(file, 'Notes');
  const h = { installed: '/System/Applications/TextEdit.app', rules: undefined, calls: [], defaultApp: 'TextEdit' };
  h.register = () => {
    const routes = {};
    // The Mac's rules, on whatever system the test runs (Windows has its own: see winFixture).
    registerFileOpening((key, fn) => { routes[key] = fn; }, {
      platform: 'darwin', home: () => dir, cwd: () => dir,
      shell: { openPath: async p => { h.calls.push(['default', p]); return ''; }, showItemInFolder: p => h.calls.push(['finder', p]) },
      defaultAppName: () => h.defaultApp, pickApp: async () => h.installed,
      load: () => h.rules, save: async rules => { h.rules = rules; }, openWith: async (...args) => h.calls.push(['app', ...args]),
    });
    return { list: routes['file-apps:list'], set: routes['file-apps:set'], open: routes['path:open'] };
  };
  return { dir, file, h, ...h.register() };
}

test('opening a file uses the system default until this extension has an app', { skip: onlyOn('darwin') }, async t => {
  const { h, dir, file, list, set, open } = await fixture(t);
  assert.deepEqual(list(), { apps: {} });
  await open(file);
  assert.deepEqual(await set(' MD ', 'choose'), { apps: { '.md': 'TextEdit' } });
  const again = h.register();
  await again.open('Meeting notes.MD:12:4', dir);
  await writeFile(path.join(dir, 'notes.txt'), '');
  await again.open('~/notes.txt');
  h.installed = null;
  assert.equal((await set('.md', 'choose')).canceled, true);
  assert.deepEqual(again.list(), { apps: { '.md': 'TextEdit' } });
  assert.deepEqual(await again.set('md', 'reset'), { apps: {} });
  await open(file);
  assert.deepEqual(h.calls, [
    ['default', file], ['app', '/System/Applications/TextEdit.app', file], ['default', path.join(dir, 'notes.txt')], ['default', file],
  ]);
});

test('Finder, folders, and missing files keep their behavior with a saved rule', async t => {
  const { h, dir, file, open, set } = await fixture(t);
  h.rules = { '.md': '/Applications/Gone.app' };
  assert.ok((await open(file, dir, true)).revealed);
  const folder = path.join(dir, 'Folder.md');
  await mkdir(folder);
  await open(folder);
  const script = path.join(dir, 'task.command');
  const link = path.join(dir, 'linked.md');
  await writeFile(script, '');
  await symlink(script, link);
  assert.ok((await open(link)).revealed);
  h.defaultApp = 'Terminal';
  assert.ok((await open(file)).revealed);
  assert.deepEqual(await open('missing.md'), { ok: false, missing: path.join(dir, 'missing.md') });
  await assert.rejects(set('command', 'choose'), /Finder/);
  await assert.rejects(set('a/b', 'choose'), /extension/);
  assert.deepEqual(h.calls, [['finder', file], ['default', folder], ['finder', link], ['finder', file]]);
});

test('an unavailable selected app reports the problem and a terminal cannot replace it', { skip: onlyOn('darwin') }, async t => {
  const { h, file, open, set } = await fixture(t);
  h.rules = { '.md': '/Applications/Gone.app' };
  assert.match((await open(file)).error, /Gone is unavailable/);
  h.installed = '/System/Applications/Utilities/Terminal.app';
  await assert.rejects(set('md', 'choose'), /opens documents/);
  assert.equal(h.rules['.md'], '/Applications/Gone.app');
  assert.equal(h.calls.length, 0);
});

test('local document links resolve against their own chat before Markdown normalizes the URL', () => {
  const link = href => ({ type: 'element', tagName: 'a', properties: { href }, children: [] });
  const nodes = ['notes.md', '../guide.md#part', 'https://example.org/notes.md', '/tmp/notes.md', '#part'].map(link);
  const image = { type: 'element', tagName: 'img', properties: { src: 'photo.png' }, children: [] };
  rehypeLocalFileLinks({ cwd: '/work/My #1 project' })({ type: 'root', children: [...nodes, image] });
  assert.deepEqual(nodes.map(n => n.properties.href), [
    '/work/My%20%231%20project/notes.md', '/work/My%20%231%20project/../guide.md#part', 'https://example.org/notes.md', '/tmp/notes.md', '#part',
  ]);
  assert.equal(image.properties.src, '/work/My%20%231%20project/photo.png', 'a picture is found the same way');
  assert.equal(localReplyPath(nodes[0].properties.href), '/work/My #1 project/notes.md');
  for (const url of ['//example.org/file.md', 'https://example.org/file.md', 'file:///a.md', '#part', '%ab.md']) assert.equal(localReplyPath(url), null);
});

test('a file:/// link (Antigravity writes them) is the local path it names, not a blocked link', () => {
  const link = href => ({ type: 'element', tagName: 'a', properties: { href }, children: [] });
  const nodes = ['file:///Users/sam/My%20Project/src/main.mjs', 'file:///tmp/a.txt#L4', 'file://localhost/tmp/b.md', 'file://other-host/tmp/c.md', 'file:///'].map(link);
  rehypeLocalFileLinks({ cwd: null })({ type: 'root', children: nodes });
  assert.deepEqual(nodes.map(n => n.properties.href), ['/Users/sam/My%20Project/src/main.mjs', '/tmp/a.txt#L4', '/tmp/b.md', 'file://other-host/tmp/c.md', '/']);
  assert.equal(localReplyPath(nodes[0].properties.href), '/Users/sam/My Project/src/main.mjs', 'it opens as any local path does');
  assert.equal(localReplyPath(nodes[1].properties.href), '/tmp/a.txt');
});

// ---- Windows ----

async function winFixture(t, over = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'canopy-file-apps-win-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const h = { rules: over.rules, calls: [], picked: over.picked ?? null };
  const routes = {};
  registerFileOpening((key, fn) => { routes[key] = fn; }, {
    platform: 'win32', home: () => dir, cwd: () => dir,
    shell: { openPath: async p => { h.calls.push(['default', p]); return ''; }, showItemInFolder: p => h.calls.push(['explorer', p]) },
    defaultAppName: () => '', pickApp: async () => h.picked,
    load: () => h.rules, save: async rules => { h.rules = rules; }, openWith: async (...args) => h.calls.push(['app', ...args]),
    opener: over.opener ?? (async () => null),
  });
  return { dir, h, list: routes['file-apps:list'], set: routes['file-apps:set'], open: routes['path:open'], reveal: routes['shell:reveal'] };
}

test('Windows: a click never runs a program, a script, a shortcut or an installer; they are shown in File Explorer', async t => {
  const { dir, h, open, set, list } = await winFixture(t);
  const names = ['setup.exe', 'run.bat', 'build.cmd', 'deploy.ps1', 'Report.lnk', 'site.url', 'tool.msi', 'evil.hta', 'macro.vbs', 'app.js', 'install.reg', 'disk.iso', 'Notes.md', 'deck.pptx'];
  for (const n of names) await writeFile(path.join(dir, n), '');
  for (const n of names) await open(n);
  const shown = h.calls.filter(([how]) => how === 'explorer').map(([, p]) => path.basename(p));
  const opened = h.calls.filter(([how]) => how === 'default').map(([, p]) => path.basename(p));
  assert.deepEqual(opened, ['Notes.md', 'deck.pptx'], 'documents open in their own app');
  assert.deepEqual(shown, names.slice(0, -2));
  await assert.rejects(set('exe', 'choose'), /File Explorer/);
  await assert.rejects(set('lnk', 'choose'), /File Explorer/);
  assert.deepEqual(list(), { apps: {}, system: 'Windows' }, 'the window is told whose default the rest keep');
});

test('Windows: the app chosen for a type is a program, never a shell or a script host', async t => {
  const { h, set } = await winFixture(t);
  h.picked = '/Applications/TextEdit.app';
  await assert.rejects(set('md', 'choose'), /\.exe/);
  for (const runner of ['C:\\Windows\\System32\\cmd.exe', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'C:\\Windows\\System32\\wscript.exe', 'C:\\Windows\\System32\\mshta.exe']) {
    h.picked = runner;
    // On a computer that has the program it is refused for what it is; anywhere else, for not being there.
    await assert.rejects(set('md', 'choose'), process.platform === 'win32' ? /opens documents/ : /unavailable|opens documents/);
  }
  assert.equal(h.rules, undefined, 'nothing was saved');
});

test('Windows, for real: an editor chosen for .md opens it; one chosen for .js opens scripts too, and only then', { skip: onlyOn('win32') }, async t => {
  const { dir, h, open, set, list } = await winFixture(t);
  const editor = path.join(dir, 'Code.exe');
  await writeFile(editor, 'MZ');
  h.picked = editor;
  assert.deepEqual(await set('md', 'choose'), { apps: { '.md': 'Visual Studio Code' }, system: 'Windows' });
  await writeFile(path.join(dir, 'notes.md'), '# n');
  await writeFile(path.join(dir, 'app.js'), '');
  await open('app.js');
  assert.deepEqual(await set('js', 'choose'), { apps: { '.md': 'Visual Studio Code', '.js': 'Visual Studio Code' }, system: 'Windows' });
  await open('notes.md');
  await open('app.js');
  await open('~\\notes.md');
  assert.deepEqual(h.calls, [
    ['explorer', path.join(dir, 'app.js')],
    ['app', editor, path.join(dir, 'notes.md')],
    ['app', editor, path.join(dir, 'app.js')],
    ['app', editor, path.join(dir, 'notes.md')],
  ]);
  assert.deepEqual(Object.keys(list().apps), ['.md', '.js']);
});

test('Windows: a Python, Perl or Ruby script is shown in File Explorer, never handed to the program installed for it', async t => {
  const { dir, h, open } = await winFixture(t);
  const names = ['tool.py', 'gui.pyw', 'app.pyz', 'cached.pyc', 'run.pl', 'task.rb', 'start.jnlp', 'part.wsc', 'old.vb', 'shell.msh'];
  for (const n of names) await writeFile(path.join(dir, n), '');
  for (const n of names) await open(n);
  assert.deepEqual(h.calls.map(([how, p]) => [how, path.basename(p)]), names.map(n => ['explorer', n]));
});

test('Windows: a type Windows opens with an interpreter is shown in File Explorer; one it opens in an app is opened', async t => {
  const programs = { '.tcl': 'tclsh86', '.lua': 'lua54', '.run': '%1', '.txt': 'notepad', '.png': null };
  const { dir, h, open } = await winFixture(t, { opener: async ext => { if (ext === '.bad') throw new Error('no'); return programs[ext] ?? null; } });
  const names = ['build.tcl', 'conf.lua', 'self.run', 'notes.txt', 'shot.png', 'odd.bad'];
  for (const n of names) await writeFile(path.join(dir, n), '');
  for (const n of names) await open(n);
  assert.deepEqual(h.calls.map(([how, p]) => [how, path.basename(p)]), [
    ['explorer', 'build.tcl'], ['explorer', 'conf.lua'], ['explorer', 'self.run'], ['default', 'notes.txt'], ['default', 'shot.png'], ['default', 'odd.bad'],
  ]);
});

test('Windows: the program a type opens with is read from the registry, the user\'s choice first, and remembered', async () => {
  const reg = {
    'HKCR\\.py': 'Python.File',
    'HKCR\\Python.File\\shell': '(value not set)',
    'HKCR\\Python.File\\shell\\open\\command': '"%SystemRoot%\\py.exe" "%L" %*',
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.txt\\UserChoice': 'Applications\\notepad++.exe',
    'HKCR\\.txt': 'txtfile',
    'HKCR\\txtfile\\shell\\open\\command': '%SystemRoot%\\system32\\NOTEPAD.EXE %1',
    'HKCR\\Applications\\notepad++.exe\\shell\\open\\command': '"C:\\Program Files\\Notepad++\\notepad++.exe" "%1"',
    'HKCR\\.png': 'pngfile',
  };
  const asked = [];
  const exec = (file, args, opts, cb) => {
    asked.push(args[1]);
    assert.match(file, /System32\\reg\.exe$/);
    const v = reg[args[1]];
    if (v === undefined) return cb(new Error('not found'));
    cb(null, `\r\n${args[1]}\r\n    ${args[2] === '/v' ? args[3] : '(Default)'}    REG_SZ    ${v}\r\n\r\n`);
  };
  const opener = windowsOpener({ exec, env: { SystemRoot: 'C:\\Windows' } });
  assert.equal(await opener('.py'), 'py');
  const n = asked.length;
  assert.equal(await opener('.py'), 'py');
  assert.equal(asked.length, n, 'asked once a minute at most');
  assert.equal(await opener('.txt'), 'notepad++', 'the user\'s own choice, not the type\'s class');
  assert.equal(await opener('.png'), null, 'no command: Windows opens it in an app');
  assert.equal(await opener('../x'), null);
});

test('Windows: the program named by an open command', () => {
  assert.equal(programOf('"C:\\Program Files\\Python312\\python.exe" "%1" %*'), 'python');
  assert.equal(programOf('%SystemRoot%\\System32\\WScript.exe "%1" %*', { SystemRoot: 'C:\\Windows' }), 'wscript');
  assert.equal(programOf('C:\\Perl64\\bin\\perl.exe "%1" %*'), 'perl');
  assert.equal(programOf('"%1" %*'), '%1', 'the file runs itself');
  assert.equal(programOf(''), null);
});

test('Windows, for real: the registry says .vbs runs in the script host and .bat runs itself', { skip: onlyOn('win32') }, async () => {
  const opener = windowsOpener();
  assert.equal(await opener('.vbs'), 'wscript');
  assert.equal(await opener('.bat'), '%1');
});

test('Windows: a click on a file on another computer is refused before anything looks at it, in any spelling', async t => {
  let asked = 0;
  const { dir, h, open } = await winFixture(t, { opener: async () => { asked += 1; return null; } });
  const forms = ['\\\\attacker\\share\\x.pdf', '\\\\attacker@SSL\\share\\x.pdf', '//attacker/share/x.pdf', '\\\\?\\UNC\\attacker\\share\\x.pdf',
    '\\\\.\\UNC\\attacker\\share\\x.pdf', '\\??\\UNC\\attacker\\share\\x.pdf', '\\\\attacker\\share\\x.pdf:12', 'file://attacker/share/x.pdf'];
  for (const f of forms) {
    const r = await open(f, dir);
    assert.equal(r.ok, false, f);
    assert.match(r.error, /another computer/, f);
    assert.equal(await open(f, dir, true).then((x) => x.ok), false, `${f}: not revealed either`);
  }
  assert.deepEqual(h.calls, [], 'nothing opened or shown');
  assert.equal(asked, 0);
});
