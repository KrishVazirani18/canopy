// Settings → Antigravity, laid out as Codex's page is (codex-page.tsx):
//   Identity         Antigravity, its version, one line that says whether it is ready, and the glances that roll the
//                    page up: Account, the fullest limit of its plan, Updates. A glance jumps to its section.
//   Accounts         who Antigravity runs as (agy's own Google sign-in, named by its plan), adding one
//                    (accounts-section.tsx `AgyAccounts`).
//   Updates          one row: whether Canopy keeps Antigravity current, how that stands, Check Now.
//   Advanced         where agy is installed and the folder it keeps its setup in.
// Not on this Mac: Install (Google's own installer, through main, only from that click) and Check Again.
// On Settings → Accounts its account is drawn as the third tool's, under Claude Code's and Codex's (`part="accounts"`),
// its updates with theirs below (`part="updates"`), and its
// Advanced rows under theirs (`part="advanced"`), as Codex's are.
// `Antigravity` gathers what main knows and `AgyBody` draws it, so the page can be drawn over sample data. The words
// that are worked out are Codex's page's own (codex-settings-words.ts, upkeep-words.ts) and agy-rules.ts.
import { useRef, useState } from 'react';
import { DownloadIcon, FolderIcon, RefreshCwIcon, SquareTerminalIcon } from 'lucide-react';
import { accountInUse, accountLine, needsAttention, useAccounts } from '@/lib/accounts';
import { AGY_INSTALL_MB, installLine } from '@/lib/agy-rules';
import { clearInstall, installAntigravity, noteEnv, useAgy, type AgyInstall } from '@/lib/antigravity';
import { api, type EnvInfo, type UsageWindow } from '@/lib/api';
import { accountGlance, codexHeadline, updatesGlance, type AccountInUse } from '@/lib/codex-settings-words';
import { loadModels, useModels } from '@/lib/engines';
import { setting } from '@/lib/telemetry';
import { useUpkeep } from '@/lib/upkeep';
import { useUsage } from '@/lib/usage';
import { percentText } from '@/lib/usage-rules';
import { switchOn, upkeepLine, type ToolUpkeep } from '@/lib/upkeep-words';
import { AgyAccounts } from '../accounts-section';
import { AntigravityLogo } from '../maker-logo';
import { open, tilde } from './engine-pages';
import { Button, Glances, Identity, Mark, Page, Refresh, Row, Section, Status, Switch, ToolHead, Value, type Glance } from './kit';
import { systemWords } from '@/lib/platform';

/** Where a glance jumps to: its section's id. */
const SECTION = { account: 'agy-accounts', updates: 'agy-updates' } as const;

/** Everything the page shows. `upkeep` null: main has not looked at it yet. `signedIn` null: agy has not said. */
export type AgyPageData = {
  installed: boolean; install: AgyInstall; signedIn: boolean | null; version: string | null;
  path: string | null; dir: string | null; account: AccountInUse | null; upkeep: ToolUpkeep | null;
  /** The fullest window of the account's limits, for its glance. Null: nothing read (or signed out). */
  limit: Pick<UsageWindow, 'label' | 'percent'> | null;
  /** `looking`: Check Again is asking main where agy is. `updating`: Check Now was pressed. */
  looking: boolean; updating: boolean;
};
export type AgyPageActions = {
  lookAgain: () => void; install: () => void; checkUpdate: () => void; setAuto: (on: boolean) => void;
  openFolder: () => void; openUsage: () => void;
};

const mark = <Mark icon={<AntigravityLogo />} size="lg" />;
const head = <AntigravityLogo color />; // in Google's colours, as Claude Code's head is in Claude's clay

