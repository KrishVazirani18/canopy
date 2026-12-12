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
//
// What travels besides the conversation: the folder, the permission mode (one of the five every maker has, else
// Ask), the chat's name, and what you had typed in the message box. Nothing here throws.
import { toast } from 'sonner';
import type { Engine, OpenOpts } from './api';
import { choices } from './choices';
import { claudeRows, googleRows, openaiRows } from './engines';
import { allModels, savedModels } from './models';
import { MOVE_BUSY, backTarget, movable, moveSource, movesTo, targetFor, type Movable, type MoveTarget } from './move-rules.ts';
import type { Store } from './store';

export { backTarget, modelLabel, moveItem, moveLine, moveSource, movedHereFrom, movesTo, otherEngine, rowWords, type Movable, type MoveTarget } from './move-rules.ts';
export type Move = NonNullable<OpenOpts['move']>;
/** A switch back to the session the other maker already has in this chat's thread: `to`, opened in its place. */
export type Back = NonNullable<OpenOpts['back']> & { to: string };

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

// What was typed in the old chat's message box, as the composer last saved it (composer.tsx keeps each chat's draft).
function draftOf(sessionId: string | null): string {
  if (!sessionId) return '';
  try { const v = JSON.parse(localStorage.getItem('canopy.drafts') ?? '{}')[`s:${sessionId}`]; return typeof v === 'string' ? v : typeof v?.t === 'string' ? v.t : ''; } catch { return ''; }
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
    // What you had typed comes along: put in the new chat's box once that chat is on screen.
    const typed = source.pending ? '' : draftOf(source.id);
    const arrived = () => {
      clearTimeout(giveUp);
      requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(typed.trim() ? new CustomEvent('canopy:prefill', { detail: typed }) : new Event('canopy:focus-composer'))));
    };
    const giveUp = setTimeout(() => window.removeEventListener('canopy:moved', arrived), 20000);
    window.addEventListener('canopy:moved', arrived, { once: true });
    // That maker ran this chat before: it goes back to that session, which is told what happened meanwhile.
    // (A chat moved here with no message yet goes back to the very chat it came from: `back.to` is `from`.)
    const to = source.pending ? source.id : backTarget(store, engine);
    if (to) {
      const back: Back = { to, from: source.pending ? to : source.id, fromModel: source.model ?? fromModel, toModel, mode };
      window.dispatchEvent(new CustomEvent('canopy:other-maker', { detail: { back } }));
      return true;
    }
    const move: Move = { from: source.id, fromModel: source.model ?? fromModel, toModel, mode };
    window.dispatchEvent(new CustomEvent('canopy:other-maker', { detail: { move } }));
    return true;
  } catch { return false; }
}
