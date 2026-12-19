// Antigravity, window side: is it on this Mac, its sign-in (agy's own, run by main), and installing it from a click.
//
//   noteEnv(env)              what main said at launch (and after a check or an install): where agy is, its version,
//                             whether it is signed in. The App calls it whenever it is handed an EnvInfo.
//   useAgy()                  all of it, kept current: presence, the sign-in sheet's state, an install under way
//   agyPresent()              is Antigravity on this Mac (everything of it but onboarding's offer and Settings' Install
//                             is drawn only then)
//   installAntigravity()      Google's installer, through main (`setup.install('antigravity')`). Only ever called from a
//                             person's click: onboarding's Choose Other Providers, Settings' Install.
//   signInToAntigravity()     the sheet, on its first page: how do you pay for Gemini? A Google account (agy's own
//                             `agy login`, in the browser) or a Google Cloud project (agy's own screen, in the sheet)
//   signInToAntigravity('browser')   straight to `agy login`: agy opens Google's page; the sheet follows
//   signInWithGoogleCloud()   straight to the Cloud sign-in: main runs agy's own screen in a terminal in the sheet
//   codeSignInToAntigravity()   the same, without the browser handing it back (`agy login --no-browser`): main opens
//                             Google's page, and the code it shows is pasted into agy's prompt in the sheet
//   enterAgyCode(text)        that code, handed to agy (main writes it to agy and nowhere else)
//   cancel / reopen / dismiss / signOutOfAntigravity
//
// The sheet (components/canopy/agy-signin.tsx) shows itself from this state, wherever the sign-in was asked for.
// Nothing here throws. A call that fails leaves the last state in place and says so in one quiet line.
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { api, type AgyCloud, type AgyCloudReply, type AgyLogin, type AgyLoginReply, type EnvInfo } from './api';
import { loadModels } from './engines';
import { systemWords } from './platform';

/** An install of Antigravity that a click started. `done`/`total`: bytes, while the installer says (total null:
 *  not known). `error`: why it stopped, in words. */
export type AgyInstall = { phase: 'idle' | 'installing' | 'failed' | 'done'; done: number; total: number | null; error: string | null };

export type AgyState = {
  /** Where agy is on this Mac; null when it is not here (or main has not said). */
  path: string | null;
  version: string | null;
  /** Whether agy says someone is signed in (null: not known). The sign-in's own state, when there is one, is newer. */
  signedIn: boolean | null;
  /** The plan agy is signed in with ("Google AI Pro"), when it says. Never an address. */
  plan: string | null;
  /** The folder Antigravity keeps its setup in. */
  dir: string | null;
  /** The sign-in sheet's state, from main; null until main has answered (and on a build without it). */
  login: AgyLogin | null;
  /** The sheet is on its first page, asking how you pay for Gemini. */
  choosing: boolean;
  /** The Google Cloud sign-in's state, from main; null until main has answered (and on a build without it). */
  cloud: AgyCloud | null;
  install: AgyInstall;
  /** A screen shows the browser sign-in in a row of its own (onboarding's Choose Other Providers): the sheet stays
   *  away for it. How many such screens are up. */
  inline: number;
};

const CLOUD_NAME = 'Google Cloud';
const IDLE: AgyInstall = { phase: 'idle', done: 0, total: null, error: null };
let state: AgyState = { path: null, version: null, signedIn: null, plan: null, dir: null, login: null, choosing: false, cloud: null, install: IDLE, inline: 0 };
let seen = -1; // main's count for the login state on screen
let seenCloud = -1; // and for the Cloud sign-in's
let following = false;
const subs = new Set<() => void>();
function set(patch: Partial<AgyState>) {
  state = { ...state, ...patch };
  for (const f of subs) f();
}

/** What main said about agy in an EnvInfo (launch, a check, an install). Only what it says is taken: a launch check
 *  that has not reached agy yet leaves the rest as it was. */
export function noteEnv(env: Partial<EnvInfo> | null | undefined) {
  if (!env || typeof env !== 'object') return;
  const patch: Partial<AgyState> = {};
  if ('agyPath' in env) patch.path = env.agyPath || null;
  if ('agyVersion' in env) patch.version = env.agyVersion || null;
  if ('agySignedIn' in env) patch.signedIn = env.agySignedIn ?? null;
  if ('agyDir' in env) patch.dir = env.agyDir || null;
  if (Object.keys(patch).length) set(patch);
}

