// Messages a chat accepted into its queue (src/chats.mjs), kept on disk until they have surely gone out. The queue
// itself lives in memory, so without this a message typed while a chat worked was gone if Canopy quit (an update's
// restart, a crash) or the chat closed before its turn ended. What is kept here comes back once, the next time the
// chat is opened, as words in its message box: never sent again on its own.
//
// Canopy's own files, never the engines': one folder per conversation under `dir`, named by a hash of its id. Each
// message is one file (its words and images, written once); `index.json` holds their order and which were already
// handed to the engine (and under which message id), so a move or a send rewrites only that small file. Every write
// goes to a temporary file first and is renamed into place, so a write cut short leaves the previous version.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const KEY_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isKey = (k) => typeof k === 'string' && KEY_RE.test(k);

/**
 * @param {string} dir where the kept messages live (Canopy's user data)
 * @param {{ log?: (line: string) => void }} [opts]
 */
export function createKeptQueue(dir, { log = () => {} } = {}) {
  const folder = (sessionId) => path.join(dir, createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 32));
  const write = (file, data) => {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, file);
  };
  const readJson = (file) => {
    try { return JSON.parse(readFileSync(file, 'utf8')); }
    catch (err) { if (err?.code !== 'ENOENT') log(`kept queue: could not read ${path.basename(file)}: ${err?.message ?? err}`); return null; }
  };
  const indexOf = (f) => {
    const j = readJson(path.join(f, 'index.json'));
    const keys = Array.isArray(j?.keys) ? j.keys.filter(isKey) : [];
    const sent = j?.sent && typeof j.sent === 'object' ? Object.fromEntries(Object.entries(j.sent).filter(([k]) => isKey(k))) : {};
    return { keys: [...new Set(keys)], sent };
  };
  const saveIndex = (f, idx) => {
    // The last one gone: the folder goes too (unless a message written just before a stop is still in it).
    if (!idx.keys.length && !readdirSafe(f).some((n) => n.endsWith('.json') && n !== 'index.json')) { rmSync(f, { recursive: true, force: true }); return; }
    const sent = Object.fromEntries(Object.entries(idx.sent).filter(([k]) => idx.keys.includes(k)));
    write(path.join(f, 'index.json'), JSON.stringify({ keys: idx.keys, sent }));
  };
  // Never let a disk problem stop a chat: the message still waits in memory, it just would not outlive a quit.
  const guard = (what, fn, fallback) => {
    try { return fn(); } catch (err) { log(`kept queue: could not ${what}: ${err?.message ?? err}`); return fallback; }
  };

  return {
    /** Keep a message the chat `sessionId` accepted, at the end of its list. */
    put(sessionId, { key, text, images }) {
      if (!sessionId || !isKey(key)) return false;
      return guard('keep a message', () => {
        const f = folder(sessionId);
        mkdirSync(f, { recursive: true });
        write(path.join(f, `${key}.json`), JSON.stringify({ text: String(text ?? ''), images: Array.isArray(images) ? images : [], at: Date.now() }));
        const idx = indexOf(f);
        if (!idx.keys.includes(key)) idx.keys.push(key);
        saveIndex(f, idx);
        return true;
      }, false);
    },
    /** It went out for sure (or was taken back): nothing to keep. */
    drop(sessionId, key) {
      if (!sessionId || !isKey(key)) return;
      guard('let go of a message', () => {
        const f = folder(sessionId);
        const idx = indexOf(f);
        idx.keys = idx.keys.filter((k) => k !== key);
        rmSync(path.join(f, `${key}.json`), { force: true });
        saveIndex(f, idx);
      });
    },
    /** The order the chat will send them in: `keys` first, in that order, then any others as they were. */
    arrange(sessionId, keys) {
      if (!sessionId || !Array.isArray(keys)) return;
      guard('reorder messages', () => {
        const f = folder(sessionId);
        const idx = indexOf(f);
        if (!idx.keys.length) return;
        const first = keys.filter((k) => idx.keys.includes(k));
        idx.keys = [...first, ...idx.keys.filter((k) => !first.includes(k))];
        saveIndex(f, idx);
      });
    },
    /** Handed to the engine as message `messageId`: whether it got there is known only once its turn ends. */
    sent(sessionId, key, messageId) {
      if (!sessionId || !isKey(key)) return;
      guard('note a message as sent', () => {
        const f = folder(sessionId);
        const idx = indexOf(f);
        if (!idx.keys.includes(key)) return;
        idx.sent[key] = typeof messageId === 'string' && messageId ? messageId : key;
        saveIndex(f, idx);
      });
    },
    /**
     * Everything kept for `sessionId`, in order: `{ key, text, images, sent }` (`sent`: the message id it was handed
     * to the engine under, or null when it never was). A message whose file is there but not yet in the index (Canopy
     * stopped between the two writes) comes last.
     */
    list(sessionId) {
      if (!sessionId) return [];
      return guard('read kept messages', () => {
        const f = folder(sessionId);
        const idx = indexOf(f);
        const loose = readdirSafe(f).filter((n) => n.endsWith('.json') && n !== 'index.json').map((n) => n.slice(0, -5)).filter((k) => isKey(k) && !idx.keys.includes(k));
        return [...idx.keys, ...loose].flatMap((key) => {
          const m = readJson(path.join(f, `${key}.json`));
          if (!m || typeof m.text !== 'string') return [];
          const images = Array.isArray(m.images) ? m.images.filter((im) => im && typeof im.mediaType === 'string' && typeof im.data === 'string') : [];
          return [{ key, text: m.text, images, sent: idx.sent[key] ?? null }];
        });
      }, []);
    },
  };
}

function readdirSafe(f) { try { return readdirSync(f); } catch { return []; } }
