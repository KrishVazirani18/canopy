// Moving a chat to another maker, window side: can this chat move, where to, and the call.
//
// Picking another maker's model in a chat that has started moves the chat: under the hood a session of that maker
// takes over in the same folder (in the same pane, in Multi mode), but on screen it stays one chat, with one row in
// the sidebar and one transcript, and "Canopy switched from … → …" where it changed (handoff-line.tsx). The first
// time, that is a new session that starts with what the chat was about: main builds it with no model, and nothing
// is sent until your next message (src/handoffs.mjs). After that, a move goes back to the session that maker already
// has (`back`), which is told what happened while it was away.
//
//   canMove(store)       'ok' | 'busy' | 'no'  (the rules are lib/move-rules.ts, tested in node)
//   moveTargets(store)   the model "Move to …" lands on for each other maker, and its name (with two makers, one)
//   moveChat(store, …)   stop a planning turn if one is waiting on its plan, carry the mode, ask the window for the open
//   moveDone(ticket, …)  the window's answer: the chat a move asked for is on screen (where), or it never will be
//
// What travels besides the conversation: the folder, the permission mode (one of the five every maker has, else
// Ask), the chat's name, and what you had typed in the message box. Nothing here throws.
//
// What you had typed is taken as it is at the moment you pick the model (never the copy saved a moment later), and
// goes to that one move's chat only. Each move carries a ticket; the window answers it once (`moveDone`): on screen,
// in the main view or in a pane, or not at all (refused, failed, overtaken by another open, its pane closed). Only
// an answer of "on screen" for that ticket puts the text in a message box, and only in the box it names. A newer move
// cancels an older one still waiting.
import { toast } from 'sonner';
import { api, type Engine, type OpenOpts } from './api';
import { choices } from './choices';
import { drafts } from './composer-drafts';
import { claudeRows, googleRows, openaiRows } from './engines';
import { allModels, savedModels } from './models';
import { MOVE_BUSY, backTarget, movable, moveSource, movesTo, targetFor, type Movable, type MoveTarget } from './move-rules.ts';
import type { Store } from './store';

export { backTarget, modelLabel, moveItem, moveLine, moveSource, movedHereFrom, movesTo, otherEngine, rowWords, type Movable, type MoveTarget } from './move-rules.ts';
/** A move's ticket: the window hands it back with `moveDone`. Never reused, not even across a reload. */
export type MoveTicket = string;
export type Move = NonNullable<OpenOpts['move']> & { ticket?: MoveTicket };
/** A switch back to the session the other maker already has in this chat's thread: `to`, opened in its place. */
export type Back = NonNullable<OpenOpts['back']> & { to: string; ticket?: MoveTicket };
/** What `canopy:prefill` carries for a move: the text, and the message box it is for (`pane`: a pane's key; null:
 *  the main view's). A plain string is any other prefill, for the box that has focus. */
export type MovePrefill = { text: string; pane: string | null };
type MoveDone = { ticket?: MoveTicket; ok: boolean; pane?: string | null };

const SHARED_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'];
const FREE_WAIT_MS = 5000;
const rowsFor = (store: Store) => allModels(claudeRows(store.meta), openaiRows(), googleRows());

/** Can this chat be moved to another maker right now (to the maker of `to`, when it is named)? */
export function canMove(store: Store, to?: Engine): Movable {
  const makers = movesTo(store.meta.engine, rowsFor(store));
  return movable(store, to ? makers.includes(to) : makers.length > 0);
}

/** The model a move lands on when none was picked (the chat menu's "Move to …"), one per maker that has models to
 *  offer. Empty: no other maker has any. */
export function moveTargets(store: Store): MoveTarget[] {
  const all = rowsFor(store), saved = savedModels();
  return movesTo(store.meta.engine, all).map((engine) => targetFor(all, engine, choices, saved)).filter((t): t is MoveTarget => !!t);
}

const waitingOnYou = (store: Store) => store.items.some((i) => i.t === 'permission' && !i.resolved);
/** Resolves once the chat is neither working nor waiting on you, or after `ms`: to whether it is free. */
function free(store: Store, ms: number): Promise<boolean> {
  const isFree = () => !store.meta.busy && !waitingOnYou(store);
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const look = () => { if (isFree()) resolve(true); else if (Date.now() > end) resolve(false); else setTimeout(look, 50); };
    look();
  });
}

