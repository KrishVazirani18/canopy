import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { localReplyPath, rehypeLocalFileLinks } from '../../../../renderer/src/lib/reply-file-links.ts';
import { registerFileOpening } from '../../../file-apps.mjs';

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'canopy-file-apps-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'Meeting notes.MD');
  await writeFile(file, 'Notes');
  const h = { installed: '/System/Applications/TextEdit.app', rules: undefined, calls: [], defaultApp: 'TextEdit' };
  h.register = () => {
    const routes = {};
    registerFileOpening((key, fn) => { routes[key] = fn; }, {
      home: () => dir, cwd: () => dir,
      shell: { openPath: async p => { h.calls.push(['default', p]); return ''; }, showItemInFolder: p => h.calls.push(['finder', p]) },
      defaultAppName: () => h.defaultApp, pickApp: async () => h.installed,
      load: () => h.rules, save: async rules => { h.rules = rules; }, openWith: async (...args) => h.calls.push(['app', ...args]),
    });
    return { list: routes['file-apps:list'], set: routes['file-apps:set'], open: routes['path:open'] };
  };
  return { dir, file, h, ...h.register() };
}

test('opening a file uses the system default until this extension has an app', { skip: process.platform !== 'darwin' }, async t => {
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

test('an unavailable selected app reports the problem and a terminal cannot replace it', { skip: process.platform !== 'darwin' }, async t => {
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
  rehypeLocalFileLinks('/work/My #1 project')()({ type: 'root', children: [...nodes, image] });
  assert.deepEqual(nodes.map(n => n.properties.href), [
    '/work/My%20%231%20project/notes.md', '/work/My%20%231%20project/../guide.md#part', 'https://example.org/notes.md', '/tmp/notes.md', '#part',
  ]);
  assert.equal(image.properties.src, 'photo.png');
  assert.equal(localReplyPath(nodes[0].properties.href), '/work/My #1 project/notes.md');
  for (const url of ['//example.org/file.md', 'https://example.org/file.md', 'file:///a.md', '#part', '%ab.md']) assert.equal(localReplyPath(url), null);
});

test('a file:/// link (Antigravity writes them) is the local path it names, not a blocked link', () => {
  const link = href => ({ type: 'element', tagName: 'a', properties: { href }, children: [] });
  const nodes = ['file:///Users/sam/My%20Project/src/main.mjs', 'file:///tmp/a.txt#L4', 'file://localhost/tmp/b.md', 'file://other-host/tmp/c.md', 'file:///'].map(link);
  rehypeLocalFileLinks(null)()({ type: 'root', children: nodes });
  assert.deepEqual(nodes.map(n => n.properties.href), ['/Users/sam/My%20Project/src/main.mjs', '/tmp/a.txt#L4', '/tmp/b.md', 'file://other-host/tmp/c.md', '/']);
  assert.equal(localReplyPath(nodes[0].properties.href), '/Users/sam/My Project/src/main.mjs', 'it opens as any local path does');
  assert.equal(localReplyPath(nodes[1].properties.href), '/tmp/a.txt');
});
