// Whether the first run (onboarding, then the tour) is behind you: state.json `onboarded`.
//
// A new install says `onboarded: false` before anything else is saved, so a first run quit at any step (with its
// accounts, upkeep and window already saved) runs again at the next launch. Only `true`, saved when the tour ends,
// puts it behind you. A state.json with no `onboarded` at all is a profile from before this was recorded, settled
// once: one that shows the app was used (a project, a last folder or chat) is from before onboarding existed and
// counts as done; any other was a first run quit by a Canopy that recorded nothing, and runs it.

/**
 * What to record as state.json is read (src/state-file.mjs `onLoad`), or null when nothing needs recording.
 * @param {object} state
 * @param {{ fresh: boolean }} info  `fresh`: there was no state.json at all
 * @param {string} [platform]
 * @returns {{ onboarded: boolean, windowsWelcomePending?: boolean } | null}
 */
export function onboardingOnLoad(state, { fresh }, platform = process.platform) {
  if (fresh) return { onboarded: false, ...(platform === 'win32' && { windowsWelcomePending: true }) };
  if (typeof state?.onboarded === 'boolean') return null;
  const used = (Array.isArray(state?.projects) && state.projects.length > 0) || !!state?.lastFolder || !!state?.lastSession;
  return { onboarded: used };
}
