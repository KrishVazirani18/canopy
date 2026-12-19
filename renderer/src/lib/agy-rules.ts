// Antigravity, the window's rules: what its sign-in sheet says in each state, what the row of its own login offers,
// how far an install has got in words, the line of its row in onboarding's Choose Other Providers, and how the Usage
// popover groups its limits. The state itself comes from main (agy's own sign-in, `agy login`; Google's installer).
// Plain TypeScript with no run-time imports, so it is tested in node as it is (src/core/test/unit/agy-rules.test.mjs).
//
// The sign-in is agy's own. Nothing here asks for a name or a password: in the no-browser sign-in the code Google shows
// is pasted into agy's prompt in the sheet and written to agy, never kept by Canopy. Google's page stays with main.
import type { Account, AgyLogin, UsageWindow } from './api';
import { systemWords } from './platform.ts'; // with its extension: node runs this file as it is, in the tests

/** The label everywhere a sign-in is offered: the tool being signed in to. */
export const AGY_SIGN_IN = 'Sign in to Antigravity';
/** About how big Google's installer is, for the line before it starts. What it really is comes with the download. */
export const AGY_INSTALL_MB = 275;
/** The quiet line at the foot of a small sign-in sheet. */
export const KEPT_BY_AGY = 'Antigravity keeps the login. Canopy never sees your password.';

/**
 * The sheet. `wide`: the no-browser sign-in, with agy's prompt in it and a close button at the corner. `line` is the
 * one sentence under the title, `detail` agy's own words when a sign-in failed, `waiting` the line beside the spinner,
 * `problem` what is said instead of it when a pasted code was not taken, `note` a quiet line at the bottom. `asks`:
 * agy is asking for the code now (the prompt takes typing). `signedIn`: it ended well. `cancel`: it can still be
 * called off. `reopen`: the page can be opened again. `useCode`: "Use a Code Instead" is offered; `useBrowser`: the
 * way back from the code. `close`: the label of the button that puts the sheet away. `retry`: "Try Again" is offered.
 */
export type AgySheet = {
  wide: boolean; title: string; line: string; detail: string | null; waiting: string | null; problem: string | null; note: string | null;
  asks: boolean; signedIn: boolean; cancel: boolean; reopen: boolean; useCode: boolean; useBrowser: boolean; close: string | null; retry: boolean;
};

/** What the sheet shows for main's state, or null for no sheet. The account is named by its plan only. */
export function agySheet(login: Partial<AgyLogin> | null | undefined): AgySheet | null {
  if (!login || typeof login.phase !== 'string' || login.phase === 'idle') return null;
  const base: Omit<AgySheet, 'line'> = {
    wide: false, title: AGY_SIGN_IN, detail: null, waiting: null, problem: null, note: null,
    asks: false, signedIn: false, cancel: false, reopen: false, useCode: false, useBrowser: false, close: null, retry: false,
  };
  const reopen = login.canReopen === true;
  // The no-browser sign-in, while it is under way: agy's prompt, in the wider sheet, until it has ended.
  if (login.mode === 'code' && (login.phase === 'starting' || login.phase === 'waiting' || login.phase === 'checking')) {
    const asks = login.phase !== 'checking' && login.needsCode === true;
    const code = { ...base, wide: true, line: 'Antigravity runs its own sign-in here. Canopy never sees your password.', asks, reopen };
    if (login.phase === 'checking') return { ...code, waiting: 'Checking with Antigravity…' };
    return { ...code, waiting: asks ? 'Waiting for you to sign in…' : 'Starting Antigravity’s sign-in…', problem: asks && login.message ? login.message : null, cancel: true, useBrowser: true };
  }
  switch (login.phase) {
    case 'starting':
      return { ...base, line: 'Google’s sign-in page opens in your browser.', waiting: 'Opening it…', note: KEPT_BY_AGY, cancel: true, useCode: true };
    case 'waiting':
      return { ...base, line: 'Your browser opened Google’s sign-in page.', waiting: 'Waiting for you to sign in there…', note: KEPT_BY_AGY, cancel: true, reopen, useCode: true };
    case 'checking':
      return { ...base, line: 'Your browser opened Google’s sign-in page.', waiting: 'Checking with Antigravity…', note: KEPT_BY_AGY };
    case 'done':
      return { ...base, title: 'Signed in to Antigravity', line: agyDoneLine(login), signedIn: true, close: 'Done' };
    case 'failed':
      return { ...base, line: login.message || 'The sign-in was not finished.', detail: login.detail || null, close: 'Close', retry: login.canSignIn === true };
    default: return null;
  }
}

