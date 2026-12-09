import { useLayoutEffect, useRef, useState } from 'react';
import { ShuffleIcon } from 'lucide-react';
import Paper from './themes';
import { paperPalettes as palettes, type PaperPalette as Palette } from '@/themes/theme';

export const title = 'Paper Dark';
export const workspace = true;

const key = 'canopy.playground.paperDarkPalette';

export function Toolbar() {
  const [palette, setPalette] = useState<Palette>(() => {
    const saved = sessionStorage.getItem(key);
    return palettes.find(p => p === saved) ?? palettes[0];
  });
  const seen = useRef(new Set<Palette>([palette]));
  const choose = (next: Palette) => {
    seen.current.add(next);
    setPalette(next);
  };
  const shuffle = () => {
    if (seen.current.size === palettes.length) seen.current = new Set([palette]);
    const remaining = palettes.filter(p => !seen.current.has(p));
    choose(remaining[Math.floor(Math.random() * remaining.length)]);
  };
  useLayoutEffect(() => {
    document.documentElement.dataset.previewPaperPalette = palette;
    window.__applyTheme();
    sessionStorage.setItem(key, palette);
    return () => { delete document.documentElement.dataset.previewPaperPalette; window.__applyTheme(); };
  }, [palette]);
  return (
    <>
      <select aria-label="Dark palette" value={palette} onChange={e => choose(e.target.value as Palette)}
        className="h-7 rounded-md border border-hairline bg-card px-2 text-small text-foreground">
        {palettes.map(p => <option key={p}>{p}</option>)}
      </select>
      <button type="button" onClick={shuffle} className="flex h-7 items-center gap-1.5 px-2 text-small text-foreground hover:bg-accent">
        <ShuffleIcon aria-hidden className="size-3.5" />Shuffle
      </button>
    </>
  );
}

export default function PaperDark() {
  return <Paper mode="dark" />;
}
