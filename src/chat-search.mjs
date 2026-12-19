// Search inside every chat: what you and Canopy actually said, not just titles.
// Reads Claude Code's transcripts (~/.claude/projects/<folder>/<session>.jsonl) for the given folders, keeps a bounded
// LRU + byte-budgeted cache of plain text by modified time (evicted after idle), and returns the best matches with snippets.
// Read-only. Tool calls, thinking and bookkeeping rows are skipped: only the conversation itself is searched.
// So are messages that an edit took out of a conversation: they stay in the file, but nothing shows them any more.
// A transcript is read a piece at a time, line by line, however large: what is held at once is one piece, the line
// being put together and the messages kept, never the whole file and its lines beside it.
// A chat moved between makers is one row in the sidebar (src/handoffs.mjs): its Claude parts are searched, and a hit
// in any of them is the chat as it is listed (`route`: an earlier part's id -> the id the chat is listed by).
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { engineFrom } from './core/engines.mjs';
import { configHome } from './core/env.mjs';
import { liveUuids } from './core/transcript.mjs';
import { stripLeads } from './core/notes.mjs';

const slug = (dir) => path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-');
export const MAX_CACHE_FILES = 200;
export const MAX_CACHE_BYTES = 24 * 1024 * 1024; // ~24 MB of stored message text + lowercased copies
export const IDLE_EVICT_MS = 3 * 60_000;         // drop cached transcripts after 3 minutes without searches
const MAX_DIR_CACHE = 128;
const DIR_TTL_MS = 30_000;
const STAT_BATCH = 24;
const YIELD_EVERY = 4;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
}

function approxMessageBytes(messages) {
  let bytes = 64;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    bytes += m.text.length + m.lower.length + 64;
  }
  return bytes;
}

/** A short excerpt around the first hit, cut at word boundaries. */
function snippet(text, at, len, lower = text.toLowerCase()) {
  const flat = text.replace(/\s+/g, ' ');
  const i = flat.toLowerCase().indexOf(lower.slice(at, at + len).replace(/\s+/g, ' '));
  const pos = i >= 0 ? i : 0;
  let from = Math.max(0, pos - 60), to = Math.min(flat.length, pos + len + 90);
  if (from > 0) from = flat.indexOf(' ', from) + 1 || from;
  if (to < flat.length) { const sp = flat.lastIndexOf(' ', to); if (sp > pos + len) to = sp; }
  return { text: (from > 0 ? '…' : '') + flat.slice(from, to) + (to < flat.length ? '…' : ''), match: { from: pos - from + (from > 0 ? 1 : 0), length: len } };
}

const yieldImmediate = () => new Promise((resolve) => setImmediate(resolve));
const READ_PIECE = 256 * 1024;
const CHECK_EVERY = 2000; // lines between looks at whether the search is still wanted

/** A file's lines, read a piece at a time (no line ending; a last line without one is still a line). */
export async function* readLines(file) {
  const stream = createReadStream(file, { encoding: 'utf8', highWaterMark: READ_PIECE });
  let rest = '';
  try {
    for await (const piece of stream) {
      let from = 0;
      for (let i = piece.indexOf('\n'); i >= 0; i = piece.indexOf('\n', from)) {
        yield rest + piece.slice(from, i);
        rest = '';
        from = i + 1;
      }
      rest += piece.slice(from);
    }
    if (rest) yield rest;
  } finally { stream.destroy(); }
}