function setLogin(r: AgyLoginReply | null | undefined) {
  if (!r || 'error' in r && r.error || typeof r.phase !== 'string') return; // a failed read leaves the last state in place
  if (typeof r.rev === 'number') { if (r.rev < seen) return; seen = r.rev; }
  const login: AgyLogin = {
    phase: r.phase, mode: r.mode === 'code' || r.mode === 'browser' ? r.mode : null, needsCode: r.needsCode === true, canReopen: r.canReopen === true,
    message: r.message ?? null, detail: r.detail ?? null,
    installed: r.installed === true, signedIn: r.signedIn ?? null, canSignIn: r.canSignIn === true, signingOut: r.signingOut === true,
    plan: typeof r.plan === 'string' && r.plan.trim() ? r.plan.trim() : null,
    via: r.via === 'cloud' || r.via === 'google' ? r.via : null,
    project: r.via === 'cloud' && typeof r.project === 'string' && r.project.trim() ? r.project.trim() : null,
  };
  const patch: Partial<AgyState> = { login };
  // What the sign-in says about agy is newer than the launch's word.
  if (login.signedIn !== null) patch.signedIn = login.signedIn;
  // A Google Cloud project has no plan: it is named for what it is, wherever a plan's name would be.
  if (login.plan) patch.plan = login.plan;
  else if (login.via === 'cloud' && login.signedIn === true) patch.plan = CLOUD_NAME;
  const wasIn = state.signedIn === true;
  set(patch);
  // Signed in just now: its models are there to list.
  if (!wasIn && state.signedIn === true) loadModels();
}
const read = () => { api.agyLogin?.state().then(setLogin).catch(() => {}); };

const CLOUD_PHASES = ['idle', 'starting', 'confirm', 'leaving', 'ready', 'running', 'checking', 'done', 'failed'];
const via = (v: unknown) => (v === 'cloud' || v === 'google' ? v : null);
const words = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
function setCloud(r: AgyCloudReply | null | undefined) {
  if (!r || 'error' in r && r.error || typeof r.phase !== 'string' || !CLOUD_PHASES.includes(r.phase)) return;
  if (typeof r.rev === 'number') { if (r.rev < seenCloud) return; seenCloud = r.rev; }
  const c = r.current && typeof r.current === 'object' ? r.current : null;
  set({ cloud: {
    id: typeof r.id === 'string' ? r.id : null, phase: r.phase, message: r.message ?? null,
    current: c ? { via: via(c.via), plan: words(c.plan), project: words(c.project) } : null,
    via: via(r.via), project: words(r.project), plan: words(r.plan),
  } });
}

// Read once and follow main, from the first time anything on screen needs it.
function follow() {
  if (following) return;
  following = true;
  read();
  (api.agyLogin?.onState ?? api.agyLogin?.onChanged)?.(setLogin);
  api.agyCloud?.state().then(setCloud).catch(() => {});
  api.agyCloud?.onState(setCloud);
  api.accounts?.onChanged(read);
  api.setup?.onProgress?.((p) => {
    if (p?.engine !== 'antigravity' || state.install.phase !== 'installing') return;
    set({ install: { ...state.install, done: Number(p.done) || 0, total: typeof p.total === 'number' && p.total > 0 ? p.total : null } });
  });
}

/** For a screen that shows agy's browser sign-in in a row of its own: while it is up, the sheet is not drawn for that
 *  sign-in, and one that has ended is put away (the row says how it went). The code sign-in still has its sheet. */
export function useInlineAgySignIn() {
  useEffect(() => {
    set({ inline: state.inline + 1 });
    return () => { set({ inline: Math.max(0, state.inline - 1) }); };
  }, []);
}

/** Everything about Antigravity on this Mac, kept current. */
export function useAgy(): AgyState {
  return useSyncExternalStore((cb) => { follow(); subs.add(cb); return () => { subs.delete(cb); }; }, () => state);
}
/** The same, outside React. */
export const agyState = (): AgyState => state;
/** Is Antigravity on this Mac? */
export const agyPresent = (): boolean => !!state.path;
/** Is it on this Mac, kept current. */
export function useAgyPresent(): boolean {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, agyPresent);
}

/**
 * Install Antigravity with Google's own installer, through main. Call it only from a click that asks for it.
 * Resolves to whether agy is on this Mac afterwards. An install already under way is not started twice.
 */
export async function installAntigravity(): Promise<boolean> {
  if (state.install.phase === 'installing') return false;
  if (!api.setup) { toast('Antigravity can’t be installed from here.'); return false; }
  follow();
  set({ install: { phase: 'installing', done: 0, total: null, error: null } });
  try {
    const r = await api.setup.install('antigravity');
    if (r && 'ok' in r && r.ok) {
      noteEnv(r.env);
      set({ install: { ...state.install, phase: 'done' } });
      read();
      loadModels();
      return true;
    }
    set({ install: { ...state.install, phase: 'failed', error: (r as { error?: string })?.error ?? 'Couldn’t install it.' } });
  } catch (e) {
    set({ install: { ...state.install, phase: 'failed', error: String((e as Error)?.message ?? e) } });
  }
  return false;
}
/** Put a finished or failed install's state away (the row goes back to offering it). */
export function clearInstall() { if (state.install.phase !== 'installing') set({ install: IDLE }); }

const said = (r: { error?: string } | null | undefined, fallback: string) => { if (r?.error) toast(fallback); };

/** Sign in to Antigravity. Without `mode` (every place that offers the sign-in): the sheet opens on its first page,
 *  how you pay for Gemini, and the choice there starts the sign-in. With one: start agy's own sign-in, or switch the
 *  one under way: agy opens Google's page in the browser (`browser`), or prints it and asks for the code Google shows
 *  (`code`). The sheet follows. */
