// Saved defaults for opening a chat (model, effort, permissions, fast, ultracode, code mode).
// Saved across restarts and carried into every new session.
// Anything unset means "use my Claude Code settings", same as the terminal.
//
// Each maker remembers its own picks. The top-level model, effort and fast are Claude's, as they always were; every
// other maker's are under the key the engine registry names for it (`picks`): `codex` holds the OpenAI ones (unset
// there means "use my Codex settings"), `antigravity` Google's. The permission default is shared.
// `engine` says which maker's model you picked last, so new chats start there; unset means Claude.
// The proxy only sees top-level writes, so `codex` is always replaced whole: choices.codex = { ...choices.codex, effort }.
import type { Engine } from './api';
import { isRecord, readStored } from './stored.ts';

export type CodexChoices = { model?: string; effort?: string; fast?: boolean };
export type Choices = {
  model?: string; effort?: string; mode?: string; fast?: boolean; ultracode?: boolean; codeMode?: boolean;
  engine?: Exclude<Engine, 'claude'>; codex?: CodexChoices; antigravity?: CodexChoices;
};
const KEY = 'canopy.choices';

// What was saved, read before anything is drawn: a value of the wrong shape (null, an array) is set aside whole, and
// a field of the wrong type is left out, so the rest of a choice saved by an older Canopy still counts. Fields this
// version does not know are kept as they are.
const TEXT = ['model', 'effort', 'mode', 'engine'] as const;
const FLAGS = ['fast', 'ultracode', 'codeMode'] as const;
function makerPicks(v: unknown): CodexChoices | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, unknown> = { ...v };
  for (const k of ['model', 'effort'] as const) if (out[k] !== undefined && typeof out[k] !== 'string') delete out[k];
  if (out.fast !== undefined && typeof out.fast !== 'boolean') delete out.fast;
  return out as CodexChoices;
}
export function readChoices(v: unknown): Choices | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, unknown> = { ...v };
  for (const k of TEXT) if (out[k] !== undefined && typeof out[k] !== 'string') delete out[k];
  for (const k of FLAGS) if (out[k] !== undefined && typeof out[k] !== 'boolean') delete out[k];
  for (const k of ['codex', 'antigravity'] as const) if (out[k] !== undefined) { const p = makerPicks(out[k]); if (p) out[k] = p; else delete out[k]; }
  return out as Choices;
}
const initial: Choices = readStored(KEY, readChoices, () => ({}));
// Code Mode is Canopy's own, so it has no Claude Code setting to fall back on: unset means on. Benchmarked on real
// connectors (Nov 15): 16–29% cheaper and 2–3× fewer round trips on multi-call work, same answers, a tie otherwise.
// Turning it off is remembered; a Claude Code that can't run it turns it off for you (controls.tsx).
if (initial.codeMode === undefined) initial.codeMode = true;

// Anything that draws from the choices (Settings > Models, the model menu) can follow them: every write counts up
// `choicesVersion` and tells the listeners. See useChoices in lib/models.ts.
const listeners = new Set<() => void>();
let version = 0;
export const choicesVersion = () => version;
export function subscribeChoices(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

export const choices: Choices = new Proxy(initial, {
  set(target, prop, value) {
    (target as Record<string | symbol, unknown>)[prop] = value;
    try { localStorage.setItem(KEY, JSON.stringify(target)); } catch { /* ignore */ }
    version++;
    for (const fn of listeners) fn();
    return true;
  },
});

/** New chats start on this engine's maker from now on (its model was the one you picked last). Claude is the unset default. */
export function startOn(engine: Engine) { choices.engine = engine === 'claude' ? undefined : engine; }
