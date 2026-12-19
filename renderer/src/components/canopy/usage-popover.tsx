// The toolbar's Usage popover: for the account in use per maker, how much of its plan's limits is used, or what it
// has spent when it is billed per use. Each provider shows the account currently in use. Antigravity's limits come in
// two groups of models, each a quiet heading over its two meters; the popover is tall enough for three makers.
//
// Accounts billed per use share one cost table. A subscription window is drawn as the context meter is (chat-vitals.tsx):
// one line, a hairline bar, a faint line. The marks are the only colour; amber only at a limit. The numbers and
// their timing are main's (src/core/usage.mjs); the words are usage-rules.ts. Near a limit, which account may be
// offered instead is the accounts' own rule (account-rules.ts `limitOffer`: one billed per use, never another plan),
// and taking the offer is the same switch as "Use" on an account's row in Settings.
// While this is not on screen nothing is read: it stops asking, and tells main so.
import { Fragment, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { ChevronRightIcon, RefreshCwIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { toast } from 'sonner';
import { Spinner } from '@/components/ui/spinner';
import { limitOffer } from '@/lib/account-rules';
import { chooseAccount, useAccounts } from '@/lib/accounts';
import { api, type Engine, type UsageSection, type UsageView, type UsageWindow } from '@/lib/api';
import { openAccounts } from '@/lib/signin';
import { useAgyPresent } from '@/lib/antigravity';
import { StoreContext } from '@/lib/store';
import { feature } from '@/lib/telemetry';
import { ui } from '@/lib/ui';
import { readUsage, refreshUsage, useUsage, watchUsage } from '@/lib/usage';
import { groupLabel, usageGroups } from '@/lib/agy-rules';
import { MAKER, accountLine, ageText, attentionText, barWidth, creditsText, extraText, isHot, nearText, offerLabel, percentText, resetText, spendAmount, spendNote, switchedText } from '@/lib/usage-rules';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { RowSignIn, useAccountSignIn } from './account-prompt';
import { ProviderLogo } from './provider-logo';

// The same small button as an account row's in Settings (account-actions.tsx `ROW_BTN`).
const btn = 'flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-lg border border-foreground/10 bg-card px-2.5 text-small font-medium shadow-[0_1px_1px_rgb(0_0_0/0.04)] hover:bg-accent disabled:pointer-events-none disabled:opacity-60 dark:bg-foreground/[0.06] dark:shadow-none dark:hover:bg-foreground/10';
// A name on the left, its number on the right: every row of this tab.
const row = 'flex items-baseline gap-3 text-ui';
type Refresh = (engine?: Engine) => void;

const Checking = () => <div role="status" className="flex min-h-15 items-center gap-2 text-ui text-muted-foreground"><Spinner aria-hidden className="size-3.5 motion-reduce:animate-none" />Checking usage…</div>;

/** One window, drawn as the context meter is: its name and how full it is, a hairline bar, and when it starts over.
 *  `label`: a shorter name to show, under a heading that says the rest (the meter keeps the full one). */
function Meter({ w, now, label }: { w: UsageWindow; now: number; label?: string }) {
  const hot = isHot(w, now);
  const resets = resetText(w.resetsAt, now);
  const percent = percentText(w.percent);
  return (
    <div>
      <div className={row}>
        <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{label ?? w.label}</span>
        <span className={cn('ml-auto shrink-0 font-medium tabular-nums', hot ? 'text-warn' : 'text-foreground')}>{percent}</span>
      </div>
      <div role="meter" aria-label={w.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w.percent)} aria-valuetext={`${percent} used`}
        className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-foreground/[0.08]">
        <div className={cn('h-full rounded-full transition-[width] duration-250 ease-out motion-reduce:transition-none', hot ? 'bg-warn' : 'bg-foreground/55')} style={{ width: `${barWidth(w.percent)}%` }} />
      </div>
      {resets && <p className="mt-1 text-small text-muted-foreground tabular-nums">{resets}</p>}
    </div>
  );
}

/** A row's value, in the Stats tab's voice ("$1.84 spent"): its numbers stand, and the words with them ("of",
 *  "tokens", a state like "Off") are said quietly. */
function Value({ text }: { text: string }) {
  return (
    <span className="ml-auto min-w-0 text-right text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
      {text.split(' ').map((word, i) => (
        <Fragment key={i}>{i > 0 && ' '}{/\d/.test(word) ? <span className="font-medium text-foreground">{word}</span> : word}</Fragment>
      ))}
    </span>
  );
}

/** A name and its value on one line: extra usage, credits, what was spent. */
function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className={row}>
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <Value text={value} />
    </div>
  );
}

