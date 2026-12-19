// Moving a chat to the other maker, host side.
//
// A move is, under the hood, a session of the other maker in the same folder that starts with what the chat was
// about. On screen it is one chat: the sessions it ran on make one thread, listed once in the sidebar (by the session
// it runs on now, the head) and shown as one transcript, with "Canopy switched from <model> → <model>" where the
// maker changed. A thread has at most one session of each maker: the first move opens a new one, and every move
// after that goes back to the session that maker already has, which is told what happened while it was away.
//
//   prepare(move, about)     a first move was asked for: read the chat, write the files, keep a pending record
//   back(move, about)        a move back to the session the other maker already has: what it is told, and the link
//   thread(id)               the thread a chat is in: its sessions in order, the switches, and the head (null: none)
//   target(id, engine, …)    the session a move of chat `id` to that maker goes back to, by the saved links (null: none)
//   hidden()                 every chat in a thread except its head: never listed on their own
//   sessionOpts(o)           what the new chat's session is created with (and a reopened moved chat's)
//   bind(key, sid)           the new chat is open: the pending record is that chat's
//   forget(sid)              that chat was let go before its first message: its pending record goes with it
//   onEvent(ev, entry)       the new chat got its id: the record is saved, the chat takes the old one's name, and
//                            the host hears of it (`onMoved`), so the old chat's model can be told should you go back
//   notes(which, events)     a chat's history as its whole thread: each session's part, a switch line between them
//   sessionTitle(row)        a Claude chat's title for the sidebar, never the digest its first message carried
//
// Contract:
//  - Nothing here throws. `prepare` resolves to { ok: true, key } or { ok: false, message }; everything else gives
//    back what it was given when something is wrong.
//  - The files live under `dir` (the app's own data folder), one folder a move: `digest.md` and `transcript.md`,
//    folder 0700, files 0600. The newest 200 folders are kept. Nothing under ~/.claude or ~/.codex is written.
//  - Saved links: state.json key `handoffs`, { [new chat's id]: { from, to, cwd, at, key, tokens, counts } }, the
//    newest 500. A move costs nothing until the new chat's first message: until then its record is only in memory.
//    A move back is saved at once, under `back-<time>-<id>`, with `to.id` (the session gone back to) and `back: true`.
//  - What a session gone back to is told (back()) is kept until it has been taken in: in `back.md` in a folder of
//    its own, named by the link's `tell`. It goes with the session's next message whenever that session is made
//    (sessionOpts, after a restart too), and is let go of when that session's next turn starts (`message-start`):
//    told once. A part of the thread whose telling was never taken in told nothing: the next move back tells it again.
//  - Parts of a thread are told apart by time: a session's events from when the thread switched to it until it
//    switched away. An event with no time goes with the one before it.
//  - What a move carries is read whole: a long chat read from its newest turns (led by `earlier`) is paged back
//    through `earlierOf` to its first turn (to where the part wanted begins, for a move back). A part that cannot be
//    read just now (a page refused or timed out, a session's history unavailable) stops the move, with words that say
//    to try again: nothing is carried with a hole in it, and no link is changed. Only a session read whole and found
//    to hold nothing new is taken as having nothing new; one that is gone from disk is not taken as empty.
import { mkdir, readFile, readdir, rm, writeFile, chmod } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { engineFrom } from './core/engines.mjs';
import { buildDigest, exportTranscript, stripHandoff, tokensOf } from './core/handoff.mjs';

const THREAD_CURSOR = 'canopy-thread:';
/** A long chat's "Show earlier" cursor, with where the part already shown begins (`hi`), so the next page fits. */
export const threadCursor = (hi, cursor) => `${THREAD_CURSOR}${hi}:${cursor}`;
/** { hi, cursor } from a cursor threadCursor made; null for any other. */
export function readThreadCursor(c) {
  if (typeof c !== 'string' || !c.startsWith(THREAD_CURSOR)) return null;
  const rest = c.slice(THREAD_CURSOR.length);
  const i = rest.indexOf(':');
  const hi = Number(rest.slice(0, i));
  return i > 0 && Number.isFinite(hi) ? { hi, cursor: rest.slice(i + 1) } : null;
}
import { redact as plainRedact } from './core/redact.mjs';

