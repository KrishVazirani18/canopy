import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Columns2Icon, PlusIcon, Rows2Icon, SquareTerminalIcon, Trash2Icon, XIcon } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { termTheme } from './terminal-view';
import { TitleBarButton } from './title-bar';

type Direction = 'columns' | 'rows';
type Shell = ReturnType<typeof createShell>;
type Group = { direction: Direction; shells: Shell[] };
type Drawer = { open: boolean; height: number; active: Shell; groups: Group[]; nextNumber: number };

const MIN_HEIGHT = 124;
const MAX_HEIGHT = 520;
const DEFAULT_HEIGHT = 236;
const drawers = new Map<string, Drawer>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const notify = () => { for (const fn of listeners) fn(); };
const save = (key: string, drawer: Drawer) => { drawers.set(key, drawer); notify(); };
const update = (key: string, change: (drawer: Drawer) => Drawer) => {
  const drawer = drawers.get(key);
  if (drawer) save(key, change(drawer));
};

export function projectTerminalKey(cwd: string | null, sessionId: string | null, draftId: string) {
  return cwd ? JSON.stringify([cwd, sessionId ? 'chat' : 'draft', sessionId ?? draftId]) : null;
}

export function useProjectTerminalOpen(key: string | null) {
  return useSyncExternalStore(subscribe, () => key ? drawers.get(key)?.open === true : false);
}

export function toggleProjectTerminal(key: string, cwd: string) {
  const drawer = drawers.get(key);
  if (drawer) { save(key, { ...drawer, open: !drawer.open }); return; }
  const first = createShell(cwd, 1);
  save(key, { open: true, height: DEFAULT_HEIGHT, active: first, groups: [{ direction: 'columns', shells: [first] }], nextNumber: 2 });
}

function discard(key: string) {
  const drawer = drawers.get(key);
  if (!drawer) return;
  drawers.delete(key);
  for (const group of drawer.groups) for (const shell of group.shells) shell.dispose();
  notify();
}

// The emulator owns the scrollback and follows its shell across drawer closes, chat changes and panes.
function createShell(cwd: string, number: number) {
  const id = crypto.randomUUID();
  const label = `Shell ${number}`;
  let runtime: { term: Terminal; fit: FitAddon; cleanup: () => void } | null = null;
  let disposed = false;

  function attach(host: HTMLDivElement) {
    const bridge = api.projectTerminal;
    if (disposed || !bridge) return;
    const first = !runtime;
    if (!runtime) {
      const fontFamily = getComputedStyle(document.documentElement).getPropertyValue('--font-meta').trim() || 'Menlo, monospace';
      const term = new Terminal({ fontFamily, fontSize: 12, cursorBlink: true, minimumContrastRatio: 4.5, theme: termTheme(host), scrollback: 2000, disableStdin: true });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host);
      term.textarea?.setAttribute('aria-label', label);
      const offData = bridge.onData(({ id: from, data }) => { if (id === from) term.write(data); });
      const offExit = bridge.onExit(({ id: from, exitCode }) => {
        if (id !== from) return;
        term.options.disableStdin = true;
        term.writeln(`\r\n\x1b[2m[Shell exited${exitCode ? ` with code ${exitCode}` : ''}]\x1b[0m`);
      });
      term.onData((data) => bridge.input(id, data));
      term.onResize(({ cols, rows }) => bridge.resize(id, cols, rows));
      runtime = { term, fit, cleanup: () => { offData(); offExit(); term.dispose(); } };
    }
    const { term, fit } = runtime;
    if (term.element?.parentElement !== host && term.element) host.append(term.element);
    const resize = () => { if (term.element?.parentElement === host && host.clientWidth && host.clientHeight) fit.fit(); };
    resize();
    term.refresh(0, term.rows - 1);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    const theme = () => { term.options.theme = termTheme(host); };
    theme();
    window.addEventListener('canopy:theme', theme);
    if (first) {
      const failed = (message: string) => { if (!disposed) term.writeln(message); };
      void bridge.start(id, cwd, term.cols, term.rows).then((result) => {
        if (disposed) return;
        if (result?.ok) term.options.disableStdin = false;
        else failed(result?.error ?? 'Couldn’t start the terminal.');
      }, () => failed('Couldn’t start the terminal.'));
    }
    return () => { observer.disconnect(); window.removeEventListener('canopy:theme', theme); };
  }

  return {
    id, label, attach,
    focus: () => runtime?.term.focus(),
    dispose: () => {
      disposed = true;
      if (!runtime) return;
      runtime.cleanup();
      runtime = null;
      void api.projectTerminal?.close(id).catch(() => {});
    },
  };
}

