// Antigravity chats, host side: what the main process remembers about the Antigravity chats started in Canopy, and
// the calls it makes for them outside a live chat. The twin of codex-chats.mjs.
//
//   AgyChats       the list itself (state.json, key `agyChats`), sidebar rows, a transcript's events, renaming, the
//                  Google half of the model picker, and which model ran each turn. With `listFrom(...)` it also
//                  answers for the chats agy lists that Canopy did not start (agy-listed.mjs)
//
// Contract:
//  - Nothing here throws. Methods that ask agy resolve to a value the caller can use as it is: `history` to a list of
//    events (a failure is one notice in that list), `earlier` to { events }, `rename` to { ok }, `models` to rows
//    (empty when agy is missing, signed out or not answering).
//  - `rows` and `has` read memory only, so the sidebar never waits on a process. What agy itself knows (its own name
//    for a chat) is caught up with in the background, at most every five minutes (at once when your project folders
//    change): every catch-up starts an `agy acp` helper, which is heavy. Never while agy is known to be signed out.
//  - A chat started in Canopy is recorded when its first prompt is written, which is when agy keeps it (the session's
//    `meta { sessionId }`). A chat agy lists becomes one of Canopy's own the first time it is opened here.
//  - An edit starts a new agy session (ACP cannot cut a conversation back): the chat carries on under the new id
//    (`meta { sessionId, previousSessionId }`), keeping its name, folder, model and account. The old id is marked
//    `gone` and points at the new one (`next`), so a link to it still finds the chat.
//  - A chat leaves the rows only on evidence that it is gone (agy says it is not saved), never because agy's list
//    happens not to hold it.
//  - Names: yours ('you') are never changed; agy's own (`session_info_update`, 'antigravity') wins over Canopy's
//    ('canopy', agy-titles.mjs); until one comes the chat goes by its first message (`named` absent).
//  - agy's replay of a chat carries no ids and no times for its messages. So Canopy notes, as each live turn ends, the
//    model that ran it and when it began, against the place of its message in the chat (state.json `agyTurns`), and
//    puts them back when the chat is read again: the footers name their models, and a chat moved between makers
//    (handoffs.mjs, which tells a thread's parts apart by time) is put together in the right order.
//  - A chat an edit carried on (`prev`) is read with what was kept of the chat before it: the messages before the
//    edited one (`keep` of them) from the old session, then the new session's own.
//  - Nothing under ~/.gemini is read or written here; everything goes through `agy acp` (AgyService).
import path from 'node:path';
import { agyHistory } from './core/agy-session.mjs';
import { listAll } from './agy-listed.mjs';
import { previewOf } from './last-active.mjs';

export const AGY_CHATS_MAX = 500;
export const TURNS_PER_CHAT = 300;
export const TURN_CHATS_MAX = 200;
const PARTS_KEPT = 20;                 // the read history of sessions an edit left behind, kept in memory
const REFRESH_EVERY_MS = 5 * 60_000;
const MODELS_FRESH_MS = 5 * 60_000;
const MODELS_RETRY_MS = 15_000;
const MODELS_WAIT_MS = 5_000;
const GONE_TEXT = 'That chat is no longer saved in Antigravity.';
const SIGNED_OUT = new Set(['signed-out', 'sign-in']);

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const str = (v) => (typeof v === 'string' && v ? v : null);
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const sameDir = (a, b) => typeof a === 'string' && typeof b === 'string' && (a === b || path.resolve(a) === path.resolve(b));
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const soft = async (fn) => { try { return await fn(); } catch { return null; } };

/** One row of agy's model list as the window gets it (agy-host.mjs modelsOf). */
export function agyPickerRow(m) {
  if (!isPlain(m) || !str(m.value) || m.hidden === true) return null;
  return {
    value: m.value, displayName: str(m.displayName) ?? m.value, description: typeof m.description === 'string' ? m.description : '',
    engine: 'antigravity', maker: 'google',
    supportsEffort: m.supportsEffort === true, supportedEffortLevels: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter((e) => typeof e === 'string') : [],
    // agy says which thinking levels a model has only for the model a session runs: false means "not known", not "none".
    effortsKnown: m.effortsKnown === true,
    defaultEffort: str(m.defaultEffort), supportsFastMode: false, isDefault: m.isDefault === true,
  };
}

/** The place of each user message in a chat (1 for the first), by its id, from the chat's events. */
function userPlaces(events) {
  const at = new Map();
  let n = 0;
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.kind !== 'user-text') continue;
    n += 1;
    if (str(ev.uuid)) at.set(ev.uuid, n);
  }
  return at;
}

