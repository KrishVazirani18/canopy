// Moving a chat to another maker: the rules that need no window (lib/move.ts is the part that does).
//
//   moveSource(chat)        which chat a move would carry on from
//   backTarget(chat, …)     the session another maker already has in this chat's thread, to go back to
//   movable(chat, …)        'ok', 'busy' (after this turn) or 'no' (there is nothing to move, or nowhere to move it)
//   movesTo(engine, all)    the makers a chat can move to: every other one with models to offer (with two makers
//                           here, the other one)
//   targetFor(…)            the model a "Move to …" lands on: your last pick for that maker, else its first menu row
//   rowWords, moveItem, moveLine     the words, in one place
//
// A chat can be moved once it is saved (it has an id), while nothing is running in it and nothing waits on you.
// One exception: a plan may be waiting. "Plan with one, build with the other" is the move people make most, so a
// chat whose only open question is a plan can move (the planning turn is stopped first, lib/move.ts).
// A chat that was moved here and has had no message yet is not saved, but it is not empty either: moving it again
// moves the chat it came from.
//
// Nothing here reads the window or throws: bad input gives the empty answer. That is what lets a plain node test run
// this file as it is (src/core/test/unit/move-rules.test.mjs). The imports are written with their `.ts` ending for
// the same reason.
import type { Engine } from './api';
import { ENGINE_IDS, enginesIn, otherEngines } from './engine-registry.ts';
import { MAKER_NAME, engineMaker, pickValue, pickedModel, splitMenu, type Model, type Picks, type SavedModels } from './model-rules.ts';

export type Movable = 'ok' | 'busy' | 'no';
/** The parts of a store these rules read. */
export type MoveChat = {
  meta: { sessionId: string | null; busy: boolean; loading?: boolean };
  items: readonly { t: string; resolved?: boolean; ev?: Record<string, unknown> }[];
  cutPending?: boolean;
};
export type MoveSource = { id: string; /** The model's name, when the chat itself does not run it any more (a pending move). */ model: string | null; pending: boolean };
export type MoveTarget = { engine: Engine; /** What picking the row saves and sends. */ value: string; /** Its name on screen. */ label: string };

/** The first of the other engines among `present` (every engine, unless said): with two here, "the other maker". */
export const otherEngine = (engine: Engine | string | null | undefined, present: readonly Engine[] = ENGINE_IDS): Engine => otherEngines(engine, present)[0] ?? 'claude';

/** The engines a chat on `engine` can move to: every other one that has models in `all`, in the registry's order. */
export const movesTo = (engine: Engine | string | null | undefined, all: readonly Pick<Model, 'engine'>[] | null | undefined): Engine[] => otherEngines(engine, enginesIn(all));

const itemsOf = (chat: MoveChat | null | undefined) => (Array.isArray(chat?.items) ? chat!.items : []);
type SwitchEnd = { id?: unknown; engine?: unknown; model?: unknown };
/** The switch line at the end of a chat that was moved here and has had no message yet, if it is one. */
const cameFrom = (chat: MoveChat | null | undefined) => {
  const ev = [...itemsOf(chat)].reverse().find((i) => i?.t === 'handoff')?.ev;
  return ev?.dir === 'switch' && ev.pending === true ? (ev.from as SwitchEnd | undefined) ?? null : null;
};

/**
 * The session the maker `engine` already has in this chat's thread (the chat was on it before, and was switched
 * away): a move to that maker goes back to it rather than starting another. Null: that maker has none here.
 */
export function backTarget(chat: MoveChat | null | undefined, engine: Engine): string | null {
  for (const it of [...itemsOf(chat)].reverse()) {
    if (it?.t !== 'handoff' || it.ev?.dir !== 'switch') continue;
    for (const end of [it.ev.to, it.ev.from] as (SwitchEnd | undefined)[]) {
      if (end?.engine === engine && typeof end.id === 'string' && end.id) return end.id;
    }
  }
  return null;
}

