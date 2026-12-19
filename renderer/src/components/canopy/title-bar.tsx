// Full-width window toolbar: traffic lights + sidebar toggle on the left,
// the chat title centred over <main>, the panel toggle on the right. Sidebar and content sit below it,
// so the window buttons never collide with anything. On Windows the window's buttons are on the right instead
// (minimise, maximise, close, drawn by Windows: lib/window-controls.ts): the left needs no room, and the right end keeps
// their width clear.
// The title box always starts at the rail edge and is shifted on the `translate` property (GPU, no
// re-layout) by half the sidebar delta, in sync with App's 240ms curtain. The inspector is an overlay,
// so it never moves the title.
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowRightLeftIcon, BarChart3Icon, CheckIcon, ChevronDownIcon, CopyIcon, ExternalLinkIcon, FolderIcon, FolderPlusIcon, GaugeIcon, LayoutGridIcon, PanelLeftIcon,
  PanelRightIcon, PencilIcon, PlusIcon, SquareTerminalIcon,
} from 'lucide-react';
import { MAX_PANES, useMultiInfo } from './multi-view';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useStore } from '@/lib/store';
import { useModels } from '@/lib/engines';
import { ENGINES, makerOf } from '@/lib/engine-registry';
import { useAgyPresent } from '@/lib/antigravity';
import { MakerLogo } from './maker-logo';
import { canMove, moveItem, moveLine, moveTargets } from '@/lib/move';
import { feature } from '@/lib/telemetry';
import { chatRuns } from './controls';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ui, useUi } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { SIDEBAR_FULL, SIDEBAR_RAIL } from './sidebar';
import { projectName } from '@/lib/project-name';
import { isMac, shortcut } from '@/lib/platform';
import { ChatUsagePopover } from './usage-popover';

export function TitleBarButton({ label, kbd, active, children, className, ...buttonProps }: React.ComponentPropsWithRef<'button'> & { label: string; kbd?: string; active?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" {...buttonProps} aria-label={label} className={cn('relative z-10 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-hover hover:text-foreground [-webkit-app-region:no-drag]', active && 'text-foreground', className)}>{children}</button>
      </TooltipTrigger>
      <TooltipContent>{label}{kbd && <Kbd>{kbd}</Kbd>}</TooltipContent>
    </Tooltip>
  );
}


export function DetachHomeButton({ onClick }: { onClick: () => void }) {
  return <TitleBarButton label="Detach Home" onClick={onClick}><ExternalLinkIcon className="size-4" /></TitleBarButton>;
}

/** What the project name at the top can switch to: your projects, no project, or a new one. */
export type ProjectMenu = { dirs: string[]; current: string | null; chatsDir: string | null; empty: boolean; onPick: (dir: string) => void; onAdd: () => void };
const dirName = (d: string) => projectName(d);

/** Click the project name: pick another project. A new chat moves there; a chat with messages can't move, so the
 *  menu says "New chat in" and starts one there instead. */
