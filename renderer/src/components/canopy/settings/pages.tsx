// Settings pages made of the parts that used to be pages of their own (they are drawn here with
// PageFrame's `embed`, so their sections join this page under its one header):
//   You        your Canopy account, what Canopy remembers (Memory opens from here), usage stats (Privacy opens from
//              here), deleting the account
//   Chats      what new chats start with (model, effort, Fast), permissions, and the finish sound
//   Accounts   Claude Code, Codex and Antigravity: the account each runs as, Codex's Computer Use, keeping each up to
//              date (Antigravity, not on this Mac: installing it, from a click)
//   Tools      connectors, skills and plugins, one tab each (each keeps its own pages for one thing)
//   Advanced   the model menu, keyboard shortcuts, Code Mode and Canopy Kit, where each tool lives, versions and log
import { useEffect, useState } from 'react';
import { BarChart3Icon, HistoryIcon, KeyboardIcon, ListOrderedIcon } from 'lucide-react';
import type { EnvInfo } from '@/lib/api';
import { ENGINE_IDS, type Engine } from '@/lib/engine-registry';
import { feature, refreshTelemetry, setTelemetryEnabled, useTelemetryStatus } from '@/lib/telemetry';
import { ConnectorsPage, PluginsPage, SkillsPage } from '../customize-pages';
import { ModelsPage } from '../settings-models';
import { CanopyAccountPage } from './account-page';
import { General } from './app-pages';
import { ClaudeCode } from './claude-page';
import { Codex } from './codex-page';
import { Antigravity } from './antigravity-page';
import { useAgyPresent } from '@/lib/antigravity';
import { FileApps } from './file-apps';
import { About } from './engine-pages';
import { Page, PageFrame, Row, Section, Segmented, Switch } from './kit';

/** Draws an older page's sections as part of this one. */
const Embed = ({ children }: { children: React.ReactNode }) => <PageFrame.Provider value={{ embed: true }}>{children}</PageFrame.Provider>;

/** What an engine's own page draws as part of Accounts or Advanced. */
type EnginePart = { env: EnvInfo | null; close: () => void; part: 'accounts' | 'updates' | 'permissions' | 'advanced' };
// Each engine's own page. Antigravity's is on Accounts whether or not it is on this Mac: not there, it is where it
// is installed from.
const ENGINE_PAGES: Partial<Record<Engine, (p: EnginePart) => React.ReactNode>> = {
  claude: ({ env, close, part }) => <ClaudeCode env={env} close={close} part={part} />,
  codex: ({ env, part }) => <Codex env={env} part={part} />,
  antigravity: ({ env, part }) => <Antigravity env={env} part={part} />,
};
/** Every engine's part of a page, in the registry's order (Claude Code first). */
const EngineParts = (p: EnginePart) => <>{ENGINE_IDS.map((e) => { const Part = ENGINE_PAGES[e]; return Part && <Part key={e} {...p} />; })}</>;

/** A page opened from a row (Privacy, Memory, the model menu, shortcuts): its own page, with ‹ back. */
export type Open = (page: 'privacy' | 'models' | 'shortcuts') => void;

export function YouPage({ go }: { go: Open }) {
  const stats = useTelemetryStatus();
  useEffect(() => { void refreshTelemetry(); }, []);
  return (
    <Page title="You">
      <Embed><CanopyAccountPage /></Embed>
      <Section title="Privacy">
        {stats && (
          <Row icon={<BarChart3Icon />} label="Share usage stats" detail={!stats.enabled ? 'Off. Nothing is sent.' : stats.endpoint ? 'Never your chats, code or files' : 'On, but nothing is sent from a copy built from source'}>
            <Switch label="Share usage stats" on={stats.enabled} onChange={(on) => void setTelemetryEnabled(on)} />
          </Row>
        )}
        <Row label="What’s counted and sent" detail="Every event, exactly as it is sent" onClick={() => { feature('whats_sent_opened'); go('privacy'); }} />
      </Section>
    </Page>
  );
}

export function ChatsPage({ env, importChats }: { env: EnvInfo | null; importChats: () => void }) {
  // Antigravity's chats are imported too while agy is on this Mac (import-chats.tsx).
  const agy = useAgyPresent();
  return (
    <Page title="Chats">
      <Embed>
        <ModelsPage env={env} part="defaults" />
        <General part="chats" defaultMode={env?.defaultPermissionMode} />
        <FileApps />
        <Section title="Chat history">
          <Row icon={<HistoryIcon />} label="Import past chats" detail={agy ? 'Add local Claude Code, Codex and Antigravity chats to Recents.' : 'Add local Claude Code and Codex chats to Recents.'} onClick={importChats} />
        </Section>
      </Embed>
    </Page>
  );
}

export function AccountsPage({ env, close }: { env: EnvInfo | null; close: () => void }) {
  return (
    <Page title="Accounts">
      <Embed>
        {/* Every maker's accounts together, then every one's updates (the first, Claude Code's, under the heading),
            then what a maker needs of the Mac (Codex's Computer Use). */}
        <EngineParts env={env} close={close} part="accounts" />
        <EngineParts env={env} close={close} part="updates" />
        <EngineParts env={env} close={close} part="permissions" />
      </Embed>
    </Page>
  );
}

export type ToolTab = 'connectors' | 'skills' | 'plugins';
export function ToolsPage({ tab, setTab, close }: { tab: ToolTab; setTab: (t: ToolTab) => void; close: () => void }) {
  const tabs = <Segmented value={tab} onChange={setTab} options={[{ value: 'connectors', label: 'Connectors' }, { value: 'skills', label: 'Skills' }, { value: 'plugins', label: 'Plugins' }]} />;
  // Each tab is its own page, with its own pages for one thing (‹ back to the list); the tabs ride on its toolbar.
  return (
    <PageFrame.Provider value={{ title: 'Tools', toolbar: tabs }}>
      {tab === 'connectors' && <ConnectorsPage close={close} />}
      {tab === 'skills' && <SkillsPage close={close} />}
      {tab === 'plugins' && <PluginsPage />}
    </PageFrame.Provider>
  );
}

export function AdvancedPage({ env, close, go }: { env: EnvInfo | null; close: () => void; go: Open }) {
  return (
    <Page title="Advanced">
      <Section title="Canopy">
        <Row icon={<ListOrderedIcon />} label="Model menu" detail="Which models are in the menu, and in what order" onClick={() => go('models')} />
        <Row icon={<KeyboardIcon />} label="Keyboard shortcuts" detail="Every shortcut, for reference" onClick={() => go('shortcuts')} />
      </Section>
      <Embed>
        <General part="advanced" />
        <EngineParts env={env} close={close} part="advanced" />
        <About env={env} />
      </Embed>
    </Page>
  );
}

/** A page opened from a row, with ‹ back to where it was opened. */
export function Opened({ back, children }: { back: { label: string; onClick: () => void }; children: React.ReactNode }) {
  return <PageFrame.Provider value={{ back }}>{children}</PageFrame.Provider>;
}

export const useToolTab = () => useState<ToolTab>('connectors');