/** The line under "Signed in to Antigravity": the project and how it is billed for a Google Cloud sign-in, else the
 *  plan agy named, else that it is signed in. */
export function agyDoneLine(o: { via?: string | null; project?: string | null; plan?: string | null } | null | undefined): string {
  if (o?.via === 'cloud') return ['Google Cloud', o.project, 'Pay as you go'].filter(Boolean).join(' · ');
  return (typeof o?.plan === 'string' && o.plan.trim()) || `Antigravity is signed in on this ${systemWords().computer}.`;
}

// ---------- signing in with a Google Cloud project ----------

/** The two ways to sign in, as the first page of the sheet offers them: a Google account's plan (`agy login`, in the
 *  browser), or a Google Cloud project (agy's own screen, in the sheet). */
export const AGY_WAYS = Object.freeze({
  google: { title: 'Google account', line: 'Your Google AI plan and its limits' },
  cloud: { title: 'Google Cloud project', line: 'Pay as you go, billed to the project and its credits' },
});
/** The small line under the Cloud sign-in's "Signed in": what pay as you go means here. */
export const AGY_CLOUD_NOTE = 'Billed to the project, so there are no limits. Canopy counts what each chat costs.';

/** How agy is signed in now, in a few words, for the question before replacing it: the project, the plan, or neither. */
export function agySignedInAs(current: { via?: string | null; plan?: string | null; project?: string | null } | null | undefined): string {
  if (current?.via === 'cloud') return current.project ? `the Google Cloud project ${current.project}` : 'a Google Cloud project';
  return typeof current?.plan === 'string' && current.plan.trim() ? `a Google account (${current.plan.trim()})` : 'a Google account';
}

/** The question before replacing the sign-in agy has now. agy has one login for the Mac: the terminal's changes too. */
export function agyReplaceLine(current: { via?: string | null; plan?: string | null; project?: string | null } | null | undefined): string {
  return `Antigravity is signed in with ${agySignedInAs(current)}. Signing in with a Google Cloud project replaces that sign-in, here and in the terminal.`;
}

const settled = (a: Pick<Account, 'state'>) => a.state !== 'unknown' && a.state !== 'checking';

/** The sign-in button on the row of Antigravity's own login: its label, or null. As Codex's (codex-login-rules). */
export function agyRowSignIn(a: Pick<Account, 'engine' | 'state' | 'kind'> & { found?: boolean }, login: Partial<AgyLogin> | null | undefined): string | null {
  if (a.engine !== 'antigravity' || a.kind === 'key' || a.found === false || a.state === 'ok' || !settled(a) || login?.canSignIn !== true) return null;
  return 'Sign in…';
}

/** Can this account be signed out of from here? The login agy itself holds, while agy is on this Mac and no sign-in or
 *  sign-out is under way. A Gemini key pasted into Canopy is removed, never signed out of. */
export function agyRowSignOut(a: Pick<Account, 'engine' | 'state' | 'kind'> & { found?: boolean }, login: Partial<AgyLogin> | null | undefined): boolean {
  return a.engine === 'antigravity' && a.kind !== 'key' && a.found !== false && a.state !== 'signed-out' && settled(a)
    && login?.installed === true && login.phase === 'idle' && login.signingOut !== true;
}

/** Settings lists no login of agy's own: is that because agy is here and says nobody is signed in? Then the list
 *  shows one row that says so and offers the sign-in. `own`: how many of agy's own logins are listed. `signedIn`:
 *  what main last said (the login state, else the window's launch check). */
export function agyShowSignedOut(own: number, installed: boolean, signedIn: boolean | null | undefined): boolean {
  return own === 0 && installed && signedIn === false;
}

// ---------- installing ----------

const mb = (bytes: number) => Math.max(0, Math.round(bytes / 1_000_000));

