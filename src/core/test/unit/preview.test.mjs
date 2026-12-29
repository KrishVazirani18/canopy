// preview.mjs (document preview, main's half) and show-file.mjs: which of a turn's files count, the versions kept of a
// file as it is overwritten, and the show_file tool's answers. Real files in a scratch folder; no Electron.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPreview, kindOf, KEEP } from '../../../preview.mjs';
import { runShowFile } from '../../show-file.mjs';
import { onlyOn } from '../helpers.mjs';

async function scene(opts = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'canopy-preview-'));
  // A "home" of its own, and no scratch folders (the scene itself lives in the system's temp folder).
  const project = path.join(root, 'home', 'Documents', 'case');
  await mkdir(project, { recursive: true });
  const sent = [];
  const p = createPreview({ dir: path.join(root, 'data'), home: path.join(root, 'home'), run: async () => '', scratchDirs: [], send: (c, x) => sent.push([c, x]), ...opts });
  return { root, project, p, sent, done: () => rm(root, { recursive: true, force: true }) };
}
const at = async (file, ms) => utimes(file, ms / 1000, ms / 1000);

test('kindOf: documents, pictures, pages and media are shown; code and archives are not', () => {
  assert.equal(kindOf('/a/case-study.PDF'), 'pdf');
  assert.equal(kindOf('deck.pptx'), 'office');
  assert.equal(kindOf('chart.png'), 'image');
  assert.equal(kindOf('notes.md'), 'markdown');
  assert.equal(kindOf('data.csv'), 'table');
  assert.equal(kindOf('index.html'), 'html');
  for (const f of ['main.ts', 'app.py', 'bundle.zip', 'Makefile', '']) assert.equal(kindOf(f), null, f);
});

test('a named file counts whenever it is there; a mentioned one only if it changed during the turn', async () => {
  const s = await scene();
  try {
    const since = Date.now();
    const fresh = path.join(s.project, 'case-study.pdf');
    const old = path.join(s.project, 'old.pdf');
    await writeFile(fresh, '%PDF fresh');
    await writeFile(old, '%PDF old');
    await at(old, since - 60_000);
    const got = await s.p.files([
      { path: 'case-study.pdf', named: false },
      { path: 'old.pdf', named: false },
      { path: 'missing.pdf', named: false },
      { path: 'main.ts', named: true },
    ], s.project, since);
    assert.deepEqual(got.map((f) => [f.name, f.kind, f.fresh]), [['case-study.pdf', 'pdf', true]]);
    assert.equal(got[0].path, fresh);

    const named = await s.p.files([{ path: old, named: true }], s.project, since);
    assert.deepEqual(named.map((f) => [f.name, f.fresh, f.made]), [['old.pdf', false, false]], 'show_file on an older file still shows it');
  } finally { await s.done(); }
});

test('files mentioned in passing from scratch and dependency folders never count', async () => {
  const s = await scene();
  try {
    const since = Date.now();
    const dep = path.join(s.project, 'node_modules', 'x');
    await mkdir(dep, { recursive: true });
    await writeFile(path.join(dep, 'README.md'), '# x');
    // Where apps keep their own data: ~/Library on a Mac, AppData on Windows.
    const lib = path.join(s.root, 'home', process.platform === 'win32' ? 'AppData' : 'Library', 'Caches');
    await mkdir(lib, { recursive: true });
    await writeFile(path.join(lib, 'shot.png'), 'png');
    const results = path.join(s.root, 'home', '.claude', 'projects', 'p', 'sess', 'tool-results');
    await mkdir(results, { recursive: true });
    await writeFile(path.join(results, 'mcp-canopy_look-blob-1-a.png'), 'png');
    const put = async (rel) => { const f = path.join(s.root, 'home', rel); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, 'x'); return f; };
    const codexLog = await put('.codex/sessions/out.txt');
    const agyShot = await put('.gemini/antigravity/brain/c1/3f2a9c1e-77aa-4b1e-9d2f-0a1b2c3d4e5f.jpg');
    const agyNotes = await put('.gemini/antigravity/brain/c1/walkthrough.md');
    const agyUpload = await put('.gemini/antigravity/brain/c1/uploaded_media_1770226746371.png');
    const got = await s.p.files([
      { path: 'node_modules/x/README.md', named: false },
      { path: path.join(lib, 'shot.png'), named: false },
      { path: path.join(results, 'mcp-canopy_look-blob-1-a.png'), named: false },
      ...[codexLog, agyShot, agyNotes, agyUpload].map((p) => ({ path: p, named: false })),
    ], s.project, since);
    assert.deepEqual(got, []);
    // An image an agent was asked to make is kept in its own folder, and does count.
    const codexImage = await put('.codex/generated_images/019e/ig_0926.png');
    const agyImage = await put('.gemini/antigravity/brain/c1/hero_aurora_background_1769402673883.png');
    const made = await s.p.files([codexImage, agyImage].map((p) => ({ path: p, named: false })), s.project, since);
    assert.deepEqual(made.map((f) => f.name), ['ig_0926.png', 'hero_aurora_background_1769402673883.png']);
  } finally { await s.done(); }
});

