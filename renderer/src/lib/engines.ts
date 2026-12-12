// The makers' models, window side: the picker's rows for Claude, OpenAI and Google, which engine a chat is about to
// open on, and the choices a chat is given once it has opened (yours for the maker it runs on).
//
// Main hands out the rows (`models:list`, cached there) and says when a list changed. They are read once at
// start-up and again each time the model menu opens. Claude's rows are the ones the chat on screen reported when it
// has reported any (exactly what the picker showed before), else the list main kept from the last Claude chat: an
// OpenAI chat never reports them. The OpenAI list is empty when Codex is missing or signed out, and the picker then
// has no group for it at all. Google's are Antigravity's own list, there only when Antigravity is on this Mac and
// signed in: on a Mac without it the picker is exactly as it was.
//
// A model id is never read on its own: it always travels with the engine of the row or chat it came from.
// Nothing here throws; a failed read leaves the last rows in place.
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { api, type ChatPicks, type AgyInfo, type AgyModel, type ClaudeModel, type CodexInfo, type CodexModel, type Engine, type ListedModel, type ModelGroups } from './api';
import { chats } from './chats';
import { choices, type CodexChoices } from './choices';
import { ENGINES, isEngine } from './engine-registry';
import { keepEffort, newChatEngine } from './engine-rules';
import { applyModelFixups } from './upkeep';
import type { Meta, Store } from './store';

// `codex`: what main says about Codex itself (installed, signed in and how), null until main has answered.
// `antigravity` the same for Antigravity, null until main says (and on a main that knows nothing of it).
type Groups = { claude: ClaudeModel[]; openai: CodexModel[]; codex: CodexInfo | null; google: AgyModel[]; antigravity: AgyInfo | null };
let groups: Groups = { claude: [], openai: [], codex: null, google: [], antigravity: null };
let listRead = false; // main has answered at least once: an empty OpenAI list now means there is none to pick
const subs = new Set<() => void>();
const rows = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]).filter((m) => !!m && typeof (m as { value?: unknown }).value === 'string') : []);

