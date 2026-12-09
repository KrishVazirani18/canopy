import { useLayoutEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { themes, useThemePreference, type Theme } from '@/themes/theme';

export const title = 'Theme switch';
export const workspace = true;

export function Toolbar() {
  const saved = useThemePreference();
  const [preview, setPreview] = useState<Theme | null>(null);
  useLayoutEffect(() => () => {
    delete document.documentElement.dataset.themePreview;
    window.__applyTheme();
  }, []);

  const choose = (theme: Theme, control: HTMLElement) => {
    document.documentElement.dataset.themePreview = theme;
    setPreview(theme);
    window.__applyTheme(control);
  };

  return (
    <div role="group" aria-label="Preview theme" className="flex shrink-0 items-center gap-0.5 rounded-md border border-hairline bg-background p-0.5">
      {themes.map(({ id, label }) => {
        const selected = id === (preview ?? saved);
        return <button key={id} type="button" aria-pressed={selected} onClick={e => choose(id, e.currentTarget)}
          className={cn('h-6 rounded-sm px-2 text-small focus-visible:outline-2 focus-visible:outline-ring',
            selected ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {label}
        </button>;
      })}
    </div>
  );
}

export default function ThemeSwitch() { return null; }
