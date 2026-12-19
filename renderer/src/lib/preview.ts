// Document preview, the window's half (main's is src/preview.mjs): which file each chat has open beside it, and which
// files a turn made.
//
// A file opens three ways:
//   - by itself, when a turn ends having made or changed a document (a PDF, a Word or PowerPoint file, a picture).
//     Canopy reads the turn's own steps: the files it wrote or edited, the files its commands and scripts name. A chat
//     where you closed the preview stays closed; its cards still open it.
//   - when the model calls show_file (src/core/show-file.mjs), which can also name a page.
//   - when you click a file's card under a reply.
// Pages (HTML), Markdown, CSV and text never open by themselves: in a project they are usually code and notes. Their
// cards open them.
import { useSyncExternalStore } from 'react';
import { isRecord, readStored } from './stored.ts';
import type { Item, ToolItem } from './store';
import type { PreviewKind } from './api';
import { SHOW_FILE_TOOL, SHOW_TOOL, editStats } from '@/components/canopy/tool-details';

export { SHOW_FILE_TOOL };

const KINDS: Record<string, PreviewKind> = {
  pdf: 'pdf',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', avif: 'image',
  docx: 'office', doc: 'office', rtf: 'office', pptx: 'office', ppt: 'office', xlsx: 'office', xls: 'office',
  pages: 'office', key: 'office', numbers: 'office', odt: 'office', odp: 'office', ods: 'office',
  html: 'html', htm: 'html', md: 'markdown', markdown: 'markdown', csv: 'table', tsv: 'table', txt: 'text',
  mp4: 'video', mov: 'video', m4v: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', ogg: 'audio',
};
const EXT_RE = Object.keys(KINDS).join('|');

export const extOf = (file: string) => (/\.([A-Za-z0-9]+)$/.exec(file)?.[1] ?? '').toLowerCase();
export const kindOf = (file: string): PreviewKind | null => KINDS[extOf(file)] ?? null;
/** Kinds that open by themselves when a turn makes one. */
export const OPENS_ITSELF = new Set<PreviewKind>(['pdf', 'office', 'image']);
export const baseName = (file: string) => file.split('/').filter(Boolean).at(-1) ?? file;

// A path in a command, a script or a reply: quoted (it may hold spaces), or bare up to the next space.
const QUOTED = new RegExp(`["'\`]([^"'\`\\n]{1,300}?\\.(?:${EXT_RE}))["'\`]`, 'gi');
const BARE = new RegExp(`(?:^|[\\s=(\\[>:,])((?:~|\\.{1,2})?\\/?[^\\s"'\`()<>|;,\\[\\]{}*?$]{0,300}?\\.(?:${EXT_RE}))(?=$|[\\s"'\`),;:\\]}>]|\\.(?:\\s|$))`, 'gi');
const SCAN_CAP = 20_000;

function namesIn(text: string, out: Set<string>) {
  const s = text.length > SCAN_CAP ? text.slice(0, SCAN_CAP) : text;
  for (const m of s.matchAll(QUOTED)) out.add(m[1]);
  for (const m of s.matchAll(BARE)) if (!/^[a-z]+:\/\//i.test(m[1])) out.add(m[1]);
}

const strings = (v: unknown, out: string[] = [], depth = 0): string[] => {
  if (depth > 3) return out;
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v.slice(0, 50)) strings(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v).slice(0, 50)) strings(x, out, depth + 1);
  return out;
};

/**
 * The files a turn may have made, for main to check (src/preview.mjs files()): `named` when a step gave that exact
 * file (an edit, show_file), the rest only mentioned in a command, a script, a result or the reply.
 */
export function turnCandidates(items: Item[]): { path: string; named: boolean }[] {
  const named = new Set<string>();
  const mentioned = new Set<string>();
  const walk = (list: Item[]) => {
    for (const it of list) {
      const own = namesOf(it);
      if (own) { own.named.forEach((p) => named.add(p)); own.mentioned.forEach((p) => mentioned.add(p)); }
      if (it.t === 'tool' && it.children.length) walk(it.children);
    }
  };
  walk(items);
  return [...[...named].map((path) => ({ path, named: true })), ...[...mentioned].filter((p) => !named.has(p)).map((path) => ({ path, named: false }))];
}

