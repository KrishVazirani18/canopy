// What's new in this version, as one board of tiles (like Apple's feature grids): a large tile for the headline, the
// version, two features drawn small in Canopy's own look, and the smaller things together. Drawn on a fixed 1280×720
// canvas and scaled to fit.
//
//   <WhatsNewBoard />    the board itself (the Playground shows it too)
//   <WhatsNewDialog />   the board as a popup with ×: opened once, after updating to this version (lib/app-update.ts),
//                        or a few seconds after the new look's intro for someone coming from before 0.1.5
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  BookmarkIcon, CheckIcon, ChevronRightIcon, CloudIcon, FileTextIcon, FolderOpenIcon, GaugeIcon, HouseIcon, KeyRoundIcon,
  MessageCircleQuestionIcon, PlugIcon, SearchIcon, SquarePenIcon, SquareTerminalIcon, XIcon,
} from 'lucide-react';
import { AntigravityLogo, ClaudeLogo, OpenAILogo } from './maker-logo';
import { Logo } from './logo';
import { NewChatGarden } from './new-chat-garden';
import { ActivityLine } from './turn-activity-marks';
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

type Maker = 'claude' | 'openai' | 'google';
const Mark = ({ maker, className }: { maker: Maker; className?: string }) =>
  maker === 'claude' ? <ClaudeLogo className={cn('text-[#D97757]', className)} />
    : maker === 'openai' ? <OpenAILogo className={cn('text-foreground', className)} />
    : <AntigravityLogo color className={className} />;

