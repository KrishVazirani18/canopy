// The new look's intro, once, for someone who used Canopy before it. Canopy opens in the old look, and the loading
// screen's logo turns its tiers over like pages instead of growing. Then the new look goes on behind that screen (it
// keeps the old colors, so the app restyles out of sight), and the screen opens out from the logo onto the app.
// Three seconds later, What's new opens as a popup (whats-new.tsx).
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Logo } from './logo';
import { markNewLookSeen, openWhatsNewAfterIntro } from '@/lib/new-look';
import './new-look.css';

const TURN_MS = 1800;  // the page turn, to the last tier settling
const OPEN_MS = 1300;
const WHATS_NEW_AFTER_MS = 3000; // the app in its new look, before What's new opens over it

export const newLookPending = () => !!document.documentElement.dataset.newLook;

type Stage = 'turn' | 'open' | 'gone';

export function NewLookIntro({ ready }: { ready: boolean }) {
  const [on] = useState(newLookPending);
  const [stage, setStage] = useState<Stage>('turn');
  const [started] = useState(() => performance.now());
  const cover = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!on || !ready) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    let raf = 0;
    later(Math.max(0, TURN_MS - (performance.now() - started)), () => {
      // Keep the old colors on this screen, then put the new look on behind it at once (the logo is still now, so
      // the moment the app takes to restyle shows nothing).
      for (const el of [cover.current, strip.current, mark.current]) {
        if (!el) continue;
        const c = getComputedStyle(el);
        el.style.backgroundColor = c.backgroundColor; el.style.borderColor = c.borderColor; el.style.color = c.color;
      }
      markNewLookSeen();
      delete document.documentElement.dataset.newLook;
      window.__applyTheme(undefined, true);
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => {
        const r = mark.current?.getBoundingClientRect();
        const x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : innerHeight / 2;
        const s = cover.current?.style;
        s?.setProperty('--nl-x', `${x}px`); s?.setProperty('--nl-y', `${y}px`);
        s?.setProperty('--nl-end', `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 10}px`);
        setStage('open');
        later(OPEN_MS, () => setStage('gone'));
        later(OPEN_MS + WHATS_NEW_AFTER_MS, openWhatsNewAfterIntro);
      }); });
    });
    return () => { cancelAnimationFrame(raf); timers.forEach(clearTimeout); };
  }, [on, ready, started]);

  if (!on || stage === 'gone') return null;
  return createPortal(
    <div ref={cover} aria-hidden className={`fixed inset-0 z-[200] flex flex-col bg-background ${stage === 'open' ? 'nl-open' : ''}`}>
      <div ref={strip} className="h-11 shrink-0 border-b bg-sidebar [-webkit-app-region:drag]" />
      <div className="flex flex-1 items-center justify-center pb-11">
        <div ref={mark} className="nl-turn text-brand"><Logo className="size-14" /></div>
      </div>
    </div>,
    document.body,
  );
}
