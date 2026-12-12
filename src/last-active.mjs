// When a chat was last really used: the timestamp of its last message, not the file's modified time.
// Claude Code appends bookkeeping rows (cost, mode, last-prompt) when a chat's process starts or stops, which bumps
// the file's mtime; Canopy keeps chats alive in the background, so mtime made untouched chats jump to the top.
// Message rows carry a "timestamp"; bookkeeping rows don't. Reads only the file's tail, and caches in bounded LRUs.
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { configHome } from './core/env.mjs';

const slug = (dir) => path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-');
export const MAX_CACHE_ENTRIES = 1500;
export const SMALL_TAIL_BYTES = 32 * 1024;
export const TAIL_BYTES = 512 * 1024;
const ACTIVE_TAIL_BYTES = 256 * 1024;
const MAX_COLD_SCAN = 8 * 1024 * 1024;

function lruGet(map, key) {
  const hit = map.get(key);
  if (hit === undefined) return undefined;
  map.delete(key);
  map.set(key, hit);
  return hit;
}

function lruSet(map, key, value, maxEntries) {
  if (maxEntries <= 0) return;
  if (map.has(key)) map.delete(key);
  while (map.size >= maxEntries) map.delete(map.keys().next().value);
  map.set(key, value);
}

function lastTimestampIn(text) {
  const all = [...text.matchAll(/"timestamp":"([^"]+)"/g)];
  const at = all.length ? Date.parse(all[all.length - 1][1]) : NaN;
  return Number.isFinite(at) ? at : null;
}

// When you last wrote to a chat: the timestamp of your last message. The sidebar orders by this, so chats only move
// when you send something, never because Claude replied, finished, or a helper reported back while you watch another.
// Your messages are user rows with origin.kind "human"; tool results, task notifications and interrupt markers are
// user rows too, and transcripts from before Claude Code wrote "origin" fall back to plain typed text.
function isYours(line) {
  if (!line.includes('"type":"user"')) return null;
  let row;
  try { row = JSON.parse(line); } catch { return null; }
  if (row.type !== 'user' || row.isMeta || row.isSidechain || row.toolUseResult !== undefined) return null;
  const kind = row.origin?.kind;
  if (kind && kind !== 'human') return null;
  if (!kind) {
    const c = row.message?.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.find((b) => b?.type === 'text')?.text ?? (c.some((b) => b?.type === 'image') ? 'image' : '') : '';
    if (Array.isArray(c) && c.some((b) => b?.type === 'tool_result')) return null;
    if (!text.trim() || text.startsWith('<') || text.startsWith('[Request interrupted')) return null;
  }
  const at = Date.parse(row.timestamp);
  return Number.isFinite(at) ? at : null;
}

