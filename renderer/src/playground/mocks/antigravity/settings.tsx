// Settings, with Antigravity as a third tool. Two views of it:
//   Accounts   the page as it ships today: each tool's heading, its accounts and keeping it up to date, Claude Code
//              first, then Codex, then Antigravity (settings/pages.tsx `AccountsPage`, with the parts drawn here
//              over sample data).
//   Page       Antigravity's whole page, as codex-page.tsx draws Codex's (`CodexBody` with no `part`): who it is with
//              its glances, its accounts, updates, and where it lives.
// In six states: not on this Mac (Canopy installs it, with Google's installer, from a click), installing, installed
// with nobody signed in, signed in (the plan, never an address), Canopy updating it, and too old for Canopy.
//
// Built from Settings' own kit (settings/kit.tsx) and the accounts' own row parts (account-actions.tsx). The words
// that are worked out come from the same functions Codex's page uses (codex-settings-words.ts, upkeep-words.ts).
import { Fragment, useEffect, useRef, useState } from 'react';
import { BookmarkIcon, CheckIcon, CircleUserRoundIcon, DownloadIcon, FolderIcon, KeyRoundIcon, LayersIcon, LogInIcon, MessageSquareIcon, MoreHorizontalIcon, PlusIcon, RefreshCwIcon, SearchIcon, SlidersHorizontalIcon, SquareTerminalIcon, WrenchIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ROW, ROW_BTN, RowMark } from '@/components/canopy/account-actions';
import { ClaudeLogo, OpenAILogo } from '@/components/canopy/maker-logo';
import { Button, Glances, Identity, Mark, Page, Refresh, Row, Section, SettingsNav, Status, Switch, ToolHead, Value, type Glance } from '@/components/canopy/settings/kit';
import { accountGlance, codexHeadline, updatesGlance } from '@/lib/codex-settings-words';
import { switchOn, upkeepLine, type ToolUpkeep } from '@/lib/upkeep-words';
import { cn } from '@/lib/utils';
import { AgyMark, AgyRowMark } from './logo';
import { HELD, setMock, useMock } from './state';

export type AgyState = 'missing' | 'installing' | 'signedout' | 'signedin' | 'update' | 'old';

// ---------- sample data ----------

const MIN = 60_000;
const NOW = Date.now();
const upkeep = (patch: Partial<ToolUpkeep> = {}): ToolUpkeep => ({
  autoUpdate: true, blockedBy: null, version: '1.5.29', engineVersion: '1.5.22', behind: false, doing: null,
  lastCheck: { at: NOW - 5 * MIN, result: 'current', version: '1.5.29', detail: null, reason: 'schedule' }, lastUpdate: null, fixups: [], drift: [],
  ...patch,
});
/** What Canopy's upkeep says about Antigravity in each state (null: nothing to look after yet). */
const UPKEEP: Record<AgyState, ToolUpkeep | null> = {
  missing: null, installing: null, signedout: upkeep(), signedin: upkeep(),
  update: upkeep({ doing: 'updating' }),
  old: upkeep({ version: '1.5.12', behind: true, lastCheck: { at: NOW - 2 * MIN, result: 'current', version: '1.5.12', detail: null, reason: 'launch' } }),
};
const installed = (s: AgyState) => s !== 'missing' && s !== 'installing';
const PLAN = 'Google AI Pro';

// ---------- the parts of an account's row, as account-actions.tsx draws them ----------

function Detail({ text, attention }: { text: string; attention?: boolean }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-1.5 text-small', attention ? 'text-foreground/85' : 'text-muted-foreground')}>
      {attention && <span role="img" aria-label="Needs attention" className="size-1.5 shrink-0 rounded-full bg-warn" />}
      <span className="truncate" title={text}>{text}</span>
    </div>
  );
}

