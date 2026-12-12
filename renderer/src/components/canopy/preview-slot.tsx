// Where the document preview sits: a slot to the right of the chat that widens to make room for it, so the pane
// slides in from the right edge while the conversation narrows beside it (one motion, the sidebar's). Its left edge
// drags to resize, kept as a share of the window. The pane mounts before it slides and leaves after, like the right
// panel, so building it never lands inside the motion.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { preview, usePreview, type Shown } from '@/lib/preview';
import { cn } from '@/lib/utils';
import { PreviewPane } from './preview-pane';

const PANE_MIN = 340; // the pane is never narrower than this
const CHAT_MIN = 420; // nor does it leave the chat narrower than this

export function PreviewSlot({ chat, visible }: { chat: string; visible: boolean }) {
  const { byChat, width } = usePreview();
  const shown = byChat[chat];
  const open = !!shown && visible && !!api.preview;
  const slot = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; px: number } | null>(null);

  // What stays on screen while the pane slides out.
  const [kept, setKept] = useState<{ chat: string; shown: Shown } | null>(shown ? { chat, shown } : null);
  const [mounted, setMounted] = useState(open);
  const [slid, setSlid] = useState(open);
  useEffect(() => { if (open && shown) setKept({ chat, shown }); }, [open, shown, chat]);
  useEffect(() => {
    if (open) {
      setMounted(true);
      let r2 = 0;
      const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setSlid(true)); });
      return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
    }
    setSlid(false);
    const t = setTimeout(() => setMounted(false), 280);
    return () => clearTimeout(t);
  }, [open]);

  useLayoutEffect(() => {
    const parent = slot.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => setRow(parent.clientWidth));
    ro.observe(parent);
    setRow(parent.clientWidth);
    return () => ro.disconnect();
  }, []);

  const px = Math.round(Math.max(PANE_MIN, Math.min(row * width, row - CHAT_MIN)));
  const show = slid && open;
  return (
    <div ref={slot} className={cn('relative h-full shrink-0 overflow-hidden ease-pane motion-reduce:transition-none', !dragging && 'transition-[width] duration-260')}
      style={{ width: show ? px : 0 }} inert={!show}>
      <div className="absolute inset-y-0 right-0 border-l border-sidebar-border" style={{ width: px }}>
        {mounted && kept && <PreviewPane chat={kept.chat} shown={kept.shown} />}
      </div>
      <div role="separator" aria-orientation="vertical" aria-label="Resize preview" tabIndex={0}
        aria-valuemin={PANE_MIN} aria-valuemax={Math.max(PANE_MIN, row - CHAT_MIN)} aria-valuenow={px}
        className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none outline-none hover:bg-brand/25 focus-visible:bg-brand/35"
        onPointerDown={(e) => { drag.current = { x: e.clientX, px }; setDragging(true); e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (d && row) preview.setWidth((d.px + d.x - e.clientX) / row); }}
        onLostPointerCapture={() => { drag.current = null; setDragging(false); }}
        onKeyDown={(e) => { if (row && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); preview.setWidth((px + (e.key === 'ArrowLeft' ? 32 : -32)) / row); } }} />
    </div>
  );
}