/**
 * The chat a move would carry on from: this one when it is saved; for a chat that was moved here and has had no
 * message yet, the chat it came from (moving it again replaces that move). Null: nothing to carry.
 */
export function moveSource(chat: MoveChat | null | undefined): MoveSource | null {
  const id = chat?.meta?.sessionId;
  if (typeof id === 'string' && id) return { id, model: null, pending: false };
  const from = cameFrom(chat);
  const fromId = from?.id;
  if (from && !chat?.meta?.busy && typeof fromId === 'string' && fromId) return { id: fromId, model: typeof from.model === 'string' ? from.model : null, pending: true };
  return null;
}

/** This chat was moved here from the session `id` and has had no message yet. It is still that chat on screen (its row
 *  in the sidebar is the old session's until the first message), so opening `id` means staying right here. */
export function movedHereFrom(chat: MoveChat | null | undefined, id: string | null | undefined): boolean {
  const s = moveSource(chat);
  return !!id && !!s?.pending && s.id === id;
}

/** The questions waiting on you in this chat. */
const waiting = (chat: MoveChat | null | undefined) => itemsOf(chat).filter((i) => i?.t === 'permission' && !i.resolved);
/** A plan is waiting, and nothing else is. */
export function onlyPlanWaits(chat: MoveChat | null | undefined): boolean {
  const w = waiting(chat);
  return w.length > 0 && w.every((i) => i.ev?.type === 'plan');
}

/**
 * Can this chat be moved right now? `otherHasModels`: the other maker has models to offer.
 *   'ok'    yes
 *   'busy'  not until its turn is over (it is working, or waiting on an approval or a question)
 *   'no'    there is nothing to move (a chat that has not started) or nowhere to move it
 */
export function movable(chat: MoveChat | null | undefined, otherHasModels: boolean): Movable {
  if (!otherHasModels || !chat?.meta) return 'no';
  // Working on its very first message: it has no id to move yet, and will have one after this turn.
  if (!moveSource(chat)) return chat.meta.busy ? 'busy' : 'no';
  if (chat.meta.loading || chat.cutPending) return 'busy';
  const w = waiting(chat);
  if (w.some((i) => i.ev?.type !== 'plan')) return 'busy';
  return chat.meta.busy && !w.length ? 'busy' : 'ok';
}

/**
 * Where "Move to …" lands for the maker `engine`: your last pick for that maker, else the first of that maker's rows
 * in the menu, else its first model. Null when that maker has no models to offer.
 */
export function targetFor(all: Model[], engine: Engine, picks: Picks | null | undefined, saved?: SavedModels): MoveTarget | null {
  const rows = (Array.isArray(all) ? all : []).filter((m) => m?.engine === engine);
  if (!rows.length) return null;
  const picked = pickedModel(picks, engineMaker(engine));
  const model = (picked ? rows.find((m) => m.id === picked) : null) ?? splitMenu(all, saved).rows.find((m) => m.engine === engine) ?? rows[0];
  return { engine, value: pickValue(model, picks), label: model.label };
}

/** The name on screen of the model a row's value means, for the "Canopy switched from … → …" line. */
export function modelLabel(all: Model[], engine: Engine, value: string): string {
  const rows = (Array.isArray(all) ? all : []).filter((m) => m?.engine === engine);
  return (rows.find((m) => m.id === value) ?? (value ? null : rows.find((m) => m.isDefault)))?.label ?? (value || 'Default');
}

// ---------- the words ----------

/** Beside the arrow on a row of the other maker, in a chat that has started. */
export const rowWords = (move: Movable | null | undefined): string => (move === 'busy' ? 'After this turn' : move === 'ok' ? 'Move chat' : 'New chat');
/** The chat menu's item. */
export const moveItem = (engine: Engine): string => `Move to ${MAKER_NAME[engineMaker(engine)]}`;
/** Its second line. */
export const moveLine = (label: string, move: Movable): string => (move === 'busy' ? 'Available after this turn' : `Continues in ${label} with this chat’s context`);
export const MOVE_BUSY = 'Wait for this chat to finish, then move it.';
