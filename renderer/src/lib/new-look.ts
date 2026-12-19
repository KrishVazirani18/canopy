// The new look (0.1.5), window side. renderer/index.html decides at boot: someone who used Canopy before it opens
// in the old look (root data-new-look), and the intro (components/canopy/new-look.tsx) shows the new one. Once shown,
// canopy.newLook is "seen". A few seconds after the intro, What's new (components/canopy/whats-new.tsx) opens once.
// What's new also opens once on its own after an update to the version it describes (lib/app-update.ts);
// canopy.whatsNew holds the last version it was shown for, so it never shows twice.
import { useSyncExternalStore } from 'react';

let open = false;
const PENDING_WHATS_NEW_KEY = 'canopy.pendingWhatsNew';
// The intro and What's new are still to come or on screen: from boot (when the intro is due) until What's new closes.
let welcoming = typeof document !== 'undefined' && !!document.documentElement.dataset.newLook;
const subs = new Set<() => void>();
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const set = (next: boolean) => { open = next; if (!next) welcoming = false; subs.forEach((fn) => fn()); };

export const useWhatsNewOpen = () => useSyncExternalStore(subscribe, () => open);
export const useWelcoming = () => useSyncExternalStore(subscribe, () => welcoming);
/** The version the What's new board describes. */
export const WHATS_NEW_VERSION = '0.1.7';
export function whatsNewSeen() { try { return localStorage.getItem('canopy.whatsNew') === WHATS_NEW_VERSION; } catch { return true; } }
export const openWhatsNew = () => {
  if (open || whatsNewSeen()) {
    if (!open) set(false);
    return;
  }
  try {
    localStorage.setItem('canopy.whatsNew', WHATS_NEW_VERSION);
    localStorage.removeItem(PENDING_WHATS_NEW_KEY);
  } catch { /* ignore */ }
  set(true);
};
export const closeWhatsNew = () => set(false);

export function markNewLookSeen() { try { localStorage.setItem('canopy.newLook', 'seen'); } catch { /* ignore */ } }

export function hasPendingWhatsNew() {
  try { return !whatsNewSeen() && localStorage.getItem(PENDING_WHATS_NEW_KEY) === WHATS_NEW_VERSION; } catch { return false; }
}

export function rememberWhatsNew() {
  if (!whatsNewSeen()) {
    try { localStorage.setItem(PENDING_WHATS_NEW_KEY, WHATS_NEW_VERSION); } catch { /* ignore */ }
  }
}