/** Not on this Mac: Canopy installs it with Google's own installer, from this click, and can look for it again. */
function Install({ d, act, footer }: { d: AgyPageData; act: AgyPageActions; footer?: string }) {
  const busy = d.install.phase === 'installing';
  const failed = d.install.phase === 'failed';
  const detail = busy ? installLine(d.install.done, d.install.total)
    : failed ? 'Couldn’t install it. Check your connection.'
    : `Google’s own installer · about ${AGY_INSTALL_MB} MB`;
  return (
    <Section footer={footer}>
      <Row icon={<DownloadIcon />} tint="blue" label="Install Antigravity" detail={failed ? <Status tone="attention">{detail}</Status> : detail} title={failed ? d.install.error ?? detail : undefined}>
        <Button busy={busy} onClick={act.install}>{busy ? 'Installing' : failed ? 'Try Again' : 'Install'}</Button>
      </Row>
      <Row icon={<RefreshCwIcon />} tint="gray" label="Already installed?" detail="Canopy looks for Antigravity again">
        <Button disabled={busy} busy={d.looking} onClick={act.lookAgain}>Check Again</Button>
      </Row>
    </Section>
  );
}

/** The page under its title. `part`: only what Settings → Accounts or → Advanced draws of it. */
export function AgyBody({ data: d, act, part }: { data: AgyPageData; act: AgyPageActions; part?: 'accounts' | 'updates' | 'permissions' | 'advanced' }) {
  const root = useRef<HTMLDivElement>(null);
  if (!d.installed) {
    if (part === 'advanced' || part === 'updates' || part === 'permissions') return null;
    const status = <Status tone="off">{d.install.phase === 'installing' ? 'Installing…' : 'Not installed'}</Status>;
    return (
      <div className="space-y-7">
        {part ? <ToolHead mark={head} name="Antigravity" aside={status} /> : <Identity mark={mark} title="Antigravity" detail={status} />}
        <Install d={d} act={act} footer={part ? undefined : 'Once Antigravity is installed and signed in, its models appear in the model menu.'} />
      </div>
    );
  }

  const up = d.upkeep;
  const account = accountGlance({ signedIn: d.signedIn }, d.account);
  const updates = updatesGlance(up, d.updating);
  const headline = codexHeadline(account, updates);
  const jump = (id: string) => () => root.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // The account's limits, rolled up: the fullest window names the glance. Signed out there is nothing to read, and
  // Account already says why: no limit glance then.
  const limit: Glance[] = d.limit && d.signedIn !== false ? [{ label: d.limit.label, value: `${percentText(d.limit.percent)} used`, tone: 'ok', onClick: act.openUsage }] : [];
  const glances: Glance[] = [
    { label: account.label, value: account.value, tone: account.tone, onClick: jump(SECTION.account) },
    ...limit,
    { label: updates.label, value: updates.value, tone: updates.tone, onClick: jump(SECTION.updates) },
  ];
  const version = up?.version ?? d.version; // upkeep's is current after an update
  const line = up ? upkeepLine(up, d.updating) : 'Checking…';
  const folder = tilde(d.dir) || '~/.gemini';
  return (
    <div ref={root} className="space-y-7">
      {part === 'accounts' && <ToolHead mark={head} name="Antigravity" aside={<><Status tone={headline.tone}>{[version, headline.text].filter(Boolean).join(' · ')}</Status><Refresh busy={d.looking} onClick={act.lookAgain} /></>} />}
      {!part && <Identity mark={mark} title={<>Antigravity {version && <span className="font-normal text-muted-foreground">{version}</span>}</>}
        detail={<Status tone={headline.tone}>{headline.text}</Status>} actions={<Refresh busy={d.looking} onClick={act.lookAgain} />}>
        <Glances items={glances} />
      </Identity>}
      {(!part || part === 'accounts') && <AgyAccounts installed id={SECTION.account} />}
      {(!part || part === 'updates') && <Section id={SECTION.updates} title={part ? undefined : 'Updates'} footer={up ? up.blockedBy ?? (part ? undefined : 'Canopy updates Antigravity in the background, only while no chat is working.') : undefined}>
        <Row icon={<RefreshCwIcon />} tint="green" label="Keep Antigravity up to date" title={line}
          detail={updates.tone === 'attention' ? <Status tone="attention">{line}</Status> : line}>
          {up && <Button onClick={act.checkUpdate} busy={d.updating || up.doing === 'updating'}>Check Now</Button>}
          {up && <Switch label="Keep Antigravity up to date" on={switchOn(up)} disabled={!!up.blockedBy} onChange={act.setAuto} />}
        </Row>
      </Section>}
      {(!part || part === 'advanced') && <Section title={part ? 'Antigravity' : 'Advanced'} footer={part ? undefined : 'Canopy uses your Antigravity setup as it is: its settings, rules and MCP servers.'}>
        <Row icon={<SquareTerminalIcon />} tint="gray" label="Installed at" detail={d.path ? tilde(d.path) : 'Not known'}>
          {d.path && <Value text={d.path} shown="Copy" mono={false} />}
        </Row>
        <Row icon={<FolderIcon />} tint="blue" label="Antigravity folder" detail={folder} onClick={act.openFolder} opens="outside" action={systemWords().showInFiles} />
      </Section>}
    </div>
  );
}

