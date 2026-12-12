// What the Antigravity mock is showing: which view, which frame of it, how the maker is named and how its mark is
// drawn. Kept outside React so the Playground's toolbar and the mock (two separate trees) read the same thing, and
// started from the address, so every frame has a link: ?mock=antigravity&view=…&f=…&name=…&logo=…
import { useSyncExternalStore } from 'react';

export type View = 'onboarding' | 'accounts' | 'page' | 'menu' | 'usage' | 'move' | 'signin';
export type Naming = 'antigravity' | 'gemini' | 'google';
export type Look = 'mono' | 'color';
type Frame = { id: string; label: string };

/** Every view, its frames (the first is where it opens), in the order the toolbar lists them. */
export const VIEWS: { id: View; label: string; frames: Frame[] }[] = [
  { id: 'onboarding', label: 'Onboarding', frames: [
    { id: 'play', label: 'Play' }, { id: 'play-found', label: 'Play: already on this Mac' }, { id: 'play-fail', label: 'Play: install fails' },
    { id: 'pick', label: 'Nothing picked' }, { id: 'installing', label: 'Installing' }, { id: 'signin', label: 'Installed, sign in' },
    { id: 'waiting', label: 'Waiting for Google' }, { id: 'done', label: 'Signed in' }, { id: 'found', label: 'Already on this Mac' },
    { id: 'failed', label: 'Install failed' },
  ] },
  { id: 'accounts', label: 'Settings → Accounts', frames: STATES() },
  { id: 'page', label: 'Antigravity page', frames: STATES() },
  { id: 'menu', label: 'Model menu', frames: [
    { id: 'four', label: 'Four rows' }, { id: 'more', label: 'More models' }, { id: 'plan', label: 'Plan with Claude models' },
    { id: 'on-agy', label: 'Chat on Antigravity' },
  ] },
  { id: 'usage', label: 'Usage', frames: [{ id: 'open', label: 'Three makers' }, { id: 'hot', label: 'Near a limit' }, { id: 'attention', label: 'Signed out' }] },
  { id: 'move', label: 'Move a chat', frames: [{ id: 'claude', label: 'From Claude' }, { id: 'agy', label: 'From Antigravity' }, { id: 'lines', label: 'Handoff lines' }] },
  { id: 'signin', label: 'Sign-in sheet', frames: [
    { id: 'choose', label: 'Choose how' }, { id: 'cloud', label: 'Google Cloud: in agy' }, { id: 'cloud-done', label: 'Google Cloud: signed in' },
    { id: 'waiting', label: 'Waiting for the browser' }, { id: 'code', label: 'Paste a code' }, { id: 'failed', label: 'Failed' }, { id: 'done', label: 'Signed in' },
  ] },
];
function STATES(): Frame[] {
  return [
    { id: 'signedin', label: 'Signed in' }, { id: 'missing', label: 'Not on this Mac' }, { id: 'installing', label: 'Installing' },
    { id: 'signedout', label: 'Signed out' }, { id: 'update', label: 'Updating' }, { id: 'old', label: 'Too old' },
  ];
}

export type Mock = { view: View; frame: string; naming: Naming; look: Look };

const q = new URLSearchParams(location.search);
const pick = <T extends string>(v: string | null, all: readonly T[], fallback: T): T => (all.includes(v as T) ? (v as T) : fallback);
const view = pick(q.get('view'), VIEWS.map((v) => v.id), 'onboarding');
const framesOf = (v: View) => VIEWS.find((x) => x.id === v)!.frames;
let state: Mock = {
  view,
  frame: pick(q.get('f'), framesOf(view).map((f) => f.id), framesOf(view)[0].id),
  naming: pick(q.get('name'), ['antigravity', 'gemini', 'google'] as const, 'antigravity'),
  look: pick(q.get('logo'), ['mono', 'color'] as const, 'color'),
};
/** Was a frame asked for in the address? Then it is held still for a screenshot: no clocks, no timers. */
export const HELD = q.has('f');

const listeners = new Set<() => void>();
export function setMock(patch: Partial<Mock>) {
  const next = { ...state, ...patch };
  if (patch.view && patch.view !== state.view && !patch.frame) next.frame = framesOf(patch.view)[0].id;
  state = next;
  listeners.forEach((l) => l());
}
export const useMock = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);

/** How the maker reads where Canopy names makers (the model menu's group, "Move to …"). The tool keeps its own name,
 *  Antigravity, wherever a tool is named (Settings, Usage, the sign-in). */
export const MAKER_LABEL: Record<Naming, string> = { antigravity: 'Antigravity', gemini: 'Gemini', google: 'Google' };