/** The last read did not work. What there was stays above; this says so, with its age, and offers to try again. */
function Unavailable({ s, now, refresh }: { s: UsageSection; now: number; refresh: Refresh }) {
  return (
    <div className="space-y-2.5">
      <p className="text-ui text-muted-foreground">Usage isn’t available right now.</p>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => refresh(s.engine)} disabled={s.loading} className={btn}>{s.loading && <Spinner className="size-3" />}Try Again</button>
        {s.at !== null && <p className="min-w-0 truncate text-small text-faint tabular-nums">{ageText(s.at, now)}</p>}
      </div>
    </div>
  );
}

/** Near a limit, and an account billed per use exists: a quiet offer to use it for new chats. Never taken for you. */
function Offer({ s }: { s: UsageSection }) {
  const [busy, setBusy] = useState(false);
  const accounts = useAccounts();
  const { near } = s;
  // An offer is about new chats: only beside the account they use.
  if (s.primary === false) return null;
  // Never another plan, and never the account these numbers are about.
  const offer = near ? limitOffer(accounts?.list, s.engine, s.account.id) : null;
  if (!near || !offer) return null;
  const take = async () => {
    setBusy(true);
    const r = await chooseAccount(s.engine, offer.id); // the list changing brings this tab its new numbers
    setBusy(false);
    const said = switchedText(offer);
    if (r.ok) toast(said.title, { description: said.description });
    else toast.error(r.message);
  };
  return (
    <div className="flex items-center gap-3 text-small">
      <span className="min-w-0 flex-1 text-muted-foreground">{nearText(near)}</span>
      <button type="button" onClick={take} disabled={busy} className={btn}>{offerLabel(offer)}</button>
    </div>
  );
}

/** The windows that count one group of an account's models (Antigravity's "Gemini models", "Claude and GPT models"):
 *  the group's name, quietly, over its windows side by side, so a third maker adds two short rows to the popover and
 *  not four tall ones. */
function Group({ name, windows, now }: { name: string; windows: UsageWindow[]; now: number }) {
  return (
    <div>
      <h4 className="mb-1.5 text-small font-medium text-muted-foreground">{name}</h4>
      <div className="grid grid-cols-2 gap-x-5">{windows.map((w) => <Meter key={w.key} w={w} now={now} label={groupLabel(w.label, name)} />)}</div>
    </div>
  );
}

/** A plan: a meter per window (in its group, when the windows say which of the models they count), extra usage and
 *  any credits the provider reports. */
