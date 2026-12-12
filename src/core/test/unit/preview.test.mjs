// preview.mjs (document preview, main's half) and show-file.mjs: which of a turn's files count, the versions kept of a
// file as it is overwritten, and the show_file tool's answers. Real files in a scratch folder; no Electron.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPreview, kindOf, KEEP } from '../../../preview.mjs';
import { runShowFile } from '../../show-file.mjs';

async function scene() {
  const root = await mkdtemp(path.join(tmpdir(), 'canopy-preview-'));
  // A "home" of its own, and no scratch folders (the scene itself lives in the system's temp folder).
  const project = path.join(root, 'home', 'Documents', 'case');
  await mkdir(project, { recursive: true });
  const sent = [];
  const p = createPreview({ dir: path.join(root, 'data'), home: path.join(root, 'home'), run: async () => '', scratchDirs: [], send: (c, x) => sent.push([c, x]) });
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
    const lib = path.join(s.root, 'home', 'Library', 'Caches');
    await mkdir(lib, { recursive: true });
    await writeFile(path.join(lib, 'shot.png'), 'png');
    const got = await s.p.files([
      { path: 'node_modules/x/README.md', named: false },
      { path: path.join(lib, 'shot.png'), named: false },
    ], s.project, since);
    assert.deepEqual(got, []);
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
    assert.equal(s.p.serve(`canopy-preview://local${page}`), null, 'nothing is served before the file is shown');
    const [now] = (await s.p.versions(page)).slice(-1);
    assert.equal(now.frame, `canopy-preview://local${page.split('/').map(encodeURIComponent).join('/')}`);
    assert.equal(s.p.serve(now.frame), page);
    assert.equal(s.p.serve(`canopy-preview://local${path.join(s.project, 'img', 'a.png')}`), path.join(s.project, 'img', 'a.png'), 'its pictures, beside it');
    assert.equal(s.p.serve(`canopy-preview://local${path.join(s.root, 'home', 'secret.txt')}`), null, 'nothing above it');
    assert.equal(s.p.serve(`canopy-preview://local${s.project}/../../secret.txt`), null);
    assert.equal(s.p.serve('canopy-preview://elsewhere/etc/hosts'), null);
    assert.equal(s.p.serve('file:///etc/hosts'), null);
  } finally { await s.done(); }
});