export async function signInToAntigravity(mode?: 'browser' | 'code'): Promise<void> {
  follow();
  if (!api.agyLogin) { toast('Antigravity’s sign-in isn’t available in this build.'); return; }
  // A build without the Cloud sign-in has only the one way: no question to ask.
  if (!mode && api.agyCloud) { set({ choosing: true }); return; }
  await startSignIn(mode ?? 'browser');
}

async function startSignIn(mode: 'browser' | 'code'): Promise<void> {
  if (!api.agyLogin) return;
  try {
    const r = await api.agyLogin.start(mode);
    setLogin(r);
    if (r?.code === 'not-installed') toast(`Antigravity isn’t installed on this ${systemWords().computer}.`);
    else if (r?.code === 'busy') toast('Antigravity is still signing out. Try again in a moment.');
    else if (r?.ok === false && r.code !== 'signed-in') toast('The sign-in could not be started.');
    else said(r, 'The sign-in could not be started.');
  } catch { toast('The sign-in could not be started.'); }
}

/** The first page's answer. The page stays until main has said where the sign-in stands, so the sheet never blinks
 *  out between the two. */
export async function chooseAgySignIn(way: 'google' | 'cloud'): Promise<void> {
  try {
    if (way === 'cloud') await signInWithGoogleCloud();
    else await startSignIn('browser');
  } finally { set({ choosing: false }); }
}
/** Put the first page away without signing in. */
export function closeAgyChoice() { set({ choosing: false }); }

/** Sign in with a Google Cloud project: main asks agy who is signed in, then runs agy's own screen in the sheet. */
export async function signInWithGoogleCloud(): Promise<void> {
  follow();
  if (!api.agyCloud) { toast('Signing in with Google Cloud isn’t available in this build.'); return; }
  try {
    const r = await api.agyCloud.begin();
    setCloud(r);
    if (r?.code === 'not-installed') toast(`Antigravity isn’t installed on this ${systemWords().computer}.`);
    else if (r?.code === 'busy') toast('Antigravity is still signing in or out. Try again in a moment.');
    else if (r?.ok === false && r.phase !== 'failed') toast('The sign-in could not be started.');
  } catch { toast('The sign-in could not be started.'); }
}
/** "Continue" over the sign-in agy has now: main signs it out (the terminal's agy too), then agy's screen starts. */
export async function replaceAgySignIn(): Promise<void> {
  try { setCloud(await api.agyCloud?.replace()); } catch { toast('Antigravity could not be signed out.'); }
}
/** Call the Cloud sign-in off: main stops agy. */
export async function cancelAgyCloud(): Promise<void> {
  try { setCloud(await api.agyCloud?.cancel()); } catch { /* the sheet stays; Close can be pressed again */ }
}
/** Put the Cloud sign-in's sheet away once it is over. */
export async function dismissAgyCloud(): Promise<void> {
  try { setCloud(await api.agyCloud?.dismiss()); } catch { /* nothing to do */ }
}

/** The sign-in without the browser handing it back: agy prints Google's page and asks for the code there. */
export const codeSignInToAntigravity = () => signInToAntigravity('code');

/** Hand agy the code Google showed, as pasted into its prompt in the sheet. Resolves to whether agy took it in (whether
 *  Google accepts it comes after, in the sheet's state). Nothing of it is kept here. */
export async function enterAgyCode(text: string): Promise<boolean> {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t || !api.agyLogin) return false;
  try { const r = await api.agyLogin.code(t); setLogin(r); return r?.ok !== false; } catch { return false; }
}

/** Call the sign-in off. */
export async function cancelAgySignIn(): Promise<void> {
  try { setLogin(await api.agyLogin?.cancel()); } catch { /* the sheet stays; Cancel can be pressed again */ }
}

/** Open Google's page again, for a tab that was closed. Main keeps the page and opens it; the window never has it. */
export async function reopenAgySignIn(): Promise<void> {
  try {
    const r = await api.agyLogin?.reopen?.();
    setLogin(r);
    if (!r || r.ok === false) toast('The page could not be opened again.');
  } catch { toast('The page could not be opened again.'); }
}

/** Put the sheet away once the sign-in is over. */
export async function dismissAgySignIn(): Promise<void> {
  try {
    if (api.agyLogin?.dismiss) setLogin(await api.agyLogin.dismiss());
    else if (state.login) set({ login: { ...state.login, phase: 'idle' } });
  } catch { /* nothing to do */ }
}

/** Sign agy out on this Mac. Call it only from the confirmation that says what that means. Resolves to whether it was. */
export async function signOutOfAntigravity(): Promise<boolean> {
  try {
    const r = await api.agyLogin?.signOut(true);
    if (r?.ok) { set({ signedIn: false, plan: null }); read(); loadModels(); return true; }
    toast(r?.message ?? 'Antigravity could not be signed out.');
  } catch { toast('Antigravity could not be signed out.'); }
  return false;
}
