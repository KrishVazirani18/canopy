import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ChatImport, claudeImportRows, codexImportRows, startOfImportDay, withImportedRows } from '../../../chat-import.mjs';
import { CodexChats, engineFor } from '../../../codex-chats.mjs';

const day = '2020-03-08';
const since = startOfImportDay(day);
const row = (title, engine) => ({ id: randomUUID(), title, cwd: '/external/project', updated: since, ...(engine && { engine }) });

test('dates use local midnight, include the start day, and reject invalid or future dates', () => {
  assert.equal(since, +new Date(2020, 2, 8));
  for (const value of [null, {}, '2020-02-31', '2020-3-8', '3000-01-01']) assert.throws(() => startOfImportDay(value));
});

test('import keeps both original IDs and folders across reloads, skips duplicates, archives and newly visible chats', async () => {
  const a = row('Shared name'), b = row('Shared name', 'codex'), previous = row('Already here'), arch = row('Archived'), changed = row('Opened after preview');
  const known = new Set([previous.id]);
  let saved = {}, writes = 0;
  const opts = { claude: async () => [a, a, previous, arch, changed], codex: async () => [b], known: async () => known,
    load: () => saved, save: async (entries) => { writes++; saved = JSON.parse(JSON.stringify(entries)); } };
  const importer = new ChatImport(opts);
  const preview = await importer.preview(day, [arch.id]);
  assert.deepEqual(preview.counts, { claude: 2, codex: 1, existing: 1 });
  assert.equal(writes, 0);
  known.add(changed.id);
  const results = await Promise.all([importer.commit(preview.token), importer.commit(preview.token)]);
  assert.deepEqual(results, [{ added: 2 }, { added: 0 }]);
  assert.equal(writes, 1);
  assert.deepEqual(Object.values(saved), [a, b]);
  assert.deepEqual((await new ChatImport(opts).preview(day, [arch.id])).counts, { claude: 0, codex: 0, existing: 4 });
});

test('a failed source is reported, and a failed write can be retried with the same preview', async () => {
  const a = row('Terminal');
  let retry = false;
  const importer = new ChatImport({ claude: async () => [a], codex: async () => { throw new Error('offline'); },
    known: async () => new Set(), load: () => ({}), save: async () => { if (!retry) throw new Error('disk full'); } });
  const preview = await importer.preview(day);
  assert.deepEqual(preview.issues, ['codex']);
  await assert.rejects(importer.commit(preview.token), /disk full/);
  retry = true;
  assert.deepEqual(await importer.commit(preview.token), { added: 1 });
  await assert.rejects(importer.commit('invalid'), /refresh/);
});

test('Claude uses actual activity and recovers a missing SDK folder from a transcript', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'chat-import-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = '/folder-name/repo';
  const bucket = path.join(home, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-')); // as Claude Code names it, drive and all on Windows
  await mkdir(bucket, { recursive: true });
  const rows = [];
  for (const [i, at] of [since, since - 1].entries()) {
    const sessionId = randomUUID();
    await writeFile(path.join(bucket, sessionId + '.jsonl'), JSON.stringify({ type: 'user', cwd: dir, timestamp: new Date(at).toISOString() }) + '\n');
    rows.push({ sessionId, ...(i && { cwd: dir }), summary: 'Message', lastModified: since + 2000 });
  }
  const imported = await claudeImportRows(since, async () => rows, home);
  assert.deepEqual(imported.map(r => [r.id, r.cwd, r.updated]), [[rows[0].sessionId, dir, since]]);
});

test('Codex scans beyond the sidebar cap, including the date boundary, and excludes automation', async () => {
  let calls = 0;
  const service = { listThreads: async ({ cursor }) => {
    const page = Number(cursor ?? '0'); calls++;
    const threads = Array.from({ length: 100 }, () => ({ id: randomUUID(), source: 'cli', cwd: '/elsewhere', updatedAt: since }));
    threads[0].source = 'subAgent';
    if (page === 11) threads[2].updatedAt = since - 1;
    return { ok: true, threads, nextCursor: String(page + 1) };
  } };
  const rows = await codexImportRows(since, service);
  assert.equal(calls, 12); assert.equal(rows.length, 11 * 99 + 1);
  assert.ok(rows.every(r => r.engine === 'codex' && r.cwd === '/elsewhere'));
  await assert.rejects(codexImportRows(since, { listThreads: async () => ({ ok: true, threads: [], nextCursor: 'same' }) }), /finish/);
});

test('an imported Codex chat opens on Codex before sync and keeps its name after its first init', async () => {
  const chat = row('External chat', 'codex');
  const chats = new CodexChats({ imported: id => id === chat.id ? chat : null, service: { turns: async () => ({ ok: true, turns: [] }) } });
  assert.equal(engineFor({ resume: chat.id, has: id => chats.has(id) }), 'codex');
  assert.deepEqual(await chats.history(chat.id), []);
  assert.equal(chats.titleOf(chat.id), chat.title);
  chats.onEvent({ kind: 'init', sessionId: chat.id }, { cwd: chat.cwd });
  assert.equal(chats.get(chat.id).cwd, chat.cwd);
  assert.equal(chats.titleOf(chat.id), chat.title);
});


test('one Recent keeps its original folder, current metadata and engine even if both lists discover it', () => {
  const a = row('Title before rename', 'codex'), b = row('Terminal'), hidden = row('Superseded'), gone = row('Removed', 'codex');
  const saved = Object.fromEntries([a, b, hidden, gone].map(r => [r.id, r]));
  const opts = { chatsDir: '/canopy/chats', hidden: new Set([hidden.id]), codexEntry: id => id === gone.id ? { gone: true } : { title: 'Renamed', lastPromptAt: since + 500 } };
  const rows = withImportedRows([{ ...a, cwd: opts.chatsDir }], saved, opts);
  assert.deepEqual(rows, [{ ...a, title: 'Renamed', updated: since + 500, imported: true }, { ...b, imported: true }]);
  assert.deepEqual(withImportedRows([], saved, { ...opts, cwd: '/unrelated' }), []);
});