function ProjectSwitch({ name, menu }: { name: string; menu: ProjectMenu }) {
  const here = (d: string) => d === menu.current;
  // The folder an untouched chat is already in is not a pick.
  const pick = (d: string) => { if (menu.empty && here(d)) return; feature('folder_picked'); menu.onPick(d); };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={menu.empty ? `Choose project, ${name}` : 'Switch project'}
        className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-muted-foreground outline-none hover:bg-sidebar-hover hover:text-foreground data-[state=open]:bg-sidebar-hover data-[state=open]:text-foreground [-webkit-app-region:no-drag]">
        {menu.empty && <FolderIcon className="size-3.5 shrink-0" aria-hidden />}
        <span className="max-w-[16rem] truncate">{name}</span>
        {menu.empty && <ChevronDownIcon className="size-3 shrink-0 text-faint" aria-hidden />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" sideOffset={6} className="w-60" onCloseAutoFocus={(e) => e.preventDefault()}>
        {!menu.empty && <DropdownMenuLabel className="text-small font-normal text-muted-foreground">New chat in</DropdownMenuLabel>}
        {menu.dirs.map((d) => (
          <DropdownMenuItem key={d} onSelect={() => pick(d)} title={d}>
            <span className="min-w-0 flex-1 truncate">{dirName(d)}</span>
            {menu.empty && here(d) && <CheckIcon className="size-3.5 text-muted-foreground" />}
          </DropdownMenuItem>
        ))}
        {menu.chatsDir && (
          <DropdownMenuItem onSelect={() => pick(menu.chatsDir!)}>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">No project</span>
            {menu.empty && here(menu.chatsDir) && <CheckIcon className="size-3.5 text-muted-foreground" />}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={menu.onAdd}><FolderPlusIcon />Add project…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Chat menu: the chat's name and what's running it, then the actions. Context, cost and time live in Stats. Anything not known yet is simply left out, never shown as a dash.
// "Move to OpenAI" / "Move to Claude" carries the chat to another maker (lib/move.ts), on your last pick for that
// maker: one item per maker with models to offer, so with two makers there is one. It is the same as picking that
// model's row under the message box, which is what it asks the composer to do. With Antigravity on this Mac there
// can be two: each item is then led by its maker's mark (one arrows icon would not tell them apart), and the menu
// is a little wider, for "Continues in Gemini 4 Neon with this chat’s context".
function ChatMenu({ title, project, onRename, disabled }: { title: string; project: string | null; onRename: () => void; disabled?: boolean }) {
  const store = useStore();
  const { meta } = store;
  const runs = chatRuns(meta); // the chat's own maker: its model and its effort, as on the composer's chip
  useModels(); // the other makers' rows may arrive after this menu was first drawn
  const moves = (disabled ? [] : moveTargets(store)).map((to) => ({ to, movable: canMove(store, to.engine) })).filter((m) => m.movable !== 'no');
  const three = useAgyPresent() || meta.engine === 'antigravity' || moves.some((m) => m.to.engine === 'antigravity');
  return (
    <ContextMenu>
      <ContextMenuTrigger disabled={disabled}
        className={cn('flex h-7 min-w-0 items-center px-1.5 font-medium text-foreground', !disabled && '[-webkit-app-region:no-drag]')}>
        <span key={title} className="truncate enter-fade [animation-duration:220ms]">{title}</span>
      </ContextMenuTrigger>
      {/* Wide enough for the longest second line ("Continues in GPT-6.1-Sol with this chat’s context"). */}
      <ContextMenuContent className={cn(three ? 'w-[22rem]' : 'w-80', 'p-1.5')} onCloseAutoFocus={(e) => e.preventDefault()}>
        <div className="px-2 pt-1.5 pb-2">
          <div className="truncate text-ui font-medium">{title}</div>
          <div className="mt-0.5 truncate text-small text-muted-foreground">
            {runs.model}{runs.effort ? ` · ${runs.effort}` : ''}{project ? ` · ${project}` : ''}
          </div>
        </div>
        <ContextMenuSeparator />
        {/* Menu items in Title Case, as macOS menus are; the gray second lines stay sentences. Grouped: the chat itself,
            looking into it, moving it. */}
        <ContextMenuItem onSelect={() => setTimeout(onRename, 0)}><PencilIcon />Rename</ContextMenuItem>
        {meta.sessionId && <ContextMenuItem onSelect={() => { void navigator.clipboard.writeText(meta.sessionId!).then(() => toast('Chat ID copied', { id: 'chat-id' })); }}><CopyIcon />Copy Chat ID</ContextMenuItem>}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => ui.openTab('stats')}><BarChart3Icon />Stats</ContextMenuItem>
        {/* The terminal is Claude Code's own: a chat on an engine without one has none to open. */}
        {ENGINES[meta.engine].terminal && <ContextMenuItem onSelect={() => ui.openTab('terminal')}><SquareTerminalIcon />Continue in Claude Code</ContextMenuItem>}
        {moves.length > 0 && <ContextMenuSeparator />}
        {moves.map(({ to, movable }) => (
          <ContextMenuItem key={to.engine} disabled={movable === 'busy'} className="items-start"
            onSelect={() => { feature('engine_changed'); window.dispatchEvent(new CustomEvent('canopy:control', { detail: { key: 'model', value: to.value, engine: to.engine } })); }}>
            {three ? <MakerLogo maker={makerOf(to.engine)} className="mt-0.5 size-4 text-muted-foreground" /> : <ArrowRightLeftIcon className="mt-0.5" />}
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block">{moveItem(to.engine)}</span>
              <span className="block truncate text-micro text-muted-foreground">{moveLine(to.label, movable)}</span>
            </span>
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** `naming`: a new chat whose real name hasn't come yet: a shimmering bar stands in for the title (not your long first message). */
export function TitleBar({ title, project, onRename, onToggleMulti, naming, projects, actions, terminal }: { actions?: React.ReactNode; title: string; project: string | null; onRename?: (t: string) => void; onToggleMulti?: () => void; naming?: boolean; projects?: ProjectMenu; terminal?: { open: boolean; toggle: () => void } }) {
  const { sidebar, inspector, view, multi: multiOn } = useUi();
  const mac = isMac();
  const multi = multiOn && view === 'chat';
  const panes = useMultiInfo();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const input = useRef<HTMLInputElement>(null);
  // Enter commits, then the input unmounts and blurs: the ref makes sure that only renames once.
  const editingRef = useRef(false);
  useEffect(() => { setDraft(title); }, [title]);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);

  const start = () => { if (!onRename) return; setDraft(title); editingRef.current = true; setEditing(true); };
  const commit = () => {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditing(false);
    const next = draft.trim();
    if (next && next !== title) { feature('chat_renamed'); onRename?.(next); }
    else setDraft(title);
  };
  const cancel = () => { editingRef.current = false; setDraft(title); setEditing(false); };

  return (
    <header className={cn('relative flex h-11 shrink-0 items-center border-b bg-sidebar [-webkit-app-region:drag]', mac ? 'pr-[10px] pl-[84px]' : 'pr-[calc(var(--window-controls)+10px)] pl-[10px]')}>
      <TitleBarButton label={sidebar ? 'Hide sidebar' : 'Show sidebar'} kbd="⌘B" onClick={() => ui.set({ sidebar: !sidebar })}><PanelLeftIcon className="size-4" /></TitleBarButton>
      {/* IMPORTANT: this strip must never overlap the sidebar toggle (x 84–112; 10–38 on Windows). It inherits the
          header's window-drag region, and Electron drag regions swallow clicks even with pointer-events:none.
          Collapsed, it starts at 128 and pads the right by 52 so the title stays centred over <main> (76→W).
          On Windows it ends where the window's buttons begin, so the title is centred over what is left of <main>. */}
      <div className="pointer-events-none absolute inset-y-0 flex items-center justify-center px-16 text-ui transition-[left,padding] duration-260 ease-pane motion-reduce:transition-none"
        style={{ right: mac ? 0 : 'var(--window-controls)', ...(sidebar && !multiOn ? { left: SIDEBAR_FULL } : { left: 128, paddingRight: 64 + (128 - SIDEBAR_RAIL) }) }}>
        <div className="pointer-events-auto flex min-w-0 max-w-[calc(100%-188px)] items-center gap-1.5 overflow-clip">
          {/* The project: a menu to switch it when there is one to show (a new chat outside a project offers it too). */}
          {projects && (project || projects.empty) ? <ProjectSwitch name={project ?? 'No project'} menu={projects} />
            : project && <span className="shrink-0 px-1.5 text-muted-foreground">{project}</span>}
          {(project || (projects && projects.empty)) && title && <span className="text-faint">›</span>}
          {naming && !editing ? (
            <span role="status" aria-label="Naming this chat" title="Naming this chat…" className="flex h-7 items-center px-1.5">
              {/* The skeleton's usual fill is lost on the title bar's gray: a touch of the text color instead (light and dark). */}
              <span className="skeleton-shimmer block h-3 w-36 rounded-full" style={{ backgroundColor: 'color-mix(in oklch, var(--foreground) 9%, transparent)' }} />
            </span>
          ) : editing ? (
            <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
              onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') cancel(); }}
              maxLength={120} spellCheck={false} aria-label="Chat title"
              className="h-7 w-[min(20rem,100%)] rounded-md bg-background px-1.5 text-center text-ui font-medium ring-1 ring-foreground/20 outline-none [-webkit-app-region:no-drag]" />
          ) : (
            // A new chat can't be renamed yet: same element, just disabled (no menu, the window drags from it).
            <ChatMenu title={title} project={project} onRename={start} disabled={!onRename} />
          )}
        </div>
      </div>
      <div className="flex-1" />
      {actions}
      {/* The side panel is about a chat (Stats, Changes, Terminal): not on Home or in the Playground. */}
      {multi && (
        <button type="button" onClick={() => window.dispatchEvent(new Event('canopy:pane-add'))} disabled={panes.count >= MAX_PANES}
          title={panes.count >= MAX_PANES ? 'Four panes is the most' : `Add a pane (${shortcut('⌘D')})`}
          className="relative z-10 mr-1 flex h-7 items-center gap-1 rounded-md px-2 text-small text-muted-foreground hover:bg-sidebar-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-35 [-webkit-app-region:no-drag]">
          <PlusIcon className="size-3.5" />Pane
        </button>
      )}
      {view === 'chat' && onToggleMulti && <TitleBarButton label="Multi menu" kbd="⌘⇧M" active={multi} aria-pressed={multi} onClick={onToggleMulti}><LayoutGridIcon className="size-4" /></TitleBarButton>}
      {view === 'chat' && <ChatUsagePopover multi={multi} trigger={
        <TitleBarButton label="Usage" className="aria-expanded:bg-sidebar-hover aria-expanded:text-foreground"><GaugeIcon className="size-4" aria-hidden /></TitleBarButton>
      } />}
      {view === 'chat' && terminal && <TitleBarButton id="project-terminal-toggle" label={terminal.open ? 'Hide terminal' : 'Open terminal'} kbd="⌘J"
        active={terminal.open} aria-expanded={terminal.open} className="aria-expanded:bg-sidebar-hover" onClick={terminal.toggle}><SquareTerminalIcon className="size-4" /></TitleBarButton>}
      {view === 'home' && multiOn && onToggleMulti && (
        <button type="button" onClick={onToggleMulti} title={`Back to panes (${shortcut('⌘⇧M')})`}
          className="relative z-10 flex h-7 items-center gap-1.5 rounded-md px-2 text-ui text-muted-foreground hover:bg-sidebar-hover hover:text-foreground [-webkit-app-region:no-drag]">
          <LayoutGridIcon className="size-4" />Back to panes
        </button>
      )}
      {view === 'chat' && !multi && <TitleBarButton label={inspector ? 'Hide panel' : 'Show panel'} kbd="⌘I" active={inspector} onClick={() => ui.set({ inspector: !inspector })}><PanelRightIcon className="size-4" /></TitleBarButton>}
    </header>
  );
}
