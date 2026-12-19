// Whether Canopy may restart now, decided in one place. A restart (and installing an update is a restart) cuts off
// whatever the chats have going, so before it happens on its own, the host's own state is read for all of it:
//
//   working   a turn under way, in any chat, on screen or not (its status, or its session busy a moment before the
//             status says so)
//   waiting   a chat waiting on you: an approval or a question, in the foreground or the background. It never finishes
//             on its own; a restart waits for your answer, it never answers for you
//   helpers   agents, workflows and commands a chat still has running after its reply ended
//   queued    follow-ups typed while a chat worked, held by ChatHost and not sent yet
//
// The window never counts for itself: it shows what this says (main sends it as app:pending-work), and asks main to
// restart, which goes only when nothing is left (RestartGate below). Nothing here touches Electron.
import path from 'node:path';

/**
 * What a restart would cut off right now, chat by chat, from ChatHost's live state. `current` is the session on
 * screen, which can be busy a moment before its chat's status says so.
 * @returns {{ chats: { sid: string|null, sessionId: string|null, cwd: string|null, title: string, state: 'working'|'waiting'|'queued', helpers: number, queued: number }[],
 *   working: number, waiting: number, queued: number, helpers: number, count: number }}
 */
export function pendingWork(chats, current = null) {
  const out = [];
  let seenCurrent = false;
  for (const e of chats?.status?.values?.() ?? []) {
    const s = chats.manager?.get?.(e.sid) ?? null;
    if (s && s === current) seenCurrent = true;
    const live = !!s && !s.closed;
    const queued = live ? (chats.queues?.get?.(e.sid)?.items?.length ?? 0) : 0;
    const helpers = e.helpers || 0;
    const asking = e.state === 'needs-you' || (live && (s.pending?.size ?? 0) > 0);
    const busy = live && !!(typeof s.reportedBusy === 'function' ? s.reportedBusy() : s.busy);
    const working = e.state === 'working' || helpers > 0 || busy;
    // One state per chat, the one that says what it takes: your answer, then time, then sending what is queued.
    const state = asking ? 'waiting' : working ? 'working' : queued ? 'queued' : null;
    if (!state) continue;
    out.push({ sid: e.sid, sessionId: e.sessionId ?? null, cwd: e.cwd ?? null, title: e.title || (e.cwd ? path.basename(e.cwd) : 'A chat'), state, helpers, queued });
  }
  if (current && !seenCurrent && !current.closed && current.busy) out.push({ sid: null, sessionId: current.sessionId ?? null, cwd: current.cwd ?? null, title: 'A chat', state: 'working', helpers: 0, queued: 0 });
  const of = (state) => out.filter((c) => c.state === state).length;
  return {
    chats: out, working: of('working'), waiting: of('waiting'), queued: out.reduce((n, c) => n + c.queued, 0),
    helpers: out.reduce((n, c) => n + c.helpers, 0), count: out.length,
  };
}

/**
 * Holds a restart until nothing would be cut off. It is armed for a reason: 'asked' (a person chose to restart once
 * chats are done: the Update ready card, Settings, the menu's question) or 'required' (an update that is required
 * and downloaded). While armed, check() runs on every change the host sees (a turn ending, a helper finishing, an
 * answer, the queue sending its next message) and restarts the first time pendingWork() is empty. While the menu's
 * question is open nothing goes: the answer decides.
 */
export class RestartGate {
  /**
   * @param {{ pending: () => { count: number }, relaunch: () => void, ask: (kind: 'restart') => Promise<'wait'|'now'|'cancel'>,
   *   log?: (m: string) => void, delayMs?: number }} o
   *   relaunch: restart now (main's, which also installs a ready update). ask: the question with chats going.
   */
  constructor({ pending, relaunch, ask, log = () => {}, delayMs = 300 }) {
    this.pending = pending; this.relaunch = relaunch; this.ask = ask; this.log = log; this.delayMs = delayMs;
    this.reasons = new Set();
    this.asking = false;
    this.gone = false;
    this.timer = null;
  }

  get armed() { return this.reasons.size > 0; }
  has(reason) { return this.reasons.has(reason); }
  #clear() { try { return (this.pending()?.count ?? 0) === 0; } catch { return false; } }
  #go(why) {
    if (this.gone) return;
    this.gone = true;
    this.reasons.clear();
    clearTimeout(this.timer);
    this.log(`restart: ${why}`);
    this.relaunch();
  }

  /** Restart once nothing is going (now, when nothing is). */
  arm(reason) { this.reasons.add(reason); this.check(); }
  disarm(reason) { this.reasons.delete(reason); }

  /** A person asked to restart where the button already said what it does: now when nothing is going, else when done. */
  request() {
    if (!this.asking && this.#clear()) return this.#go('asked, nothing going');
    this.arm('asked');
  }

  /** Canopy menu → Restart Canopy: with chats going, ask first. Nothing is armed until the answer, which is kept exactly. */
  async fromMenu() {
    if (this.asking || this.gone) return;
    if (this.#clear()) return this.#go('menu, nothing going');
    this.asking = true;
    let choice = 'cancel';
    try { choice = await this.ask('restart'); } catch { /* no answer: nothing happens */ } finally { this.asking = false; }
    if (choice === 'now') return this.#go('menu, now');
    if (choice === 'wait') return this.arm('asked');
    this.disarm('asked');
    this.check(); // a required update armed meanwhile still goes when its time comes
  }

  /** Restart if armed and nothing is going. Run on every change the host sees. */
  check() {
    if (!this.armed || this.asking || this.gone) return;
    if (this.#clear()) this.#go([...this.reasons].join('+'));
  }
  /** check(), a moment from now (a turn's end comes in several events): one pending at a time. */
  soon() {
    if (!this.armed || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.check(); }, this.delayMs);
    this.timer.unref?.();
  }
}
