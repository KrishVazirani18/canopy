import { useLayoutEffect, useRef, useState } from 'react';
import { BOARD_H, BOARD_W, WhatsNewBoard } from '@/components/canopy/whats-new';
import { openWhatsNew } from '@/lib/new-look';
import { cn } from '@/lib/utils';

export const title = 'What’s new 0.1.5';
export const note = 'Opens as a popup 3s after the new look’s intro';

type Look = 'paper' | 'paper-dark';
const events = new EventTarget();
let look: Look = 'paper';
const root = document.documentElement;

export function Toolbar() {
  const [l, setL] = useState(look);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div role="group" aria-label="Look" className="flex items-center gap-0.5 rounded-md border border-hairline bg-background p-0.5">
        {(['paper', 'paper-dark'] as const).map((id) => (
          <button key={id} type="button" aria-pressed={l === id} onClick={() => { look = id; setL(id); events.dispatchEvent(new Event('look')); }}
            className={cn('h-6 rounded-sm px-2 text-small', l === id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            {id === 'paper' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
      <button type="button" onClick={openWhatsNew} className="h-7 rounded-md border border-hairline bg-background px-2 text-small text-foreground hover:bg-accent">Open as popup</button>
    </div>
  );
}

/** The board, scaled to fit the Playground. */
export default function WhatsNew() {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const apply = () => { root.dataset.themePreview = look; window.__applyTheme(); };
    apply();
    events.addEventListener('look', apply);
    const el = box.current;
    const ro = new ResizeObserver(() => { if (el) setScale(Math.min((el.clientWidth - 48) / BOARD_W, (el.clientHeight - 48) / BOARD_H)); });
    if (el) ro.observe(el);
    return () => {
      events.removeEventListener('look', apply);
      ro.disconnect();
      delete root.dataset.themePreview;
      window.__applyTheme();
    };
  }, []);
  return (
    <div ref={box} className="flex size-full items-center justify-center overflow-hidden bg-sidebar">
      <div data-whats-new style={{ width: BOARD_W, height: BOARD_H, transform: `scale(${scale})`, flexShrink: 0 }}>
        <WhatsNewBoard />
      </div>
    </div>
  );
}