test('each version seen is kept once, oldest first, the file itself last; only the newest KEEP stay', async () => {
  const s = await scene();
  try {
    const file = path.join(s.project, 'case-study.pdf');
    const t0 = Date.now() - 100_000;
    for (let i = 0; i < 3; i++) {
      await writeFile(file, `%PDF v${i + 1}`);
      await at(file, t0 + i * 1000);
      await s.p.files([{ path: file, named: true }], s.project, 0);
      await s.p.files([{ path: file, named: true }], s.project, 0); // seen twice, kept once
    }
    const v = await s.p.versions(file);
    assert.deepEqual(v.map((x) => x.mtime), [t0, t0 + 1000, t0 + 2000]);
    assert.equal(v.at(-1).file, file, 'the newest is the file itself, so its relative links still work');
    assert.notEqual(v[0].file, file);

    for (let i = 3; i < KEEP + 5; i++) {
      await writeFile(file, `%PDF v${i + 1}`);
      await at(file, t0 + i * 1000);
      await s.p.versions(file);
    }
    const kept = (await s.p.versions(file)).length;
    assert.ok(kept <= KEEP + 1, `kept ${kept}`);
    const folders = await readdir(path.join(s.root, 'data', 'versions'));
    assert.equal(folders.length, 1);
  } finally { await s.done(); }
});

test('text: Markdown, CSV and text are read; anything else is not', async () => {
  const s = await scene();
  try {
    await writeFile(path.join(s.project, 'notes.md'), '# Case\n\nNorthline');
    await writeFile(path.join(s.project, 'deck.pdf'), '%PDF');
    assert.deepEqual(await s.p.text(path.join(s.project, 'notes.md')), { text: '# Case\n\nNorthline', cut: false });
    assert.equal(await s.p.text(path.join(s.project, 'deck.pdf')), null);
  } finally { await s.done(); }
});

test('show_file: a showable file that is there is shown; anything else is an error the model can act on', async () => {
  const s = await scene();
  try {
    await writeFile(path.join(s.project, 'case-study.pdf'), '%PDF');
    await writeFile(path.join(s.project, 'main.ts'), '');
    const ok = await runShowFile({ path: 'case-study.pdf', page: 2 }, { cwd: s.project });
    assert.equal(ok.isError, undefined);
    assert.match(ok.content[0].text, /page 2/);
    assert.equal((await runShowFile({ path: 'main.ts' }, { cwd: s.project })).isError, true);
    assert.equal((await runShowFile({ path: 'gone.pdf' }, { cwd: s.project })).isError, true);
    assert.equal((await runShowFile({}, { cwd: s.project })).isError, true);
  } finally { await s.done(); }
});

test('canopy-preview:// serves only the folders the preview was asked to show', async () => {
  const s = await scene();
  try {
    const page = path.join(s.project, 'landing.html');
    await writeFile(page, '<h1>hi</h1>');
    // The address's path is the file's own file:// path: /Users/… on a Mac, /C:/Users/… on Windows.
    const local = (p) => `canopy-preview://local${pathToFileURL(p).pathname}`;
    assert.equal(s.p.serve(local(page)), null, 'nothing is served before the file is shown');
    const [now] = (await s.p.versions(page)).slice(-1);
    assert.equal(now.frame, local(page));
    assert.equal(s.p.serve(now.frame), page);
    assert.equal(s.p.serve(local(path.join(s.project, 'img', 'a.png'))), path.join(s.project, 'img', 'a.png'), 'its pictures, beside it');
    assert.equal(s.p.serve(local(path.join(s.root, 'home', 'secret.txt'))), null, 'nothing above it');
    assert.equal(s.p.serve(`${local(s.project)}/../../secret.txt`), null);
    assert.equal(s.p.serve('canopy-preview://elsewhere/etc/hosts'), null);
    assert.equal(s.p.serve('file:///etc/hosts'), null);
  } finally { await s.done(); }
});

// A PNG's header with a given size: all the preview reads of it.
function pngOf(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1').copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  return b;
}