/**
 * What Canopy noted about each turn of a chat: { [chatId]: { at, turns: [[place, model | null, startedAt | null]] } },
 * by the place of the turn's message in the chat (1 for the first). The newest TURNS_PER_CHAT turns of the newest
 * TURN_CHATS_MAX chats.
 */
export class AgyTurns {
  constructor({ load, save, now } = {}) {
    this.load = typeof load === 'function' ? load : () => null;
    this.save = typeof save === 'function' ? save : () => {};
    this.now = typeof now === 'function' ? now : Date.now;
    this.all = null;
  }

  read() {
    if (this.all) return this.all;
    let saved = null;
    try { saved = this.load(); } catch { saved = null; }
    const all = {};
    if (isPlain(saved)) {
      for (const [chat, row] of Object.entries(saved)) {
        if (!str(chat) || !isPlain(row) || !Array.isArray(row.turns)) continue;
        const turns = row.turns.filter((t) => Array.isArray(t) && Number.isInteger(t[0]) && t[0] > 0)
          .map((t) => [t[0], str(t[1]), Number.isFinite(t[2]) ? t[2] : null]).slice(-TURNS_PER_CHAT);
        if (turns.length) all[chat] = { at: Number.isFinite(row.at) ? row.at : 0, turns };
      }
    }
    this.all = all;
    return all;
  }

  /** The turn whose message is `place` in chat `id` ran on `model`, and began at `at`. */
  note(id, place, { model, at } = {}) {
    try {
      if (!str(id) || !Number.isInteger(place) || place < 1) return false;
      const all = this.read();
      const row = all[id] ?? { at: 0, turns: [] };
      const i = row.turns.findIndex((t) => t[0] === place);
      const was = i >= 0 ? row.turns[i] : null;
      const next = [place, str(model) ?? was?.[1] ?? null, Number.isFinite(at) ? at : was?.[2] ?? null];
      if (was && was[1] === next[1] && was[2] === next[2]) return false;
      if (i >= 0) row.turns.splice(i, 1);
      row.turns.push(next);
      row.turns.sort((a, b) => a[0] - b[0]);
      if (row.turns.length > TURNS_PER_CHAT) row.turns.splice(0, row.turns.length - TURNS_PER_CHAT);
      row.at = this.now();
      all[id] = row;
      const chats = Object.keys(all);
      if (chats.length > TURN_CHATS_MAX) {
        chats.sort((a, b) => all[a].at - all[b].at);
        for (const old of chats.slice(0, chats.length - TURN_CHATS_MAX)) delete all[old];
      }
      try { this.save(all); } catch { /* kept in memory; the next note saves again */ }
      return true;
    } catch { return false; }
  }

  /** What was noted for that place: { model, at }, or null. */
  of(id, place) {
    try { const t = this.read()[id]?.turns.find((x) => x[0] === place); return t ? { model: t[1], at: t[2] } : null; } catch { return null; }
  }

  has(id) { try { return !!this.read()[id]?.turns?.length; } catch { return false; } }
}

export class AgyChats {
  /**
   * @param {{
   *   load: () => object | null | undefined,       the saved list (state.json's `agyChats`)
   *   save: (list: object) => unknown,             save it
   *   service?: object,                            an AgyService (core/agy-host.mjs): agy as it finds itself
   *   imported?: (id: string) => object | null,    an external chat explicitly imported into Recents
   *   installed?: () => boolean,                   is agy on this Mac right now? (default: yes)
   *   turns?: { load, save },                      where each turn's model and time are kept (state.json `agyTurns`)
   *   historyOf?: (updates: object[], id: string) => object[],   a saved chat's events from agy's replay (agyHistory)
   *   onChange?: () => void,                       the sidebar's rows changed
   *   onModels?: (rows: object[]) => void,         the model list changed after it was last handed out
   *   log?: (msg: string) => void, now?: () => number, timings?: object (tests), listed?: AgyListed
   * }} opts
   */
  constructor({ load, save, service, imported, installed, turns, historyOf, onChange, onModels, log, now, timings, listed } = {}) {
    this.loadFn = typeof load === 'function' ? load : () => null;
    this.saveFn = typeof save === 'function' ? save : () => {};
    this.service = service ?? null;
    this.installedFn = typeof installed === 'function' ? installed : () => true;
    this.historyOf = typeof historyOf === 'function' ? historyOf : (updates, id) => agyHistory(updates, id);
    this.onChange = typeof onChange === 'function' ? onChange : () => {};
    this.onModels = typeof onModels === 'function' ? onModels : () => {};
    this.logFn = typeof log === 'function' ? log : () => {};
    this.now = typeof now === 'function' ? now : Date.now;
    this.t = { refreshEvery: REFRESH_EVERY_MS, modelsFresh: MODELS_FRESH_MS, modelsRetry: MODELS_RETRY_MS, modelsWait: MODELS_WAIT_MS, ...(isPlain(timings) ? timings : {}) };
    this.imported = typeof imported === 'function' ? imported : () => null;
    this.turns = new AgyTurns({ ...(isPlain(turns) ? turns : {}), now: this.now });
    this.parts = new Map();      // id -> the events of a session an edit left behind, once read
    this.list = null;            // id -> { cwd, title, named?, preview, createdAt, lastPromptAt, model, account?, loose?, gone?, next? }
    this.refreshedAt = 0;
    this.refreshing = null;
    this.modelRows = [];
    this.signedIn = null;        // null until agy has said
    this.modelsAt = 0;
    this.modelsTriedAt = 0;
    this.modelsAsk = null;
    this.modelsEpoch = 0;
    this.listed = null;
    this.foldersSeen = null;
    if (listed) this.listFrom(listed);
  }