// One step's names, worked out once: a finished step never changes, and a long chat redraws every turn on each update.
const cache = new WeakMap<Item, { named: string[]; mentioned: string[] }>();
function namesOf(it: Item): { named: string[]; mentioned: string[] } | null {
  if (it.t !== 'assistant' && it.t !== 'tool') return null;
  const settled = it.t === 'assistant' ? !it.streaming : it.status !== 'running' && it.status !== 'approval' && !it.streaming;
  const hit = cache.get(it);
  if (hit) return hit;
  const named = new Set<string>();
  const mentioned = new Set<string>();
  if (it.t === 'assistant') namesIn(it.text, mentioned);
  else {
    const edit = editStats(it.name, it.input);
    if (edit && it.status === 'done') named.add(edit.file);
    if (it.name === SHOW_FILE_TOOL && typeof it.input.path === 'string') named.add(it.input.path);
    for (const str of strings(it.input)) namesIn(str, mentioned);
    if (it.result) namesIn(it.result, mentioned);
  }
  const out = { named: [...named], mentioned: [...mentioned] };
  if (settled) cache.set(it, out);
  return out;
}

/** Whether a turn showed a widget: what it put in front of the user, so no file opens beside it by itself. */
export const showedWidget = (items: Item[]) => items.some((it) => it.t === 'tool' && it.name === SHOW_TOOL && it.status === 'done' && !it.isError);

/** The show_file calls of a turn that went through, in order. */
export const showCalls = (items: Item[]) => items.filter((it): it is ToolItem =>
  it.t === 'tool' && it.name === SHOW_FILE_TOOL && it.status === 'done' && !it.isError && typeof it.input.path === 'string');

// ---- which file each chat has open ----

/** What a chat has open. `before`: show the version kept at or before this time (a card under an older reply); null
 *  follows the file as it changes. `page`: a page to go to (PDF), with `seq` so asking for the same page again works. */
export type Shown = { path: string; before: number | null; page?: number; seq: number };
type State = { byChat: Record<string, Shown | undefined>; closed: Record<string, true | undefined>; width: number };

const KEY = 'canopy.preview';
const saved: Record<string, unknown> = readStored(KEY, (v) => (isRecord(v) ? v : undefined), () => ({}));
let state: State = {
  byChat: isRecord(saved.byChat) ? saved.byChat as State['byChat'] : {}, closed: isRecord(saved.closed) ? saved.closed as State['closed'] : {},
  width: typeof saved.width === 'number' ? saved.width : 0.46,
};
let seq = 0;
const subs = new Set<() => void>();
const save = () => {
  // The latest 40 chats are enough to come back to; the rest are let go.
  const keys = Object.keys(state.byChat).slice(-40);
  const byChat = Object.fromEntries(keys.map((k) => [k, state.byChat[k]]));
  const closed = Object.fromEntries(Object.keys(state.closed).slice(-200).map((k) => [k, true]));
  try { localStorage.setItem(KEY, JSON.stringify({ byChat, closed, width: state.width })); } catch { /* full */ }
};
const set = (next: Partial<State>) => { state = { ...state, ...next }; save(); subs.forEach((f) => f()); };

export const MIN_WIDTH = 0.28;
export const MAX_WIDTH = 0.7;

export const preview = {
  get: () => state,
  /** Opens `path` beside chat `chat`. `auto`: a turn made it, so it opens only if you have not closed this chat's preview. */
  show(chat: string, path: string, opts: { before?: number | null; page?: number; auto?: boolean } = {}) {
    if (opts.auto && state.closed[chat]) return;
    const { [chat]: _, ...rest } = state.byChat;
    const closed = { ...state.closed };
    delete closed[chat];
    set({ byChat: { ...rest, [chat]: { path, before: opts.before ?? null, page: opts.page, seq: ++seq } }, closed });
  },
  close(chat: string) {
    if (!state.byChat[chat]) return;
    set({ byChat: { ...state.byChat, [chat]: undefined }, closed: { ...state.closed, [chat]: true } });
  },
  /** Steps to another kept version (`before`: its time; null for the file as it is now). */
  version(chat: string, before: number | null) {
    const cur = state.byChat[chat];
    if (cur) set({ byChat: { ...state.byChat, [chat]: { ...cur, before, page: undefined } } });
  },
  setWidth(width: number) { set({ width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)) }); },
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
};

export function usePreview() {
  return useSyncExternalStore(preview.subscribe, preview.get);
}