test('Windows: an Office file is shown as the picture Windows draws of it, on a page of its own, first page only', async () => {
  const asked = [];
  const png = pngOf(1240, 1754);
  const small = pngOf(256, 192);
  const s = await scene({ platform: 'win32', thumbnail: async (file, size) => { asked.push([file, size]); return file.endsWith('blank.docx') ? null : file.endsWith('saved.pptx') ? small : file.endsWith('odd.docx') ? Buffer.from('not a png') : png; } });
  try {
    const deck = path.join(s.project, 'pitch.pptx');
    await writeFile(deck, 'pptx');
    const url = await s.p.office(deck);
    assert.match(url, /^canopy-preview:\/\/local\/.+\/Preview\.html$/);
    const page = s.p.serve(url);
    assert.ok(page, 'the page is inside the preview\'s own folder, so it is served');
    const html = await readFile(page, 'utf8');
    assert.match(html, /<img src="page\.png"/);
    assert.match(html, /The first page\. Open it to see all of it\./);
    assert.match(html, /<title>pitch\.pptx<\/title>/);
    assert.deepEqual(await readFile(path.join(path.dirname(page), 'page.png')), png);
    assert.equal(await s.p.office(deck), url, 'asked again, the same page; Windows is not asked twice');
    assert.deepEqual(asked, [[deck, { width: 1600, height: 1600 }]]);

    const blank = path.join(s.project, 'blank.docx');
    await writeFile(blank, 'docx');
    assert.equal(await s.p.office(blank), null, 'no picture from Windows (no Office): no preview, never an empty page');
    const saved = path.join(s.project, 'saved.pptx');
    await writeFile(saved, 'pptx');
    assert.equal(await s.p.office(saved), null, 'a thumbnail too small to read (the one saved in the file) is no preview');
    const odd = path.join(s.project, 'odd.docx');
    await writeFile(odd, 'docx');
    assert.equal(await s.p.office(odd), null, 'bytes that are not a picture are no preview');
    assert.equal(await s.p.office(path.join(s.project, 'notes.md')), null, 'only Office files');
    assert.equal(await s.p.office(path.join(s.project, 'gone.xlsx')), null);
  } finally { await s.done(); }
});

test('Windows without a way to draw a picture, and any system that is neither: no Office preview, and no Quick Look is run', async () => {
  for (const platform of ['win32', 'linux']) {
    const runs = [];
    const s = await scene({ platform, run: async (...a) => { runs.push(a); return ''; } });
    try {
      const doc = path.join(s.project, 'cv.docx');
      await writeFile(doc, 'docx');
      assert.equal(await s.p.office(doc), null, platform);
      assert.deepEqual(runs, [], platform);
    } finally { await s.done(); }
  }
});

test('Windows: a file:// address and ~ are read the Windows way', { skip: onlyOn('win32') }, async () => {
  const s = await scene({ platform: 'win32' });
  try {
    const file = path.join(s.project, 'notes.md');
    await writeFile(file, '# notes');
    const [got] = await s.p.files([{ path: pathToFileURL(file).href, named: true }], s.project, 0);
    assert.equal(got?.path, file);
    const [home] = await s.p.files([{ path: '~\\Documents\\case\\notes.md', named: true }], s.project, 0);
    assert.equal(home?.path, file);
  } finally { await s.done(); }
});

// Windows: asking whether \\host\share\x.pdf exists makes Windows connect to that computer and offer it the user's
// sign-in. A reply or a tool's output can name any such path, so none is ever asked about unless it is inside the
// chat's own folder (or home) on a server the user chose. Tested on any computer through the platform and `stat`.
const REMOTE_FORMS = [
  '\\\\attacker\\share\\x.pdf', '\\\\attacker@SSL\\share\\x.pdf', '\\\\attacker@SSL@443\\DavWWWRoot\\x.pdf',
  '//attacker/share/x.pdf', '\\\\?\\UNC\\attacker\\share\\x.pdf', '\\\\.\\UNC\\attacker\\share\\x.pdf', '\\\\?\\C:\\x.pdf',
  '\\??\\UNC\\attacker\\share\\x.pdf', 'file://attacker/share/x.pdf', 'file:////attacker/share/x.pdf', '/\\attacker\\share\\x.pdf',
];
const remoteAsked = (asked) => asked.filter((p) => /^(?:[\\/]{2}|[\\/]\?\?[\\/])/.test(p));

