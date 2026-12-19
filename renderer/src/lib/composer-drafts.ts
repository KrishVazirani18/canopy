import { draftAttachments } from './draft-attachments';
import { splitFiles } from './file-mentions';
import type { ImageAttachment } from './api';

/** Files attached to each chat's draft, by path (same day-long expiry as typed drafts). */
export const draftFiles = (() => {
  const KEY = 'canopy.draft-files';
  const MAX_AGE = 24 * 60 * 60 * 1000;
  let map: Record<string, { f: string[]; at: number }> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const now = Date.now();
    for (const [k, v] of Object.entries(raw as typeof map)) if (Array.isArray(v?.f) && now - v.at < MAX_AGE) map[k] = v;
  } catch { map = {}; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* full */ } };
  return {
    get: (k: string): string[] => [...(map[k]?.f ?? [])],
    set: (k: string, fs: string[]) => { if (fs.length) map[k] = { f: fs, at: Date.now() }; else if (map[k]) delete map[k]; else return; save(); },
  };
})();

/** Unsent drafts per chat, saved across restarts (localStorage, written at most every 300ms). */
export const drafts = (() => {
  // Each draft remembers when it was last edited; ones untouched for a day are dropped when Canopy opens, so
  // abandoned drafts don't pile up. (Older saves were plain strings: they count as fresh.)
  const KEY = 'canopy.drafts';
  const MAX_AGE = 24 * 60 * 60 * 1000; // a day
  type Entry = { t: string; at: number };
  let map: Record<string, Entry> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string | Entry>;
    const now = Date.now();
    for (const [k, v] of Object.entries(raw)) {
      const e = typeof v === 'string' ? { t: v, at: now } : v;
      if (e?.t && now - e.at < MAX_AGE) map[k] = e;
    }
  } catch { map = {}; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => { clearTimeout(timer); timer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* full */ } }, 300); };
  save(); // write back without the expired ones
  return {
    get: (k: string) => map[k]?.t ?? '',
    set: (k: string, v: string) => { if ((map[k]?.t ?? '') === v) return; if (v) map[k] = { t: v, at: Date.now() }; else delete map[k]; save(); },
  };
})();

/** Seed only the new chat's normal draft stores before it opens, so other panes keep their own drafts. */
export async function saveForkDraft(id: string, cwd: string, draft: { text: string; images: ImageAttachment[] }) {
  const key = `s:${id}`;
  const { text, files } = splitFiles(draft.text);
  drafts.set(key, text);
  draftFiles.set(key, files.map(f => f.startsWith('/') ? f : `${cwd}/${f}`));
  if (draft.images.length) await draftAttachments.set(key, draft.images);
}

/** A message that went back to a chat's message box: its words (with its files as @mentions) and images. */
export type ReturnedDraft = { text: string; images: ImageAttachment[] };
/** The window event a message box answers when a message comes back to the draft it shows (`taken`: it took it). */
export const DRAFT_RETURNED = 'canopy:draft-returned';
export type DraftReturnedDetail = ReturnedDraft & { key: string; taken: boolean };
// Images that came back to a draft whose box was not on screen, until that box is shown (takeReturnedImages). Their
// words go straight into the saved draft; images are kept by the box itself once it shows them (draft-attachments).
const returnedImages = new Map<string, ImageAttachment[]>();

/**
 * Put a message back in the message box of draft `key` (a chat's own: `s:<id>`), in front of what is already there:
 * one that could not be sent (its chat did not open, another took the screen, the engine turned it down), or that was
 * queued behind a reply you stopped. The box showing that draft takes it in place; with none showing it, it waits in
 * the chat's saved draft. Never into another chat's box.
 */
export function returnDraft(key: string | null | undefined, draft: ReturnedDraft) {
  if (!key || (!draft.text.trim() && !draft.images.length)) return;
  const detail: DraftReturnedDetail = { key, text: draft.text, images: draft.images, taken: false };
  try { window.dispatchEvent(new CustomEvent(DRAFT_RETURNED, { detail })); } catch { /* no window: saved below */ }
  if (detail.taken) return;
  const back = splitFiles(draft.text);
  const cur = drafts.get(key);
  drafts.set(key, cur.trim() ? (back.text ? `${back.text}\n\n${cur}` : cur) : back.text);
  if (back.files.length) { const have = draftFiles.get(key); draftFiles.set(key, [...back.files.filter((f) => !have.includes(f)), ...have]); }
  if (draft.images.length) returnedImages.set(key, [...draft.images, ...(returnedImages.get(key) ?? [])]);
}
/** Messages that came back to the message box, as one draft: oldest first, a blank line between them. */
export function joinReturned(list: ReturnedDraft[]): ReturnedDraft {
  return { text: list.map((m) => m.text).filter((t) => t.trim()).join('\n\n'), images: list.flatMap((m) => m.images ?? []) };
}
/** Images that came back to draft `key` while its box was not on screen (handed over once). */
export function takeReturnedImages(key: string): ImageAttachment[] {
  const list = returnedImages.get(key) ?? [];
  returnedImages.delete(key);
  return list;
}
