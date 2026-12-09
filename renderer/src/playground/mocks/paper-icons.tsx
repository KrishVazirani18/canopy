// Paper icons: every lucide icon the app shows, next to the one Paper draws in its place. Each row has the icon at
// the sizes it really appears and enlarged to judge the drawing. Shown in Paper; the toolbar switches to Paper Dark.
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { paperIcons } from '@/themes/paper-icons';
import { stockIcons } from '@/themes/lucide';
import { cn } from '@/lib/utils';

export const title = 'New icons';
export const note = 'Every lucide icon the app shows, as it is today and as Paper draws it.';

type Mode = 'paper' | 'paper-dark';
const KEY = 'canopy.playground.paperIcons';
let mode: Mode = sessionStorage.getItem(KEY) === 'paper-dark' ? 'paper-dark' : 'paper';
const listeners = new Set<() => void>();
const setMode = (next: Mode) => { mode = next; sessionStorage.setItem(KEY, next); listeners.forEach(l => l()); };
const useMode = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => mode);

export function Toolbar() {
  const current = useMode();
  return (
    <div className="flex h-7 items-center border border-hairline">
      {(['paper', 'paper-dark'] as const).map(m => (
        <button key={m} type="button" onClick={() => setMode(m)}
          className={cn('h-full px-2.5 text-small', m === current ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {m === 'paper' ? 'Light' : 'Dark'}
        </button>
      ))}
    </div>
  );
}

type Name = keyof typeof paperIcons;
type Row = { icon: Name; label: string; where: string; sizes: number[]; fill?: boolean };
const SIZE: Record<number, string> = { 10: 'size-2.5', 12: 'size-3', 14: 'size-3.5', 16: 'size-4', 18: 'size-[18px]', 20: 'size-5' };

const GROUPS: { title: string; rows: Row[] }[] = [
  { title: 'Sidebar', rows: [
    { icon: 'HouseIcon', label: 'Home', where: 'Sidebar, palette', sizes: [16] },
    { icon: 'SquarePenIcon', label: 'New chat', where: 'Sidebar, project rows, palette, Customize', sizes: [14, 16] },
    { icon: 'SearchIcon', label: 'Search', where: 'Sidebar, model menu, Settings, panes', sizes: [14, 16] },
    { icon: 'FolderIcon', label: 'Project', where: 'Project rows, palette, engine settings', sizes: [16] },
    { icon: 'FolderOpenIcon', label: 'Open project', where: 'Open project row, Customize', sizes: [14, 16] },
    { icon: 'FolderPlusIcon', label: 'Add project', where: 'Sidebar, project switcher, palette', sizes: [14, 16] },
    { icon: 'SettingsIcon', label: 'Settings', where: 'Sidebar foot, palette, engine settings', sizes: [16] },
    { icon: 'MessageSquareIcon', label: 'Chat', where: 'Chat rows, palette results, panes, Settings', sizes: [14, 16] },
    { icon: 'PinIcon', label: 'Pin', where: 'Chat row menu', sizes: [16] },
    { icon: 'PinOffIcon', label: 'Unpin', where: 'Chat row menu', sizes: [16] },
    { icon: 'ArchiveIcon', label: 'Archive', where: 'Chat row hover and menu', sizes: [14, 16] },
    { icon: 'ArchiveRestoreIcon', label: 'Unarchive', where: 'Archived chat menu', sizes: [16] },
    { icon: 'ArrowDownUpIcon', label: 'Sort', where: 'Project menu', sizes: [16] },
    { icon: 'GitBranchIcon', label: 'Branch', where: 'Project menu, Inspector', sizes: [14, 16] },
    { icon: 'GitForkIcon', label: 'Fork', where: 'Chat row menu, message actions', sizes: [14, 16] },
    { icon: 'MoreHorizontalIcon', label: 'More', where: 'Row menus, account rows', sizes: [14, 16] },
  ] },
  { title: 'Title bar, palette and menus', rows: [
    { icon: 'PanelLeftIcon', label: 'Sidebar', where: 'Title bar, palette', sizes: [16] },
    { icon: 'PanelRightIcon', label: 'Inspector', where: 'Title bar, palette', sizes: [16] },
    { icon: 'LayoutGridIcon', label: 'Multi mode', where: 'Title bar', sizes: [16] },
    { icon: 'ArrowRightLeftIcon', label: 'Switch engine', where: 'Chat title menu', sizes: [16] },
    { icon: 'BarChart3Icon', label: 'Stats', where: 'Chat title menu, Inspector, Settings, tour', sizes: [16] },
    { icon: 'SquareTerminalIcon', label: 'Terminal', where: 'Chat title menu, palette, Inspector, transcript', sizes: [14, 16] },
    { icon: 'PencilIcon', label: 'Rename, edit', where: 'Row menus, chat title, message edit, Memory, Accept Edits', sizes: [14, 16] },
    { icon: 'PlusIcon', label: 'Add', where: 'Title bar, composer, panes, accounts, Customize', sizes: [14, 16] },
    { icon: 'XIcon', label: 'Close', where: 'Dialogs, cards, chips, panes, attachments', sizes: [12, 14, 16] },
    { icon: 'CheckIcon', label: 'Selected, copied', where: 'Menus, pickers, copy buttons, permission card', sizes: [10, 12, 14, 16] },
    { icon: 'ChevronDownIcon', label: 'Open menu', where: 'Pickers, selects, disclosures', sizes: [12, 14, 16] },
    { icon: 'ChevronUpIcon', label: 'Scroll up', where: 'Select lists', sizes: [16] },
    { icon: 'ChevronRightIcon', label: 'More inside', where: 'Submenus, tool rows, Settings rows, images', sizes: [14, 16] },
    { icon: 'ChevronLeftIcon', label: 'Back', where: 'Settings pages, image viewer', sizes: [14, 16, 18] },
    { icon: 'TextQuoteIcon', label: 'Quote match', where: 'Palette search results', sizes: [16] },
    { icon: 'PaletteIcon', label: 'Design Playground', where: 'Palette (from source only)', sizes: [16] },
  ] },
  { title: 'Messages', rows: [
    { icon: 'CopyIcon', label: 'Copy', where: 'Message actions, code, widgets, chat title menu', sizes: [14, 16] },
    { icon: 'RotateCcwIcon', label: 'Retry', where: 'Failed turn', sizes: [12] },
    { icon: 'CornerDownRightIcon', label: 'Follow-up', where: 'Queued messages, transcript', sizes: [14] },
    { icon: 'FileDiffIcon', label: 'Changes', where: 'Edits in the transcript, Home, Inspector', sizes: [14, 16] },
    { icon: 'MessageCircleQuestionIcon', label: 'Question', where: 'Questions in the transcript, permission card', sizes: [16] },
    { icon: 'AlertTriangleIcon', label: 'Error', where: 'Transcript errors (TriangleAlert in toasts)', sizes: [16] },
    { icon: 'InfoIcon', label: 'Note', where: 'Transcript notes, toasts', sizes: [16] },
    { icon: 'ArrowDownIcon', label: 'Jump to latest', where: 'Scroll button', sizes: [14] },
    { icon: 'ArrowUpRightIcon', label: 'Opens outside', where: 'Links, Home, Settings, model menu', sizes: [12, 14, 16] },
    { icon: 'ExternalLinkIcon', label: 'Open link', where: 'Permission card', sizes: [16] },
    { icon: 'MessageCircleIcon', label: 'Chat link', where: 'Links to other chats', sizes: [14] },
    { icon: 'Code2Icon', label: 'Source', where: 'Widget actions', sizes: [14] },
    { icon: 'PlayIcon', label: 'Run', where: 'Run blocks, Settings', sizes: [14, 16] },
    { icon: 'ClockIcon', label: 'Waiting', where: 'Agents drawer', sizes: [12] },
  ] },
  { title: 'Composer', rows: [
    { icon: 'ArrowUpIcon', label: 'Send', where: 'Composer, side question', sizes: [12, 16] },
    { icon: 'SquareIcon', label: 'Stop', where: 'Composer, run blocks, agents, Home', sizes: [10, 12, 16], fill: true },
    { icon: 'GripVerticalIcon', label: 'Drag', where: 'Queued messages, model order', sizes: [14, 16] },
    { icon: 'ShieldCheckIcon', label: 'Ask Before Edits', where: 'Mode menu', sizes: [14] },
    { icon: 'MapIcon', label: 'Plan Mode', where: 'Mode menu, plan card', sizes: [14, 16] },
    { icon: 'BotIcon', label: 'Auto Mode', where: 'Mode menu', sizes: [14] },
    { icon: 'ShieldAlertIcon', label: 'Full Access', where: 'Mode menu, permission card', sizes: [14, 16] },
  ] },
  { title: 'Home, Inspector and panes', rows: [
    { icon: 'CircleAlertIcon', label: 'Needs you', where: 'Home', sizes: [16] },
    { icon: 'GitPullRequestIcon', label: 'Pull request', where: 'Home cards', sizes: [14] },
    { icon: 'GaugeIcon', label: 'Usage', where: 'Inspector tab', sizes: [16] },
    { icon: 'Maximize2Icon', label: 'Focus pane', where: 'Multi mode', sizes: [14] },
    { icon: 'Minimize2Icon', label: 'Back to panes', where: 'Multi mode', sizes: [14] },
  ] },
  { title: 'Attached files', rows: [
    { icon: 'FileIcon', label: 'File', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileTextIcon', label: 'Document, PDF, text', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileCodeIcon', label: 'Code', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileSpreadsheetIcon', label: 'Spreadsheet', where: 'Attachment cards', sizes: [20] },
    { icon: 'PresentationIcon', label: 'Presentation', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileImageIcon', label: 'Image', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileVideoIcon', label: 'Video', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileAudioIcon', label: 'Audio', where: 'Attachment cards', sizes: [20] },
    { icon: 'FileArchiveIcon', label: 'Archive', where: 'Attachment cards', sizes: [20] },
  ] },
  { title: 'Settings', rows: [
    { icon: 'CircleUserRoundIcon', label: 'You', where: 'Settings sidebar', sizes: [16] },
    { icon: 'BookmarkIcon', label: 'Memory', where: 'Settings sidebar, memory rows', sizes: [14, 16, 18] },
    { icon: 'LayersIcon', label: 'Accounts', where: 'Settings sidebar', sizes: [16] },
    { icon: 'WrenchIcon', label: 'Tools', where: 'Settings sidebar', sizes: [16] },
    { icon: 'SlidersHorizontalIcon', label: 'Advanced', where: 'Settings sidebar', sizes: [16] },
    { icon: 'ListOrderedIcon', label: 'Model menu', where: 'Advanced', sizes: [16] },
    { icon: 'KeyboardIcon', label: 'Keyboard shortcuts', where: 'Advanced', sizes: [16] },
    { icon: 'HistoryIcon', label: 'Past chats', where: 'Settings row', sizes: [16] },
    { icon: 'EyeOffIcon', label: 'Hidden', where: 'Claude Code and Codex pages', sizes: [16] },
    { icon: 'DownloadIcon', label: 'Install', where: 'Codex page', sizes: [16] },
    { icon: 'RefreshCwIcon', label: 'Check again', where: 'Engine pages, usage', sizes: [12, 16] },
    { icon: 'KeyRoundIcon', label: 'API key', where: 'Account menu', sizes: [16] },
    { icon: 'LogInIcon', label: 'Sign in', where: 'Accounts, sign-in prompts', sizes: [12, 14, 16] },
    { icon: 'Trash2Icon', label: 'Delete', where: 'Memory', sizes: [16] },
    { icon: 'BookOpenIcon', label: 'Docs', where: 'Customize', sizes: [16] },
    { icon: 'StoreIcon', label: 'Marketplace', where: 'Customize', sizes: [16] },
    { icon: 'PlugIcon', label: 'Tool without a logo', where: 'Tool rows', sizes: [14] },
  ] },
  { title: 'Computer Use', rows: [
    { icon: 'MousePointerClickIcon', label: 'Computer Use', where: 'Settings', sizes: [16] },
    { icon: 'MousePointer2Icon', label: 'Pointer', where: 'Computer Use steps in the transcript', sizes: [12, 14], fill: true },
    { icon: 'PersonStandingIcon', label: 'Accessibility', where: 'Computer Use permissions', sizes: [16] },
    { icon: 'WorkflowIcon', label: 'Automation', where: 'Computer Use permissions', sizes: [16] },
    { icon: 'AppWindowIcon', label: 'Apps it can use', where: 'Computer Use settings', sizes: [16] },
    { icon: 'LockIcon', label: 'Other permission', where: 'Computer Use permissions', sizes: [16] },
  ] },
  { title: 'Updates and notices', rows: [
    { icon: 'RotateCwIcon', label: 'Restart', where: 'Update toast, update screen', sizes: [16, 18] },
    { icon: 'ArrowDownToLineIcon', label: 'Update', where: 'Update toast', sizes: [18] },
    { icon: 'Loader2Icon', label: 'Loading', where: 'Spinners, toasts', sizes: [14, 16] },
    { icon: 'CircleCheckIcon', label: 'Done', where: 'Toasts (CheckCircle2 in todo lists)', sizes: [14, 16] },
    { icon: 'OctagonXIcon', label: 'Failed', where: 'Toasts', sizes: [16] },
  ] },
];

const LARGE = 'size-8';
const row = 'grid grid-cols-[minmax(0,1fr)_168px_168px] gap-x-10 border-b';

function Sizes({ Icon, sizes, fill }: { Icon: (typeof paperIcons)[Name]; sizes: number[]; fill?: boolean }) {
  return (
    <div className="flex items-center justify-end gap-5 text-foreground">
      <div className="flex items-center justify-end gap-3">
        {sizes.map(s => <Icon key={s} aria-hidden className={cn(SIZE[s], fill && 'fill-current')} />)}
      </div>
      <Icon aria-hidden className={cn(LARGE, fill && 'fill-current')} />
    </div>
  );
}

export default function PaperIcons() {
  const current = useMode();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.themePreview = current;
    window.__applyTheme();
    return () => { delete root.dataset.themePreview; window.__applyTheme(); };
  }, [current]);
  const count = GROUPS.reduce((n, g) => n + g.rows.length, 0);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[960px] flex-col gap-10 px-8 py-10">
        <header className="flex flex-col gap-1">
          <h1 className="text-ui font-semibold text-foreground">Paper icons</h1>
          <p className="text-small text-muted-foreground">
            {count} icons. Each at the sizes it appears in the app, then enlarged. Outside Paper the app keeps lucide's.
          </p>
        </header>
        {GROUPS.map(g => (
          <section key={g.title} className="flex flex-col">
            <div className={cn(row, 'items-end border-border pb-2')}>
              <h2 className="text-small font-medium text-foreground">{g.title}</h2>
              <span className="text-right text-micro text-faint">Lucide, today</span>
              <span className="text-right text-micro text-faint">New</span>
            </div>
            {g.rows.map(r => (
              <div key={r.icon} className={cn(row, 'items-center border-hairline py-2.5')}>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-small text-foreground">{r.label}</span>
                  <span className="truncate text-micro text-faint">{r.where} · {r.icon.replace(/Icon$/, '')}</span>
                </div>
                <Sizes Icon={stockIcons[r.icon]} sizes={r.sizes} fill={r.fill} />
                <Sizes Icon={paperIcons[r.icon]} sizes={r.sizes} fill={r.fill} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