/** Ask main for both lists. Cheap after the first call (main answers from memory), so the menu asks each time it opens. */
export function loadModels() {
  api.models?.().then((g: ModelGroups | null) => {
    if (!g) return;
    groups = {
      claude: rows<ClaudeModel>(g.claude), openai: rows<CodexModel>(g.openai), codex: g.codex && typeof g.codex === 'object' ? g.codex : null,
      google: rows<AgyModel>(g.google), antigravity: g.antigravity && typeof g.antigravity === 'object' ? g.antigravity : null,
    };
    listRead = true;
    for (const f of subs) f();
  }).catch(() => {});
}
/** Read the lists now and follow main's "a list changed". Returns the unsubscribe, like the window's other listeners. */
export function startModels(): () => void {
  loadModels();
  return api.onModelsChanged?.(loadModels) ?? (() => {});
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** Hear whenever main hands out the lists again (for lib/releases.ts, which follows them outside React). */
export const subscribeModels = subscribe;
/** Every list and what is known about Codex and Antigravity as last read, and whether main has answered yet. */
export const modelGroups = () => ({ ...groups, read: listRead });
/** Every list and what is known about Codex and Antigravity, kept current. */
export function useModels(): Groups {
  return useSyncExternalStore(subscribe, () => groups);
}

/** Claude's rows for a chat: its own when it has reported them, else the ones main remembers. */
export function claudeRows(meta: Pick<Meta, 'models'>): ClaudeModel[] {
  return meta.models.length ? (meta.models as ClaudeModel[]) : applyModelFixups(groups.claude);
}
export const openaiRows = (): CodexModel[] => groups.openai;
/** Antigravity's rows (Google's, and the other makers' models its plan runs), as main last listed them. */
export const googleRows = (): AgyModel[] => groups.google;
/** An OpenAI row by its id. */
export const openaiRow = (value: string | null | undefined): CodexModel | null => (value ? groups.openai.find((m) => m.value === value) ?? null : null);
// The rows main listed for each engine other than Claude Code (Claude's are `claudeRows`: they are the chat's own).
const LISTED: Record<Exclude<Engine, 'claude'>, () => ListedModel[]> = { codex: () => groups.openai, antigravity: () => groups.google };
export const engineRows = (engine: Engine): ListedModel[] => (engine === 'claude' ? [] : LISTED[engine]?.() ?? []);
const engineRow = (engine: Engine, value: string | null | undefined): ListedModel | null => (value ? engineRows(engine).find((m) => m.value === value) ?? null : null);
/** The row a chat on an engine other than Claude Code runs on: its own pick, else the model it reports,
 *  else the engine's own default. */
export function chatRow(engine: Engine, meta: Pick<Meta, 'model'> & Partial<Pick<Meta, 'pick'>>, picked?: string | null): ListedModel | null {
  const mine = picked === undefined ? meta.pick : picked;
  return engineRow(engine, mine) ?? engineRow(engine, meta.model) ?? (mine || meta.model ? null : engineRows(engine).find((m) => m.isDefault) ?? null);
}
/** The row an OpenAI chat runs on: your pick, else the model it reports, else Codex's own default. */
export function codexRow(meta: Pick<Meta, 'model'> & Partial<Pick<Meta, 'pick'>>, picked: string | null | undefined = meta.pick): ListedModel | null {
  return chatRow('codex', meta, picked ?? null);
}
/** The name on the chip for an OpenAI chat. */
export function codexLabel(meta: Pick<Meta, 'model'> & Partial<Pick<Meta, 'pick'>>, picked: string | null | undefined = meta.pick): string {
  return codexRow(meta, picked)?.displayName ?? (picked || meta.model || 'Default');
}
/** The name on the chip for a chat on any engine other than Claude Code: its row's name, else the id as it is. */
export function chatLabel(engine: Engine, meta: Pick<Meta, 'model'>, picked: string | null | undefined): string {
  return chatRow(engine, meta, picked ?? null)?.displayName ?? (picked || meta.model || 'Default');
}

/** Save a pick for a maker that keeps its picks under a key of its own (every one but Claude: lib/choices.ts). An
 *  effort the newly picked model does not offer goes back to unset, as the chat itself does. */
export function savePicks(engine: Engine, patch: CodexChoices): CodexChoices {
  const key = ENGINES[engine].picks;
  if (!key) return patch; // Claude's picks are the top level, written where they are made
  const next = { ...choices[key], ...patch };
  const row = engineRow(engine, next.model);
  if ('model' in patch && next.effort && row && !keepEffort(row, next.effort)) next.effort = undefined;
  choices[key] = next;
  return next;
}
/** Save an OpenAI pick. */
export const saveCodex = (patch: CodexChoices): CodexChoices => savePicks('codex', patch);

/**
 * The model a saved Claude chat goes on with: the picker row that runs what its last reply ran. '' when that is
 * Claude Code's default (the chat follows the default, as it did), or the conversation says nothing. A model no row
 * runs (retired, or typed after /model) is asked for by its id; a chat that turns it down keeps the default.
 */
function savedModel(store: Store, history: readonly unknown[]): string {
  let id = '';
  for (let i = history.length - 1; i >= 0 && !id; i--) {
    const ev = history[i] as { kind?: unknown; model?: unknown; parent?: unknown } | null;
    if (ev && ev.kind === 'assistant-text' && !ev.parent && typeof ev.model === 'string' && ev.model !== '<synthetic>') id = ev.model;
  }
  if (!id) return '';
  const rows = claudeRows(store.meta);
  if (rows.find((m) => m.value === 'default')?.resolvedModel === id) return '';
  return rows.find((m) => m.resolvedModel === id && m.value !== 'default')?.value ?? id;
}

// Defaults seed a new chat or an explicit handoff. Main has already restored a resumed session's own
// settings before warming the engine, so never re-send the last choices made in another chat.
export function applyChoices(store: Store, engine: Engine | undefined, history?: readonly unknown[] | null, permissionMode?: string, restored?: ChatPicks) {
  store.setEngine(engine);
  const fork = (history ?? []).find(e => (e as { kind?: string })?.kind === 'fork-origin') as { settings?: ChatPicks & { permissionMode?: string; codeMode?: boolean } } | undefined;
  if (history) {
    const c = fork?.settings ?? restored ?? {};
    const claude = store.meta.engine === 'claude';
    const model = c.model || (claude ? savedModel(store, history) : '');
    store.setMeta({ pick: model || null, effortPref: c.effort ?? null, effort: c.effort ?? null, fastPref: c.fast ?? null, ultracode: !!c.ultracode,
      ...(fork?.settings && { mode: fork.settings.permissionMode ?? store.meta.mode, codePref: fork.settings.codeMode ?? null }) });
    if (fork?.settings) return;
    if (model && !c.model) store.set('model', model);
    if (permissionMode && store.meta.mode !== permissionMode) store.set('permissionMode', permissionMode);
    if (claude && choices.codeMode) store.set('codeMode', true);
    return;
  }
  const own = isEngine(engine) ? ENGINES[engine].picks : null;
  if (own) {
    const c = choices[own] ?? {};
    const row = engineRow(engine!, c.model);
    if (permissionMode && store.meta.mode !== permissionMode) store.set('permissionMode', permissionMode);
    const effort = row ? keepEffort(row, c.effort) : c.effort;
    store.setMeta({ pick: c.model || null, effortPref: effort ?? null });
    if (c.model) store.set('model', c.model);
    if (effort) store.set('effort', effort);
    if (typeof c.fast === 'boolean' && !(c.fast && row?.supportsFastMode === false)) { store.set('fast', c.fast); store.setMeta({ fastPref: c.fast }); }
    return;
  }
  const model = choices.model ?? '';
  store.setMeta({ pick: model || null, effortPref: choices.effort ?? null, ultracode: !!choices.ultracode });
  if (model) store.set('model', model);
  if (choices.effort) store.set('effort', choices.effort);
  if (permissionMode) store.set('permissionMode', permissionMode);
  if (typeof choices.fast === 'boolean') { store.set('fast', choices.fast); store.setMeta({ fastPref: choices.fast }); }
  if (choices.ultracode) store.set('ultracode', true);
  // A new chat takes the choice. A reopened one keeps the tools it started with, and says so in its answer.
  if (choices.codeMode) store.set('codeMode', true);
}

// ---------- which engine a chat runs on, before it has opened ----------
// The open reply is what counts. Until it comes, this keeps the chip from showing the wrong maker for a moment.
const otherChats = new Map<string, Engine>(); // the chats that run on an engine other than Claude Code
/** The chat list as main last sent it: remember which chats run on another engine than Claude Code. */
export function rememberEngines(list: { id: string; engine?: string }[]) {
  for (const s of list) { if (isEngine(s.engine) && s.engine !== 'claude') otherChats.set(s.id, s.engine); else otherChats.delete(s.id); }
}
/** The engine a chat is about to open on: a saved chat's own, a new chat's from the maker you picked last (while the
 *  picker still has that maker's models: signed out of Codex, new chats are Claude chats again). */
export function expectedEngine(sessionId: string | null): Engine {
  if (!sessionId) return newChatEngine(choices.engine, listRead, isEngine(choices.engine) ? engineRows(choices.engine).length : 0);
  const live = chats.get(sessionId)?.engine;
  return otherChats.get(sessionId) ?? (isEngine(live) ? live : 'claude');
}

/** Things that drive Claude Code's own terminal screens have nothing to drive in a chat on another engine. True (with
 *  a quiet word) when this chat is one, so the caller stops there. */
export function claudeChatsOnly(meta: Pick<Meta, 'engine'>): boolean {
  if (meta.engine === 'claude') return false;
  toast('That one works in Claude chats.', { id: 'claude-only' });
  return true;
}