export const HANDOFF_FOLDERS_MAX = 200;
export const HANDOFF_LINKS_MAX = 500;
export const MOVE_BUSY = 'Wait for this chat to finish, then move it.';
export const MOVE_EMPTY = 'There is nothing in this chat to move yet.';
export const MOVE_FAILED = 'This chat could not be moved.';
export const MOVE_RETRY = 'Canopy couldn’t read all of this chat just now, so it wasn’t moved. Try again in a moment.';
/** How a session's history says it could not be read just now, and that the session is gone (codex-chats.mjs and
 *  agy-chats.mjs put these on the one notice a failed read is). */
export const HISTORY_UNAVAILABLE = 'history-unavailable';
export const HISTORY_GONE = 'history-gone';
// Pages of a long chat read for one move at most (100 turns a page): past that, the move is not made on part of it.
const EARLIER_PAGES_MAX = 500;
// The five modes both makers have: any other (Claude Code's "don't ask") is carried as Ask.
const SHARED_MODES = new Set(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']);

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const str = (v) => (typeof v === 'string' ? v : '');
const name = (v, n = 120) => str(v).replace(/\s+/g, ' ').trim().slice(0, n);
const engineName = engineFrom; // an engine id; anything else is Claude's
const said = (e, code) => isPlain(e) && e.kind === 'notice' && e.code === code;

/** What a chat with no name and no first message is listed as. `sessionTitle` answers it for "no title", so whoever
 *  needs to tell "untitled" from a real title compares against this, never against the words. */
export const UNTITLED = 'Untitled chat';

/** A Claude chat's title as the sidebar shows it: its name, else its summary or first message without a digest it carried. */
export function sessionTitle(s) {
  return str(s?.customTitle) || stripHandoff(s?.summary) || stripHandoff(s?.firstPrompt) || UNTITLED;
}

export class Handoffs {
  /**
   * @param {{
   *   load: () => object | null | undefined,        the saved links (state.json's `handoffs`)
   *   save: (links: object) => unknown,
   *   dir: string | (() => string),                 where the folders go
   *   historyOf: (sessionId: string, cwd: string) => Promise<object[]>,     a session's own Canopy events (no thread)
   *   earlierOf?: (sessionId: string, cursor: string, cwd: string) => Promise<{ events: object[] } | { error: string }>,
   *                                                 the turns just older than a page `historyOf` gave (its `earlier`
   *                                                 marker's cursor): for reading a long chat whole
   *   chatOf?: (sessionId: string, cwd: string) => Promise<{ engine?: string, title?: string } | null> | object | null,
   *   gitState?: (cwd: string) => Promise<{ branch?: string | null, status?: string | null } | null>,
   *   rename?: (chat: { id: string, engine: string, cwd: string, sid: string }, title: string) => unknown,
   *   onChange?: () => void,                        a link was saved: the chat lists may be read again
   *   onMoved?: (record: object, id: string) => void,   a move took effect: the new chat `id` got its first message
   *   redact?: (s: string) => string, log?: (msg: string) => void, now?: () => number,
   * }} opts
   */
  constructor({ load, save, dir, historyOf, earlierOf, chatOf, gitState, rename, onChange, onMoved, redact, log, now } = {}) {
    this.load = typeof load === 'function' ? load : () => null;
    this.save = typeof save === 'function' ? save : () => {};
    this.dirOf = typeof dir === 'function' ? dir : () => dir;
    this.historyOf = typeof historyOf === 'function' ? historyOf : async () => [];
    this.earlierOf = typeof earlierOf === 'function' ? earlierOf : async () => ({ error: 'no pages' });
    this.chatOf = typeof chatOf === 'function' ? chatOf : async () => null;
    this.gitState = typeof gitState === 'function' ? gitState : async () => null;
    this.rename = typeof rename === 'function' ? rename : () => {};
    this.onChange = typeof onChange === 'function' ? onChange : () => {};
    this.onMoved = typeof onMoved === 'function' ? onMoved : () => {};
    this.redact = typeof redact === 'function' ? redact : plainRedact;
    this.log = typeof log === 'function' ? log : () => {};
    this.now = typeof now === 'function' ? now : Date.now;
    this.pending = new Map(); // key -> { record, text, sid }
    this.bySid = new Map();   // the new chat's sid -> key
    this.texts = new Map();   // key -> the digest, once read back from its file
  }

  #links() { const l = this.load(); return isPlain(l) ? l : {}; }
  #folder(key) { return path.join(String(this.dirOf() ?? ''), key); }
  #file(key) { return path.join(this.#folder(key), 'transcript.md'); }

  /**
   * A move was asked for. `move`: { from, fromModel, toModel } from the window (the old chat's id and the two model
   * names as they are on screen). `about`: { cwd, busy, mode, toEngine } from the host.
   * @returns {Promise<{ ok: true, key: string } | { ok: false, message: string }>}
   */
  async prepare(move, about) {
    try {
      const from = str(move?.from);
      const cwd = str(about?.cwd);
      if (!from || !cwd || !this.dirOf()) return { ok: false, message: MOVE_FAILED };
      if (about?.busy) return { ok: false, message: MOVE_BUSY };
      // All of it, every part of its thread included: a long chat is read back to its first turn.
      const t = this.thread(from);
      const read = t ? await this.#compose(t, '', [], {}, (id, at) => this.#whole(id, at)) : await this.#whole(from, cwd);
      if (read.failed) return { ok: false, message: MOVE_RETRY };
      if (read.gone) return { ok: false, message: MOVE_FAILED };
      const events = read.events;
      if (!Array.isArray(events) || !events.some((e) => e?.kind === 'user-text' || e?.kind === 'assistant-text')) {
        // Nothing was said in it, or it could not be read (that is one warning in the list): either way there is nothing to carry.
        return { ok: false, message: Array.isArray(events) && !events.some((e) => e?.kind === 'notice' && e.level === 'warn') ? MOVE_EMPTY : MOVE_FAILED };
      }
      const [chat, git] = await Promise.all([
        Promise.resolve(this.chatOf(from, cwd)).catch(() => null),
        Promise.resolve(this.gitState(cwd)).catch(() => null),
      ]);
      const at = this.now();
      let key = `${at.toString(36)}-${from.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'chat'}`;
      for (let n = 2; this.pending.has(key) || existsSync(this.#folder(key)); n++) key = `${key.split('.')[0]}.${n}`;
      const fromModel = name(move?.fromModel, 80);
      const title = name(chat?.title, 200);
      const mode = SHARED_MODES.has(about?.mode) ? about.mode : 'default';
      const about2 = { fromModel, cwd, file: this.#file(key), mode, branch: git?.branch ?? null, status: git?.branch ? git.status ?? '' : null };
      const digest = buildDigest(events, about2, { redact: this.redact });
      const transcript = exportTranscript(events, { title: title || 'Chat', fromModel, cwd, id: from }, { redact: this.redact });
      const folder = this.#folder(key);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700).catch(() => {});
      await writeFile(path.join(folder, 'digest.md'), `${digest.text}\n`, { mode: 0o600 });
      await writeFile(this.#file(key), transcript, { mode: 0o600 });
      const record = {
        from: { id: from, engine: engineName(chat?.engine), title, model: fromModel },
        to: { engine: engineName(about?.toEngine), model: name(move?.toModel, 80) },
        cwd, at, key, tokens: digest.tokens, counts: digest.counts,
      };
      this.pending.set(key, { record, text: digest.text, sid: null });
      this.texts.set(key, digest.text);
      this.#prune().catch(() => {});
      return { ok: true, key };
    } catch (err) {
      this.log(`handoff: ${err?.message ?? err}`);
      return { ok: false, message: MOVE_FAILED };
    }
  }

  // The newest folders are kept (their names start with the time), and so is any a chat is still waiting to use.
  async #prune() {
    const root = String(this.dirOf() ?? '');
    const names = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    const telling = new Set(Object.values(this.#links()).map((r) => (isPlain(r) ? str(r.tell) : '')).filter(Boolean));
    const extra = names.slice(0, Math.max(0, names.length - HANDOFF_FOLDERS_MAX)).filter((n) => !this.pending.has(n) && !telling.has(n));
    for (const n of extra) { this.texts.delete(n); await rm(path.join(root, n), { recursive: true, force: true }).catch(() => {}); }
  }

  /**
   * What a chat's session is created with, on top of the rest: the digest, the folder of the two files (so opening
   * the transcript never asks) and the old chat's name for a chat being moved into (`o.handoffKey`); what happened
   * while it was away for a session gone back to (`o.handBack`, the text back() gave); the folder alone for a
   * moved chat being reopened (`o.resume`); nothing for any other chat.
   */
  sessionOpts(o) {
    try {
      const p = o?.handoffKey ? this.pending.get(o.handoffKey) : null;
      if (p) return { handoff: { text: p.text }, additionalDirectories: [this.#folder(o.handoffKey)], ...(p.record.from.title && { title: p.record.from.title }) };
      // A session gone back to (back()): what happened while it was away goes with its next message, also when it is
      // made again before that message (a restart): it was kept until taken in.
      const told = typeof o?.handBack === 'string' && o.handBack ? o.handBack : this.#untold(o?.resume)?.text;
      const back = told ? { handoff: { text: told, back: true } } : {};
      const link = o?.resume ? this.#links()[o.resume] : null;
      if (link?.key && existsSync(this.#folder(link.key))) return { ...back, additionalDirectories: [this.#folder(link.key)] };
      return back;
    } catch (err) { this.log(`handoff: ${err?.message ?? err}`); }
    return {};
  }

  /** The chat a move opened is `sid`. */
  bind(key, sid) {
    const p = this.pending.get(key);
    if (!p || typeof sid !== 'string' || !sid) return false;
    const before = this.bySid.get(sid);
    if (before && before !== key) this.pending.delete(before);
    p.sid = sid;
    this.bySid.set(sid, key);
    return true;
  }

  /** A chat was closed. If it was moved into and never got a message, its pending record goes with it. */
  forget(sid) {
    const key = this.bySid.get(sid);
    if (!key) return false;
    this.bySid.delete(sid);
    return this.pending.delete(key);
  }

  /**
   * Every chat event passes through. On the new chat's `init` with an id its pending record becomes a saved link, and
   * the chat takes the old chat's name. A chat whose conversation started over under a new id (its first message was
   * edited, any message of an Antigravity chat was, or it was gone from disk) keeps its link under the new id.
   */
  onEvent(ev, entry) {
    try {
      if (!isPlain(ev)) return;
      const id = str(ev.sessionId);
      if (ev.kind === 'meta' && id && str(ev.previousSessionId) && (ev.supersedes === ev.previousSessionId || engineName(entry?.engine) !== 'claude')) {
        // Wherever the old id is named (the key of the chat moved into, either end of a link), the new one is.
        const prev = ev.previousSessionId;
        const links = this.#links();
        let changed = false;
        const next = {};
        for (const [k, r] of Object.entries(links)) {
          let key = k, rec = r;
          if (k === prev && !links[id]) { key = id; changed = true; }
          if (isPlain(rec) && rec.from?.id === prev) { rec = { ...rec, from: { ...rec.from, id } }; changed = true; }
          if (isPlain(rec) && rec.to?.id === prev) { rec = { ...rec, to: { ...rec.to, id } }; changed = true; }
          next[key] = rec;
        }
        if (changed) { this.save(next); this.onChange(); }
        return;
      }
      if (ev.kind === 'message-start') { this.#told(id || str(entry?.sessionId)); return; }
      if (ev.kind !== 'init' || !id) return;
      const key = this.bySid.get(ev.sid);
      const p = key ? this.pending.get(key) : null;
      if (!p) return;
      this.pending.delete(key);
      this.bySid.delete(ev.sid);
      const links = Object.entries({ ...this.#links(), [id]: p.record }).sort((a, b) => (a[1]?.at ?? 0) - (b[1]?.at ?? 0)).slice(-HANDOFF_LINKS_MAX);
      this.save(Object.fromEntries(links));
      const title = p.record.from.title;
      if (title) Promise.resolve().then(() => this.rename({ id, engine: p.record.to.engine, cwd: p.record.cwd, sid: ev.sid }, title)).catch((err) => this.log(`handoff: naming the chat failed: ${err?.message ?? err}`));
      this.onChange();
      this.onMoved(p.record, id);
    } catch (err) { this.log(`handoff: ${err?.message ?? err}`); }
  }

  // ---- the thread ----

  // Every link as an edge from one session to the next, oldest first.
  #edges(links = this.#links()) {
    return Object.entries(links)
      .filter(([, r]) => isPlain(r) && str(r.from?.id))
      .map(([key, r]) => ({ key, from: r.from.id, to: str(r.to?.id) || key, at: Number(r.at) || 0, r }))
      .filter((e) => e.to !== e.from)
      .sort((a, b) => a.at - b.at);
  }

  /**
   * The thread the chat `id` is in, or null when it was never moved. `segs`: its sessions in the order they ran,
   * each with when it began (`from`) and ended (`until`), so a session gone back to is there twice. `edges[i]` is
   * the switch between `segs[i]` and `segs[i + 1]`. `head`: the session it runs on now.
   */
  thread(id, edges = this.#edges()) {
    if (!str(id)) return null;
    const ids = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const e of edges) if (ids.has(e.from) !== ids.has(e.to)) { ids.add(e.from); ids.add(e.to); grew = true; }
    }
    const mine = edges.filter((e) => ids.has(e.from));
    if (!mine.length) return null;
    const segs = [{ id: mine[0].from, engine: engineName(mine[0].r.from?.engine), from: -Infinity, until: mine[0].at, cwd: str(mine[0].r.cwd) }];
    mine.forEach((e, i) => segs.push({ id: e.to, engine: engineName(e.r.to?.engine), from: e.at, until: mine[i + 1]?.at ?? Infinity, cwd: str(e.r.cwd) }));
    return { ids, edges: mine, segs, head: segs.at(-1).id };
  }

  /**
   * Where a move of the chat `id` to the maker `engine` goes back to: the session that maker already has in the chat's
   * thread (the newest, when there are more), or the chat itself when it is on that maker (a chat moved away that has
   * had no message yet is still its old chat). Null: that maker has none here, so a move starts a new session.
   * Read from the saved links, never from what the window happens to show (a long chat shows its newest turns only).
   * `engineOf(id)` says which maker a session really runs on: a session is gone back to on its own maker only.
   */
  target(id, engine, engineOf) {
    try {
      if (!str(id) || !str(engine) || typeof engineOf !== 'function') return null;
      const t = this.thread(id);
      const ids = t ? [...new Set([...t.segs].reverse().map((s) => s.id))] : [id];
      return ids.find((sid) => { try { return engineOf(sid) === engine; } catch { return false; } }) ?? null;
    } catch (err) { this.log(`handoff: ${err?.message ?? err}`); return null; }
  }

  /** The current session for each older session in a thread. */
  headsByPreviousId() {
    const out = new Map();
    try {
      const edges = this.#edges();
      const seen = new Set();
      for (const e of edges) {
        if (seen.has(e.from)) continue;
        const t = this.thread(e.from, edges);
        for (const id of t?.ids ?? []) { seen.add(id); if (id !== t.head) out.set(id, t.head); }
      }
    } catch (err) { this.log(`handoff: ${err?.message ?? err}`); }
    return out;
  }

  /** Every chat that is in a thread but is not its head: the sidebar and search list the thread once, by its head. */
  hidden() { return new Set(this.headsByPreviousId().keys()); }

  // The thread's sessions' events between `lo` and `hi`, in the order they ran, with a switch line between parts:
  // { events, failed } (`failed`: a part could not be read). `own`: the events of the session `sessionId`, already
  // read. The rest are read here, once each: as the window shows them, or by `reader(id, cwd)` (for a move, whole).
  async #compose(t, sessionId, own, { lo = -Infinity, hi = Infinity } = {}, reader = null) {
    const read = new Map(sessionId ? [[sessionId, own]] : []);
    const times = new Map();
    for (const s of t.segs) times.set(s.id, (times.get(s.id) ?? 0) + 1);
    const out = [];
    let failed = false;
    for (const [i, s] of t.segs.entries()) {
      const e = i > 0 ? t.edges[i - 1] : null;
      if (e && e.at >= lo && e.at < hi) out.push(switchLine(e));
      const a = Math.max(s.from, lo), b = Math.min(s.until, hi);
      if (a >= b) continue;
      if (!read.has(s.id)) {
        if (reader) { const r = await reader(s.id, s.cwd); failed ||= r.failed; read.set(s.id, r.events); }
        else read.set(s.id, await Promise.resolve(this.historyOf(s.id, s.cwd)).catch(() => []));
      }
      const evs = Array.isArray(read.get(s.id)) ? read.get(s.id) : [];
      // A session that ran once, read whole, is all its part: nothing is told apart by time.
      const whole = times.get(s.id) === 1 && lo === -Infinity && hi === Infinity;
      let at = -Infinity;
      for (const ev of evs) {
        if (!isPlain(ev) || ev.kind === 'earlier' || ev.kind === 'handoff') continue;
        if (typeof ev.at === 'number' && Number.isFinite(ev.at)) at = ev.at;
        if (whole || (at >= a && at < b)) out.push(ev);
      }
    }
    return { events: out, failed };
  }

  /**
   * One session's own events, read whole (from `since` on, when given): a long chat's older pages are read through
   * `earlierOf` until its first turn, or until the turns read reach back before `since`. { events, failed, gone }:
   * `failed` when any of it could not be read (the read stops there), `gone` when the session is not on disk.
   */
  async #whole(id, cwd, since = -Infinity) {
    let evs = await Promise.resolve(this.historyOf(id, cwd)).catch(() => null);
    if (!Array.isArray(evs) || evs.some((e) => said(e, HISTORY_UNAVAILABLE))) return { events: [], failed: true, gone: false };
    if (evs.some((e) => said(e, HISTORY_GONE))) return { events: [], failed: false, gone: true };
    for (let pages = 0; ; pages++) {
      const marker = isPlain(evs[0]) && evs[0].kind === 'earlier' ? evs[0] : null;
      const first = evs.find((e) => isPlain(e) && e.kind !== 'earlier' && Number.isFinite(e.at))?.at;
      if (!marker || (Number.isFinite(since) && Number.isFinite(first) && first < since)) return { events: marker ? evs.slice(1) : evs, failed: false, gone: false };
      if (pages >= EARLIER_PAGES_MAX || typeof marker.cursor !== 'string' || !marker.cursor) return { events: [], failed: true, gone: false };
      const r = await Promise.resolve(this.earlierOf(id, marker.cursor, cwd)).catch(() => null);
      const page = Array.isArray(r?.events) ? r.events : null;
      // A page that says nothing, or leads back to where it started, is not the turns it stands for.
      if (!page || !page.some((e) => isPlain(e) && e.kind !== 'earlier') || (page[0]?.kind === 'earlier' && page[0].cursor === marker.cursor)) return { events: [], failed: true, gone: false };
      evs = [...page, ...evs.slice(1)];
    }
  }

  /**
   * A move back to the session the other maker already has in this thread. `move`: { from, to, fromModel, toModel }
   * (the session on screen, the one to go back to, the two names on screen). `about`: { cwd, busy, mode }.
   * Resolves to { ok: true, text } with what that session is told when its next message goes (null: nothing
   * happened while it was away), or { ok: false, message }. The link is saved at once. Going straight back from
   * a session nothing was said in takes the switch back instead.
   * @returns {Promise<{ ok: true, text: string | null } | { ok: false, message: string }>}
   */
  async back(move, about) {
    try {
      const from = str(move?.from), to = str(move?.to), cwd = str(about?.cwd);
      if (!from || !to || !cwd) return { ok: false, message: MOVE_FAILED };
      if (from === to) return { ok: true, text: null };
      if (about?.busy) return { ok: false, message: MOVE_BUSY };
      const t = this.thread(from);
      if (!t || !t.ids.has(to)) return { ok: false, message: MOVE_FAILED };
      const links = this.#links();
      const last = t.edges.at(-1);
      if (last && last.from === to && last.to === from) {
        // Only a session read whole since the switch, and found to hold nothing new, is unwound. One that could not be
        // read is not empty: the move waits (and the link stays) until it can be; one that is gone is switched from.
        const own = await this.#whole(from, cwd, last.at);
        if (own.failed) return { ok: false, message: MOVE_RETRY };
        if (!own.gone && !own.events.some((e) => e?.kind === 'user-text' && Number(e.at) >= last.at)) {
          const next = { ...links };
          delete next[last.key];
          if (str(last.r?.tell)) this.#drop(last.r.tell);
          this.save(next);
          this.onChange();
          return { ok: true, text: null };
        }
      }
      // What happened since the session gone back to last ran: since it last took something in, when it was gone
      // back to before and what it was told then never was (nothing sent to it got through).
      const parts = t.segs.map((s, i) => ({ s, i })).filter((p) => p.s.id === to);
      let k = parts.length - 1;
      while (k > 0 && str(t.edges[parts[k].i - 1]?.r?.tell)) k--;
      const since = parts[k]?.s.until ?? Infinity;
      const read = await this.#compose(t, '', [], { lo: since }, (id, at) => this.#whole(id, at, since));
      if (read.failed) return { ok: false, message: MOVE_RETRY };
      const events = read.events;
      let text = null;
      if (events.some((e) => e?.kind === 'user-text' || e?.kind === 'assistant-text')) {
        const git = await Promise.resolve(this.gitState(cwd)).catch(() => null);
        const mode = SHARED_MODES.has(about?.mode) ? about.mode : 'default';
        text = buildDigest(events, { fromModel: name(move?.fromModel, 80), cwd, mode, branch: git?.branch ?? null, status: git?.branch ? git.status ?? '' : null, back: true }, { redact: this.redact }).text;
      }
      const at = Math.max(this.now(), (last?.at ?? 0) + 1);
      const fromSeg = t.segs.at(-1);
      const toSeg = t.segs.find((s) => s.id === to);
      const tag = to.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
      // What it is told is kept until it is taken in (named by the time, so the newest folders are the ones kept).
      const tell = text ? await this.#keep(`${at.toString(36)}-back-${tag}`, text) : null;
      const record = {
        from: { id: from, engine: fromSeg?.engine ?? 'claude', title: '', model: name(move?.fromModel, 80) },
        to: { id: to, engine: toSeg?.engine ?? 'claude', model: name(move?.toModel, 80) },
        cwd, at, back: true, ...(tell && { tell }),
      };
      // What it was told before and never took in is in this telling: that one goes.
      const kept = { ...links };
      for (const [k2, r] of Object.entries(links)) {
        if (isPlain(r) && str(r.tell) && r.to?.id === to) { kept[k2] = { ...r }; delete kept[k2].tell; this.#drop(r.tell); }
      }
      const all = Object.entries({ ...kept, [`back-${at.toString(36)}-${tag}`]: record })
        .sort((a, b) => (a[1]?.at ?? 0) - (b[1]?.at ?? 0)).slice(-HANDOFF_LINKS_MAX);
      this.save(Object.fromEntries(all));
      this.onChange();
      return { ok: true, text };
    } catch (err) {
      this.log(`handoff: ${err?.message ?? err}`);
      return { ok: false, message: MOVE_FAILED };
    }
  }

  // Keep what a session gone back to is told, in a folder of its own: its name, or null when it could not be written
  // (it still goes with the next message while Canopy runs, as it is handed to the session).
  async #keep(key, text) {
    if (!str(String(this.dirOf() ?? ''))) return null; // no data folder: nowhere of Canopy's own to keep it
    try {
      const folder = this.#folder(key);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700).catch(() => {});
      await writeFile(path.join(folder, 'back.md'), text, { mode: 0o600 });
      return key;
    } catch (err) { this.log(`handoff: keeping what the chat is told failed: ${err?.message ?? err}`); return null; }
  }

  #drop(key) { if (str(key)) rm(this.#folder(key), { recursive: true, force: true }).catch(() => {}); }

  // What the session `id` was told when it was gone back to and has not taken in yet: { key, text, tell }, or null.
  // Only while it is still the session the thread runs on (the last switch is back to it).
  #untold(id) {
    try {
      if (!str(id)) return null;
      const last = this.thread(id)?.edges.at(-1);
      if (!last || last.to !== id || !str(last.r?.tell)) return null;
      const text = readFileSync(path.join(this.#folder(last.r.tell), 'back.md'), 'utf8');
      return text ? { key: last.key, text, tell: last.r.tell } : null;
    } catch { return null; }
  }

  // The session `id` started a turn: what it was told is in its conversation now, and is let go of.
  #told(id) {
    const u = this.#untold(id);
    if (!u) return;
    const links = this.#links();
    const r = links[u.key];
    if (!isPlain(r)) return;
    const rec = { ...r };
    delete rec.tell;
    this.save({ ...links, [u.key]: rec });
    this.#drop(u.tell);
  }

  async #digest(key) {
    if (this.texts.has(key)) return this.texts.get(key);
    let text = '';
    try { text = (await readFile(path.join(this.#folder(key), 'digest.md'), 'utf8')).trim(); } catch { text = ''; }
    this.texts.set(key, text);
    if (this.texts.size > 50) this.texts.delete(this.texts.keys().next().value);
    return text;
  }

  /**
   * A chat's history as its whole thread: each session's part in the order they ran, with a switch line
   * ({ kind: 'handoff', dir: 'switch' }) where the maker changed. A chat moved here that has had no message yet
   * (`sid`) is its old chat's thread with the switch at the end, marked `pending`. A chat that was never moved is
   * its own events, as they are. A long chat read from its newest turns (led by `{ kind: 'earlier' }`) shows the
   * thread from its first turn shown on, and its cursor says so (threadCursor); a page of earlier turns is given
   * with `hi`, where the part already shown begins.
   * @param {{ sessionId?: string | null, sid?: string | null, cwd?: string | null, hi?: number }} which
   * @param {object[]} events
   * @returns {Promise<object[]>}
   */
  async notes(which, events) {
    const list = Array.isArray(events) ? events : [];
    try {
      const sessionId = str(which?.sessionId);
      const waiting = !sessionId && which?.sid ? this.pending.get(this.bySid.get(which.sid)) : null;
      const base = sessionId || str(waiting?.record?.from?.id);
      const t = base ? this.thread(base) : null;
      let out = list;
      if (t) {
        const own = sessionId ? list : [];
        const marker = own.find((e) => isPlain(e) && e.kind === 'earlier') ?? null;
        const first = marker ? own.find((e) => isPlain(e) && e.kind !== 'earlier' && Number.isFinite(e.at))?.at : undefined;
        const lo = Number.isFinite(first) ? first : -Infinity;
        const hi = Number.isFinite(which?.hi) ? which.hi : Infinity;
        out = (await this.#compose(t, sessionId, own, { lo, hi })).events;
        if (marker) out.unshift({ ...marker, cursor: Number.isFinite(first) ? threadCursor(first, marker.cursor) : marker.cursor });
      } else if (waiting) {
        out = await Promise.resolve(this.historyOf(base, waiting.record.cwd)).catch(() => []);
        out = Array.isArray(out) ? out : [];
      }
      if (waiting) out = [...out, switchLine({ from: base, to: '', at: waiting.record.at, r: waiting.record }, true)];
      return out;
    } catch (err) {
      this.log(`handoff: ${err?.message ?? err}`);
      return list;
    }
  }
}

// The line where a thread changed maker: "Canopy switched from <model> → <model>". `pending`: the chat switched to
// has had no message yet (and has no id).
function switchLine(e, pending = false) {
  const r = e.r ?? {};
  return {
    kind: 'handoff', dir: 'switch', at: e.at,
    from: { id: e.from, engine: engineName(r.from?.engine), model: str(r.from?.model) },
    to: { id: e.to || null, engine: engineName(r.to?.engine), model: str(r.to?.model) },
    ...(pending && { pending: true }),
  };
}
