// Favorites stay in one list. Unlike Settings, there's no second list to swap with or drag preview to carry.
import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { arrangeModels, dragModel, type Model } from '@/lib/models';
import { slideRows } from './slide-rows';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const EDGE = 22;

export function useFavoriteReorder(favorites: Model[], all: Model[], enabled: boolean, onEnd: () => void) {
  const list = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  const [drag, setDrag] = useState<{ key: string; to: number } | null>(null);
  // Search, a catalog refresh or closing the popover can remove the row mid-gesture.
  useLayoutEffect(() => () => cancel.current?.(), [favorites, enabled]);

  function grab(from: number, event: React.PointerEvent) {
    const box = list.current;
    if (!box || !event.isPrimary || event.button !== 0 || cancel.current || favorites.length < 2) return;
    const slots = [...box.querySelectorAll<HTMLElement>('[data-model-row]')];
    const row = slots[from];
    if (!row?.offsetHeight) return;
    event.preventDefault();
    const { pointerId, clientY: startY } = event;
    const { key } = favorites[from];
    const bounds = box.getBoundingClientRect();
    const scroll = box.scrollTop;
    const height = row.offsetHeight;
    const listeners = new AbortController();
    const opts = { signal: listeners.signal };
    let to = from;
    let y = startY;
    let active = false;
    let inside = true;
    let frame = 0;
    let last = 0;
    let remainder = 0;

    // Only render when crossing a slot. A few pixels of slack stop a shaky hand toggling the same two rows.
    const follow = () => {
      const delta = clamp(y, bounds.top, bounds.bottom) - startY + box.scrollTop - scroll;
      const offset = clamp(delta, -from * height, (slots.length - 1 - from) * height);
      const distance = offset - (to - from) * height;
      const next = Math.abs(distance) > height / 2 + 2 ? from + Math.round(offset / height) : to;
      if (!active || next !== to) {
        active = true;
        to = next;
        slideRows(slots, () => flushSync(() => setDrag({ key, to })), row);
      }
      row.style.transform = `translateY(${offset - (to - from) * height}px)`;
    };

    // Ramp up at the edges. Accumulate fractional pixels so speed doesn't depend on display refresh rate.
    const autoScroll = (now: number) => {
      frame = 0;
      const edge = y - clamp(y, bounds.top + EDGE, bounds.bottom - EDGE);
      if (!inside || !edge) return;
      const speed = clamp(edge / EDGE, -1, 1);
      remainder += speed * Math.abs(speed) * 0.42 * clamp(now - last, 0, 32);
      last = now;
      const step = Math.trunc(remainder);
      if (step) {
        const before = box.scrollTop;
        box.scrollTop += step;
        if (box.scrollTop === before) return;
        remainder -= step;
        follow();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const track = (ev: PointerEvent) => {
      y = ev.clientY;
      // Allow a little drift beside the grip, and keep the search field as a shortcut to the top.
      inside = ev.clientX >= bounds.left - 12 && ev.clientX <= bounds.right + 12 &&
        y >= bounds.top - 40 && y <= bounds.bottom + 8;
      row.style.opacity = inside ? '' : '0.5';
      follow();
      if (!frame && inside && (y < bounds.top + EDGE || y > bounds.bottom - EDGE)) {
        last = performance.now();
        remainder = 0;
        frame = requestAnimationFrame(autoScroll);
      }
    };
    const cleanup = () => {
      listeners.abort();
      cancel.current = null;
      cancelAnimationFrame(frame);
      if (box.hasPointerCapture(pointerId)) box.releasePointerCapture(pointerId);
      row.style.transform = '';
      row.style.opacity = '';
      if (active) setDrag(null);
    };
    const finish = (save: boolean) => {
      if (!active) return cleanup();
      slideRows(slots, () => flushSync(() => {
        cleanup();
        if (save && inside && from !== to) arrangeModels(dragModel(favorites, all, key, { row: to }), all);
      }));
      onEnd();
    };
    cancel.current = cleanup;
    // The list stays mounted as its children move. It also receives the click after release, never a model button.
    box.setPointerCapture(pointerId);
    box.addEventListener('scroll', () => { if (active) follow(); }, opts);
    box.addEventListener('pointermove', ev => {
      if (ev.pointerId !== pointerId || (!active && Math.abs(ev.clientY - startY) < 4)) return;
      if (!active) row.getAnimations().forEach(a => a.cancel());
      track(ev);
    }, opts);
    box.addEventListener('pointerup', ev => {
      if (ev.pointerId !== pointerId) return;
      if (active) track(ev);
      finish(true);
    }, opts);
    box.addEventListener('lostpointercapture', ev => { if (ev.pointerId === pointerId) finish(false); }, opts);
    box.addEventListener('pointercancel', ev => { if (ev.pointerId === pointerId) finish(false); }, opts);
    window.addEventListener('blur', () => finish(false), opts);
    window.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape' || !active) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    }, { ...opts, capture: true });
  }

  return { list, grab, dragging: drag?.key, rows: drag ? dragModel(favorites, all, drag.key, { row: drag.to }) : favorites };
}