// What is in the old chat's message box right now: the composer's own copy, which it updates as you type
// (composer-drafts.ts). Not the one in localStorage, which is written a moment later and misses the last keystrokes.
function draftOf(sessionId: string | null): string {
  if (!sessionId) return '';
  try { return drafts.get(`s:${sessionId}`); } catch { return ''; }
}

// The session the maker `engine` already has in the thread of the chat `from`, to go back to; null: a move starts a
// new one. Main answers from the saved links, and by the maker each session really runs on: a long chat shows only its
// newest turns, so the switch to go back by may not be on screen. Only a window without that call goes by the screen.
async function goesBackTo(store: Store, from: string, engine: Engine): Promise<string | null> {
  if (typeof api.moveTarget === 'function') {
    try { const to = await api.moveTarget(from, engine); return typeof to === 'string' && to ? to : null; } catch { /* by the screen */ }
  }
  return backTarget(store, engine);
}

let tickets = 0;
const newTicket = (): MoveTicket => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${++tickets}`;
/** The move whose chat has not come on screen yet: a newer move cancels it. */
let waiting: { ticket: MoveTicket; cancel: () => void } | null = null;

/**
 * The window's answer to a move (App.tsx, multi-view.tsx): `ok` when the chat it asked for is on screen, in the pane
 * `pane` (null: the main view); not ok when it never will be. Said once per ticket; a move with no ticket is nobody's.
 */
export function moveDone(ticket: MoveTicket | undefined, ok: boolean, pane: string | null = null): void {
  if (ticket) window.dispatchEvent(new CustomEvent<MoveDone>('canopy:moved', { detail: { ticket, ok, pane } }));
}

/**
 * Move this chat to the maker of `engine`. The pick itself (which model, and that new chats start on that maker) has
 * been saved by the caller, as for any model row. `toModel` and `fromModel` are the two names on screen right now.
 * Resolves to whether the window was asked for the new chat.
 */
export async function moveChat(store: Store, engine: Engine, toModel: string, fromModel: string): Promise<boolean> {
  try {
    const source = moveSource(store);
    if (!source || canMove(store, engine) !== 'ok') { toast(MOVE_BUSY, { id: 'move-busy' }); return false; }
    // Only a plan is waiting, in a turn that is paused on it: the planning turn is stopped first, and the plan
    // travels as "not approved yet". (A plan Canopy itself is showing has no turn behind it: nothing to stop.)
    if (store.meta.busy) {
      await store.interrupt();
      if (!(await free(store, FREE_WAIT_MS))) { toast(MOVE_BUSY, { id: 'move-busy' }); return false; }
    }
    // The mode is shared by both makers and carried as it is, Plan included.
    const current = store.meta.mode ?? choices.mode ?? 'default';
    const mode = SHARED_MODES.includes(current) ? current : 'default';
    // What you had typed comes along: taken now, and put in the new chat's box once that chat is on screen. Only
    // this move's chat gets it; a move that never arrives takes it nowhere (the old chat's box still has it).
    const typed = source.pending ? '' : draftOf(source.id);
    const to = await goesBackTo(store, source.id, engine);
    waiting?.cancel();
    const ticket = newTicket();
    const settle = () => {
      clearTimeout(giveUp);
      window.removeEventListener('canopy:moved', arrived);
      if (waiting?.ticket === ticket) waiting = null;
    };
    const arrived = (e: Event) => {
      const d = (e as CustomEvent<MoveDone | undefined>).detail;
      if (d?.ticket !== ticket) return;
      settle();
      if (!d.ok) return;
      const prefill: MovePrefill = { text: typed, pane: d.pane ?? null };
      requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(typed.trim() ? new CustomEvent('canopy:prefill', { detail: prefill }) : new Event('canopy:focus-composer'))));
    };
    const giveUp = setTimeout(settle, 20000);
    window.addEventListener('canopy:moved', arrived);
    waiting = { ticket, cancel: settle };
    // That maker ran this chat before: it goes back to that session, which is told what happened meanwhile. (A chat
    // moved here with no message yet that goes back to the maker it came from is that chat again: `to` is `from`.)
    if (to) {
      const back: Back = { to, from: source.id, fromModel: source.model ?? fromModel, toModel, mode, engine, ticket };
      window.dispatchEvent(new CustomEvent('canopy:other-maker', { detail: { back } }));
      return true;
    }
    const move: Move = { from: source.id, fromModel: source.model ?? fromModel, toModel, mode, ticket };
    window.dispatchEvent(new CustomEvent('canopy:other-maker', { detail: { move } }));
    return true;
  } catch { return false; }
}
