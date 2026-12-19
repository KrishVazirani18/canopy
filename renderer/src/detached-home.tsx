import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { HomeBoard, HomeBoardNavigation, type HomeRecent } from '@/components/canopy/home-view';
import { ErrorBoundary } from '@/components/canopy/error-boundary';
import { ThemeProvider } from '@/themes/theme';
import { useHome, useHomeDay } from '@/lib/home';
import { useMarkedUnread } from '@/lib/unread';
import { dayUse } from '@/lib/usage-rules';
import type { UsageView } from '@/lib/api';
import { isMac } from '@/lib/platform';

type Details = { userName: string; chatsDir: string; recents: HomeRecent[] };
declare global {
  interface Window {
    detachedHome?: {
      details(): Promise<Details>;
      onRecents(cb: (rows: HomeRecent[]) => void): () => void;
      usage(): Promise<UsageView>;
      onUsage(cb: (view: UsageView) => void): () => void;
      select(id: string): Promise<boolean>;
    };
  }
}

function DetachedHome() {
  const bridge = window.detachedHome!;
  const chats = useHome();
  const day = useHomeDay();
  const marked = useMarkedUnread();
  const [details, setDetails] = useState<Details>({ userName: '', chatsDir: '', recents: [] });
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let latest: HomeRecent[] | undefined;
    let live = true;
    const off = bridge.onRecents(recents => {
      latest = recents;
      setDetails(prev => ({ ...prev, recents }));
    });
    bridge.details().then(d => { if (live) setDetails({ ...d, recents: latest ?? d.recents }); });
    const offUsage = bridge.onUsage(setUsage);
    const read = () => bridge.usage().then(v => { if (live) setUsage(v); });
    void read();
    const timer = setInterval(read, 30_000);
    return () => { live = false; off(); offUsage(); clearInterval(timer); };
  }, [bridge]);
  const open = async (id: string) => {
    const opened = await bridge.select(id).catch(() => false);
    setNotice(opened ? '' : 'This chat is no longer available.');
  };
  return <main className="flex h-screen flex-col bg-background text-foreground">
    <HomeBoardNavigation.Provider value={{ open, label: isMac() ? 'Open on Mac' : 'Open in Canopy' }}>
      <HomeBoard list={chats ?? []} day={day} marked={marked} usage={dayUse(usage?.sections)} {...details} />
    </HomeBoardNavigation.Provider>
    {notice && <p role="status" className="border-t px-6 py-2 text-small">{notice}</p>}
  </main>;
}

document.title = 'Canopy Home';
createRoot(document.getElementById('root')!).render(<ErrorBoundary><ThemeProvider><DetachedHome /></ThemeProvider></ErrorBoundary>);
