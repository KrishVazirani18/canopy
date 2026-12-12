// The Antigravity chats Canopy did not start: what agy itself lists over ACP (`session/list`), from the terminal and
// any other ACP client, kept so the sidebar can show them beside the chats started here. The twin of
// codex-listed.mjs.
//
//   AgyListed      the list (state.json, key `agyListed`), its sidebar rows, and the catch-up with agy
//
// Which chats are kept, by the chat's own folder:
//   one of your projects       listed under that project, at the project's own path (agy can spell a folder another
//                              way, /private/tmp for /tmp: a project is known by the path Canopy has for it and by
//                              its real path)
//   Canopy's scratch folder    never: the throwaway sessions Canopy opens there (the model list, a chat's name, a
//                              side question) are not chats
//   anywhere else              not listed, exactly as a Claude chat in a folder that is not a project
//
// Contract:
//  - Nothing here throws. `rows`, `has`, `get` and `titleOf` read memory only; `refresh` resolves to whether the list
//    changed, and a page agy could not give changes nothing.
//  - The list is saved, so `has(id)` is true for these chats the moment the app starts: it is what says "open this id
//    on Antigravity", and a chat clicked before the first catch-up must not be opened as a Claude chat.
//  - This is agy's list, not Canopy's: a chat that leaves it leaves these rows at the next catch-up.
//  - agy's list carries no line of the conversation, and reading one means replaying the whole chat (session/load), so
//    a row's second line is empty. Nothing under ~/.gemini is read: everything goes through `agy acp`.
//  - Only your project folders are looked at on disk, for their real path. A listed chat's own folder is never touched.
import { realpath as fsRealpath } from 'node:fs/promises';
import path from 'node:path';

export const AGY_LISTED_MAX = 500;
const LIST_PAGES = 10;                // how far the catch-up reads

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const str = (v) => (typeof v === 'string' && v ? v : null);
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const sameDir = (a, b) => typeof a === 'string' && typeof b === 'string' && (a === b || path.resolve(a) === path.resolve(b));
const soft = async (fn) => { try { return await fn(); } catch { return null; } };
const inside = (p, root) => !!root && (p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep));

/**
 * Every page of agy's own list of saved sessions (AgyService.listSessions), newest first, or null when a page could
 * not be read. Shared by the catch-up of Canopy's own chats and this list, so agy is asked once.
 */
export async function listAll(service, { pages = LIST_PAGES } = {}) {
  if (!service || typeof service.listSessions !== 'function') return null;
  const seen = [];
  let cursor = null;
  for (let page = 0; page < pages; page++) {
    const r = await soft(() => service.listSessions(cursor ? { cursor } : {}));
    if (!r?.ok || !Array.isArray(r.sessions)) {
      if (page === 0) return null;
      seen.partial = true; // a later page agy could not give: what was read is only part of its list
      return seen;
    }
    seen.push(...r.sessions);
    cursor = str(r.nextCursor);
    if (!cursor || !r.sessions.length) { cursor = null; break; }
  }
  if (cursor) seen.partial = true; // more pages than are read
  return seen;
}

export class AgyListed {
  /**
   * @param {{
   *   load: () => object | null | undefined,       the saved list (state.json's `agyListed`)
   *   save: (list: object) => unknown,             save it
   *   service?: object,                            an AgyService (core/agy-host.mjs): listSessions
   *   isPinned?: (id: string) => boolean,         keep this chat even if its folder leaves Projects
   *   folders?: () => string[],                    your project folders, as Canopy spells them
   *   scratch?: () => string | null,               Canopy's own scratch folder for agy (never listed)
   *   onChange?: () => void,                       the rows changed
   *   realpath?: (p: string) => Promise<string>,   (tests) how a project folder's real path is found
   *   log?: (msg: string) => void, now?: () => number
   * }} opts
   */
  constructor({ load, save, service, folders, isPinned, scratch, onChange, realpath, log, now } = {}) {
    this.loadFn = typeof load === 'function' ? load : () => null;
    this.saveFn = typeof save === 'function' ? save : () => {};
    this.service = service ?? null;
    this.isPinned = isPinned ?? (() => false);
    this.foldersFn = typeof folders === 'function' ? folders : () => [];
    this.scratchFn = typeof scratch === 'function' ? scratch : () => null;
    this.onChange = typeof onChange === 'function' ? onChange : () => {};
    this.realpathFn = typeof realpath === 'function' ? realpath : fsRealpath;
    this.logFn = typeof log === 'function' ? log : () => {};
    this.now = typeof now === 'function' ? now : Date.now;
    this.list = null;   // id -> { cwd, dir, title, updatedAt }, read on first use
  }

  log(msg) { try { this.logFn(msg); } catch { /* logging never breaks a call */ } }

