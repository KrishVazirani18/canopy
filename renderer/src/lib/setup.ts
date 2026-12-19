// Getting a Mac with no AI ready to its first message, window side. Canopy always opens, even with nothing installed
// or signed in; then it asks you to set one up, in a dialog over the app (components/canopy/setup-prompt.tsx), and
// does the work itself: installs the tool with its maker's own installer (src/installers.mjs) and opens its own
// sign-in inside Canopy. Nobody is sent to Terminal.
//
// The dialog shows once at launch and can be put off ("Not now"). Sending a message while nothing is ready brings it
// back (composer.tsx), and what you typed stays. Whether anything is ready is engine-rules.ts `needsSetup`, from what
// main said at launch and the list of accounts as it is now.
import { useSyncExternalStore } from 'react';
import type { EnvInfo } from './api';
import { useAccounts } from './accounts';
import { needsSetup } from './engine-rules';

type Snapshot = { env: EnvInfo | null; open: boolean };
let state: Snapshot = { env: null, open: true };
const subs = new Set<() => void>();
function set(patch: Partial<Snapshot>) {
  state = { ...state, ...patch };
  for (const f of subs) f();
}
const useSnapshot = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => state);

/** What main says about this Mac: at launch, and again after an install. */
export function noteSetupEnv(env: EnvInfo | null | undefined) {
  if (env) set({ env: { ...state.env, ...env } });
}

/** Whether nothing can answer a message yet, kept current. */
export function useNeedsSetup(): boolean {
  const { env } = useSnapshot();
  return needsSetup(env, useAccounts());
}

/** The dialog: what main says about this Mac, and whether it is up (it still only shows while setup is needed). */
export const useSetupPrompt = useSnapshot;

/** Bring the dialog back: a message was sent while nothing can answer it. */
export const askSetup = () => set({ open: true });
/** "Not now": the dialog goes until something is sent. */
export const putOffSetup = () => set({ open: false });