function More({ label, items }: { label: string; items: string[] }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`More for ${label}`}
          className="-mr-1.5 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground">
          <MoreHorizontalIcon className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {items.map((item, i) => (
          <Fragment key={item}>
            {i > 0 && item.endsWith('…') && <DropdownMenuSeparator />}
            <DropdownMenuItem>{item}</DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** An account: its maker's mark, its name, one line, "In use" or Use, and its ⋯ menu. */
function AccountRow({ mark, label, line, inUse, menu }: { mark: React.ReactNode; label: string; line: string; inUse?: boolean; menu: string[] }) {
  return (
    <div role="listitem" className={ROW}>
      {mark}
      <div className="min-w-0 flex-1">
        <div className="flex text-ui font-medium"><span className="truncate">{label}</span></div>
        <Detail text={line} />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {inUse ? <span className="flex shrink-0 items-center gap-1 text-small text-muted-foreground"><CheckIcon aria-hidden className="size-3.5 text-foreground" strokeWidth={2.25} />In use</span>
          : <button type="button" className={cn(ROW_BTN, 'opacity-0 group-hover:opacity-100')}>Use</button>}
        <More label={label} items={menu} />
      </div>
    </div>
  );
}

/** "Add account", the last row of a maker's list: a second sign-in, or a key. */
function AddAccount({ signIn }: { signIn: string }) {
  const lead = 'flex size-8 shrink-0 items-center justify-center rounded-[7px] bg-foreground/[0.05]';
  return (
    <div role="listitem" className="group transition-colors duration-100 hover:bg-accent/40 has-[[data-state=open]]:bg-accent/40">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left text-ui text-muted-foreground -outline-offset-2 group-last:rounded-b-[calc(var(--radius-xl)-1px)] hover:text-foreground data-[state=open]:text-foreground">
            <span className={lead}><PlusIcon className="size-4" /></span>Add account
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" alignOffset={12} className="w-64">
          <DropdownMenuItem><LogInIcon className="size-4" />{signIn}</DropdownMenuItem>
          <DropdownMenuItem><KeyRoundIcon className="size-4" />Paste an API key</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const List = ({ tool, children }: { tool: string; children: React.ReactNode }) => <div role="list" aria-label={`${tool} accounts`} className="divide-y divide-hairline">{children}</div>;

// ---------- Claude Code and Codex, as they stand on Accounts ----------

function Tool({ engine }: { engine: 'claude' | 'codex' }) {
  const claude = engine === 'claude';
  const name = claude ? 'Claude Code' : 'Codex';
  const up = upkeep({ version: claude ? '2.1.325' : '0.153.4' });
  const line = upkeepLine(up);
  return (
    <div className="space-y-7">
      <ToolHead mark={claude ? <ClaudeLogo className="text-[#D97757]" /> : <OpenAILogo className="text-foreground" />} name={name}
        aside={<><Status tone="ready">{`${up.version} · Ready · up to date`}</Status>{!claude && <Refresh />}</>} />
      <Section>
        <List tool={name}>
          <AccountRow mark={<RowMark engine={engine} />} inUse label={claude ? 'Claude Max' : 'ChatGPT Plus'}
            line={claude ? 'alex@example.com · Max plan · Signed in through Claude Code' : 'alex@example.com · Plus plan · Signed in through Codex'}
            menu={claude ? ['Rename'] : ['Rename', 'Sign out of Codex…']} />
          <AddAccount signIn={`Sign in to ${name}`} />
        </List>
      </Section>
      <Section>
        <Row icon={<RefreshCwIcon />} label={`Keep ${name} up to date`} detail={line}>
          <Button>Check Now</Button>
          <Switch label={`Keep ${name} up to date`} on onChange={() => {}} />
        </Row>
      </Section>
    </div>
  );
}

// ---------- Antigravity ----------

/** Canopy installs it from a click, as onboarding's Choose Other Providers does: Google's installer, then sign in. */
function useInstall(state: AgyState) {
  useEffect(() => {
    if (state !== 'installing' || HELD) return;
    const done = setTimeout(() => setMock({ frame: 'signedout' }), 2600);
    return () => clearTimeout(done);
  }, [state]);
  const [mb, setMb] = useState(112);
  useEffect(() => {
    if (state !== 'installing' || HELD) return;
    const tick = setInterval(() => setMb((m) => Math.min(275, m + 23)), 300);
    return () => clearInterval(tick);
  }, [state]);
  return { mb, install: () => setMock({ frame: 'installing' }) };
}

function Install({ state, footer }: { state: AgyState; footer?: string }) {
  const { mb, install } = useInstall(state);
  const busy = state === 'installing';
  return (
    <Section footer={footer}>
      <Row icon={<DownloadIcon />} label="Install Antigravity" detail={busy ? `Downloading from Google · ${mb} of 275 MB` : 'Google’s own installer · about 275 MB'}>
        <Button busy={busy} onClick={install}>{busy ? 'Installing' : 'Install'}</Button>
      </Row>
      <Row icon={<RefreshCwIcon />} label="Already installed?" detail="Canopy looks for Antigravity again">
        <Button disabled={busy}>Check Again</Button>
      </Row>
    </Section>
  );
}

/** Who Antigravity runs as: its own Google sign-in (the one `agy` uses in Terminal), named by its plan only. */
function AgyAccounts({ state, title }: { state: AgyState; title?: string }) {
  return (
    <Section id="agy-accounts" title={title}>
      <List tool="Antigravity">
        {state === 'signedout' ? (
          <div role="listitem" className={ROW}>
            <AgyRowMark />
            <div className="min-w-0 flex-1">
              <div className="flex text-ui font-medium">Not signed in</div>
              <Detail text="Antigravity is on this Mac, with nobody signed in" />
            </div>
            <button type="button" onClick={() => setMock({ view: 'signin', frame: 'waiting' })} className={ROW_BTN}><LogInIcon className="size-3.5" />Sign in…</button>
          </div>
        ) : (
          <AccountRow mark={<AgyRowMark />} inUse label={PLAN} line="Signed in through Antigravity" menu={['Rename', 'Sign out of Antigravity…']} />
        )}
        <AddAccount signIn="Sign in to Antigravity" />
      </List>
    </Section>
  );
}

function AgyUpdates({ state, title, footer }: { state: AgyState; title?: string; footer?: string }) {
  const up = UPKEEP[state]!;
  const line = upkeepLine(up);
  const attention = updatesGlance(up).tone === 'attention';
  return (
    <Section id="agy-updates" title={title} footer={footer}>
      <Row icon={<RefreshCwIcon />} label="Keep Antigravity up to date" title={line} detail={attention ? <Status tone="attention">{line}</Status> : line}>
        <Button busy={up.doing === 'updating'}>Check Now</Button>
        <Switch label="Keep Antigravity up to date" on={switchOn(up)} onChange={() => {}} />
      </Row>
    </Section>
  );
}

/** The line under "Antigravity", and the glances: the same words Codex's page works out. */
function headline(state: AgyState) {
  const up = UPKEEP[state];
  const account = accountGlance({ signedIn: state !== 'signedout' }, state === 'signedout' ? null : { label: PLAN, problem: null });
  const updates = updatesGlance(up);
  return { account, updates, head: codexHeadline(account, updates), version: up?.version ?? null };
}

/** Antigravity on Settings → Accounts, under Claude Code and Codex. */
function AgyOnAccounts({ state }: { state: AgyState }) {
  const mark = <AgyMark />;
  if (!installed(state)) {
    return (
      <div className="space-y-7">
        <ToolHead mark={mark} name="Antigravity" aside={<Status tone="off">{state === 'installing' ? 'Installing…' : 'Not installed'}</Status>} />
        <Install state={state} />
      </div>
    );
  }
  const { head, version } = headline(state);
  return (
    <div className="space-y-7">
      <ToolHead mark={mark} name="Antigravity" aside={<><Status tone={head.tone}>{[version, head.text].filter(Boolean).join(' · ')}</Status><Refresh /></>} />
      <AgyAccounts state={state} />
      <AgyUpdates state={state} />
    </div>
  );
}

/** Antigravity's own page, as Codex's (codex-page.tsx `CodexBody`). */
function AgyPage({ state }: { state: AgyState }) {
  const mark = <Mark icon={<AgyMark />} size="lg" />;
  if (!installed(state)) {
    return (
      <Page title="Antigravity">
        <Identity mark={mark} title="Antigravity" detail={<Status tone="off">{state === 'installing' ? 'Installing…' : 'Not installed'}</Status>} />
        <Install state={state} footer="Once Antigravity is installed and signed in, its models appear in the model menu." />
      </Page>
    );
  }
  const { account, updates, head, version } = headline(state);
  const jump = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // The account's limits, rolled up: the fullest window names the glance (agy usage: 5-hour and weekly, two groups of
  // models). Short words, so the glance still fits three across at the smallest window. Signed out there is nothing
  // to read, and Account already says why: no usage glance then.
  const usage: Glance[] = state === 'signedout' ? [] : [{ label: '5-hour limit', value: '34% used', tone: 'ok', onClick: () => setMock({ view: 'usage', frame: 'open' }) }];
  const glances: Glance[] = [
    { label: account.label, value: account.value, tone: account.tone, onClick: jump('agy-accounts') },
    ...usage,
    { label: updates.label, value: updates.value, tone: updates.tone, onClick: jump('agy-updates') },
  ];
  return (
    <Page title="Antigravity">
      <Identity mark={mark} title={<>Antigravity {version && <span className="font-normal text-muted-foreground">{version}</span>}</>}
        detail={<Status tone={head.tone}>{head.text}</Status>} actions={<Refresh />}>
        <Glances items={glances} />
      </Identity>
      <AgyAccounts state={state} title="Accounts" />
      <AgyUpdates state={state} title="Updates" footer="Canopy updates Antigravity in the background, only while no chat is working." />
      <Section title="Advanced" footer="Canopy uses your Antigravity setup as it is: its settings, rules and MCP servers.">
        <Row icon={<SquareTerminalIcon />} label="Installed at" detail="~/.local/bin/agy"><Value text="/Users/sam/.local/bin/agy" shown="Copy" mono={false} /></Row>
        <Row icon={<FolderIcon />} label="Antigravity folder" detail="~/.gemini" onClick={() => {}} opens="outside" action="Show in Finder" />
      </Section>
    </Page>
  );
}

// ---------- the window ----------

const NAV = [
  { id: 'you', label: 'You', icon: CircleUserRoundIcon }, { id: 'memory', label: 'Memory', icon: BookmarkIcon },
  { id: 'chats', label: 'Chats', icon: MessageSquareIcon }, { id: 'accounts', label: 'Accounts', icon: LayersIcon },
  { id: 'tools', label: 'Tools', icon: WrenchIcon },
];

/** Settings' window (settings-dialog.tsx), over the app's scrim, with Accounts chosen in its list. */
function SettingsWindow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-[var(--scrim)] p-6">
      <div className="flex h-[min(720px,100%)] w-[min(1080px,100%)] overflow-hidden rounded-2xl border bg-popover elev-pop">
        <nav aria-label="Settings" className="flex w-56 shrink-0 flex-col border-r border-hairline bg-sidebar">
          <div className="px-3 pt-3.5 pb-3">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
              <div className="flex h-8 w-full items-center rounded-lg border border-hairline bg-background/70 pl-8 text-ui text-faint">Search</div>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-px px-3 pb-3">
            {NAV.map((n) => (
              <div key={n.id} className={cn('flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-ui', n.id === 'accounts' ? 'bg-sidebar-accent text-foreground' : 'text-muted-foreground')}>
                <n.icon className="size-4 shrink-0" />{n.label}
              </div>
            ))}
            <div className="min-h-3 flex-1" />
            <div className="flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-ui text-muted-foreground"><SlidersHorizontalIcon className="size-4 shrink-0" />Advanced</div>
          </div>
        </nav>
        <div className="min-w-0 flex-1"><SettingsNav.Provider value={{ close: () => {} }}>{children}</SettingsNav.Provider></div>
      </div>
    </div>
  );
}

export function SettingsView() {
  const { view, frame } = useMock();
  const state = frame as AgyState;
  // Accounts opens scrolled to its end, where Antigravity is (Claude Code and Codex are a scroll up).
  const agy = useRef<HTMLDivElement>(null);
  useEffect(() => { const f = requestAnimationFrame(() => agy.current?.scrollIntoView({ block: 'end' })); return () => cancelAnimationFrame(f); }, []);
  return (
    <SettingsWindow>
      {view === 'page' ? <AgyPage state={state} /> : (
        <Page title="Accounts">
          <Tool engine="claude" />
          <Tool engine="codex" />
          <div ref={agy} className="scroll-mb-12"><AgyOnAccounts state={state} /></div>
        </Page>
      )}
    </SettingsWindow>
  );
}