function ShellViewport({ shell, focused, activate }: { shell: Shell; focused: boolean; activate: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const shouldFocus = useRef(focused);
  useLayoutEffect(() => { shouldFocus.current = focused; if (focused) shell.focus(); }, [focused, shell]);
  useEffect(() => {
    let gone = false;
    let detach: (() => void) | undefined;
    const mount = () => {
      if (!gone && host.current) {
        detach = shell.attach(host.current);
        if (shouldFocus.current) shell.focus();
      }
    };
    if (document.fonts.check('12px "Geist Mono"')) mount();
    else void document.fonts.load('12px "Geist Mono"').then(mount, mount);
    return () => { gone = true; detach?.(); };
  }, [shell]);
  return (
    <div className="min-h-0 min-w-0 flex-1 bg-card px-3.5 py-2.5" onFocus={activate} onClick={() => shell.focus()}>
      <div ref={host} className="size-full bg-inherit" />
    </div>
  );
}

export function ProjectTerminalDrawer({ cwd, sessionId, draftId, visible, focused }: {
  cwd: string | null; sessionId: string | null; draftId: string; visible: boolean; focused: boolean;
}) {
  const key = projectTerminalKey(cwd, sessionId, draftId);
  const draftKey = projectTerminalKey(cwd, null, draftId);
  const drawer = useSyncExternalStore(subscribe, () => key ? drawers.get(key) : undefined);
  const drag = useRef<{ height: number; y: number } | null>(null);
  const section = useRef<HTMLElement>(null);
  const labelId = useId();
  // The draft's first message assigns a saved chat id. Move its live shells along with it.
  useLayoutEffect(() => {
    if (!sessionId || !key || !draftKey) return;
    const draft = drawers.get(draftKey);
    if (!draft) return;
    if (drawers.has(key)) { discard(draftKey); return; }
    drawers.delete(draftKey);
    save(key, draft);
  }, [draftKey, key, sessionId]);
  useEffect(() => () => { if (draftKey) discard(draftKey); }, [draftKey]);
  if (!visible || !cwd || !key || !drawer?.open) return null;

  const group = drawer.groups.find((item) => item.shells.includes(drawer.active))!;
  const hasRail = drawer.groups.length > 1 || group.shells.length > 1;
  const activate = (shell: Shell) => { if (shell !== drawers.get(key)?.active) update(key, (now) => ({ ...now, active: shell })); };
  const hide = () => {
    update(key, (now) => ({ ...now, open: false }));
    document.getElementById('project-terminal-toggle')?.focus({ preventScroll: true });
  };
  const add = (direction?: Direction) => {
    const shell = createShell(cwd, drawer.nextNumber);
    const groups = direction
      ? drawer.groups.map((item) => item === group ? { direction, shells: [...item.shells, shell] } : item)
      : [...drawer.groups, { direction: 'columns' as const, shells: [shell] }];
    save(key, { ...drawer, groups, active: shell, nextNumber: drawer.nextNumber + 1 });
  };
  const close = (shell: Shell) => {
    shell.dispose();
    const groups = drawer.groups.map((item) => ({ ...item, shells: item.shells.filter((child) => child !== shell) })).filter((item) => item.shells.length > 0);
    if (!groups.length) {
      drawers.delete(key);
      notify();
      document.getElementById('project-terminal-toggle')?.focus({ preventScroll: true });
      return;
    }
    const sameGroup = groups.find((item) => item.shells.some((child) => group.shells.includes(child)));
    const next = (sameGroup ?? groups[Math.min(drawer.groups.indexOf(group), groups.length - 1)]).shells[0];
    save(key, { ...drawer, groups, active: drawer.active === shell ? next : drawer.active });
  };
  const resize = (height: number) => {
    const available = Math.floor((section.current?.parentElement?.clientHeight ?? MAX_HEIGHT) * 0.72);
    const max = Math.max(MIN_HEIGHT, Math.min(available, MAX_HEIGHT));
    update(key, (now) => ({ ...now, height: Math.max(MIN_HEIGHT, Math.min(max, height)) }));
  };

  return (
    <section ref={section} data-project-terminal aria-labelledby={labelId} className="relative flex max-h-[72%] shrink-0 flex-col border-t border-hairline bg-card" style={{ height: drawer.height }}>
      <div role="separator" aria-label="Resize terminal" aria-orientation="horizontal" aria-valuemin={MIN_HEIGHT} aria-valuemax={MAX_HEIGHT} aria-valuenow={drawer.height}
        tabIndex={0} className="absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize touch-none focus-visible:outline-none
          after:absolute after:inset-x-0 after:bottom-1/2 after:h-px after:transition-colors
          hover:after:bg-foreground/25 active:after:bg-foreground/40 focus-visible:after:h-0.5 focus-visible:after:bg-foreground/60"
        onPointerDown={(e) => { drag.current = { y: e.clientY, height: section.current?.getBoundingClientRect().height ?? drawer.height }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (drag.current) resize(drag.current.height + drag.current.y - e.clientY); }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); resize((section.current?.getBoundingClientRect().height ?? drawer.height) + (e.key === 'ArrowUp' ? 24 : -24)); } }} />
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-hairline bg-sidebar px-2">
        <div className="flex min-w-0 items-center gap-2 pl-1.5 text-small">
          <SquareTerminalIcon className="size-4 shrink-0 text-muted-foreground" /><span id={labelId}>Terminal</span>
          <span className="truncate text-faint" title={cwd} dir="rtl"><bdi>{cwd}</bdi></span>
        </div>
        <div className="flex shrink-0 gap-0.5">
          <TitleBarButton label="Split side by side" onClick={() => add('columns')}><Columns2Icon className="size-3.5" /></TitleBarButton>
          <TitleBarButton label="Split stacked" onClick={() => add('rows')}><Rows2Icon className="size-3.5" /></TitleBarButton>
          <TitleBarButton label="New terminal" onClick={() => add()}><PlusIcon className="size-4" /></TitleBarButton>
          {!hasRail && <TitleBarButton label="Close terminal session" onClick={() => close(drawer.active)}><Trash2Icon className="size-3.5" /></TitleBarButton>}
          <TitleBarButton label="Hide terminal drawer" onClick={hide}><XIcon className="size-3.5" /></TitleBarButton>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className={cn('flex min-w-0 flex-1 divide-hairline', group.direction === 'rows' ? 'flex-col divide-y' : 'divide-x')}>
          {group.shells.map((shell) => <ShellViewport key={shell.id} shell={shell} focused={focused && shell === drawer.active} activate={() => activate(shell)} />)}
        </div>
        {hasRail && <div aria-label="Terminal sessions" className="w-[min(144px,36%)] shrink-0 overflow-auto border-l border-hairline bg-sidebar p-1.5">
          {drawer.groups.map((item) => <div key={item.shells[0].id} className="border-b border-hairline py-0.5 last:border-b-0">
            {item.shells.map((shell) => <div key={shell.id} className={cn('flex items-center rounded-md', drawer.active === shell && 'bg-sidebar-accent')}>
              <button type="button" aria-pressed={drawer.active === shell} onClick={() => { activate(shell); shell.focus(); }} className="flex h-7 min-w-0 flex-1 items-center gap-1.5 px-1.5 text-left text-small hover:text-foreground">
                <SquareTerminalIcon className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{shell.label}</span>
              </button>
              <button type="button" title={`Close ${shell.label}`} aria-label={`Close ${shell.label}`} onClick={() => close(shell)} className="grid size-6 shrink-0 place-items-center text-muted-foreground hover:text-foreground"><XIcon className="size-3" /></button>
            </div>)}
          </div>)}
        </div>}
      </div>
    </section>
  );
}
