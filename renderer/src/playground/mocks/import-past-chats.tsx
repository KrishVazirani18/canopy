import { useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, HistoryIcon, RotateCcwIcon, SettingsIcon, XIcon } from 'lucide-react';
import { MessageResponse } from '@/components/ai-elements/message';
import { Logo } from '@/components/canopy/logo';
import { MakerLogo } from '@/components/canopy/maker-logo';
import { Button, control, IconButton, plural, Row, Section } from '@/components/canopy/settings/kit';
import { UserBubble } from '@/components/canopy/transcript';
import { cn } from '@/lib/utils';

export const title = 'Import past chats';
export const note = 'Sample chat history';

// The fixtures use local calendar days so the preview works on any date, including across DST.
function dayAt(today: Date, daysAgo: number) {
  const date = new Date(today);
  date.setDate(date.getDate() - daysAgo);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

type Chat = { id: string; name: string; engine: 'Claude Code' | 'Codex'; daysAgo: number; prompt: string; reply: string };
const history: Chat[] = [
  { id: 'release', name: 'Release notes', engine: 'Claude Code', daysAgo: 0, prompt: 'Can you shorten the update message?', reply: '“A Canopy update is ready.” The release notes link sits just below it.' },
  { id: 'search', name: 'Keyboard search', engine: 'Codex', daysAgo: 1, prompt: 'Where does focus go after I close search?', reply: 'Focus returns to the message box in the chat you were viewing.' },
  { id: 'window', name: 'Restore window position', engine: 'Codex', daysAgo: 2, prompt: 'What should happen if I unplug the display?', reply: 'Keep the window size and move it onto the nearest available display.' },
  { id: 'icons', name: 'Sidebar icons', engine: 'Claude Code', daysAgo: 4, prompt: 'Which icon reads better for a new chat?', reply: 'The square and pencil reads clearly at sidebar size and matches the compose action.' },
  { id: 'calendar', name: 'Calendar shortcuts', engine: 'Claude Code', daysAgo: 7, prompt: 'How should I move between weeks?', reply: 'Use the left and right arrows while the week header has focus. Today takes you back to the current week.' },
  { id: 'tests', name: 'Compare test runs', engine: 'Codex', daysAgo: 13, prompt: 'Which test is responsible for the difference?', reply: 'The window restore test accounts for the extra time. The other tests finished within their usual range.' },
];
const alreadyHere = history[2];
type View = 'settings' | 'import' | 'chat';

export default function ImportPastChats() {
  const [today] = useState(() => new Date());
  const [since, setSince] = useState(() => dayAt(today, 6));
  const [recents, setRecents] = useState<Chat[]>([alreadyHere]);
  const [active, setActive] = useState(alreadyHere);
  const [view, setView] = useState<View>('import');
  const [notice, setNotice] = useState('');
  const valid = !!since && since <= dayAt(today, 0);
  const inRange = valid ? history.filter(chat => dayAt(today, chat.daysAgo) >= since) : [];
  const found = inRange.filter(chat => !recents.some(r => r.id === chat.id));
  const seen = inRange.length - found.length;

  function importChats() {
    if (!found.length) return;
    setRecents([...recents, ...found].sort((a, b) => a.daysAgo - b.daysAgo));
    setNotice(`Added ${plural(found.length, 'chat')} to Recents`);
    setView('chat');
  }

  function openChat(chat: Chat) {
    setActive(chat);
    setNotice('');
    setView('chat');
  }

  function restart() {
    setRecents([alreadyHere]);
    setActive(alreadyHere);
    setSince(dayAt(today, 6));
    setNotice('');
    setView('import');
  }

  return (
    <div className="flex h-full min-h-0 bg-background text-foreground">
      <aside className="flex w-[clamp(180px,23vw,264px)] shrink-0 flex-col border-r border-hairline bg-sidebar">
        <div className="flex h-14 shrink-0 items-center gap-2 px-5 text-heading"><Logo className="size-5 text-brand" />Canopy</div>
        <nav aria-label="Recents" className="min-h-0 flex-1 overflow-y-auto px-2 pt-3">
          <h2 className="mb-1 flex h-8 items-center px-3 text-label text-muted-foreground">Recents</h2>
          {recents.map(chat => (
            <button key={chat.id} onClick={() => openChat(chat)} aria-current={view === 'chat' && chat.id === active.id ? 'page' : undefined}
              className="flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui hover:bg-sidebar-hover aria-[current=page]:bg-sidebar-accent">
              <span className="min-w-0 flex-1 truncate">{chat.name}</span>
              <span className="shrink-0 text-small text-faint">{chat.daysAgo === 0 ? 'Today' : `${chat.daysAgo}d`}</span>
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-1 border-t border-hairline p-2">
          <button onClick={() => { setNotice(''); setView('settings'); }} className="flex h-9 flex-1 items-center gap-2.5 rounded-md px-2.5 text-ui hover:bg-sidebar-hover">
            <SettingsIcon className="size-4 text-muted-foreground" />Settings
          </button>
          <IconButton label="Restart preview" onClick={restart}><RotateCcwIcon /></IconButton>
        </div>
      </aside>

      {view === 'chat' ? (
        <section aria-label="Chat" className="flex min-w-0 flex-1 flex-col">
          <header className="flex min-h-14 items-center gap-2 border-b border-hairline px-6">
            <MakerLogo maker={active.engine === 'Codex' ? 'openai' : 'claude'} title={active.engine} />
            <h1 className="truncate text-heading">{active.name}</h1>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-8 py-9">
              <UserBubble user={{ t: 'user', key: active.id, rev: 0, at: 0, images: 0, text: active.prompt }} />
              <div className="prose-reply"><MessageResponse>{active.reply}</MessageResponse></div>
            </div>
          </div>
          {notice && <div role="status" className="mx-auto mb-5 flex items-center gap-2 rounded-lg border border-hairline bg-popover py-1 pl-3 pr-1 text-small elev-pop">
            <Logo className="size-4 text-brand" />{notice}<IconButton label="Dismiss" onClick={() => setNotice('')}><XIcon /></IconButton>
          </div>}
        </section>
      ) : (
        <section aria-label="Chat settings" className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-hairline px-6 text-ui text-muted-foreground">
            <SettingsIcon className="size-4" />Settings<ChevronRightIcon className="size-3" />
            <button onClick={() => setView('settings')} className="rounded text-foreground hover:underline">Chats</button>
            <div className="ml-auto"><IconButton label="Close settings" onClick={() => setView('chat')}><XIcon /></IconButton></div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8 sm:px-9 sm:py-12">
            <div className="mx-auto w-full max-w-[520px]">
              {view === 'settings' ? <>
                <h1 className="mb-6 text-title">Chats</h1>
                <Section title="Chat history">
                  <Row icon={<HistoryIcon />} label="Import past chats" detail="Add local Claude Code and Codex chats to Recents." onClick={() => setView('import')} />
                </Section>
              </> : <>
                <div className="mb-2 flex items-center gap-2">
                  <IconButton label="Back to Chats" onClick={() => setView('settings')}><ChevronLeftIcon /></IconButton>
                  <h1 className="text-title">Import past chats</h1>
                </div>
                <p className="mb-7 text-ui text-muted-foreground">Add conversations from this Mac to Recents.</p>
                <Section>
                  <Row label={<label htmlFor="import-since">Active since</label>}>
                    <input id="import-since" type="date" max={dayAt(today, 0)} value={since} onChange={e => setSince(e.target.value)}
                      className={cn(control, 'tabular-nums [color-scheme:light] dark:[color-scheme:dark]')} />
                  </Row>
                </Section>
                <div className="mt-6" aria-live="polite">
                  <Section title="Available to import">
                    {(['Claude Code', 'Codex'] as const).map(engine => <Row key={engine} label={engine} lead={<MakerLogo maker={engine === 'Codex' ? 'openai' : 'claude'} className="size-4" />}>
                      <span className="text-small tabular-nums text-muted-foreground">{plural(found.filter(c => c.engine === engine).length, 'chat')}</span>
                    </Row>)}
                  </Section>
                  <p className="mt-2 min-h-5 px-1 text-small text-muted-foreground">
                    {!valid ? 'Choose today or an earlier date.' : !found.length ? 'No new chats in this date range.' : seen > 0 ? `${plural(seen, 'chat')} already in Recents.` : ''}
                  </p>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <Button onClick={() => setView('settings')}>Cancel</Button>
                  <Button primary disabled={!found.length} onClick={importChats}>{found.length ? `Import ${plural(found.length, 'chat')}` : 'Import chats'}</Button>
                </div>
              </>}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
