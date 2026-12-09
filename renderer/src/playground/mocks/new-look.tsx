import { useLayoutEffect, useState } from 'react';
import { RotateCcwIcon } from 'lucide-react';
import { NewLookIntro } from '@/components/canopy/new-look';
import { closeWhatsNew } from '@/lib/new-look';

export const title = 'New look';
export const workspace = true;
export const note = 'The first open after updating to 0.1.5';

type Old = 'light' | 'dark';
const events = new EventTarget();
let old: Old = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
const root = document.documentElement;

export function Toolbar() {
  const [o, setO] = useState(old);
  return <div className="flex shrink-0 items-center gap-1.5">
    <select aria-label="Old look" value={o} className="h-7 rounded-md border border-hairline bg-background px-2 text-small text-foreground" onChange={(e) => {
      old = e.target.value as Old; setO(old); events.dispatchEvent(new Event('replay'));
    }}>
      <option value="light">Old look: Light</option>
      <option value="dark">Old look: Dark</option>
    </select>
    <button type="button" aria-label="Replay" title="Replay" onClick={() => events.dispatchEvent(new Event('replay'))}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
      <RotateCcwIcon className="size-3.5" />
    </button>
  </div>;
}

/** The real intro (components/canopy/new-look.tsx), played over the live workspace from the old look. */
export default function NewLook() {
  const [run, setRun] = useState(0);
  useLayoutEffect(() => {
    const play = () => {
      closeWhatsNew();
      root.dataset.newLook = old; // Canopy opens as they left it
      window.__applyTheme();
      (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition?.skipTransition();
      setRun((n) => n + 1);
    };
    play();
    events.addEventListener('replay', play);
    return () => {
      events.removeEventListener('replay', play);
      closeWhatsNew();
      delete root.dataset.newLook;
      window.__applyTheme();
    };
  }, []);
  return <NewLookIntro key={run} ready />;
}
