// The new look (0.1.5), window side. renderer/index.html decides at boot: someone who used Canopy before it opens
// in the old look (root data-new-look), and the intro (components/canopy/new-look.tsx) shows the new one. Once shown,
// canopy.newLook is "seen". A few seconds after the intro, What's new (components/canopy/whats-new.tsx) opens once.
// What's new also opens once on its own after an update to the version it describes (lib/app-update.ts);
// canopy.whatsNew holds the last version it was shown for, so it never shows twice.
import { useSyncExternalStore } from 'react';

let open = false;
let releaseWelcome: 'idle' | 'film' | 'after-film' = 'idle';
const RELEASE_WELCOME_KEY = 'canopy.releaseWelcome';
const NOTES_AFTER_FILM_MS = 2500;
// The intro and What's new are still to come or on screen: from boot (when the intro is due) until What's new closes.
let welcoming = typeof document !== 'undefined' && !!document.documentElement.dataset.newLook;
const subs = new Set<() => void>();
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const set = (next: boolean) => { open = next; if (!next) welcoming = false; subs.forEach((fn) => fn()); };

export const useReleaseFilmOpen = () => useSyncExternalStore(subscribe, () => releaseWelcome === 'film');
export const useWhatsNewOpen = () => useSyncExternalStore(subscribe, () => open);
export const useWelcoming = () => useSyncExternalStore(subscribe, () => welcoming);
/** The version the What's new board describes. */
export const WHATS_NEW_VERSION = '0.1.6';
export function whatsNewSeen() { try { return localStorage.getItem('canopy.whatsNew') === WHATS_NEW_VERSION; } catch { return true; } }
export const openWhatsNew = () => {
  releaseWelcome = 'idle';
  try {
    localStorage.setItem('canopy.whatsNew', WHATS_NEW_VERSION);
    localStorage.removeItem(RELEASE_WELCOME_KEY);
  } catch { /* ignore */ }
  set(true);
};
export const closeWhatsNew = () => set(false);

export function markNewLookSeen() { try { localStorage.setItem('canopy.newLook', 'seen'); } catch { /* ignore */ } }

function pendingReleaseWelcome() {
  try { return localStorage.getItem(RELEASE_WELCOME_KEY); } catch { return null; }
}

export function hasPendingReleaseWelcome() {
  const pending = pendingReleaseWelcome();
  return pending === WHATS_NEW_VERSION || pending === `${WHATS_NEW_VERSION}:notes`;
}

export function rememberReleaseWelcome() {
  if (!whatsNewSeen() && !hasPendingReleaseWelcome()) {
    try { localStorage.setItem(RELEASE_WELCOME_KEY, WHATS_NEW_VERSION); } catch { /* ignore */ }
  }
}

/** When the app is ready after an update, show the film before the release notes. */
export function startReleaseWelcome() {
  if (open || releaseWelcome !== 'idle' || whatsNewSeen()) return;
  if (pendingReleaseWelcome() === `${WHATS_NEW_VERSION}:notes`) {
    openWhatsNew();
    return;
  }
  rememberReleaseWelcome();
  releaseWelcome = 'film';
  welcoming = true;
  subs.forEach((fn) => fn());
}

/** Remember that the film is behind you before yielding to the app for a moment. */
export function finishReleaseFilm() {
  if (releaseWelcome !== 'film') return;
  releaseWelcome = 'after-film';
  try { localStorage.setItem(RELEASE_WELCOME_KEY, `${WHATS_NEW_VERSION}:notes`); } catch { /* ignore */ }
  subs.forEach((fn) => fn());
  setTimeout(openWhatsNew, NOTES_AFTER_FILM_MS);
}

export function openWhatsNewAfterIntro() {
  if (hasPendingReleaseWelcome()) startReleaseWelcome();
  else openWhatsNew();
}
