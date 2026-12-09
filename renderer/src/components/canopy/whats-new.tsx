// What's new in 0.1.5, as one board of tiles (like Apple's feature grids). One tile holds everything about the new
// look (Light, Dark, System, every icon redrawn); the others are the release's real features, each drawn small in
// Canopy's own look. Drawn on a fixed 1280×720 canvas and scaled to fit.
//
//   <WhatsNewBoard />    the board itself (the Playground shows it too)
//   <WhatsNewDialog />   the board as a popup with ×: opened once, a few seconds after the new look's intro
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArchiveIcon, BarChart3Icon, CheckIcon, CopyIcon, FolderIcon, FolderOpenIcon, GitBranchIcon, HouseIcon, MessageSquareIcon, PinIcon,
  RotateCcwIcon, SearchIcon, SettingsIcon, SquarePenIcon, SquareTerminalIcon, XIcon,
} from 'lucide-react';
import { ClaudeLogo, OpenAILogo } from './maker-logo';
import { Logo } from './logo';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { closeWhatsNew, useWhatsNewOpen } from '@/lib/new-look';
import { cn } from '@/lib/utils';

export const BOARD_W = 1280;
export const BOARD_H = 720;

/** The sidebar's logo and name exactly as the app draws them (sidebar.tsx), at any size: `zoom` scales the whole
 *  thing, so the mark, the word, the gap and the mark's lift keep their proportions. */
function Wordmark({ zoom = 1, className, style }: { zoom?: number; className?: string; style?: CSSProperties }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)} style={{ zoom, ...style }}>
      <Logo className="size-[22px] shrink-0 translate-y-[-1px] text-brand" />
      <span className="font-brand text-[21px] font-bold leading-none tracking-[-0.03em]">Canopy</span>
    </span>
  );
}

/** One tile: what it is, in a title and a line, under the thing itself drawn small. */
function Tile({ title, line, className, children }: { title?: string; line?: string; className?: string; children: ReactNode }) {
  return (
    <section className={cn('relative flex min-h-0 flex-col overflow-hidden border border-hairline bg-card', className)}>
      <div className="relative min-h-0 flex-1">{children}</div>
      {title && (
        <div className="shrink-0 px-6 pt-3 pb-5">
          <h3 className="text-[17px] leading-6 font-semibold tracking-[-0.01em] text-foreground">{title}</h3>
          {line && <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{line}</p>}
        </div>
      )}
    </section>
  );
}

// ---------- A new look ----------
const LIGHT = { stock: '#efeee8', page: '#f9f7f1', sheet: '#fffdf8', ink: '#292923' };
const DARK = { stock: 'var(--paper-rail)', page: 'var(--paper-page)', sheet: 'var(--paper-card)', ink: 'var(--paper-ink)' };
type Colors = typeof LIGHT;
const line = (c: Colors, pct: number) => `color-mix(in srgb, ${c.ink} ${pct}%, transparent)`;

/** A Canopy window in one look: the real sidebar (wordmark, Home, New Chat, Search, a project), a message, a reply
 *  and the message box. */