test('Windows: a path on another computer that a chat named is never asked about, in any spelling', async () => {
  const asked = [];
  const { stat } = await import('node:fs/promises');
  const s = await scene({ platform: 'win32', stat: (p, ...a) => { asked.push(String(p)); return stat(p, ...a); } });
  try {
    const list = REMOTE_FORMS.flatMap((p) => [{ path: p, named: true }, { path: p, named: false }]);
    assert.deepEqual(await s.p.files(list, s.project, 0), []);
    // Relative to a local chat folder, nothing can climb onto a server.
    assert.deepEqual(await s.p.files([{ path: '..\\..\\..\\..\\attacker\\share\\x.pdf', named: true }], s.project, 0), []);
    for (const p of REMOTE_FORMS) {
      assert.deepEqual(await s.p.versions(p), [], p);
      assert.equal(await s.p.office(p.replace(/\.pdf$/, '.docx')), null, p);
      assert.equal(await s.p.text(p.replace(/\.pdf$/, '.md')), null, p);
      assert.equal(s.p.watch(p), false, p);
    }
    assert.deepEqual(remoteAsked(asked), [], 'not one remote path reached the disk');
  } finally { s.p.watch(null); await s.done(); }
});

test('Windows: a file in a chat folder that is itself on a server is shown; the same server outside it is not', async () => {
  const asked = [];
  const fake = { isFile: () => true, isDirectory: () => false, size: 3, mtimeMs: Date.now(), birthtimeMs: Date.now() };
  const { stat } = await import('node:fs/promises');
  const s = await scene({ platform: 'win32', stat: async (p, ...a) => { asked.push(String(p)); return remoteAsked([String(p)]).length ? fake : stat(p, ...a); } });
  try {
    const cwd = '\\\\fileserver\\Projects\\case';
    const got = await s.p.files([{ path: '\\\\FILESERVER\\projects\\case\\cv.pdf', named: true },
      { path: '\\\\fileserver\\Projects\\other\\x.pdf', named: true }, { path: '\\\\fileserver\\Projects\\case\\..\\other\\y.pdf', named: true }], cwd, 0);
    assert.deepEqual(got.map((f) => f.path), ['\\\\FILESERVER\\projects\\case\\cv.pdf']);
    assert.deepEqual(remoteAsked(asked), ['\\\\FILESERVER\\projects\\case\\cv.pdf']);
    asked.length = 0;
    await s.p.versions('\\\\FILESERVER\\projects\\case\\cv.pdf');
    assert.deepEqual(remoteAsked(asked), ['\\\\FILESERVER\\projects\\case\\cv.pdf'], 'a file the preview showed may be stepped through');
    asked.length = 0;
    assert.deepEqual(await s.p.versions('\\\\fileserver\\Projects\\other\\x.pdf'), []);
    assert.deepEqual(remoteAsked(asked), []);
  } finally { await s.done(); }
});

test('a Mac has no network paths: //host/x is the folder /host/x, looked at as before', { skip: onlyOn('darwin') }, async () => {
  const asked = [];
  const { stat } = await import('node:fs/promises');
  const s = await scene({ platform: 'darwin', stat: (p, ...a) => { asked.push(String(p)); return stat(p, ...a); } });
  try {
    await s.p.files([{ path: '//host/share/x.pdf', named: true }], s.project, 0);
    assert.deepEqual(asked, [path.posix.normalize('//host/share/x.pdf')]);
  } finally { await s.done(); }
});

test('show_file on Windows: a file on another computer is refused before it is looked at; a Mac is as before', async () => {
  for (const p of REMOTE_FORMS) {
    const r = await runShowFile({ path: p }, { cwd: 'C:\\Users\\Sam\\app', platform: 'win32', home: 'C:\\Users\\Sam' });
    assert.equal(r.isError, true, p);
    assert.match(r.content[0].text, /another computer/, p);
  }
  const mac = await runShowFile({ path: '//host/share/x.pdf' }, { cwd: '/Users/sam/app', platform: 'darwin', home: '/Users/sam' });
  assert.match(mac.content[0].text, /There is no file at \/\/host\/share\/x\.pdf/, 'a Mac: an ordinary path that is not there');
});

test('serve: a picture a reply names, wherever it is; nothing else, and never one on another computer', async () => {
  const s = await scene();
  const at = (p) => `canopy-preview://reply/?path=${encodeURIComponent(p)}`;
  try {
    const pic = path.join(s.project, 'my #1 plot.png');
    assert.equal(s.p.serve(at(pic)), pic);
    assert.equal(s.p.serve(at('~/a.png')), path.join(s.root, 'home', 'a.png'));
    for (const p of ['/etc/hosts', '/a/page.html', 'a.png', '', 'https://example.org/a.png']) assert.equal(s.p.serve(at(p)), null, p);
    const win = createPreview({ dir: path.join(s.root, 'data'), home: s.root, platform: 'win32', send() {} });
    for (const p of ['\\\\host\\share\\a.png', '//host/share/a.png', '\\/host/a.png', '\\\\?\\UNC\\host\\a.png', '\\??\\UNC\\host\\a.png', 'file://host/a.png', ' //host/a.png']) {
      assert.equal(win.serve(at(p)), null, p);
    }
  } finally { await s.done(); }
});
