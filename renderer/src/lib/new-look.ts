// The new look (0.1.5), window side. renderer/index.html decides at boot: someone who used Canopy before it opens
// in the old look (root data-new-look), and the intro (components/canopy/new-look.tsx) shows the new one. Once shown,
// canopy.newLook is "seen". A few seconds after the intro, What's new (components/canopy/whats-new.tsx) opens once.
import { useSyncExternalStore } from 'react';

let open = false;
// The intro and What's new are still to come or on screen: from boot (when the intro is due) until What's new closes.
let welcoming = typeof document !== 'undefined' && !!document.documentElement.dataset.newLook;
const subs = new Set<() => void>();
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const set = (next: boolean) => { open = next; if (!next) welcoming = false; subs.forEach((fn) => fn()); };

export const useWhatsNewOpen = () => useSyncExternalStore(subscribe, () => open);
export const useWelcoming = () => useSyncExternalStore(subscribe, () => welcoming);
export const openWhatsNew = () => set(true);
export const closeWhatsNew = () => set(false);

export function markNewLookSeen() { try { localStorage.setItem('canopy.newLook', 'seen'); } catch { /* ignore */ } }