function MiniWindow({ c }: { c: Colors }) {
  const nav: [typeof HouseIcon, string, string][] = [[HouseIcon, 'Home', '⌘0'], [SquarePenIcon, 'New Chat', '⌘N'], [SearchIcon, 'Search', '⌘K']];
  const chats = ['Ship the billing page', 'Fix the flaky upload test', 'Onboarding copy'];
  return (
    <div className="absolute inset-0 flex flex-col text-[12px]" style={{ background: c.page, color: c.ink }}>
      <div className="flex h-8 shrink-0 items-center justify-center border-b text-[11px]" style={{ background: c.stock, borderColor: line(c, 12) }}>
        <span style={{ color: line(c, 55) }}>web-app</span><span className="mx-1.5" style={{ color: line(c, 35) }}>›</span><span className="font-medium">Ship the billing page</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[29%] shrink-0 flex-col border-r px-2.5 pt-3.5" style={{ background: c.stock, borderColor: line(c, 12) }}>
          <Wordmark zoom={0.72} className="mb-3 ml-1.5" />
          {nav.map(([I, label, key]) => (
            <div key={label} className="flex h-7 items-center gap-2 px-1.5">
              <I className="size-3.5" /><span>{label}</span><span className="ml-auto text-[10px]" style={{ color: line(c, 40) }}>{key}</span>
            </div>
          ))}
          <div className="mt-3 mb-1 px-1.5 text-[9.5px] tracking-[0.06em]" style={{ color: line(c, 50) }}>PROJECTS</div>
          <div className="flex h-7 items-center gap-2 px-1.5"><FolderOpenIcon className="size-3.5" />web-app</div>
          {chats.map((t, i) => (
            <div key={t} className="ml-[13px] flex h-6 items-center truncate border-l pl-3 text-[11px]"
              style={{ borderColor: line(c, 18), background: i === 0 ? line(c, 7) : undefined, color: i === 0 ? c.ink : line(c, 70) }}>{t}</div>
          ))}
          <div className="flex h-7 items-center gap-2 px-1.5"><FolderIcon className="size-3.5" />api</div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col px-6 pt-5 pb-4">
          <div className="ml-auto max-w-[78%] border px-3 py-2 leading-4" style={{ background: c.sheet, borderColor: line(c, 16) }}>
            Add a yearly plan to the billing page
          </div>
          <div className="mt-4 space-y-2 leading-[17px]" style={{ color: line(c, 85) }}>
            <p>Added a Monthly / Yearly switch above the plans. Yearly shows the saving, and checkout passes the right price.</p>
            <p className="flex items-center gap-1.5" style={{ color: line(c, 55) }}><CheckIcon className="size-3.5" />3 files changed, tests pass</p>
          </div>
          <div className="mt-auto flex h-[68px] flex-col justify-between border px-3 py-2.5" style={{ background: c.sheet, borderColor: line(c, 28) }}>
            <span style={{ color: line(c, 40) }}>Ask anything</span>
            <div className="flex items-center justify-between text-[10.5px]" style={{ color: line(c, 55) }}>
              <span>Ask</span><span className="flex items-center gap-1"><ClaudeLogo className="size-3" />Opus 5.5</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const ICONS = [HouseIcon, SquarePenIcon, SearchIcon, FolderIcon, MessageSquareIcon, PinIcon, ArchiveIcon, CopyIcon, RotateCcwIcon,
  GitBranchIcon, SquareTerminalIcon, BarChart3Icon, SettingsIcon];

function NewLook() {
  return (
    <div className="absolute inset-0 flex flex-col gap-4 px-6 pt-6">
      <div className="relative min-h-0 flex-1 overflow-hidden border border-hairline">
        <MiniWindow c={LIGHT} />
        <div data-paper-palette="Graphite" className="absolute inset-0" style={{ clipPath: 'polygon(64% 0, 100% 0, 100% 100%, 50% 100%)' }}>
          <MiniWindow c={DARK} />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-4 text-foreground">
        {ICONS.map((I, i) => <I key={i} className="size-[18px]" />)}
        <span className="ml-auto flex items-center gap-1 text-[12px] text-muted-foreground">
          {(['Light', 'Dark', 'System'] as const).map((t, i) => (
            <span key={t} className={cn('border px-2 py-0.5', i === 0 ? 'border-foreground text-foreground' : 'border-hairline')}>{t}</span>
          ))}
        </span>
      </div>
    </div>
  );
}

// ---------- The release ----------
function Hero() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-foreground">
      <Wordmark zoom={2.4} />
      <span className="text-[15px] tracking-[0.02em] text-muted-foreground tabular-nums">Version 0.1.5</span>
    </div>
  );
}

// ---------- Fork a chat ----------
function Fork() {
  const bubble = 'border border-hairline bg-background px-2.5 py-1.5 text-[11.5px] leading-4 text-foreground';
  return (
    <div className="absolute inset-0 flex flex-col justify-center px-6 pt-5">
      <div className="relative flex flex-col gap-2">
        <div className={cn(bubble, 'self-end')}>Add a dark mode toggle</div>
        <div className="space-y-1.5 pr-8"><div className="h-[5px] w-[85%] bg-foreground/25" /><div className="h-[5px] w-[60%] bg-foreground/25" /></div>
        <div className={cn(bubble, 'self-end opacity-45')}>Put it in Settings</div>
        <svg aria-hidden viewBox="0 0 100 40" preserveAspectRatio="none" className="h-7 w-full text-foreground/35">
          <path d="M88 0 V14 Q88 24 78 24 H22 Q12 24 12 34 V40" fill="none" stroke="currentColor" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><GitBranchIcon className="size-3.5" />New chat from here</div>
        <div className={cn(bubble, 'self-start')}>Try it as a menu instead</div>
      </div>
    </div>
  );
}