  /** Also answer for the chats agy itself lists (agy-listed.mjs). A change in that list is a change in the rows. */
  listFrom(listed) {
    if (!listed || typeof listed.rows !== 'function' || typeof listed.has !== 'function') return this;
    this.listed = listed;
    listed.onChange = () => { try { this.onChange(); } catch { /* an observer never breaks the list */ } };
    return this;
  }

  log(msg) { try { this.logFn(msg); } catch { /* logging never breaks a call */ } }
  installed() { try { return this.installedFn() === true; } catch { return false; } }

  // ---- the list ----

  #entries() {
    if (this.list) return this.list;
    const out = new Map();
    try {
      const raw = this.loadFn();
      if (isPlain(raw)) for (const [id, e] of Object.entries(raw)) if (id && isPlain(e)) out.set(id, { ...e });
    } catch (err) { this.log(`agy chats: could not read the saved list: ${err?.message ?? err}`); }
    this.list = out;
    return out;
  }

  #save({ quiet = false } = {}) {
    const list = this.#entries();
    if (list.size > AGY_CHATS_MAX) {
      const byAge = [...list.entries()].sort((a, b) => this.#updated(b[1]) - this.#updated(a[1]));
      this.list = new Map(byAge.slice(0, AGY_CHATS_MAX));
    }
    try { Promise.resolve(this.saveFn(Object.fromEntries(this.list))).catch((err) => this.log(`agy chats: save failed: ${err?.message ?? err}`)); }
    catch (err) { this.log(`agy chats: save failed: ${err?.message ?? err}`); }
    if (!quiet) { try { this.onChange(); } catch { /* an observer never breaks the list */ } }
  }

  #updated(e) { return Number.isFinite(e?.lastPromptAt) ? e.lastPromptAt : Number.isFinite(e?.createdAt) ? e.createdAt : 0; }

  /** Is this saved chat an Antigravity chat: one of Canopy's own, one agy lists, or one imported? */
  has(id) { return this.#own(id) || this.#listedHas(id) || !!this.imported(id); }

  #own(id) { return typeof id === 'string' && !!id && this.#entries().has(id); }
  #listedHas(id) { try { return this.listed?.has(id) === true; } catch { return false; } }

  /** Remember who named a chat ('you', 'canopy' or 'antigravity'), without changing its name. */
  markNamed(id, by) {
    const e = this.#own(id) ? this.#entries().get(id) : null;
    if (e && e.named !== by) { e.named = by; delete e.retitle; this.#save({ quiet: true }); }
  }

  /** What Canopy's own list remembers about one chat (a copy), or null. */
  get(id) { const e = this.#own(id) ? this.#entries().get(id) : null; return e ? { ...e } : null; }

  /** The chat an edit carried on into, following the chain from `id` (itself when there is none). */
  latest(id) {
    let at = str(id);
    for (let i = 0; i < 50 && at; i++) {
      const next = str(this.#entries().get(at)?.next);
      if (!next || !this.#own(next)) break;
      at = next;
    }
    return at;
  }

  /** The chat's name, or null. */
  titleOf(id) {
    const own = str(this.get(id)?.title);
    if (own) return own;
    const imported = this.imported(id);
    if (imported) return str(imported.title);
    if (this.#own(id)) return null;
    try { return str(this.listed?.titleOf(id)); } catch { return null; }
  }

  /** The folder a chat must run in when that is not the folder it is listed under (an imported one), else null. */
  folderOf(id) {
    const original = this.imported(id);
    if (original) return str(original.cwd);
    const e = this.get(id);
    return e?.loose === true ? str(e.cwd) : null;
  }

  /** The account a chat began on (an account's id), or null: agy as it finds itself. */
  accountOf(id) { return str(this.get(id)?.account); }

  /**
   * A fork of a chat got its id (chat-forks.mjs). `fork` is its record in state.json `chatForks`; `fork.stitch`
   * ({ prev, keep }, from stitchAt) says which messages of the chat it was forked from it is read with.
   */
  rememberFork(id, fork) {
    if (!str(id) || !isPlain(fork)) return;
    const stitch = isPlain(fork.stitch) && str(fork.stitch.prev) && Number.isInteger(fork.stitch.keep) && fork.stitch.keep > 0 ? fork.stitch : null;
    this.#entries().set(id, { cwd: fork.runCwd ?? fork.cwd, title: fork.title, createdAt: fork.at, named: 'you', model: fork.settings?.model ?? null,
      ...(str(fork.account) && { account: fork.account }), ...(fork.runCwd && fork.cwd && fork.runCwd !== fork.cwd && { loose: true }),
      ...(stitch && { prev: stitch.prev, keep: stitch.keep }) });
    this.#save();
  }

  /**
   * Where a chat that starts with the first `kept` of your messages in chat `id` (as Canopy shows it, edits' kept
   * parts included) reads them from: { prev, keep }, the session that holds the last of them and how many of its own
   * to read. Null for none. (A fork that carries a digest is read with the messages it was forked with.)
   */
  async stitchAt(id, kept, depth = 0) {
    try {
      if (!str(id) || !Number.isInteger(kept) || kept < 1 || depth > 20) return null;
      const head = (await this.#kept(id, 0)).filter((ev) => ev?.kind === 'user-text').length;
      if (kept > head) return { prev: id, keep: kept - head };
      const prev = str(this.#entries().get(id)?.prev);
      return prev ? this.stitchAt(prev, kept, depth + 1) : null;
    } catch { return null; }
  }

  /** What chat `id` is read with from before it ({ prev, keep }), or null. A copy of the chat is read with the same. */
  stitchOf(id) {
    const e = this.#entries().get(id);
    return e && str(e.prev) && Number.isInteger(e.keep) && e.keep > 0 ? { prev: e.prev, keep: e.keep } : null;
  }

  get size() { return this.#entries().size; }

  /**
   * Keep the list in step with an Antigravity chat's events. Call it for Antigravity chats only.
   * Resolves nothing; returns { title } when agy named the chat itself (the caller tells the window), else null.
   * @param {object} ev the event
   * @param {{ sessionId?: string | null, cwd?: string | null, title?: string | null, lastSentAt?: number }} [entry] the chat's status entry (src/chats.mjs)
   * @param {{ model?: string | null, cwd?: string, accountId?: string | null }} [session] the live session
   */
  onEvent(ev, entry, session) {
    try {
      if (!isPlain(ev)) return null;
      const list = this.#entries();
      const id = str(ev.sessionId) ?? str(entry?.sessionId);
      const model = str(ev.model) ?? str(session?.model);
      switch (ev.kind) {
        case 'init':
        case 'meta': {
          let changed = false;
          let named = null;
          // An edit (or a chat agy no longer had) carries on under a new id: the old row goes, the new one keeps its name.
          const previous = str(ev.previousSessionId);
          const before = previous && previous !== ev.sessionId ? list.get(previous) : null;
          const sid = str(ev.sessionId);
          if (before && !before.gone) { before.gone = true; changed = true; }
          if (before && sid && before.next !== sid) { before.next = sid; changed = true; }
          if (sid && !list.has(sid)) {
            const at = this.now();
            const from = this.#listedHas(sid) ? this.listed.get(sid) : null;
            const imported = this.imported(sid);
            const title = str(before?.title) ?? str(from?.title) ?? str(imported?.title) ?? (clip(entry?.title, 80) || null);
            const by = str(before?.named) ?? (str(from?.title) || str(imported?.title) ? 'antigravity' : null);
            list.set(sid, {
              cwd: str(before?.cwd) ?? str(entry?.cwd) ?? str(session?.cwd) ?? str(ev.cwd),
              title, ...(by && { named: by }), preview: str(before?.preview),
              createdAt: Number.isFinite(before?.createdAt) ? before.createdAt : Number.isFinite(from?.updatedAt) ? from.updatedAt : at,
              lastPromptAt: Number.isFinite(before?.lastPromptAt) ? before.lastPromptAt : Number.isFinite(from?.updatedAt) ? from.updatedAt : null,
              model: model ?? str(before?.model),
              ...(str(before?.account) ? { account: before.account } : str(session?.accountId) && { account: session.accountId }),
              ...(before?.loose === true && { loose: true }),
              ...(before?.retitle === true && { retitle: true }),
              // An edit: the messages before the edited one are read from the session it left behind, unless the new
              // session is agy's own copy of them (`forked`: session/fork), which holds them itself. A copy holds only
              // that session's own messages, so what it was read with from before it (an earlier edit's) still is.
              ...(ev.supersedes === previous && (ev.forked === true
                ? str(before?.prev) && Number.isInteger(before?.keep) && before.keep > 0 && { prev: before.prev, keep: before.keep }
                : Number.isInteger(before?.cut) && before.cut > 1 && { prev: previous, keep: before.cut - 1 })),
            });
            changed = true;
          }
          const e = list.get(sid ?? id) ?? null;
          // agy named the chat itself (session_info_update). A name you gave it stays.
          if (e && ev.kind === 'meta' && typeof ev.title === 'string' && ev.title.trim() && e.named !== 'you') {
            const name = clip(ev.title, 200);
            if (e.title !== name || e.named !== 'antigravity') { e.title = name; e.named = 'antigravity'; delete e.retitle; changed = true; named = name; }
          }
          if (changed) this.#save();
          return named ? { title: named } : null;
        }
        case 'message-start': {
          const e = id ? list.get(id) : null;
          if (!e) break;
          e.lastPromptAt = entry?.lastSentAt ?? this.now();
          if (!e.title && entry?.title) e.title = clip(entry.title, 80);
          if (e.gone) delete e.gone;
          this.#save();
          break;
        }
        case 'turn-end': {
          const e = id ? list.get(id) : null;
          if (!e) break;
          const preview = previewOf(ev.text);
          if (preview) e.preview = preview;
          if (model) e.model = model;
          if (!e.title && entry?.title) e.title = clip(entry.title, 80);
          this.#save();
          break;
        }
        case 'edit': {
          const e = id ? list.get(id) : null;
          if (!e || e.preview == null) break;
          e.preview = null;
          this.#save();
          break;
        }
        case 'notice': {
          // The chat is no longer saved in agy (deleted there): its row goes, and the chat goes on as a new one.
          if (ev.code !== 'resume-missing') break;
          const e = id ? list.get(id) : null;
          if (e && !e.gone) { e.gone = true; this.#save(); }
          break;
        }
        default: break;
      }
    } catch (err) { this.log(`agy chats: ${err?.message ?? err}`); }
    return null;
  }

  /**
   * The chat's first message was edited from `was` to `now`. A chat still called after that message is called after
   * the new one from here on (an edit carries the chat on under a new id: that one too). A name you gave it stays; one
   * Canopy made is made again from the new first exchange (`retitle`, read by agy-titles.mjs). Returns whether the
   * name changed.
   */
  firstMessageEdited(id, was, now) {
    try {
      const ids = [...new Set([str(id), this.latest(id)].filter(Boolean))];
      const next = clip(now, 80);
      let changed = false;
      for (const at of ids) {
        const e = this.#entries().get(at);
        if (!e) continue;
        if (e.named === 'canopy' && !e.retitle) { e.retitle = true; changed = true; continue; }
        if (e.named || !next || typeof was !== 'string' || !was.trim() || e.title !== clip(was, 80) || e.title === next) continue;
        e.title = next;
        changed = true;
      }
      if (changed) this.#save();
      return changed;
    } catch (err) { this.log(`agy chats: ${err?.message ?? err}`); return false; }
  }

  /**
   * Sidebar rows for these folders (every folder when none are given), in the shape `sessions:list` returns.
   * Memory only. Also starts the background catch-up with agy when one is due. `named: false` while a chat still
   * goes by its first message (the window shows that as typed, and waits for a name in the title bar).
   */
  rows(dirs, { chatsDir, pinned } = {}) {
    const out = [];
    try {
      const want = Array.isArray(dirs) ? dirs.filter((d) => typeof d === 'string' && d) : null;
      const chats = str(chatsDir);
      for (const [id, e] of this.#entries()) {
        if (e.gone) continue;
        const loose = e.loose === true && !!chats;
        const at = loose ? chats : str(e.cwd);
        if (want && !pinned?.has(id) && !want.some((d) => sameDir(d, at))) continue;
        out.push({
          id, title: str(e.title) ?? 'Untitled session', updated: this.#updated(e) || this.now(), branch: null,
          cwd: at, preview: str(e.preview), engine: 'antigravity', ...(!e.named && { named: false }), ...(loose && { loose: true }),
        });
      }
      if (this.listed) out.push(...this.listed.rows(dirs, { pinned, skip: (id) => this.#own(id) }));
      this.refreshSoon();
    } catch (err) { this.log(`agy chats: ${err?.message ?? err}`); }
    return out;
  }

  /** Catch up with what agy itself knows, unless that was done lately. Never awaited by the sidebar. */
  refreshSoon() {
    if (this.refreshing || !this.service || (!this.#entries().size && !this.listed) || !this.installed() || this.signedIn === false) return;
    let folders = null;
    try { folders = this.listed?.foldersKey() ?? null; } catch { folders = null; }
    if (this.refreshedAt && this.now() - this.refreshedAt < this.t.refreshEvery && folders === this.foldersSeen) return;
    this.foldersSeen = folders;
    this.refreshedAt = this.now();
    this.refreshing = this.refresh().catch((err) => { this.log(`agy chats: refresh failed: ${err?.message ?? err}`); }).finally(() => { this.refreshing = null; });
  }

  /**
   * Catch up with agy's list: the names agy gave Canopy's own chats, and the chats agy lists that Canopy did not
   * start. agy is asked once for both. Resolves to whether anything in the rows changed.
   */
  async refresh() {
    const seen = await listAll(this.service);
    if (!seen) return false;
    let changed = false;
    const byId = new Map(seen.filter((s) => str(s?.id)).map((s) => [s.id, s]));
    for (const [id, e] of this.#entries()) {
      const s = byId.get(id);
      if (!s) continue;
      if (e.gone && !e.next) { delete e.gone; changed = true; }
      const title = clip(s.title, 200);
      if (title && !e.named && e.title !== title) { e.title = title; e.named = 'antigravity'; changed = true; }
    }
    if (changed) this.#save();
    const listed = this.listed ? await soft(() => this.listed.refresh({ sessions: seen })) : false;
    return changed || listed === true;
  }

  // ---- one chat ----

  /**
   * A chat's transcript as events. The chat's own live session is asked first (it knows about a turn in flight);
   * otherwise agy replays it on the shared helper (session/load). A failure is one notice in the list. Each turn's
   * footer names the model that ran it and each message the time it was sent, where Canopy noted them (noteTurn). A
   * chat an edit carried on starts with what it kept of the chat before it.
   */
  async history(id, { session } = {}) {
    if (!str(id)) return [];
    const r = await this.#transcript(id, { session });
    if (!r.ok) return [r.code === 'not-found' ? { kind: 'notice', level: 'warn', text: r.message, code: 'history-gone' } : { kind: 'notice', level: 'warn', text: `Could not load history: ${r.message}`, code: 'history-unavailable' }];
    const own = this.stamp(id, r.events);
    const kept = await this.#kept(id, 0);
    return kept.length ? [...kept, ...own] : own;
  }

  /**
   * The messages a chat that is read with `stitch` ({ prev, keep }, from stitchAt) starts with, as Canopy shows them:
   * for a fork that has no session of its own yet. [] when there are none or they could not be read.
   */
  async keptFor(stitch) {
    if (!isPlain(stitch) || !str(stitch.prev) || !Number.isInteger(stitch.keep) || stitch.keep < 1) return [];
    try { return await this.#kept(null, 0, stitch); } catch { return []; }
  }

  // What chat `id` kept of the session an edit left behind: what that session kept itself, then its own messages
  // before the edited one. A session left behind never changes, so it is read once. [] when there is none or on failure.
  async #kept(id, depth, given = null) {
    const e = given ?? this.#entries().get(id);
    const prev = str(e?.prev);
    if (!prev || !Number.isInteger(e.keep) || e.keep < 1 || depth > 20) return [];
    let part = this.parts.get(prev);
    if (!part) {
      const r = await this.#transcript(prev, { quiet: true });
      if (!r.ok) return [];
      part = { head: await this.#kept(prev, depth + 1), own: this.stamp(prev, r.events) };
      this.parts.set(prev, part);
      if (this.parts.size > PARTS_KEPT) this.parts.delete(this.parts.keys().next().value);
    }
    let n = 0;
    const out = [...part.head];
    for (const ev of part.own) {
      if (ev?.kind === 'user-text' && ++n > e.keep) break;
      out.push(ev);
    }
    return out;
  }

  /**
   * How many of your messages the session `id` itself holds (not what an edit kept from before it), or null when it
   * could not be read. `session`: its live session, if open; `cwd`: the folder to read it in, for a session Canopy
   * has no record of yet (agy's copy of a chat, checked before it is used: chat-forks.mjs).
   */
  async ownCount(id, { session, cwd } = {}) {
    const r = await this.#transcript(id, { session, cwd, quiet: true });
    return r.ok ? r.events.filter((ev) => ev?.kind === 'user-text').length : null;
  }

  /** agy hands a chat over whole: there is never an earlier page. */
  async earlier() { return { events: [] }; }

  async #transcript(id, { session, cwd: given, quiet = false } = {}) {
    try {
      if (session && typeof session.history === 'function') {
        const live = await Promise.resolve(session.history()).catch(() => null);
        if (live?.ok && Array.isArray(live.events)) return { ok: true, events: live.events };
      }
      if (!this.service || typeof this.service.loadSession !== 'function') return { ok: false, code: 'unavailable', message: 'Antigravity is not available.' };
      const cwd = this.folderOf(id) ?? str(this.get(id)?.cwd) ?? str(this.listed?.get?.(id)?.cwd) ?? str(given) ?? undefined;
      const r = await this.service.loadSession(id, { cwd });
      if (r?.ok) return { ok: true, events: this.historyOf(Array.isArray(r.updates) ? r.updates : [], id) };
      if (r?.code === 'not-found') {
        const e = this.#entries().get(id);
        if (e && !e.gone && !quiet) { e.gone = true; this.#save(); }
        return { ok: false, code: 'not-found', message: GONE_TEXT };
      }
      if (SIGNED_OUT.has(r?.code)) this.signedIn = false;
      return { ok: false, code: r?.code ?? 'internal', message: r?.message ?? 'Antigravity did not answer.' };
    } catch (err) { return { ok: false, code: 'internal', message: String(err?.message ?? err) }; }
  }

  /**
   * An edit of the message `messageId` is about to start chat `id` over under a new session (AgySession.edit): where
   * that message is in the chat is noted, so the new session is read with the messages before it. Call before the edit.
   */
  async willEdit(id, messageId, session) {
    try {
      const e = this.#entries().get(id);
      if (!e || !str(messageId) || typeof session?.history !== 'function') return false;
      const h = await session.history();
      const place = h?.ok ? userPlaces(h.events).get(messageId) : null;
      if (!place) return false;
      e.cut = place;
      this.#save({ quiet: true });
      return true;
    } catch { return false; }
  }

  /**
   * Name a chat. ACP has no call to name a session, so the name is Canopy's own: the list is updated, and agy keeps
   * its own name for the chat in the terminal. `by`: who named it ('you', or 'canopy' for agy-titles.mjs).
   * @returns {Promise<{ ok: boolean, via?: 'local', code?: string, message?: string }>}
   */
  async rename(id, title, _session, { by = 'you' } = {}) {
    try {
      const name = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      if (!str(id) || !name) return { ok: false, code: 'invalid-input', message: 'A name is required.' };
      const e = this.#entries().get(id);
      if (e) { if (e.title !== name || e.named !== by) { e.title = name; e.named = by; delete e.retitle; this.#save(); } }
      else if (!(this.listed?.setTitle?.(id, name))) return { ok: false, code: 'not-found', message: 'That chat is not one of Canopy’s.' };
      return { ok: true, via: 'local' };
    } catch (err) { return { ok: false, code: 'internal', message: String(err?.message ?? err) }; }
  }

  // ---- what Canopy notes about each turn ----

  /**
   * A live turn of chat `id` ended (`ev`, its `turn-end`): the model that ran it and when it began are noted against
   * the place of its messages in the chat, which a reopened chat's messages keep (agy replays them without ids or
   * times). Read once the turn is over. Resolves to whether anything was noted.
   */
  async noteTurn(id, ev, session) {
    try {
      const ids = (Array.isArray(ev?.userUuids) && ev.userUuids.length ? ev.userUuids : [ev?.userUuid]).filter(str);
      if (!str(id) || !ids.length || typeof session?.history !== 'function') return false;
      const model = str(ev?.model) ?? str(session?.model);
      const end = Number.isFinite(ev?.at) ? ev.at : this.now();
      const at = Number.isFinite(ev?.durationMs) && ev.durationMs >= 0 ? end - ev.durationMs : end;
      await new Promise((r) => setImmediate(r)); // after the turn is closed: never inside the event being handled
      const h = await session.history();
      if (!h?.ok) return false;
      const places = userPlaces(h.events);
      let noted = false;
      for (const uuid of ids) {
        const place = places.get(uuid);
        if (place && this.turns.note(id, place, { model, at })) noted = true;
      }
      return noted;
    } catch { return false; }
  }

  /** A chat's events with what Canopy noted put back: each message's time, each turn's model (see noteTurn). */
  stamp(id, events) {
    try {
      if (!Array.isArray(events) || !this.turns.has(id)) return events;
      let n = 0;
      return events.map((ev) => {
        if (!isPlain(ev)) return ev;
        if (ev.kind === 'user-text') {
          n += 1;
          const t = this.turns.of(id, n);
          return t?.at != null && !Number.isFinite(ev.at) ? { ...ev, at: t.at } : ev;
        }
        if (ev.kind !== 'turn-end' || ev.model || !n) return ev;
        const model = this.turns.of(id, n)?.model;
        return model ? { ...ev, model } : ev;
      });
    } catch { return events; }
  }

  // ---- the model picker ----

  /** Is agy signed in for a new chat? True, false, or null when it has not said. (For engineFor.) */
  get canStart() { return this.signedIn; }

  async #readModels() {
    this.modelsTriedAt = this.now();
    const epoch = this.modelsEpoch;
    const r = await soft(() => this.service.models());
    if (epoch !== this.modelsEpoch) return false;
    const signedOut = SIGNED_OUT.has(r?.code);
    if (r?.ok) this.signedIn = true;
    else if (signedOut) this.signedIn = false;
    if (!r?.ok && !signedOut) return false; // agy did not answer: keep what we had
    const rows = signedOut ? [] : (Array.isArray(r.models) ? r.models : []).map(agyPickerRow).filter(Boolean);
    const changed = JSON.stringify(rows) !== JSON.stringify(this.modelRows);
    this.modelRows = rows;
    this.modelsAt = this.now();
    return changed;
  }

  /** agy was signed in or out: the next `models()` asks again. */
  forgetModels() {
    this.modelsEpoch += 1;
    this.modelsAt = 0;
    this.modelsTriedAt = 0;
    this.modelsAsk = null;
    this.signedIn = null;
  }

  /**
   * The Google rows of the model picker: { google: AgyModel[], antigravity: { installed, signedIn } }. Empty when agy
   * is missing, signed out or not answering; never an error. The first call asks agy and waits a few seconds at most.
   * Later calls answer from memory at once and, when the rows are over five minutes old, ask again in the
   * background: `onModels` hears about a list that changed after it was handed out.
   */
  async models() {
    const answer = () => ({
      google: this.modelRows.map((m) => ({ ...m, supportedEffortLevels: [...m.supportedEffortLevels] })),
      antigravity: { installed: this.installed(), signedIn: this.signedIn },
    });
    try {
      if (!this.service || !this.installed()) { this.modelRows = []; this.modelsAt = 0; this.signedIn = null; return answer(); }
      const now = this.now();
      const fresh = this.modelsAt && now - this.modelsAt < this.t.modelsFresh;
      const mayAsk = !this.modelsTriedAt || now - this.modelsTriedAt >= (this.modelsAt ? this.t.modelsFresh : this.t.modelsRetry);
      if (!fresh && !this.modelsAsk && mayAsk) {
        const first = !this.modelsAt;
        let late = false;
        const ask = this.#readModels()
          .then((changed) => { if (changed && (!first || late)) { try { this.onModels(answer().google); } catch { /* an observer never breaks this */ } } })
          .catch((err) => { this.log(`agy models: ${err?.message ?? err}`); })
          .finally(() => { if (this.modelsAsk === ask) this.modelsAsk = null; });
        this.modelsAsk = ask;
        if (first) { await Promise.race([ask, sleep(this.t.modelsWait)]); late = true; }
      } else if (!this.modelsAt && this.modelsAsk) await Promise.race([this.modelsAsk, sleep(this.t.modelsWait)]);
    } catch (err) { this.log(`agy models: ${err?.message ?? err}`); }
    return answer();
  }
}

