// The toolbar's Usage popover (usage-popover.tsx), with Antigravity as a third section under Claude and Codex.
// Antigravity's numbers are `agy usage --json`'s for the account in use: a 5-hour and a weekly window, for two groups
// of models ("Gemini models", and "Claude and GPT models"). Each group is a quiet heading over its two meters, and a
// meter is drawn as every meter here is: a line, a hairline bar, when it starts over. Amber only at a limit. The
// account is named by its plan, never an address.
import { useState } from 'react';
import { GaugeIcon, LogInIcon, RefreshCwIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { ProviderLogo } from '@/components/canopy/provider-logo';
import { TitleBarButton } from '@/components/canopy/title-bar';
import { ageText, barWidth, isHot, percentText, resetText } from '@/lib/usage-rules';
import { cn } from '@/lib/utils';
import { ChatWindow, FirstTurn, ModelChip } from './chat';
import { AgyProviderLogo } from './logo';
import { setMock, useMock } from './state';

const HOUR = 3_600_000;
const NOW = Date.now();
type W = { label: string; percent: number; resetsIn: number };

// The same small button as the popover's own (usage-popover.tsx `btn`).
const btn = 'flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-lg border border-foreground/10 bg-card px-2.5 text-small font-medium shadow-[0_1px_1px_rgb(0_0_0/0.04)] hover:bg-accent disabled:pointer-events-none disabled:opacity-60 dark:bg-foreground/[0.06] dark:shadow-none dark:hover:bg-foreground/10';
const rowCls = 'flex items-baseline gap-3 text-ui';

/** One window, as usage-popover.tsx's `Meter`. */
function Meter({ w }: { w: W }) {
  const window = { percent: w.percent, resetsAt: NOW + w.resetsIn };
  const hot = isHot(window, NOW);
  const resets = resetText(window.resetsAt, NOW);
  return (
    <div>
      <div className={rowCls}>
        <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{w.label}</span>
        <span className={cn('ml-auto shrink-0 font-medium tabular-nums', hot ? 'text-warn' : 'text-foreground')}>{percentText(w.percent)}</span>
      </div>
      <div role="meter" aria-label={w.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w.percent)} className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-foreground/[0.08]">
        <div className={cn('h-full rounded-full', hot ? 'bg-warn' : 'bg-foreground/55')} style={{ width: `${barWidth(w.percent)}%` }} />
      </div>
      {resets && <p className="mt-1 text-small text-muted-foreground tabular-nums">{resets}</p>}
    </div>
  );
}

/** A maker's section: its mark and name, the account under them, then what there is to say. */
function Section({ mark, name, line, attention, children }: { mark: React.ReactNode; name: string; line: string; attention?: boolean; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-b border-hairline py-3.5 last:border-b-0" aria-label={`${name} usage`}>
      <div className="flex min-w-0 items-start gap-1.5">
        <span aria-hidden className="-ml-0.5 flex size-5 shrink-0 items-center justify-center">{mark}</span>
        <div className="min-w-0">
          <h3 className="text-ui leading-5 font-semibold">{name}</h3>
          <div className="flex gap-1.5 text-small text-muted-foreground">
            {attention && <span aria-hidden className="mt-[5px] size-1.5 shrink-0 rounded-full bg-warn" />}
            <span className="min-w-0 truncate">{line}</span>
          </div>
        </div>
      </div>
      {children}
    </section>
  );
}

/** One group of Antigravity's models: its name, quietly, over its two windows side by side, so a third maker
 *  adds two short rows to the popover and not four tall ones. */
function Group({ name, windows }: { name: string; windows: W[] }) {
  return (
    <div>
      <h4 className="mb-1.5 text-small font-medium text-muted-foreground">{name}</h4>
      <div className="grid grid-cols-2 gap-x-5">{windows.map((w) => <Meter key={w.label} w={w} />)}</div>
    </div>
  );
}

function Antigravity({ frame }: { frame: string }) {
  if (frame === 'attention') {
    return (
      <Section mark={<AgyProviderLogo size={22} />} name="Antigravity" line="Not signed in" attention>
        <div className="space-y-2.5">
          <p className="text-ui text-muted-foreground">Sign in to Antigravity to see its usage.</p>
          <button type="button" className={btn} onClick={() => setMock({ view: 'signin', frame: 'waiting' })}><LogInIcon className="size-3.5" />Sign in…</button>
        </div>
      </Section>
    );
  }
  const hot = frame === 'hot';
  return (
    <Section mark={<AgyProviderLogo size={22} />} name="Antigravity" line="Google AI Pro">
      <Group name="Gemini models" windows={[
        { label: '5-hour limit', percent: hot ? 93 : 34, resetsIn: hot ? 0.6 * HOUR : 2.5 * HOUR },
        { label: 'Weekly limit', percent: hot ? 71 : 18, resetsIn: 98 * HOUR },
      ]} />
      <Group name="Claude and GPT models" windows={[
        { label: '5-hour limit', percent: 12, resetsIn: 4 * HOUR },
        { label: 'Weekly limit', percent: 40, resetsIn: 98 * HOUR },
      ]} />
    </Section>
  );
}

function UsageButton() {
  const { frame } = useMock();
  const [open, setOpen] = useState(true);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <TitleBarButton label="Usage" className="aria-expanded:bg-sidebar-hover aria-expanded:text-foreground"><GaugeIcon className="size-4" aria-hidden /></TitleBarButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} onOpenAutoFocus={(e) => e.preventDefault()}
          className="usage-pop elev-pop z-50 flex max-h-[min(48rem,var(--radix-popover-content-available-height))] w-[min(352px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-hairline bg-popover text-popover-foreground outline-none">
          <header className="flex h-11 shrink-0 items-center justify-between border-b border-hairline pr-2.5 pl-4">
            <h2 className="text-ui font-semibold">Usage</h2>
            <button type="button" aria-label="Refresh usage" className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><RefreshCwIcon aria-hidden className="size-3.5" /></button>
          </header>
          {/* Mock only: in a short window the list scrolls, so start at its foot, where Antigravity is. */}
          <div className="@container min-h-0 overflow-y-auto overscroll-contain" ref={(el) => { if (el) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; }); }}>
            <div className="ml-4 w-[calc(100cqw-2rem)]">
              <Section mark={<ProviderLogo engine="claude" size={22} />} name="Claude" line="Max · alex@example.com">
                <Meter w={{ label: 'Current session', percent: 34, resetsIn: 1.5 * HOUR }} />
                <Meter w={{ label: 'This week', percent: 58, resetsIn: 72 * HOUR }} />
              </Section>
              <Section mark={<ProviderLogo engine="codex" size={22} />} name="Codex" line="ChatGPT Plus · alex@example.com">
                <Meter w={{ label: '5-hour limit', percent: 21, resetsIn: 3 * HOUR }} />
                <Meter w={{ label: 'Weekly limit', percent: 46, resetsIn: 96 * HOUR }} />
              </Section>
              <Antigravity frame={frame} />
            </div>
          </div>
          <footer className="shrink-0 border-t border-hairline px-4 py-2 text-small text-muted-foreground tabular-nums">{ageText(NOW - 2 * 60_000, NOW)}</footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function UsageView() {
  return (
    <ChatWindow usage={<UsageButton />} model={<ModelChip model="Gemini 4 Neon" effort="High" />}>
      <FirstTurn />
    </ChatWindow>
  );
}
