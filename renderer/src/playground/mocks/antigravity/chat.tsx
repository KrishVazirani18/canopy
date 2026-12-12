// A chat window to set the other views in: the title bar (title-bar.tsx: the chat's name, which opens its menu, and
// the Multi, Usage and panel buttons), a short conversation, and the message box with its chips (composer.tsx). Drawn
// here over sample data; the pieces each view is about are passed in.
import { ArrowRightIcon, ArrowUpIcon, ChevronDownIcon, GaugeIcon, LayoutGridIcon, PanelLeftIcon, PanelRightIcon, PlusIcon, ShieldCheckIcon } from 'lucide-react';
import { Logo } from '@/components/canopy/logo';
import { ClaudeLogo, OpenAILogo } from '@/components/canopy/maker-logo';
import { TitleBarButton } from '@/components/canopy/title-bar';
import { UserBubble } from '@/components/canopy/transcript';
import { cn } from '@/lib/utils';
import { AntigravityLogo } from './logo';

export type Maker = 'claude' | 'openai' | 'google';

/** A maker's mark where the app draws it in ink (the model menu, the handoff line). */
export function InkMark({ maker, className }: { maker: Maker; className?: string }) {
  if (maker === 'openai') return <OpenAILogo className={className} />;
  if (maker === 'google') return <AntigravityLogo className={className} />;
  return <ClaudeLogo className={className} />;
}

// The composer's chip (controls.tsx `chip`).
export const chip = 'chip flex h-8 select-none items-center gap-1.5 rounded-full text-ui text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground';

/** "Canopy switched from <model> → <model>", as handoff-line.tsx draws it, with a third maker's mark. */
export function Switched({ from, to }: { from: { maker: Maker; model: string }; to: { maker: Maker; model: string } }) {
  const end = (e: { maker: Maker; model: string }) => (
    <span className="flex min-w-0 items-center gap-1.5">
      <InkMark maker={e.maker} className="size-3.5 text-foreground" />
      <span className="truncate text-foreground">{e.model}</span>
    </span>
  );
  return (
    <div data-handoff="switch" className="ml-auto flex max-w-[85%] min-w-0 items-center gap-1.5 rounded-2xl bg-secondary px-4 py-2 text-body text-muted-foreground">
      <span className="flex shrink-0 items-center gap-1.5">
        <Logo className="size-4 shrink-0 -translate-y-px text-brand" />
        <span className="font-brand font-bold tracking-[-0.02em] text-foreground">Canopy</span>
      </span>
      <span className="shrink-0">switched from</span>
      {end(from)}
      <ArrowRightIcon aria-hidden className="size-3.5 shrink-0 text-faint" />
      {end(to)}
    </div>
  );
}

let n = 0;
export const You = ({ text }: { text: string }) => <UserBubble user={{ t: 'user', key: `you-${n++}`, rev: 0, at: 0, images: 0, text }} />;
export const Reply = ({ children }: { children: React.ReactNode }) => <div className="text-body leading-relaxed text-foreground/90">{children}</div>;
export const Code = ({ children }: { children: React.ReactNode }) => <code className="rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]">{children}</code>;

/** The first turn every view's chat has. */
export function FirstTurn() {
  return (
    <>
      <You text="Why does the login test fail on CI but not on my Mac?" />
      <Reply>CI runs the suite with <Code>TZ=UTC</Code>, and the session expiry in the test fixture is written in local time, so on CI it has already passed by the time the test checks it.</Reply>
    </>
  );
}

/** The message box, with the chips along its foot: add, permissions, the context ring, the model chip, send. */
function Composer({ model }: { model: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[calc(var(--col)+80px)] shrink-0 px-6 pb-6">
      <div className="relative rounded-[22px] border border-black/[0.06] bg-card shadow-[0_6px_28px_-6px_rgb(0_0_0/0.10)] dark:border-white/[0.07] dark:bg-[oklch(0.27_0_0)] dark:shadow-[0_8px_30px_-8px_rgb(0_0_0/0.5)]">
        <div className="min-h-[88px] px-5 pt-5 pb-3 text-body text-faint">Reply…</div>
        <div className="flex h-13 items-center gap-1 px-3 pb-3">
          <span className="chip flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground"><PlusIcon className="size-4" /></span>
          <span className={cn(chip, 'px-2')}><ShieldCheckIcon className="size-3.5" />Ask<ChevronDownIcon className="size-3 text-faint" /></span>
          <div className="flex-1" />
          <span className="chip flex size-8 items-center justify-center rounded-full" aria-hidden>
            <svg viewBox="0 0 16 16" className="size-3.5 -rotate-90">
              <circle cx="8" cy="8" r="6.5" className="fill-none stroke-foreground/15 stroke-2" />
              <circle cx="8" cy="8" r="6.5" className="fill-none stroke-muted-foreground stroke-2" strokeLinecap="round" strokeDasharray={`${0.22 * 40.8} 40.8`} />
            </svg>
          </span>
          {model}
          <span className="ml-1 flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-faint"><ArrowUpIcon className="size-4" /></span>
        </div>
      </div>
    </div>
  );
}

/** The model chip, drawn only (the model menu view hangs its menu on a real one). */
export function ModelChip({ model, effort }: { model: string; effort: string }) {
  return (
    <span className={cn(chip, 'pr-2 pl-2.5')}>
      <span className="text-foreground">{model}</span><span className="text-muted-foreground">{effort}</span><ChevronDownIcon className="size-3 text-faint" />
    </span>
  );
}

/** The chat's name in the title bar, drawn only (the move view hangs the chat's menu on a real one). */
export function ChatTitle({ title }: { title: string }) {
  return (
    <span className="flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 font-medium text-foreground">
      <span className="truncate">{title}</span><ChevronDownIcon className="size-3 shrink-0 opacity-50" />
    </span>
  );
}

export const TITLE = 'Fix the flaky login test';

export function ChatWindow({ title = <ChatTitle title={TITLE} />, usage, model, children }: {
  title?: React.ReactNode; usage?: React.ReactNode; model: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="relative flex h-11 shrink-0 items-center border-b bg-sidebar pr-[10px] pl-[84px]">
        <TitleBarButton label="Hide sidebar"><PanelLeftIcon className="size-4" /></TitleBarButton>
        <div className="pointer-events-none absolute inset-y-0 right-0 left-[128px] flex items-center justify-center px-16 pr-[148px] text-ui">
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 px-1.5 text-muted-foreground">canopy</span>
            <span className="text-faint">›</span>
            {title}
          </div>
        </div>
        <div className="flex-1" />
        <TitleBarButton label="Multi mode"><LayoutGridIcon className="size-4" /></TitleBarButton>
        {usage ?? <TitleBarButton label="Usage"><GaugeIcon className="size-4" aria-hidden /></TitleBarButton>}
        <TitleBarButton label="Show panel"><PanelRightIcon className="size-4" /></TitleBarButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[var(--col)] flex-col gap-6 px-6 py-8">{children}</div>
      </div>
      <Composer model={model} />
    </div>
  );
}
