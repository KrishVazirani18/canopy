// Playground: for designing Canopy itself (opened with ⌘⇧P). Each mock in ./mocks is a real
// Canopy screen built from the app's own components with sample data, so a design is seen at true size, type and
// motion, not as a web imitation. Edits hot-reload, and the Playground stays open (and on the same mock) across reloads.
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { XIcon } from 'lucide-react';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';

type Mock = { title: string; note?: string; workspace?: boolean; Toolbar?: () => ReactNode; default: () => ReactNode };
const mods = import.meta.glob('./mocks/*.tsx', { eager: true }) as Record<string, Mock>;
const allMocks = Object.entries(mods).map(([path, m]) => ({ id: path.replace(/^.*\/|\.tsx$/g, ''), ...m })).sort((a, b) => a.id.localeCompare(b.id));
// Settled designs still open from review links and the widget eval harness.
const settled = new Set([
  'chrome-connect', 'compacting-line', 'import-past-chats', 'link-confirm', 'paper-dark',
  'show-widgets', 'theme-switch', 'themes', 'widgets-next', 'working-line-icons',
  // Superseded by newer studies.
  'composer-studies', 'manager-canvas', 'manager-work-map',
]);
const query = new URLSearchParams(location.search);
const linkedId = query.get('mock') ?? query.get('playground');
const mocks = allMocks.filter(m => !settled.has(m.id) || m.id === linkedId);
const KEY = 'canopy.playground';
const WORKSPACE_KEY = 'canopy.playground.workspace';

export const resumeWorkspacePreview = () => !!window.canopy?.dev && sessionStorage.getItem(WORKSPACE_KEY) === '1';

/** A standalone workspace mock opens the normal app with the Playground's exit control. */
export function openWorkspaceMock(id: string) {
  if (!mocks.some(m => m.id === id && m.workspace)) return false;
  localStorage.setItem(KEY, id);
  ui.set({ view: 'playground' });
  return true;
}

/** One mock alone, filling the window with no Playground bar (?mock=<id>), for showing it as it would really appear. */
export function BareMock({ id }: { id: string }) {
  const Body = allMocks.find((m) => m.id === id)?.default;
  return <div className="relative h-screen w-screen overflow-hidden bg-background text-foreground">{Body ? <Body /> : null}</div>;
}

export function Playground({ workspace, onWorkspace, onExit }: {
  workspace: ReactNode; onWorkspace: (active: boolean) => void; onExit: () => void;
}) {
  const [id, setId] = useState(() => {
    const saved = localStorage.getItem(KEY);
    return mocks.find(m => m.id === saved)?.id ?? mocks[0]?.id;
  });
  const mock = mocks.find(m => m.id === id);
  const live = !!mock?.workspace;
  useLayoutEffect(() => {
    // A reload can retire the live workspace preview that was on screen.
    if (!live && sessionStorage.getItem(WORKSPACE_KEY) === '1') {
      sessionStorage.removeItem(WORKSPACE_KEY);
      ui.set({ view: 'playground' });
    }
    onWorkspace(live);
    if (!live) return;
    sessionStorage.setItem(WORKSPACE_KEY, '1');
    return () => sessionStorage.removeItem(WORKSPACE_KEY);
  }, [live, onWorkspace]);
  const pick = (next: string) => {
    if (next === id) return;
    if (live && !mocks.find(m => m.id === next)?.workspace) ui.set({ view: 'playground' });
    setId(next); localStorage.setItem(KEY, next);
  };
  const Body = mock?.default;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn('flex h-11 shrink-0 items-center gap-1.5 border-hairline bg-sidebar px-3', live ? 'order-last border-t' : 'border-b')}>
        <span className="mr-2 text-small font-semibold text-brand">Playground</span>
        {live ? <select aria-label="Playground preview" value={mock.id} onChange={e => pick(e.target.value)}
          className="mr-auto rounded-md border border-hairline bg-card px-2 py-1 text-small text-foreground">
          {mocks.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
        </select> : <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {mocks.map((m) => (
            <button key={m.id} onClick={() => pick(m.id)}
              className={cn('h-7 shrink-0 rounded-md px-2.5 text-small transition-colors', m.id === mock?.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>{m.title}</button>
          ))}
        </div>}
        {mock?.Toolbar && <mock.Toolbar />}
        {mock?.note && <span className="hidden max-w-[40%] truncate text-small text-faint lg:block" title={mock.note}>{mock.note}</span>}
        <button onClick={onExit} className="ml-2 flex h-7 items-center gap-1 rounded-md px-2 text-small text-muted-foreground hover:bg-accent hover:text-foreground">
          <XIcon className="size-3.5" />Exit
        </button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {Body ? <Body /> : <p className="p-8 text-faint">No mocks yet.</p>}
        {live && workspace}
      </div>
    </div>
  );
}
