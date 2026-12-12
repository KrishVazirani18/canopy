// Imports are references to the engines' original sessions. Only a row of metadata is saved.
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { configHome, isSessionId } from './core/env.mjs';
import { sessionTitle } from './handoffs.mjs';
import { LISTED_SOURCES } from './codex-listed.mjs';
import { listAll } from './agy-listed.mjs';
import { lastActive } from './last-active.mjs';

export function startOfImportDay(day) {
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const d = new Date(day + 'T00:00:00');
    const local = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
    if (local === day && d.getTime() <= Date.now()) return d.getTime();
  }
  throw new Error('Choose today or an earlier date.');
}

const pageSize = 200;
const clean = (s) => typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 200) : '';

// Older and very large Claude transcripts sometimes lack cwd in the SDK summary. The
// project directory name is lossy (slashes and dashes look alike), so read the recorded cwd.
async function transcriptFiles(root) {
  const files = new Map();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    for (const name of await readdir(dir).catch(() => [])) {
      if (name.endsWith('.jsonl')) files.set(name.slice(0, -6), path.join(dir, name));
    }
  }
  return files;
}

async function recordedFolder(file) {
  if (!file) return null;
  const stream = createReadStream(file, { encoding: 'utf8' });
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!line.includes('"cwd"')) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (typeof row.cwd === 'string' && path.isAbsolute(row.cwd)) return row.cwd;
    }
  } catch { /* disappeared during discovery */ }
  finally { stream.destroy(); }
  return null;
}

export async function claudeImportRows(since, list, home = configHome()) {
  const rows = [];
  let files;
  for (let offset = 0; ; offset += pageSize) {
    const page = await list({ limit: pageSize, offset, includeProgrammatic: false });
    for (const s of page) {
      if (s.lastModified < since) return rows; // SDK lists newest first.
      if (!isSessionId(s.sessionId)) continue;
      let cwd = s.cwd;
      if (!cwd) {
        files ??= await transcriptFiles(path.join(home, 'projects'));
        cwd = await recordedFolder(files.get(s.sessionId));
      }
      if (!cwd || !path.isAbsolute(cwd)) continue;
      const updated = await lastActive(s.sessionId, cwd, home) ?? s.lastModified;
      if (updated >= since) rows.push({ id: s.sessionId, cwd, updated, title: clean(sessionTitle(s)), branch: s.gitBranch ?? null });
    }
    if (page.length < pageSize) return rows;
  }
}

export async function codexImportRows(since, service) {
  const rows = [];
  const cursors = new Set();
  let cursor;
  do {
    const page = await service.listThreads({ limit: 100, sourceKinds: LISTED_SOURCES, cursor });
    if (!page?.ok || !Array.isArray(page.threads)) throw new Error('Codex could not read its chat history.');
    for (const t of page.threads) {
      const updated = t.updatedAt ?? t.createdAt;
      if (!Number.isFinite(updated)) continue;
      if (updated < since) return rows;
      if (!isSessionId(t.id) || !LISTED_SOURCES.includes(t.source) || !t.cwd || !path.isAbsolute(t.cwd)) continue;
      rows.push({ id: t.id, cwd: t.cwd, updated, title: clean(t.title) || clean(t.preview) || 'Untitled session', branch: t.branch ?? null, engine: 'codex' });
    }
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error('Codex could not finish reading its chat history.');
    cursors.add(cursor);
  } while (cursor);
  return rows;
}

// agy's saved sessions over ACP (AgyService.listSessions, every page), touched since `since`. Canopy's own throwaway
// sessions (the model list, a chat's name, a side question) live in its scratch folder and are never offered.
const AGY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
export async function agyImportRows(since, service, { scratch } = {}) {
  const sessions = await listAll(service);
  if (!sessions) throw new Error('Antigravity could not read its chat history.');
  const skip = typeof scratch === 'string' && scratch ? path.resolve(scratch) : null;
  const rows = [];
  for (const s of sessions) {
    const updated = s?.updatedAt;
    if (!Number.isFinite(updated) || updated < since) continue;
    if (typeof s.id !== 'string' || !AGY_ID.test(s.id) || typeof s.cwd !== 'string' || !path.isAbsolute(s.cwd)) continue;
    const at = path.resolve(s.cwd);
    if (skip && (at === skip || at.startsWith(skip + path.sep))) continue;
    rows.push({ id: s.id, cwd: s.cwd, updated, title: clean(s.title) || 'Untitled session', branch: null, engine: 'antigravity' });
  }
  return rows;
}

// Sidebar membership is separate from cwd: every action (resume, rename, drag into a pane)
// still receives the engine's original folder. An entry can also be in a project's normal listing.
export function withImportedRows(ordinary, imported, { cwd, chatsDir, hidden, codexEntry, agyEntry }) {
  const rows = new Map(ordinary.map(r => [r.id, r]));
  for (const s of Object.values(imported)) {
    if (cwd && cwd !== chatsDir && cwd !== s.cwd) continue;
    const own = s.engine === 'codex' ? codexEntry?.(s.id) : s.engine === 'antigravity' ? agyEntry?.(s.id) : null;
    if (own?.gone) { rows.delete(s.id); continue; }
    const live = rows.get(s.id);
    rows.set(s.id, {
      ...s, ...live, title: own?.title || live?.title || s.title,
      updated: own?.lastPromptAt ?? live?.updated ?? s.updated, cwd: s.cwd, imported: true,
    });
  }
  return [...rows.values()].filter(r => !hidden.has(r.id));
}

export class ChatImport {
  // `antigravity` (optional, as `codex`): agy's chats since a day. Left out, none are offered.
  constructor({ claude, codex, antigravity, known, load, save }) {
    Object.assign(this, { claude, codex, antigravity: antigravity ?? null, known, load, save });
    this.previews = new Map();
    this.writes = Promise.resolve();
  }

  async preview(day, archived = []) {
    const since = startOfImportDay(day);
    const [[claude, codex, antigravity], known] = await Promise.all([
      Promise.allSettled([this.claude(since), this.codex(since), this.antigravity ? this.antigravity(since) : []]), this.known(),
    ]);
    const counts = { claude: 0, codex: 0, ...(this.antigravity && { antigravity: 0 }), existing: 0 };
    const issues = [];
    const rows = [];
    const seen = new Set(Array.isArray(archived) ? archived : []);
    const imported = this.load();
    for (const [engine, result] of [['claude', claude], ['codex', codex], ...(this.antigravity ? [['antigravity', antigravity]] : [])]) {
      if (result.status !== 'fulfilled') { issues.push(engine); continue; }
      for (const row of result.value) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        if (known.has(row.id) || imported[row.id]) { counts.existing++; continue; }
        rows.push(row);
        counts[engine]++;
      }
    }
    const token = randomUUID();
    this.previews.set(token, rows);
    if (this.previews.size > 8) this.previews.delete(this.previews.keys().next().value);
    return { token, counts, issues };
  }

  commit(token) {
    const run = this.writes.then(async () => {
      const rows = this.previews.get(token);
      if (!rows) throw new Error('Check the date again to refresh the import.');
      const known = await this.known();
      const entries = { ...this.load() };
      let added = 0;
      for (const row of rows) {
        if (entries[row.id] || known.has(row.id)) continue;
        entries[row.id] = row;
        added++;
      }
      if (added) await this.save(entries);
      return { added };
    });
    this.writes = run.catch(() => {});
    return run;
  }
}