// ---------- Antigravity ----------
function Antigravity() {
  const recents: [Maker, string][] = [
    ['google', 'Speed up the image loader'], ['claude', 'Fix the flaky upload test'],
    ['openai', 'Refactor billing webhooks'], ['google', 'Draft the launch notes'],
  ];
  const ways: [React.ReactNode, string][] = [
    [<AntigravityLogo color className="size-4" />, 'Google account'],
    [<KeyRoundIcon className="size-4" />, 'Gemini API key'],
    [<CloudIcon className="size-4" />, 'Google Cloud project'],
  ];
  return (
    <div className="absolute inset-0 flex flex-col gap-4 px-6 pt-6">
      <div className="flex min-h-0 flex-1 overflow-hidden border border-hairline bg-background text-[12px] text-foreground">
        <div className="flex w-[34%] shrink-0 flex-col border-r border-hairline bg-sidebar px-2.5 pt-3.5">
          <Wordmark zoom={0.72} className="mb-3 ml-1.5" />
          {([[HouseIcon, 'Home', '⌘0'], [SquarePenIcon, 'New Chat', '⌘N'], [SearchIcon, 'Search', '⌘K']] as const).map(([I, label, key]) => (
            <div key={label} className="flex h-7 items-center gap-2 px-1.5"><I className="size-3.5" />{label}<span className="ml-auto text-[10px] text-faint">{shortcut(key)}</span></div>
          ))}
          <div className="mt-3 mb-1 px-1.5 text-[9.5px] tracking-[0.06em] text-faint">PROJECTS</div>
          <div className="mb-2 flex h-7 items-center gap-2 px-1.5"><FolderOpenIcon className="size-3.5" />storefront</div>
          <div className="mb-1 px-1.5 text-[9.5px] tracking-[0.06em] text-faint">RECENTS</div>
          {recents.map(([m, t], i) => (
            <div key={t} className={cn('flex h-7 items-center gap-2 px-1.5', i === 0 && 'bg-foreground/[0.07]')}>
              <Mark maker={m} className="size-3.5" /><span className="truncate">{t}</span>
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col px-6 pt-5 pb-4">
          <div className="ml-auto max-w-[80%] border border-hairline bg-card px-3 py-2 leading-4">Speed up the image loader on the product page</div>
          <div className="mt-4 space-y-2 leading-[17px] text-foreground/85">
            <p className="flex items-center gap-1 text-muted-foreground">Read 3 files and ran 2 commands<ChevronRightIcon className="size-3.5" /></p>
            <p>Thumbnails now decode lazily and come from a small cache, so the product page paints before the full images arrive.</p>
            <p className="flex items-center gap-1.5 text-muted-foreground"><CheckIcon className="size-3.5" />2 files changed, tests pass</p>
          </div>
          <div className="mt-5 ml-auto max-w-[80%] border border-hairline bg-card px-3 py-2 leading-4">Add a test for the cache</div>
          <div className="mt-4"><ActivityLine scene="puzzle" elapsed="12s" /></div>
          <div className="mt-auto flex h-[68px] flex-col justify-between border border-foreground/25 bg-card px-3 py-2.5">
            <span className="text-faint">Ask anything</span>
            <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>Ask</span><span className="flex items-center gap-1"><AntigravityLogo color className="size-3" />Gemini 4 Hydrogen</span>
            </div>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-[12px] text-foreground">
        {ways.map(([icon, label]) => (
          <span key={label} className="flex h-8 items-center gap-2 border border-hairline bg-background px-3">{icon}{label}</span>
        ))}
      </div>
    </div>
  );
}

// ---------- The release ----------
function Hero() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-foreground">
      <Wordmark zoom={2.4} />
      <span className="text-[15px] tracking-[0.02em] text-muted-foreground tabular-nums">Version {WHATS_NEW_VERSION}</span>
    </div>
  );
}

// ---------- Themes: the same new chat in three of them, fanned ----------
// Real palettes from the theme list (themes/monkeytype.ts): Serika Dark, Can't Get More Pink, Catppuccin.
type Pal = { bg: string; main: string; text: string; sub: string; subAlt: string };
const PALS: Pal[] = [
  { bg: '#323437', main: '#e2b714', text: '#d1d0c5', sub: '#646669', subAlt: '#2c2e31' },
  { bg: '#ffd7e9', main: '#ed80e9', text: '#472044', sub: '#713866', subAlt: '#F0C0FE' },
  { bg: '#1e1e2e', main: '#cba6f7', text: '#cdd6f4', sub: '#7f849c', subAlt: '#181825' },
];
function ThemedChat({ p, garden }: { p: Pal; garden?: boolean }) {
  return (
    <div className="relative size-full overflow-hidden" style={{ background: p.bg, color: p.text }}>
      {garden && <div className="absolute inset-0 opacity-90"><NewChatGarden /></div>}
      <div className="relative flex items-center gap-1 px-2.5 pt-2 text-[10px] font-bold">
        <Logo className="size-3" style={{ color: p.main }} /><span className="font-brand tracking-[-0.03em]">Canopy</span>
      </div>
      <div className="relative mt-[18px] text-center text-[11.5px] font-semibold tracking-[-0.01em]">What are we working on?</div>
      <div className="relative mx-3.5 mt-2.5 flex h-7 items-center justify-between border px-2 text-[9px]" style={{ borderColor: p.sub, background: p.subAlt, color: p.sub }}>
        <span>Ask anything</span><span className="size-[7px] rounded-full" style={{ background: p.main }} />
      </div>
    </div>
  );
}
function Themes() {
  const pos = ['left-[22px] top-[18px]', 'left-[52px] top-[56px]', 'left-[82px] top-[94px]'];
  return (
    <div className="absolute inset-0">
      {PALS.map((p, i) => (
        <div key={p.bg} className={cn('absolute h-[136px] w-[196px] border border-black/10 shadow-[0_14px_30px_-18px_rgb(0_0_0/0.55)]', pos[i])}>
          <ThemedChat p={p} garden={i === 2} />
        </div>
      ))}
    </div>
  );
}

// ---------- Remote Control: /rc in Canopy, the same chat on a phone ----------
function Remote() {
  return (
    <div className="absolute inset-0 flex items-center gap-4 pl-6">
      <div className="w-[118px] shrink-0 space-y-2">
        <div className="flex h-[54px] flex-col justify-between border border-foreground/25 bg-background px-2.5 py-2">
          <span className="text-[12px] text-foreground">/rc<span className="ml-px inline-block h-3 w-px translate-y-0.5 bg-foreground" /></span>
          <span className="flex items-center gap-1 text-[9px] text-muted-foreground"><ClaudeLogo className="size-2.5 text-[#D97757]" />Opus 5.5</span>
        </div>
        <div className="text-[10px] leading-[14px] text-muted-foreground">Remote Control is on</div>
      </div>
      <div className="relative h-full flex-1 self-end overflow-hidden">
        <div className="absolute top-5 left-0 h-[300px] w-[140px] rounded-full border-[1.5px] border-foreground/60 bg-background p-[5px] shadow-[0_18px_36px_-22px_rgb(0_0_0/0.6)]" style={{ borderRadius: 24 }}>
          <div className="flex size-full flex-col rounded-full border border-hairline bg-card px-2.5 pt-2 text-foreground" style={{ borderRadius: 19 }}>
            <div className="flex items-center justify-between text-[7.5px] font-semibold"><span>9:41</span><span className="h-[9px] w-9 rounded-full bg-foreground/85" style={{ borderRadius: 9 }} /><span className="w-4" /></div>
            <div className="mt-2.5 flex items-center gap-1 border-b border-hairline pb-1.5 text-[8.5px] font-semibold"><ClaudeLogo className="size-2.5 shrink-0 text-[#D97757]" /><span>Fix the login redirect</span></div>
            <div className="mt-2 ml-auto max-w-[88%] bg-foreground/[0.07] px-1.5 py-1 text-[8px] leading-[11px]">Also check the logout path</div>
            <p className="mt-2 text-[8px] leading-[11px] text-foreground/80">Done. Logging out now clears the session and lands on the sign-in page.</p>
            <div className="mt-2.5 flex h-5 items-center border border-hairline px-1.5 text-[7.5px] text-faint">Reply to Claude</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- Also new: the smaller things, together ----------
function More() {
  const rows: [typeof GaugeIcon, string][] = [
    [FileTextIcon, 'Documents a chat makes open beside it'],
    [GaugeIcon, 'Usage by day, engine and model'],
    [SquareTerminalIcon, 'A terminal for each project'],
    [PlugIcon, 'Connectors sign in with one click'],
    [BookmarkIcon, 'Favorite models first in the menu'],
    [MessageCircleQuestionIcon, 'Side questions on the message box'],
  ];
  return (
    <div className="absolute inset-0 flex flex-col justify-center px-6 pt-5">
      {rows.map(([I, t]) => (
        <div key={t} className="flex h-9 items-center gap-2.5 border-b border-hairline text-[12px] text-foreground last:border-b-0">
          <I className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{t}</span>
        </div>
      ))}
    </div>
  );
}

export function WhatsNewBoard() {
  return (
    <div className="grid size-full grid-cols-4 grid-rows-2 gap-3 bg-background p-3">
      <Tile title="Antigravity joins Claude Code and Codex" line="Google’s agent, in the same sidebar. Sign in with your Google account, a Gemini API key or a Cloud project." className="col-span-2 row-span-2"><Antigravity /></Tile>
      <Tile><Hero /></Tile>
      <Tile title="Make it yours" line="A library of themes. The logo and the new-chat garden take on its colors."><Themes /></Tile>
      <Tile title="Continue on your phone" line="Type /rc in a Claude chat, then pick it up in the Claude app."><Remote /></Tile>
      <Tile title="And a few more"><More /></Tile>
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
        <DialogDescription className="sr-only">Antigravity next to Claude Code and Codex, themes, continuing a chat on your phone, and a few more things.</DialogDescription>
        <div className="overflow-hidden" style={{ width: BOARD_W * scale, height: BOARD_H * scale }}>
          <div style={{ width: BOARD_W, height: BOARD_H, transform: `scale(${scale})`, transformOrigin: '0 0' }}><WhatsNewBoard /></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