/** The second line while Google's installer runs: how far the download has got, then that it is being put in place.
 *  Nothing heard from the installer yet (main may never say how far it is): only that it is downloading, with no
 *  number made up. `total` null with some bytes heard: the size it usually is. */
export function installLine(done: number, total: number | null): string {
  const known = !!total && total > 0;
  if (known && done >= total) return 'Installing…';
  if (!known && !(done > 0)) return 'Downloading from Google…';
  const all = known ? mb(total) : AGY_INSTALL_MB;
  return `Downloading from Google · ${Math.min(mb(done), all)} of ${all} MB`;
}
/** How far the bar under an install is, 0 to 1, or null when the installer has said nothing of it (the bar sweeps
 *  instead, as Setup's does for an install that can't say). Unknown size with some bytes heard: the usual one. */
export function installProgress(done: number, total: number | null): number | null {
  const known = !!total && total > 0;
  if (!known && !(done > 0)) return null;
  const all = known ? total : AGY_INSTALL_MB * 1_000_000;
  return Math.max(0, Math.min(1, done / all));
}

// ---------- onboarding: Choose Other Providers ----------

/** Where Antigravity's row stands. `off`: not picked. `signin`: on this Mac, waiting for the sign-in button. */
export type ProviderPhase = 'off' | 'installing' | 'unpacking' | 'signin' | 'waiting' | 'done' | 'failed';

/** The row's second line for where it stands. `found`: it was already on this Mac before it was picked. */
export function providerLine(phase: ProviderPhase, o: { version?: string | null; plan?: string | null; found?: boolean; done?: number; total?: number | null }): string {
  const v = o.version ? ` · ${o.version}` : '';
  switch (phase) {
    case 'installing': return installLine(o.done ?? 0, o.total ?? null);
    case 'unpacking': return 'Installing…';
    case 'failed': return 'Couldn’t install it. Check your connection.';
    case 'signin': return o.found ? `Already on your ${systemWords().computer}${v}` : `Installed${v}`;
    case 'waiting': return 'Finish in your browser…';
    case 'done': return o.plan ? `Signed in · ${o.plan}` : 'Signed in';
    default: return 'Google’s coding agent, with Gemini models';
  }
}
/** The words beside Continue. */
export function providerHelper(phase: ProviderPhase): string {
  if (phase === 'failed') return 'You can finish this later in Settings.';
  if (phase === 'done') return 'Antigravity’s models will be in your model menu.';
  return 'You can add these any time in Settings.';
}
/** Where a picked row goes next. A click on a row that is not signed in yet takes it back (`off`); signed in, or
 *  waiting on the browser, it stays. Picking: straight to the sign-in when agy is already here, else the install. */
export function pickProvider(phase: ProviderPhase, installed: boolean): ProviderPhase {
  if (phase === 'waiting' || phase === 'done') return phase;
  if (phase !== 'off') return 'off';
  return installed ? 'signin' : 'installing';
}

// ---------- the Usage popover ----------

/** A window's name under its group's heading: main names each for its group too ("Gemini 5-hour limit", for the notice
 *  that says which limit was reached), and under "Gemini models" that is said once already. Anything else as it is. */
export function groupLabel(label: string, group: string | null | undefined): string {
  const lead = typeof group === 'string' ? group.replace(/\s+models?$/i, '').trim() : '';
  if (!lead || typeof label !== 'string' || !label.toLowerCase().startsWith(`${lead.toLowerCase()} `)) return label;
  const rest = label.slice(lead.length + 1).trim();
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : label;
}

/** An account's limits in the groups they count ("Gemini models", "Claude and GPT models"), in the order they come.
 *  Windows with no group come first, under no name. One group of all of them, unnamed, when none has a group. */
export function usageGroups(windows: readonly UsageWindow[] | null | undefined): { name: string | null; windows: UsageWindow[] }[] {
  const out: { name: string | null; windows: UsageWindow[] }[] = [];
  for (const w of Array.isArray(windows) ? windows : []) {
    if (!w || typeof w !== 'object') continue;
    const name = typeof w.group === 'string' && w.group.trim() ? w.group.trim() : null;
    let g = out.find((x) => x.name === name);
    if (!g) { g = { name, windows: [] }; if (name === null) out.unshift(g); else out.push(g); }
    g.windows.push(w);
  }
  return out;
}