function Plan({ s, now, refresh, loading }: { s: UsageSection; now: number; refresh: Refresh; loading?: ReactNode }) {
  if (loading) return loading;
  if (s.at === null && !s.error) return <Checking />;
  const read = s.at !== null; // there are numbers, from now or from before
  const credits = read && s.credits ? creditsText(s.credits) : null;
  return (
    <>
      {read && usageGroups(s.windows).map((g) => (g.name
        ? <Group key={g.name} name={g.name} windows={g.windows} now={now} />
        : g.windows.map((w) => <Meter key={w.key} w={w} now={now} />)))}
      {read && s.extra && <Line label="Extra usage" value={extraText(s.extra)} />}
      {credits && <Line label="Credits" value={credits} />}
      {read && <Offer s={s} />}
      {s.error && <Unavailable s={s} now={now} refresh={refresh} />}
    </>
  );
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function SpendValue({ dollars, unpriced }: { dollars: number; unpriced?: number }) {
  const { label, detail } = spendAmount(dollars, unpriced);
  return <span className="font-medium text-foreground tabular-nums" title={detail}>{label}</span>;
}

/** One set of dates for all metered accounts. Prices and unpriced usage use separate words. */
function SpendSummary({ sections, includeChat }: { sections: UsageSection[]; includeChat: boolean }) {
  const heading = useId();
  const counts = sections.flatMap(({ count }) => count ? [count] : []);
  const since = counts[0]?.since ?? null;
  const sharedSince = since !== null && counts.every(count => count.since === since) ? since : null;
  const chats = includeChat ? sections.flatMap(({ count, engine }) => count?.chat != null
    ? [{ engine, amount: count.chat, unpriced: count.unpriced?.chat }] : []) : [];
  const note = spendNote(sections);
  const hasUnpriced = sections.some(({ count }) => (count?.unpriced?.today ?? 0) > 0 || (count?.unpriced?.month ?? 0) > 0)
    || chats.some(({ unpriced }) => (unpriced ?? 0) > 0);
  return (
    <section className="py-3.5" aria-labelledby={heading}>
      <h3 id={heading} className="text-ui font-medium">Estimated cost in Canopy</h3>
      <table className="mt-1.5 w-full text-ui" aria-labelledby={heading}>
        <thead className="border-b border-hairline text-small text-muted-foreground">
          <tr>
            <th scope="col" className="pb-1.5 text-left"><span className="sr-only">Provider</span></th>
            <th scope="col" className="px-1.5 pb-1.5 text-right font-normal">Today</th>
            <th scope="col" className="pl-1.5 pb-1.5 text-right font-normal">{sharedSince === null ? 'This month' : `Since ${shortDate.format(sharedSince)}`}</th>
          </tr>
        </thead>
        <tbody>
          {sections.map(({ engine, account, count, error }) => <tr key={`${engine}:${account.id}`} className="align-top">
            <th scope="row" className="py-1.5 pr-2 text-left font-medium">
              <div className="flex items-center gap-1.5"><span aria-hidden="true"><ProviderLogo engine={engine} size={16} /></span>{MAKER[engine]}</div>
              {/* Which account the dollars are for ("API key ••••f5a7"): beside a plan of the same maker, $0.00 is not all of it. */}
              {account.label && <p className="mt-0.5 max-w-36 truncate pl-[22px] text-small font-normal text-muted-foreground" title={account.label}>{account.label}</p>}
              {count && error && <p className="mt-0.5 pl-[22px] text-small font-normal text-muted-foreground">Last read</p>}
            </th>
            {count ? <>
              <td className="px-1.5 py-1.5 text-right"><SpendValue dollars={count.today} unpriced={count.unpriced?.today} /></td>
              <td className="py-1.5 pl-1.5 text-right">
                <SpendValue dollars={count.month} unpriced={count.unpriced?.month} />
                {sharedSince === null && count.since != null && <p className="mt-0.5 text-small text-muted-foreground">Since {shortDate.format(count.since)}</p>}
              </td>
            </> : <td colSpan={2} className="py-1.5 text-right text-small text-muted-foreground">{error ? 'Unavailable' : 'Checking…'}</td>}
          </tr>)}
        </tbody>
      </table>
      {chats.length > 0 && <div className="mt-1 space-y-1.5 border-t border-hairline pt-2">
        {chats.map(({engine, amount, unpriced}) => <p key={engine} className="flex justify-between gap-2 text-small text-muted-foreground">
          <span>{chats.length === 1 ? 'This chat total' : `This ${MAKER[engine]} chat total`}</span><SpendValue dollars={amount} unpriced={unpriced} />
        </p>)}
      </div>}
      {hasUnpriced && <p className="mt-2 text-small text-muted-foreground">Tokens without a price are excluded.</p>}
      {note && <p className="mt-2 text-small text-muted-foreground">{note}</p>}
    </section>
  );
}

/** The account needs you before anything can be read for it: its maker's sign-in when that would fix it, else its
 *  maker's page in Settings, where the accounts are and what else one may need is (a new key, say). */
function Attention({ s }: { s: UsageSection }) {
  const signIn = useAccountSignIn(s.account);
  return (
    <div className="space-y-2.5">
      <p className="text-ui text-muted-foreground">{attentionText(s)}</p>
      {signIn ? <RowSignIn account={s.account} className={btn} />
        : <Popover.Close asChild><button type="button" onClick={() => openAccounts(s.engine)} className={btn}>Open Accounts</button></Popover.Close>}
    </div>
  );
}

export function UsageAccountSection({ s, now, refresh, loading }: { s: UsageSection; now: number; refresh: Refresh; loading?: ReactNode }) {
  const attention = s.shape === 'attention';
  const line = accountLine(s);
  // A plan's line ends in an address, which is cut short when it is long. Every other line is words ("billed by
  // your provider", what is wrong with the account): those are said in full, on a second line if they must be.
  const cut = s.shape === 'plan';
  return (
    <section className="space-y-3 border-b border-hairline py-3.5 last:border-b-0" aria-label={`${MAKER[s.engine]} usage`}>
      <div className="flex min-w-0 items-start gap-1.5">
        <span aria-hidden className="-ml-0.5 flex size-5 shrink-0 items-center justify-center"><ProviderLogo engine={s.engine} size={22} /></span>
        <div className="min-w-0">
          <h3 className="text-ui leading-5 font-semibold">{MAKER[s.engine]}</h3>
          {/* What is wrong, when something is, behind the one amber dot. */}
          <div className="flex gap-1.5 text-small text-muted-foreground">
            {attention && <span aria-hidden className="mt-[5px] size-1.5 shrink-0 rounded-full bg-warn" />}
            <span className={cn('min-w-0', cut ? 'truncate' : '[overflow-wrap:anywhere]')} title={cut ? line : undefined}>{line}</span>
          </div>
        </div>
      </div>
      {attention ? <Attention s={s} /> : <Plan s={s} now={now} refresh={refresh} loading={loading} />}
    </section>
  );
}

// The window is hidden or minimized: nobody is looking, so nothing is asked.
const usePageHidden = () => useSyncExternalStore(
  (cb) => { document.addEventListener('visibilitychange', cb); return () => document.removeEventListener('visibilitychange', cb); },
  () => document.hidden,
);
/** Which chat is on screen. Changes when another chat is opened, never per streamed frame. */
function useChatOnScreen() {
  const s = useContext(StoreContext);
  return useSyncExternalStore(s.subscribe, () => `${s.meta.engine}:${s.meta.sessionId ?? ''}`);
}
/** The time, moving on while the tab is on screen: ages ("Updated 3 min ago") and reset times read right. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

export function ChatUsagePopover({ trigger, multi }: { trigger: ReactElement; multi: boolean }) {
  const [open, setOpen] = useState(false);
  const hidden = usePageHidden();
  const available = typeof api.usage?.get === 'function';
  const onScreen = open && !hidden && available;
  const usage = useUsage();
  const now = useNow(onScreen);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('canopy:usage', show);
    return () => window.removeEventListener('canopy:usage', show);
  }, []);
  useEffect(() => { if (open) feature('usage_opened'); }, [open]);
  return <>
    {onScreen && <WatchUsage />}
    <UsagePopover trigger={trigger} open={open} onOpenChange={setOpen} usage={usage} now={now}
      refresh={refreshUsage} available={available} includeChat={!multi} />
  </>;
}

function WatchUsage() {
  const accounts = useAccounts();
  const chat = useChatOnScreen();
  useEffect(watchUsage, []);
  const previous = useRef({ accounts, chat });
  useEffect(() => {
    if (previous.current.chat !== chat || previous.current.accounts !== accounts) {
      previous.current = { accounts, chat };
      void readUsage();
    }
  }, [accounts, chat]);
  return null;
}

export function UsagePopover({ trigger, open, onOpenChange, usage, now, refresh, available = true, includeChat = true }: {
  trigger: ReactElement; open: boolean; onOpenChange: (open: boolean) => void; usage: UsageView | null; now: number;
  refresh: Refresh; available?: boolean; includeChat?: boolean;
}) {
  const title = useId();
  const surface = useRef<HTMLDivElement>(null);
  const sections = usage?.sections ?? [];
  const spend = sections.filter(s => s.shape === 'spend');
  const accounts = sections.filter(s => s.shape !== 'spend');
  const checking = available && (!usage || usage.checking || sections.some((s) => s.loading));
  const stamps = sections.flatMap((s) => s.at !== null && !s.error ? [s.at] : []);
  const showAge = stamps.length > 0 && !sections.some((s) => s.error);
  const agy = useAgyPresent();
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content ref={surface} aria-labelledby={title} align="end" sideOffset={8} collisionPadding={12} inert={!open}
          onOpenAutoFocus={(e) => { e.preventDefault(); surface.current?.focus({ preventScroll: true }); }}
          className="usage-pop elev-pop z-50 flex max-h-[min(48rem,var(--radix-popover-content-available-height))] w-[min(352px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-hairline bg-popover text-popover-foreground outline-none [-webkit-app-region:no-drag]">
          <header className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline pr-2.5 pl-4">
            <h2 id={title} className="text-ui font-semibold">Usage</h2>
            <span className="ml-auto truncate text-small text-faint tabular-nums">{showAge && ageText(Math.min(...stamps), now)}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="Refresh usage" aria-disabled={checking || !available}
                  onClick={() => { if (!checking && available) refresh(); }}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground aria-disabled:opacity-55 aria-disabled:hover:bg-transparent">
                  {checking ? <Spinner aria-hidden className="size-3.5 motion-reduce:animate-none" /> : <RefreshCwIcon aria-hidden className="size-3.5" />}
                </button>
              </TooltipTrigger>
              <TooltipContent>Refresh usage</TooltipContent>
            </Tooltip>
          </header>
          <div className="@container min-h-0 overflow-y-auto overscroll-contain">
            <div className="ml-4 w-[calc(100cqw-2rem)]">
              {!available ? <p className="py-4 text-ui text-muted-foreground">Usage isn’t available right now.</p>
                : !sections.length && checking ? <Checking />
                : !sections.length ? <div className="space-y-2.5 py-4">
                  <p className="text-ui text-muted-foreground">{agy ? 'Sign in to Claude Code, Codex or Antigravity to see usage.' : 'Sign in to Claude Code or Codex to see usage.'}</p>
                  <Popover.Close asChild><button type="button" className={btn} onClick={() => ui.openSettings('accounts')}>Open Accounts</button></Popover.Close>
                </div>
                : <>
                  {accounts.map((s) => <UsageAccountSection key={`${s.engine}:${s.account.id}`} s={s} now={now} refresh={refresh} />)}
                  {spend.length > 0 && <SpendSummary sections={spend} includeChat={includeChat} />}
                </>}
            </div>
          </div>
          <footer className="shrink-0 border-t border-hairline px-3 py-2.5">
            <Popover.Close asChild>
              <button type="button" onClick={() => ui.openSettings('usage')} className="flex h-9 w-full items-center justify-between rounded-md bg-accent px-3 text-ui font-medium text-foreground hover:bg-sidebar-accent">
                View more <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
              </button>
            </Popover.Close>
          </footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
