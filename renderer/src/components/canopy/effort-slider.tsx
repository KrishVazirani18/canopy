// Effort slider: each model brings the stops it supports, up through Persistent.
// Glides between stops, every level marked, click, drag or arrow keys. Only transform and scale animate.
//
// The six common stops are the default. A model can bring its own stops
// (`labels`, two or more, in scale order), and says which of them, if any, is drawn as Ultra (`ultraAt`; -1 for none).
// `defaultAt` marks the model's own default stop with a small open ring in place of its dot, so it can still be seen
// once you have moved off it (-1 or left out: no mark). lib/models.ts `effortSlider` works all of these out.
import { useRef, useState } from 'react';
import { effortAccent, effortName } from '@/lib/engine-rules';
import { cn } from '@/lib/utils';

// Short labels: six stops share ~240px, full words ("Extra high") crowd into each other.
const LABELS = ['Low', 'Med', 'High', 'XHigh', 'Max', 'Ultra'];

export function EffortSlider({ index, isDefault, onChange, stops, labels = LABELS, ultraAt = labels === LABELS ? LABELS.length - 1 : -1, defaultAt = -1 }: {
  index: number; isDefault: boolean; onChange: (i: number) => void; stops?: string[]; labels?: string[]; ultraAt?: number; defaultAt?: number;
}) {
  const LAST = Math.max(1, labels.length - 1);
  const accent = stops && effortAccent(stops);
  const accentAt = stops && accent ? stops.indexOf(accent) : ultraAt;
  const persistent = accent === 'persistent';
  const names = stops?.map(effortName) ?? labels;
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null); // 0..1 while dragging

  const fracAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };
  // Give the longer final label a wider interval. Use the same centers for drawing and snapping.
  const position = (i: number) => i === LAST ? 1 : i / (LAST + (persistent ? 0.35 : 0));
  const nearest = (f: number) => {
    for (let i = 0; i < LAST; i++) {
      if (f < (position(i) + position(i + 1)) / 2) return i;
    }
    return LAST;
  };
  const pos = drag ?? position(index);
  const active = drag != null ? nearest(drag) : index;
  const resting = isDefault && drag == null; // model default: drawn quieter until the user picks a level

  const accented = active === accentAt && !resting;
  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = e.key === 'ArrowRight' ? Math.min(LAST, index + 1)
      : e.key === 'ArrowLeft' ? Math.max(0, index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? LAST
      : null;
    if (next == null) return;
    e.preventDefault();
    if (next !== index || isDefault) onChange(next);
  };

  return (
    <div className={cn('select-none', persistent && 'pr-3')}>
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Effort"
        aria-valuemin={0}
        aria-valuemax={LAST}
        aria-valuenow={active}
        aria-valuetext={names[active]}
        className="relative mx-[7px] h-5 rounded-sm"
        onKeyDown={onKeyDown}
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag(fracAt(e.clientX)); }}
        onPointerMove={(e) => { if (drag != null) setDrag(fracAt(e.clientX)); }}
        onPointerUp={(e) => { if (drag != null) { onChange(nearest(fracAt(e.clientX))); setDrag(null); } }}
        onPointerCancel={() => setDrag(null)}
      >
        <div data-slot="effort-rail" className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-muted-foreground/15" />
        <div data-slot="effort-rail" className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full">
          <div className={cn('h-full w-full origin-left', accented ? 'ultra-fill' : resting ? 'bg-muted-foreground/30' : 'bg-foreground/55',
            drag == null && 'transition-transform duration-200 ease-out-quint')}
            style={{ transform: `scaleX(${pos})` }} />
        </div>
        {labels.map((_, i) => (i === defaultAt ? (
          // The model's default: an open ring, filled with the surface behind it so the track does not show through.
          <span key={i} title="Default" className={cn('absolute top-1/2 size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border bg-popover', i <= active && !resting ? 'border-foreground/70' : 'border-muted-foreground/60')}
            style={{ left: `${position(i) * 100}%` }} />
        ) : (
          <span key={i} data-slot="effort-tick" className={cn('absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full', i <= active && !resting ? 'bg-foreground/70' : 'bg-muted-foreground/40')}
            style={{ left: `${position(i) * 100}%` }} />
        )))}
        <span className={cn('pointer-events-none absolute inset-0', drag == null && 'transition-transform duration-200 ease-out-quint')}
          style={{ transform: `translateX(${pos * 100}%)` }}>
          <span data-slot="effort-thumb" className={cn('absolute top-1/2 left-0 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border bg-popover shadow-[0_0_0_0.5px_oklch(0.2_0.01_75/0.12),0_1px_2px_oklch(0.2_0.01_75/0.2)] transition-[scale] duration-120',
            accented ? 'ultra-thumb border-transparent' : resting ? 'border-muted-foreground/40' : 'border-foreground/50',
            drag != null && 'scale-110')} />
        </span>
      </div>
      <div className="relative mx-[7px] mt-1 h-4">
        {labels.map((l, i) => (
          <button key={l} aria-label={names[i]} title={stops?.[i] === 'persistent' ? 'Persistent · Keep working on long-running tasks' : undefined}
            data-slot="effort-label" data-persistent={stops?.[i] === 'persistent' || undefined} data-current={i === active || undefined} type="button" tabIndex={-1} onClick={() => onChange(i)}
            className={cn('absolute -translate-x-1/2 whitespace-nowrap text-micro',
              i === accentAt ? 'ultra-text font-medium' : i === active && !resting ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
            style={{ left: `${position(i) * 100}%` }}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