/** A reply's first real line as plain words, for the sidebar's second line ("Fixed: the link opens…"). */
export function previewOf(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(```|---|\|)/.test(l));
  // A heading ("## Done") says less than the sentence under it, so the first plain line wins when there is one.
  const first = (lines.find((l) => !l.startsWith('#')) ?? lines[0] ?? '').replace(/^#+\s*|^[-*>]\s+|^\d+\.\s+/, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  return first ? (first.length > 160 ? first.slice(0, 159) + '…' : first) : null;
}

function replyOf(line) {
  if (!line.includes('"type":"assistant"')) return null;
  let row;
  try { row = JSON.parse(line); } catch { return null; }
  if (row.type !== 'assistant' || row.isSidechain || row.isApiErrorMessage) return null;
  const c = row.message?.content;
  const text = Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : typeof c === 'string' ? c : '';
  return previewOf(text);
}

/**
 * Scan bytes [from, to) backwards for `{ prompt, reply }` in a single pass, reading an adaptive 32 KiB tail chunk
 * first and expanding to 512 KiB chunks only when either value wasn't found in the last 32 KiB.
 */
async function scanPair(fh, from, to) {
  let end = to;
  let carryBuf = Buffer.alloc(0);
  let prompt = null;
  let reply = null;
  let lastNl = -1;
  let firstStep = true;

  while (end > from && (prompt === null || reply === null)) {
    let start;
    if (firstStep) {
      firstStep = false;
      start = Math.max(from, end - SMALL_TAIL_BYTES);
    } else if (to - end === SMALL_TAIL_BYTES) {
      start = Math.max(from, to - TAIL_BYTES);
    } else {
      start = Math.max(from, end - TAIL_BYTES);
    }
    const len = end - start;
    const buf = Buffer.allocUnsafe(len);
    const res = await fh.read(buf, 0, len, start);
    const bytesRead = typeof res?.bytesRead === 'number' ? res.bytesRead : len;
    if (bytesRead <= 0) break;
    const chunk = bytesRead === len ? buf : buf.subarray(0, bytesRead);
    if (lastNl === -1) {
      const nl = chunk.lastIndexOf(0x0a);
      if (nl !== -1) lastNl = start + nl + 1;
    }
    const combined = carryBuf.length ? Buffer.concat([chunk, carryBuf]) : chunk;
    let lines;
    if (start > from) {
      const firstNl = combined.indexOf(0x0a);
      if (firstNl === -1) {
        carryBuf = combined;
        end = start;
        continue;
      }
      carryBuf = combined.subarray(0, firstNl);
      lines = combined.subarray(firstNl + 1).toString('utf8').split('\n');
    } else {
      carryBuf = Buffer.alloc(0);
      lines = combined.toString('utf8').split('\n');
    }
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line) continue;
      if (prompt === null) { const p = isYours(line); if (p !== null) prompt = p; }
      if (reply === null) { const r = replyOf(line); if (r !== null) reply = r; }
      if (prompt !== null && reply !== null) return { prompt, reply, lastNl };
    }
    end = start;
  }

  if (carryBuf.length && (prompt === null || reply === null)) {
    const line = carryBuf.toString('utf8');
    if (prompt === null) prompt = isYours(line);
    if (reply === null) reply = replyOf(line);
  }
  return { prompt, reply, lastNl };
}

export function createTailReaders({
  openFn = open,
  statFn = stat,
  maxEntries = MAX_CACHE_ENTRIES,
} = {}) {
  const activeCache = new Map();     // LRU: file -> { mtime, size, at }
  const activeInflight = new Map();  // file -> Promise<number | null>
  const summaryCache = new Map();    // LRU: file -> { size, prompt, reply, scanned }
  const summaryInflight = new Map(); // file -> Promise<{ prompt: number | null, reply: string | null } | null>

  async function readActive(file) {
    try {
      const st = await statFn(file);
      const hit = lruGet(activeCache, file);
      if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.at;
      if (st.size <= 0) {
        lruSet(activeCache, file, { mtime: st.mtimeMs, size: 0, at: null }, maxEntries);
        return null;
      }
      const fh = await openFn(file, 'r');
      try {
        const smallLen = Math.min(SMALL_TAIL_BYTES, st.size);
        const smallBuf = Buffer.allocUnsafe(smallLen);
        const smallRes = await fh.read(smallBuf, 0, smallLen, st.size - smallLen);
        const smallRead = typeof smallRes?.bytesRead === 'number' ? smallRes.bytesRead : smallLen;
        const smallChunk = smallRead === smallLen ? smallBuf : smallBuf.subarray(0, smallRead);
        let slice = smallChunk;
        if (smallLen < st.size) {
          const nl = smallChunk.indexOf(0x0a);
          slice = nl >= 0 ? smallChunk.subarray(nl + 1) : Buffer.alloc(0);
        }
        let value = slice.length ? lastTimestampIn(slice.toString('utf8')) : null;
        if (value === null && st.size > smallLen) {
          const fullLen = Math.min(ACTIVE_TAIL_BYTES, st.size);
          const fullBuf = Buffer.allocUnsafe(fullLen);
          const fullRes = await fh.read(fullBuf, 0, fullLen, st.size - fullLen);
          const fullRead = typeof fullRes?.bytesRead === 'number' ? fullRes.bytesRead : fullLen;
          value = lastTimestampIn(fullBuf.subarray(0, fullRead).toString('utf8'));
        }
        lruSet(activeCache, file, { mtime: st.mtimeMs, size: st.size, at: value }, maxEntries);
        return value;
      } finally { await fh.close(); }
    } catch { return null; }
  }

  function lastActive(sessionId, dir, configDir = configHome()) {
    const file = path.join(configDir, 'projects', slug(dir), `${sessionId}.jsonl`);
    const existing = activeInflight.get(file);
    if (existing) return existing;
    const p = readActive(file).finally(() => activeInflight.delete(file));
    activeInflight.set(file, p);
    return p;
  }

  async function readSummary(file) {
    try {
      const st = await statFn(file);
      const hit = lruGet(summaryCache, file);
      if (hit && hit.size === st.size) return hit;
      if (st.size <= 0) {
        const empty = { size: 0, prompt: null, reply: null, scanned: 0 };
        lruSet(summaryCache, file, empty, maxEntries);
        return empty;
      }
      const fh = await openFn(file, 'r');
      try {
        const growing = Boolean(hit && st.size > hit.size);
        const from = growing ? hit.scanned : Math.max(0, st.size - MAX_COLD_SCAN);
        const scannedTail = await scanPair(fh, from, st.size);
        const prompt = growing ? (scannedTail.prompt ?? hit.prompt) : scannedTail.prompt;
        const reply = growing ? (scannedTail.reply ?? hit.reply) : scannedTail.reply;
        const scanned = scannedTail.lastNl === -1 ? (growing ? hit.scanned : 0) : scannedTail.lastNl;
        const entry = { size: st.size, prompt, reply, scanned };
        lruSet(summaryCache, file, entry, maxEntries);
        return entry;
      } finally { await fh.close(); }
    } catch { return null; }
  }

  function summaryOf(sessionId, dir, configDir = configHome()) {
    const file = path.join(configDir, 'projects', slug(dir), `${sessionId}.jsonl`);
    const existing = summaryInflight.get(file);
    if (existing) return existing;
    const p = readSummary(file).finally(() => summaryInflight.delete(file));
    summaryInflight.set(file, p);
    return p;
  }

  return {
    lastActive,
    lastPrompt: async (sessionId, dir, configDir = configHome()) => (await summaryOf(sessionId, dir, configDir))?.prompt ?? null,
    lastReply: async (sessionId, dir, configDir = configHome()) => (await summaryOf(sessionId, dir, configDir))?.reply ?? null,
    stats: () => ({
      activeEntries: activeCache.size,
      summaryEntries: summaryCache.size,
      activeInflight: activeInflight.size,
      summaryInflight: summaryInflight.size,
    }),
  };
}

const defaultReaders = createTailReaders();

export const lastActive = defaultReaders.lastActive;
/** When you last wrote to the chat (ms), or null. */
export const lastPrompt = defaultReaders.lastPrompt;
/** Claude's last reply, as one plain line for the sidebar, or null. */
export const lastReply = defaultReaders.lastReply;