export function createChatSearch({
  readdirFn = readdir,
  readLinesFn = readLines,
  statFn = stat,
  maxEntries = MAX_CACHE_FILES,
  maxBytes = MAX_CACHE_BYTES,
  idleMs = IDLE_EVICT_MS,
  statBatch = STAT_BATCH,
  yieldEvery = YIELD_EVERY,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const cache = new Map();    // LRU: file -> { mtime, size, bytes, messages: [{ role, text, lower, at, uuid }] }
  const dirCache = new Map(); // LRU: folder -> { tag, at, files }
  let cacheBytes = 0;
  let idleTimer = null;
  let generation = 0;

  function clear() {
    if (idleTimer) { clearTimer(idleTimer); idleTimer = null; }
    cache.clear();
    dirCache.clear();
    cacheBytes = 0;
  }

  function touchIdle() {
    if (idleTimer) { clearTimer(idleTimer); idleTimer = null; }
    if (!(idleMs > 0)) return;
    idleTimer = setTimer(() => {
      idleTimer = null;
      cache.clear();
      dirCache.clear();
      cacheBytes = 0;
    }, idleMs);
    idleTimer?.unref?.();
  }

  function getCachedMessages(file, st) {
    const hit = cache.get(file);
    if (!hit) return null;
    if (hit.mtime !== st.mtimeMs || hit.size !== st.size) return null;
    cache.delete(file);
    cache.set(file, hit);
    return hit.messages;
  }

  function setCachedMessages(file, st, messages) {
    const prev = cache.get(file);
    if (prev) {
      cacheBytes -= prev.bytes;
      cache.delete(file);
    }
    const bytes = approxMessageBytes(messages);
    if (maxEntries <= 0 || bytes > maxBytes) return;
    while (cache.size >= maxEntries || (cache.size > 0 && cacheBytes + bytes > maxBytes)) {
      const oldestKey = cache.keys().next().value;
      const oldest = cache.get(oldestKey);
      cache.delete(oldestKey);
      cacheBytes -= oldest?.bytes ?? 0;
    }
    cache.set(file, { mtime: st.mtimeMs, size: st.size, bytes, messages });
    cacheBytes += bytes;
  }

  async function listFolderJsonl(folder) {
    let st;
    try { st = await statFn(folder, { bigint: true }); } catch { dirCache.delete(folder); return null; }
    const tag = st.mtimeNs !== undefined ? `${st.mtimeNs}:${st.ctimeNs ?? 0}` : `${st.mtimeMs}:${st.ctimeMs ?? 0}`;
    const now = performance.now();
    const hit = dirCache.get(folder);
    if (hit && hit.tag === tag && now - hit.at < DIR_TTL_MS) {
      dirCache.delete(folder);
      dirCache.set(folder, hit);
      return hit.files;
    }
    let entries;
    try { entries = await readdirFn(folder); } catch { dirCache.delete(folder); return null; }
    const files = entries.filter((f) => f.endsWith('.jsonl'));
    if (dirCache.has(folder)) dirCache.delete(folder);
    while (dirCache.size >= MAX_DIR_CACHE) dirCache.delete(dirCache.keys().next().value);
    dirCache.set(folder, { tag, at: now, files });
    return files;
  }

  // The messages of one transcript, kept in the cache. Null when the search stopped wanting them midway.
  async function parseMessages(file, st, cancelled = () => false) {
    const messages = [];
    const links = []; // every row's place in the conversation, to tell what an edit cut away
    const take = (line) => {
      if (!line || !line.includes('"uuid"')) return;
      let r; try { r = JSON.parse(line); } catch { return; }
      if (typeof r.uuid === 'string') links.push({ uuid: r.uuid, parentUuid: r.parentUuid ?? null, logicalParentUuid: r.logicalParentUuid ?? null, isSidechain: !!r.isSidechain });
      if (r.isSidechain || r.isMeta) return;
      const role = r.type === 'user' ? 'you' : r.type === 'assistant' ? 'canopy' : null;
      if (!role) return;
      // What Canopy put first in a message for the model only (a note, a moved chat's digest) is not what was said.
      const text = stripLeads(textOf(r.message?.content)).trim();
      // Skip machine text that rides in user rows (tool results, reminders, command output).
      if (!text || text.startsWith('<') || text.startsWith('[Request interrupted')) return;
      messages.push({ role, text, at: Date.parse(r.timestamp ?? '') || 0, uuid: r.uuid ?? null });
    };
    let n = 0;
    try {
      for await (const line of readLinesFn(file)) {
        if (++n % CHECK_EVERY === 0 && cancelled()) return null;
        take(line);
      }
    } catch { return []; }
    // Only what the conversation consists of now: a message you edited, and the replies to it, are no longer part of it.
    const live = liveUuids(links);
    const filtered = live ? messages.filter((m) => !m.uuid || live.has(m.uuid)) : messages;
    const kept = filtered.map((m) => ({ role: m.role, text: m.text, lower: m.text.toLowerCase(), at: m.at, uuid: m.uuid }));
    setCachedMessages(file, st, kept);
    return kept;
  }

  async function searchChats(query, dirs, { limit = 30, skip, route, imported = [], configDir = configHome(), signal } = {}) {
    const gen = ++generation;
    touchIdle();
    const q = String(query ?? '').trim();
    if (q.length < 2 || signal?.aborted) return [];
    const cancelled = () => gen !== generation || Boolean(signal?.aborted);
    const needle = q.toLowerCase();
    const hits = [];
    const folders = new Set((dirs ?? []).filter(Boolean));
    const extra = new Map();
    for (const row of imported) {
      if (engineFrom(row.engine) !== 'claude' || folders.has(row.cwd)) continue; // only Claude Code's files are searched
      if (!extra.has(row.cwd)) extra.set(row.cwd, []);
      extra.get(row.cwd).push(row.id + '.jsonl');
    }

    const candidates = [];
    for (const dir of [...folders, ...extra.keys()]) {
      if (cancelled()) return [];
      const folder = path.join(configDir, 'projects', slug(dir));
      const files = extra.get(dir) ?? await listFolderJsonl(folder);
      if (!files) continue;
      for (const f of files) {
        const sessionId = f.slice(0, -6);
        if (skip?.has(sessionId)) continue; // a conversation an edit replaced (see main.mjs `superseded`)
        // An earlier part of a moved chat: its hits are the chat as it is listed.
        candidates.push({ filePath: path.join(folder, f), sessionId: route?.get(sessionId) ?? sessionId, cwd: dir });
      }
    }

    let coldSinceYield = 0;
    let lastYield = performance.now();
    const batchSize = Math.max(1, statBatch);

    for (let offset = 0; offset < candidates.length; offset += batchSize) {
      if (cancelled()) return [];
      const slice = candidates.slice(offset, offset + batchSize);
      const statted = await Promise.all(slice.map(async (item) => {
        try { return { item, st: await statFn(item.filePath) }; } catch { return null; }
      }));
      if (cancelled()) return [];

      for (const entry of statted) {
        if (!entry) continue;
        const { item, st } = entry;
        let msgs = getCachedMessages(item.filePath, st);
        if (!msgs) {
          if (cancelled()) return [];
          msgs = await parseMessages(item.filePath, st, cancelled);
          coldSinceYield++;
          if (!msgs || cancelled()) return [];
          if (coldSinceYield >= yieldEvery || performance.now() - lastYield >= 8) {
            coldSinceYield = 0;
            await yieldImmediate();
            lastYield = performance.now();
            if (cancelled()) return [];
          }
        }
        // Newest message first within a chat; one hit per message, at most three per chat so one chat can't flood it.
        let n = 0;
        for (let i = msgs.length - 1; i >= 0 && n < 3; i--) {
          const m = msgs[i];
          const at = m.lower.indexOf(needle);
          if (at < 0) continue;
          const s = snippet(m.text, at, q.length, m.lower);
          hits.push({ sessionId: item.sessionId, cwd: item.cwd, role: m.role, at: m.at, uuid: m.uuid, snippet: s.text, match: s.match });
          n++;
        }
        if (performance.now() - lastYield >= 12) {
          coldSinceYield = 0;
          await yieldImmediate();
          lastYield = performance.now();
          if (cancelled()) return [];
        }
      }
    }

    touchIdle();
    return hits.sort((a, b) => b.at - a.at).slice(0, limit);
  }

  return {
    searchChats,
    clear,
    stats: () => ({ entries: cache.size, bytes: cacheBytes, dirs: dirCache.size }),
    peek: (file) => cache.get(file) ?? null,
  };
}

const defaultSearcher = createChatSearch();

/**
 * @param {string} query
 * @param {string[]} dirs folders whose chats to search
 * @returns {Promise<{ sessionId: string, cwd: string, role: string, at: number, uuid: string | null, snippet: string, match: { from: number, length: number } }[]>}
 */
export const searchChats = defaultSearcher.searchChats;