/** The folder agy keeps its setup in: main's word, else `~/.gemini` beside Claude Code's `~/.claude`. */
const agyFolder = (env: EnvInfo | null, said: string | null) =>
  said ?? env?.agyDir ?? (env?.claudeDir ? env.claudeDir.replace(/\/\.claude\/?$/, '/.gemini') : null);

export function Antigravity({ env, part }: { env: EnvInfo | null; part?: 'accounts' | 'updates' | 'permissions' | 'advanced' }) {
  const agy = useAgy();
  const { antigravity } = useModels();
  const upkeep = useUpkeep()?.antigravity ?? null; // Canopy's upkeep of Antigravity, once main has looked at it
  const using = accountInUse(useAccounts(), 'antigravity');
  const usage = useUsage();
  const [updating, setUpdating] = useState(false);
  const [looking, setLooking] = useState(false);
  const path = agy.path ?? env?.agyPath ?? null;
  const installed = !!path || antigravity?.installed === true;
  const section = usage?.sections.find((s) => s.engine === 'antigravity' && s.shape === 'plan');
  const limit = (section?.windows ?? []).reduce<UsageWindow | null>((top, w) => (!top || w.percent > top.percent ? w : top), null);
  const act: AgyPageActions = {
    lookAgain: async () => { setLooking(true); try { const e = await api.recheck(); noteEnv(e); clearInstall(); loadModels(); } finally { setLooking(false); } },
    install: () => { void installAntigravity(); },
    checkUpdate: async () => { setUpdating(true); try { await api.upkeep?.check('antigravity'); } finally { setUpdating(false); } },
    setAuto: (on) => { setting('auto_update', on); api.upkeep?.setAuto(on, 'antigravity'); },
    openFolder: () => { open(agyFolder(env, agy.dir) ?? undefined, 'Antigravity folder', true); },
    openUsage: () => { window.dispatchEvent(new Event('canopy:usage')); },
  };
  return (
    <Page title="Antigravity">
      <AgyBody part={part} act={act}
        data={{
          installed, install: agy.install, signedIn: agy.login?.signedIn ?? agy.signedIn ?? antigravity?.signedIn ?? null,
          version: antigravity?.version ?? agy.version ?? env?.agyVersion ?? null, path, dir: agyFolder(env, agy.dir), upkeep, limit, looking, updating,
          // agy's own login, signed out: nobody is signed in, which Account says as "Not signed in" (as the row does).
          account: using && !(using.kind !== 'key' && using.state === 'signed-out') ? { label: using.label, problem: needsAttention(using) ? accountLine(using) : null }
            : agy.signedIn === true && agy.plan ? { label: agy.plan, problem: null } : null,
        }} />
    </Page>
  );
}
