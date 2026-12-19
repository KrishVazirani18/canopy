// What's new in this version, as one board of tiles (like Apple's feature grids): a large tile for the headline, the
// version, two features drawn small in Canopy's own look, and the smaller things together. Drawn on a fixed 1280×720
// canvas and scaled to fit.
//
//   <WhatsNewBoard />    the board itself (the Playground shows it too)
//   <WhatsNewDialog />   the board as a popup with ×: opened once, after updating to this version (lib/app-update.ts),
//                        or a few seconds after the new look's intro for someone coming from before 0.1.5
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  DownloadIcon, ListOrderedIcon, SquarePenIcon, XIcon,
} from 'lucide-react';
import { AntigravityLogo, ClaudeLogo, OpenAILogo } from './maker-logo';
import { Logo } from './logo';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { closeWhatsNew, useWhatsNewOpen, WHATS_NEW_VERSION } from '@/lib/new-look';
import { cn } from '@/lib/utils';
import { shortcut } from '@/lib/platform';

export const BOARD_W = 1280;
export const BOARD_H = 720;

/** The sidebar's logo and name exactly as the app draws them (sidebar.tsx), at any size: `zoom` scales the whole
 *  thing, so the mark, the word, the gap and the mark's lift keep their proportions. */
export function Wordmark({ zoom = 1, className, style }: { zoom?: number; className?: string; style?: CSSProperties }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)} style={{ zoom, ...style }}>
      <Logo className="size-[22px] shrink-0 translate-y-[-1px] text-brand" />
      <span className="font-brand text-[21px] font-bold leading-none tracking-[-0.03em]">Canopy</span>
    </span>
  );
}

/** One tile: what it is, in a title and a line, under the thing itself drawn small. */
export function Tile({ title, line, className, children }: { title?: string; line?: string; className?: string; children: ReactNode }) {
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

function WindowsMark() {
  return (
    <div className="absolute inset-0 px-6 pt-6" aria-hidden>
      <div className="grid size-full place-items-center border border-[#0078d4]/15 bg-[#0078d4]/5">
        <svg viewBox="0 0 16 16" className="size-[196px] fill-[#0078d4]">
          <path d="M0 0h7.5v7.5H0zM8.5 0H16v7.5H8.5zM0 8.5h7.5V16H0zM8.5 8.5H16V16H8.5z" />
        </svg>
      </div>
    </div>
  );
}

function ChatExchange() {
  return (
    <div className="absolute inset-0 flex items-center px-6 pt-5">
      <ol aria-label="Example of a handoff between chats" className="w-full border border-hairline bg-background px-4 text-[14px]">
        <li className="flex items-center gap-3 border-b border-hairline py-3">
          <ClaudeLogo className="size-5 shrink-0 text-[#D97757]" />
          <span className="w-[95px] shrink-0 font-medium">Claude Code</span>
          <span className="text-muted-foreground">Codex, can you test the checkout fix?</span>
        </li>
        <li className="flex items-center gap-3 border-b border-hairline py-3">
          <OpenAILogo className="size-5 shrink-0" />
          <span className="w-[95px] shrink-0 font-medium">Codex</span>
          <span className="text-muted-foreground">The tests pass. The retry works now.</span>
        </li>
        <li className="flex items-center gap-3 py-3">
          <AntigravityLogo color className="size-5 shrink-0" />
          <span className="w-[95px] shrink-0 font-medium">Antigravity</span>
          <span className="text-muted-foreground">I’ll add the fix to the release notes.</span>
        </li>
      </ol>
    </div>
  );
}

function ReliabilityFixes() {
  const fixes = [
    [SquarePenIcon, 'Unsent messages return as drafts'],
    [ListOrderedIcon, 'Queued follow-ups survive a restart'],
    [DownloadIcon, 'Withdrawn updates won’t install'],
  ] as const;

  return (
    <div className="absolute inset-0 flex items-center px-6 pt-5">
      <ul className="w-full">
        {fixes.map(([Icon, label]) => (
          <li key={label} className="flex min-h-[47px] items-center gap-3 border-b border-hairline px-1 py-2 text-[14px] last:border-b-0">
            <Icon className="size-[18px] shrink-0 text-muted-foreground" />
            <span>{label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WhatsNewBoard() {
  return (
    <div className="grid size-full grid-cols-4 grid-rows-2 gap-3 bg-background p-3">
      <Tile title="Canopy comes to Windows" line="Available for x64 and Arm PCs." className="col-span-2 row-span-2">
        <WindowsMark />
      </Tile>
      <Tile title="Chats can work together" line="Claude Code, Codex, and Antigravity chats can hand off work within a project." className="col-span-2">
        <ChatExchange />
      </Tile>
      <Tile>
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-foreground">
          <Wordmark zoom={2.4} />
          <span className="text-[15px] tracking-[0.02em] text-muted-foreground tabular-nums">Version 0.1.7</span>
        </div>
      </Tile>
      <Tile title="Reliability fixes">
        <ReliabilityFixes />
      </Tile>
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
          <DialogTitle className="text-[14px] font-semibold">What’s new in Canopy {WHATS_NEW_VERSION}</DialogTitle>
          <button type="button" onClick={closeWhatsNew} aria-label="Close"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <XIcon className="size-4" />
          </button>
        </div>
        <DialogDescription className="sr-only">Canopy on Windows, chat-to-chat handoffs, and reliability fixes.</DialogDescription>
        <div className="overflow-hidden" style={{ width: BOARD_W * scale, height: BOARD_H * scale }}>
          <div style={{ width: BOARD_W, height: BOARD_H, transform: `scale(${scale})`, transformOrigin: '0 0' }}><WhatsNewBoard /></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
