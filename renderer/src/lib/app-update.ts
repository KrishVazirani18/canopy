// Canopy's own updates, window side: the status main keeps (src/core/app-update.mjs), followed live, and the quiet
// toast when an update just went in. The words are in app-update-words.ts.
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { api, type AppUpdateStatus, type PendingWork } from './api';
import { updateToast } from './app-update-words';
import { hasPendingReleaseWelcome, rememberReleaseWelcome, startReleaseWelcome, WHATS_NEW_VERSION, whatsNewSeen } from './new-look';

let status: AppUpdateStatus | null = null;
const subs = new Set<() => void>();
// "Canopy updated" waits until you are in: the app loaded, and the new look's intro and What's new behind you (App
// calls allowUpdateToast then). A note that arrives before that is held and shown at that moment. An update to the
// version What's new describes opens What's new instead (once), a moment after you are in.
type Note = NonNullable<AppUpdateStatus['note']>;
let toastsAllowed = false;
let heldNote: Note | null = null;
let lastNote = '';
const RELEASE_WELCOME_AFTER_MS = 1200;
const showNote = (n: Note) => {
  if (n.kind === 'updated' && n.version === WHATS_NEW_VERSION) {
    if (!whatsNewSeen()) setTimeout(startReleaseWelcome, RELEASE_WELCOME_AFTER_MS);
    return;
  }
  const t = updateToast(n);
  toast(t.title, { id: t.id, description: t.description });
};
export function allowUpdateToast() {
  if (toastsAllowed) return;
  toastsAllowed = true;
  if (heldNote) { showNote(heldNote); heldNote = null; }
  else if (hasPendingReleaseWelcome()) setTimeout(startReleaseWelcome, RELEASE_WELCOME_AFTER_MS);
}

function set(next: AppUpdateStatus | { error: string } | null | undefined) {
  if (!next || !('supported' in next)) return; // main could not answer: what was known stands
  status = next;
  for (const f of subs) f();
  // The same note can come twice: sent as the window loaded, and in the answer to its first ask (src/main.mjs).
  if (next.note && `${next.note.kind} ${next.note.version}` !== lastNote) {
    lastNote = `${next.note.kind} ${next.note.version}`;
    if (next.note.kind === 'updated' && next.note.version === WHATS_NEW_VERSION) rememberReleaseWelcome();
    if (toastsAllowed) showNote(next.note); else heldNote = next.note;
  }
}

/** Null until main has answered, and in a main without an updater. */
export function useAppUpdate(): AppUpdateStatus | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => status);
}

// What a restart would cut off, as main counts it (working, waiting on you, helpers, queued follow-ups): the Update
// ready card and "Update required" show this, and main alone decides when a restart may go.
const NOTHING: PendingWork = { chats: [], working: 0, waiting: 0, queued: 0, helpers: 0, count: 0 };
let pending: PendingWork = NOTHING;
const pendingSubs = new Set<() => void>();
function setPending(next: PendingWork | { error: string } | null | undefined) {
  if (!next || !('chats' in next) || !Array.isArray(next.chats)) return;
  pending = next;
  for (const f of pendingSubs) f();
}
export function usePendingWork(): PendingWork {
  return useSyncExternalStore((cb) => { pendingSubs.add(cb); return () => { pendingSubs.delete(cb); }; }, () => pending);
}

/** Load the status and follow its changes. */
export function startAppUpdate(): () => void {
  api.pendingWork?.().then(setPending).catch(() => {});
  const offPending = api.onPendingWork?.(setPending) ?? (() => {});
  // Tolerates a bridge without the updater (an older main, or the UI harness): nothing to follow then.
  if (typeof api.appUpdate?.status !== 'function') return offPending;
  api.appUpdate.status().then(set).catch(() => {});
  const off = typeof api.appUpdate.onStatus === 'function' ? api.appUpdate.onStatus(set) : () => {};
  return () => { off(); offPending(); };
}

export const appUpdate = {
  check: () => api.appUpdate?.check?.().then(set).catch(() => {}) ?? Promise.resolve(),
  download: () => api.appUpdate?.download?.().then(set).catch(() => {}) ?? Promise.resolve(),
  setAuto: (on: boolean) => api.appUpdate?.setAuto?.(on).then(set).catch(() => {}) ?? Promise.resolve(),
  installRequired: (opts?: { retry?: boolean }) => api.appUpdate?.installRequired?.(opts).then(set).catch(() => {}) ?? Promise.resolve(),
  cancelRequired: () => api.appUpdate?.cancelRequired?.().then(set).catch(() => {}) ?? Promise.resolve(),
};
