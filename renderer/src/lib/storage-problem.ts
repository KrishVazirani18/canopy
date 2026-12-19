// Canopy's saved settings could not be read, or a save has not reached the disk yet (main.mjs, src/state-file.mjs).
// One toast says so for as long as it lasts, and goes when it is put right. Settings that could not be read are
// never saved over: Try Again reads them again (and Canopy restarts on them); one that could not be understood, and
// is safely copied aside, can be set aside with Start Fresh. A save that failed is tried again by main on its own.
import { toast } from 'sonner';
import { api, type StorageProblem } from './api';

const ID = 'storage-problem';

function show(p: StorageProblem | null) {
  if (!p) { toast.dismiss(ID); return; }
  const answer = (r: { ok: boolean; problem: StorageProblem | null } | { error: string }) => {
    if ('error' in r) toast.error('Canopy couldn’t try that', { id: `${ID}:error`, description: r.error });
    else if (!r.ok) show(r.problem);
  };
  toast.error(p.kind === 'unsaved' ? 'Settings not saved yet' : 'Canopy couldn’t read its settings', {
    id: ID, duration: Infinity, description: p.message,
    ...(p.kind !== 'unsaved' && { action: { label: 'Try Again', onClick: () => void api.storage?.retry().then(answer).catch(() => {}) } }),
    ...(p.canStartFresh && { cancel: { label: 'Start Fresh', onClick: () => void api.storage?.startFresh().then(answer).catch(() => {}) } }),
  });
}

/** Shows what main knows now, then every change. Returns the unsubscribe. */
export function followStorage(): () => void {
  const s = api.storage;
  if (!s) return () => {};
  s.get().then((p) => show(p && !('error' in p) ? p : null)).catch(() => {});
  return s.onProblem(show);
}
