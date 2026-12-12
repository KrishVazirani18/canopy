// Names for Antigravity chats. agy names a chat itself when it wants to (`session_info_update`, which the chat hears
// as `meta { title }` and agy-chats.mjs keeps as agy's name). When it has not, a while after the chat's first real
// exchange (small talk skipped, as for every chat), Canopy asks agy for a name with Codex's title prompt
// (codex-titles.mjs), on agy's cheapest model, in a throwaway session on the shared helper (agy-ask.mjs). Never with
// `agy -p`. The name is Canopy's own: ACP has no call to name a session, so agy's list keeps its own name.
//
// One try per chat. A name you gave the chat, and one agy gave it, are never touched. When the chat's first message
// is edited, a name Canopy gave it described words that are gone: it is worked out again after the next turn
// (agy-chats.mjs marks the chat `retitle`).
//
// The question goes to a model, so it is asked on the account the chat itself is on (`helperFor`): a chat on
// another account than the one agy finds itself on keeps the name it has.
import { isSmallTalk, plain } from './chat-titles.mjs';
import { cleanTitle, titlePrompt } from './codex-titles.mjs';
import { askAgy } from './core/agy-ask.mjs';

export const TITLE_WAIT_MS = 15_000;   // how long agy has to name the chat itself after the first exchange

const str = (v) => (typeof v === 'string' && v ? v : null);

/**
 * The first exchange worth naming, from a chat's events (oldest first): the first message that isn't small talk and
 * the last thing said in reply before the next message. Null when there is none yet.
 */
export function firstExchange(events) {
  const list = Array.isArray(events) ? events : [];
  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    if (ev?.kind !== 'user-text') continue;
    const user = plain(ev.text ?? '');
    if (!user || isSmallTalk(user)) continue;
    let reply = '';
    let ended = false;
    for (let j = i + 1; j < list.length; j++) {
      const r = list[j];
      if (r?.kind === 'user-text') break;
      if (r?.kind === 'assistant-text' && typeof r.text === 'string' && r.text.trim() && !r.parentToolUseId && !r.agentId) reply = r.text;
      if (r?.kind === 'turn-end') { ended = true; break; }
    }
    reply = plain(reply);
    return reply && ended ? { user, reply } : null;
  }
  return null;
}

export class AgyTitler {
  /**
   * @param {{ chats: { get, latest, history, markNamed }, helperFor?: (id: string) => object | null,
   *   service?: object, rename: (id: string, title: string) => Promise<unknown>, onTitled?: (id: string, title: string) => void,
   *   ask?: typeof askAgy, waitMs?: number, log?: (msg: string) => void }} opts
   *   `helperFor(id)`: the AgyService to ask about this chat (default `service`); null leaves the chat as it is.
   */
  constructor({ chats, helperFor, service, rename, onTitled, ask = askAgy, waitMs = TITLE_WAIT_MS, log }) {
    this.chats = chats;
    this.service = service ?? null;
    this.helperFor = typeof helperFor === 'function' ? helperFor : () => this.service;
    this.rename = rename;
    this.onTitled = onTitled ?? (() => {});
    this.ask = ask;
    this.waitMs = waitMs;
    this.log = log ?? (() => {});
    this.done = new Set();
    this.busy = new Set();
    this.timers = new Set();
  }

  /** Stop waiting: nothing more is asked (the app is quitting). */
  close() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); this.closed = true; }

  #wait(ms) {
    return new Promise((resolve) => {
      if (!(ms > 0)) return resolve();
      const t = setTimeout(() => { this.timers.delete(t); resolve(); }, ms);
      t.unref?.();
      this.timers.add(t);
    });
  }

  // Does this chat want a name from Canopy? 'redo' for one Canopy named whose first message was edited.
  #wants(e) {
    if (!e) return false;
    if (e.named === 'canopy' && e.retitle === true) return 'redo';
    return !e.named;
  }

  /** Call when an Antigravity chat's turn ends (`session`: its live session, for reading the conversation). */
  async afterTurn(id, session) {
    if (!str(id) || this.closed || this.done.has(id) || this.busy.has(id)) return;
    if (!this.#wants(this.chats.get(id))) { this.done.add(id); return; }
    this.busy.add(id);
    try {
      const read = await this.chats.history(id, { session });
      const ex = firstExchange(read);
      if (!ex) return; // only small talk so far: after a later turn
      // agy may name the chat itself in a moment: it is given the time to.
      await this.#wait(this.waitMs);
      if (this.closed) return;
      const at = this.chats.latest?.(id) ?? id;
      const want = this.#wants(this.chats.get(at));
      if (!want) { this.done.add(id); return; }
      const helper = this.helperFor(at);
      if (!helper) return; // nothing is running on this chat's account that could be asked: after a later turn, maybe
      this.done.add(id);
      const answer = await this.ask(helper, { text: titlePrompt(ex) });
      const name = answer?.ok ? cleanTitle(answer.text) : null;
      if (!name) { this.log(`agy title: ${answer?.message ?? answer?.code ?? 'no answer'}`); return; }
      const now = this.chats.latest?.(at) ?? at;
      const still = this.#wants(this.chats.get(now));
      if (!still || (want === 'redo') !== (still === 'redo')) return; // named meanwhile, by you or by agy
      await this.rename(now, name);
      this.chats.markNamed(now, 'canopy');
      this.onTitled(now, name);
    } catch (err) {
      this.done.add(id);
      this.log(`agy title: ${err?.message ?? err}`);
    } finally { this.busy.delete(id); }
  }

  /** The chat's first message was edited: a name Canopy gave it is made again after the next turn. */
  again(id) { if (str(id)) this.done.delete(id); }
}