// ---------- Past chats ----------
function Import() {
  const rows: [boolean, string][] = [[true, 'Fix the flaky upload test'], [false, 'Refactor billing webhooks'], [true, 'Write the onboarding copy'], [false, 'Speed up the CI cache']];
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-3 px-6 pt-5">
      <div className="flex items-center gap-4 text-[12px] text-foreground">
        <span className="flex items-center gap-1.5"><ClaudeLogo className="size-4" />Claude Code</span>
        <span className="flex items-center gap-1.5"><OpenAILogo className="size-4" />Codex</span>
      </div>
      <div className="border border-hairline bg-background">
        <div className="border-b border-hairline px-3 py-1.5 text-[10px] tracking-[0.06em] text-faint">RECENTS</div>
        {rows.map(([claude, t]) => (
          <div key={t} className="flex h-7 items-center gap-2 px-3 text-[11.5px] text-foreground">
            {claude ? <ClaudeLogo className="size-3" /> : <OpenAILogo className="size-3" />}<span className="truncate">{t}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Tasks ----------
function Tasks() {
  const rows: [string, 'Done' | 'Failed' | 'Stopped'][] = [['Migrate the auth tables', 'Done'], ['Run the full test suite', 'Failed'], ['Rename the API routes', 'Stopped']];
  const mark = { Done: <CheckIcon className="size-3.5" />, Failed: <XIcon className="size-3.5" />, Stopped: <span className="size-2 bg-current" /> };
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-3 px-6 pt-5">
      <div className="flex items-start gap-2.5 border border-hairline bg-background p-2.5 shadow-[0_10px_24px_-14px_rgb(0_0_0/0.4)]">
        <Logo className="mt-0.5 size-[18px] shrink-0 text-brand" />
        <div className="min-w-0 flex-1 text-[11.5px] leading-4">
          <div className="flex justify-between gap-2"><span className="font-semibold text-foreground">Canopy</span><span className="text-faint">now</span></div>
          <div className="text-muted-foreground">Run the full test suite failed</div>
        </div>
      </div>
      <div className="space-y-1.5">
        {rows.map(([t, s]) => (
          <div key={t} className="flex h-8 items-center gap-2 border border-hairline bg-background px-2.5 text-[11.5px]">
            <span className={cn('flex size-4 items-center justify-center', s === 'Failed' ? 'text-destructive' : 'text-foreground')}>{mark[s]}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{t}</span>
            <span className="text-muted-foreground">{s}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WhatsNewBoard() {
  return (
    <div className="grid size-full grid-cols-4 grid-rows-2 gap-3 bg-background p-3">
      <Tile title="A new look" line="Light and Dark, redrawn down to every icon. System follows your Mac." className="col-span-2 row-span-2"><NewLook /></Tile>
      <Tile><Hero /></Tile>
      <Tile title="Fork a chat" line="Start a new chat from any message."><Fork /></Tile>
      <Tile title="Bring in your past chats" line="Claude Code and Codex chats, in Recents."><Import /></Tile>
      <Tile title="Tasks say what happened" line="Done, failed or stopped, on Home and in notifications."><Tasks /></Tile>
    </div>
  );
}

/** The board as a popup: a plain card, title and × in a header row, the board under it, as large as the window
 *  allows (never past its own size). Esc and clicking outside close it too. */
const HEADER_H = 48;
export function WhatsNewDialog() {
  const open = useWhatsNewOpen();
  const fit = () => Math.min(1, (innerWidth - 96) / BOARD_W, (innerHeight - 96 - HEADER_H) / BOARD_H);
  const [scale, setScale] = useState(fit);
  useEffect(() => {
    if (!open) return;
    const on = () => setScale(fit());
    on();
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) closeWhatsNew(); }}>
      <DialogContent showCloseButton={false} onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex max-w-none [--pop-s:0.96] [--pop-y:14px] [animation-duration:650ms] flex-col gap-0 overflow-hidden border-hairline p-0 sm:max-w-none"
        style={{ width: BOARD_W * scale }}>
        <div className="flex shrink-0 items-center justify-between border-b border-hairline pr-3 pl-5" style={{ height: HEADER_H }}>
          <DialogTitle className="text-[14px] font-semibold">What’s new in Canopy 0.1.5</DialogTitle>
          <button type="button" onClick={closeWhatsNew} aria-label="Close"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <XIcon className="size-4" />
          </button>
        </div>
        <DialogDescription className="sr-only">A new look, forking chats, bringing in past chats, and tasks that say what happened.</DialogDescription>
        <div className="overflow-hidden" style={{ width: BOARD_W * scale, height: BOARD_H * scale }}>
          <div style={{ width: BOARD_W, height: BOARD_H, transform: `scale(${scale})`, transformOrigin: '0 0' }}><WhatsNewBoard /></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