  #entries() {
    if (this.list) return this.list;
    const out = new Map();
    try {
      const raw = this.loadFn();
      if (isPlain(raw)) for (const [id, e] of Object.entries(raw)) if (id && isPlain(e) && str(e.cwd)) out.set(id, { ...e });
    } catch (err) { this.log(`agy listed: could not read the saved list: ${err?.message ?? err}`); }
    this.list = out;
    return out;
  }

  #save() {
    try { Promise.resolve(this.saveFn(Object.fromEntries(this.#entries()))).catch((err) => this.log(`agy listed: save failed: ${err?.message ?? err}`)); }
    catch (err) { this.log(`agy listed: save failed: ${err?.message ?? err}`); }
    try { this.onChange(); } catch { /* an observer never breaks the list */ }
  }

  /** The project folders asked about, without repeats or blanks. */
  folders() {
    try { const got = this.foldersFn(); return [...new Set((Array.isArray(got) ? got : []).filter((d) => typeof d === 'string' && d))]; }
    catch { return []; }
  }

  /** One word for "these folders": the catch-up runs again as soon as it changes (a project was added or removed). */
  foldersKey() { return this.folders().join('\n'); }

  /** Is this one of the chats agy lists? */
  has(id) { return typeof id === 'string' && !!id && this.#entries().has(id); }

  /** What is remembered about one chat (a copy), or null. */
  get(id) { const e = this.has(id) ? this.#entries().get(id) : null; return e ? { ...e } : null; }

  /** A listed chat runs where it is listed: there is no folder of its own to tell. */
  folderOf() { return null; }

  /** The name on the chat's row, or null. */
  titleOf(id) { const e = this.has(id) ? this.#entries().get(id) : null; return e ? str(e.title) : null; }

  /** A chat was renamed in Canopy: the row says so at once (agy cannot be told: ACP has no call for it). */
  setTitle(id, title) {
    const e = this.has(id) ? this.#entries().get(id) : null;
    const name = clip(title, 200);
    if (!e || !name || e.title === name) return false;
    e.title = name;
    e.named = 'you'; // kept over agy's own name when the list is read again (refresh)
    this.#save();
    return true;
  }

  get size() { return this.#entries().size; }

  /**
   * Sidebar rows for these folders (every folder when none are given), in the shape `sessions:list` returns.
   * `skip(id)` leaves a chat out (Canopy's own row for the same chat wins).
   */
  rows(dirs, { pinned, skip } = {}) {
    const out = [];
    try {
      const want = Array.isArray(dirs) ? dirs.filter((d) => typeof d === 'string' && d) : null;
      for (const [id, e] of this.#entries()) {
        if (typeof skip === 'function' && skip(id) === true) continue;
        const cwd = str(e.dir) ? (want && !pinned?.has(id) ? want.find((d) => sameDir(d, e.dir)) ?? null : e.dir) : null;
        if (!cwd) continue;
        out.push({
          id, title: str(e.title) ?? 'Untitled session', updated: Number.isFinite(e.updatedAt) && e.updatedAt > 0 ? e.updatedAt : this.now(),
          branch: null, cwd, preview: null, engine: 'antigravity',
        });
      }
    } catch (err) { this.log(`agy listed: ${err?.message ?? err}`); }
    return out;
  }

  /**
   * Catch up with agy's list. Resolves to whether the rows changed. `sessions`: agy's list when the caller has just
   * read it (listAll), so agy is not asked twice.
   */
  async refresh({ sessions } = {}) {
    try {
      const seen = Array.isArray(sessions) ? sessions : await listAll(this.service);
      if (!seen) return false;
      const folders = this.folders();
      // Every way agy may spell one of your project folders -> the project as Canopy spells it.
      const projects = new Map();
      const spell = (p, d) => { if (!projects.has(p)) projects.set(p, d); };
      for (const d of folders) {
        const plain = path.resolve(d);
        const real = await Promise.resolve().then(() => this.realpathFn(d)).then((r) => str(r) ?? plain, () => plain);
        spell(plain, d); spell(real, d);
        if (real.startsWith('/private/')) spell(real.slice('/private'.length), d);
      }
      let scratch = null;
      try { scratch = str(this.scratchFn()) ? path.resolve(this.scratchFn()) : null; } catch { scratch = null; }
      const before = this.#entries();
      const next = new Map();
      for (const s of seen) {
        if (next.size >= AGY_LISTED_MAX) break;
        const id = str(s?.id);
        if (!id || next.has(id) || !str(s.cwd)) continue;
        const at = path.resolve(s.cwd);
        if (inside(at, scratch)) continue;
        // Preserve the folder as Canopy spelled it even after it leaves Projects.
        const dir = projects.get(at) ?? (this.isPinned(id) ? before.get(id)?.dir ?? at : null);
        if (!dir) continue;
        // A name you gave the chat here stays: agy's list has only its own (ACP has no call to rename a chat).
        const was = before.get(id);
        const yours = was?.named === 'you' && str(was.title);
        next.set(id, { cwd: s.cwd, dir, title: yours || clip(s.title, 200) || null, ...(yours && { named: 'you' }), updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : null });
      }
      // Only part of agy's list was read (a later page failed, or there were more than are read): the chats it did not
      // reach are kept as they were, still in one of your projects. A page agy could not give changes nothing.
      if (seen.partial === true) {
        const still = new Set(folders);
        for (const [id, e] of before) {
          if (next.size >= AGY_LISTED_MAX) break;
          if (!next.has(id) && (still.has(e.dir) || this.isPinned(id))) next.set(id, e);
        }
      }
      const changed = JSON.stringify([...next]) !== JSON.stringify([...before]);
      this.list = next;
      if (changed) this.#save();
      return changed;
    } catch (err) { this.log(`agy listed: refresh failed: ${err?.message ?? err}`); return false; }
  }
}
