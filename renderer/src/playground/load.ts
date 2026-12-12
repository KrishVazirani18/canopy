// The Playground and its mocks are a file of their own, so the app people run never loads them. This is the small
// part the app itself carries: fetching that file (main.tsx does, before the first render, and only when Canopy runs
// from source), a place to find it afterwards, and the key a reload reads before any of it is there.
type PlaygroundModule = typeof import('./playground');
let loaded: PlaygroundModule | null = null;

export const WORKSPACE_KEY = 'canopy.playground.workspace';

/** Whether a reload should come back into a live workspace preview. */
export const resumeWorkspacePreview = () => !!window.canopy?.dev && sessionStorage.getItem(WORKSPACE_KEY) === '1';

/** Fetches the Playground. Null when it cannot be had (a mock that does not load): the app still opens, without it. */
export const loadPlayground = (): Promise<PlaygroundModule | null> => import('./playground').then(
  (mod) => (loaded = mod ?? null), // nothing at all when index.html's reload-once net has already taken a stale file's error
  (err) => { console.error('The Playground did not load, so Canopy opens without it:', err); return null; },
);

/** The Playground once it has been fetched. Null in the released app, which never fetches it. */
export const playground = () => loaded;
