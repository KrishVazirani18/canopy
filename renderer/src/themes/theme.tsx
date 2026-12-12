import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { monkeytypeAccentVariables, monkeytypeAppearance, type Palette } from './monkeytype';
import './paper.css';
import './paper-dark.css';
import './theme-switch.css';
import './monkeytype.css';

// Light and Dark are drawn by paper.css and paper-dark.css (their ids are older than their names). System follows the Mac.
export const themes = [
  { id: 'system', label: 'System' }, { id: 'paper', label: 'Light' }, { id: 'paper-dark', label: 'Dark' },
] as const;
export type Theme = typeof themes[number]['id'];
export const paperPalettes = ['Graphite', 'Carbon', 'Charcoal', 'Pewter', 'Lampblack', 'Smoke', 'Letterpress', 'Halftone'] as const;
export type PaperPalette = typeof paperPalettes[number];

const subscribe = (notify: () => void) => {
  window.addEventListener('canopy:theme', notify);
  return () => window.removeEventListener('canopy:theme', notify);
};
const savedPalette = () => paperPalettes.find(p => p === localStorage.getItem('canopy.paperPalette')) ?? 'Graphite';
const activeMonkeytype = () => document.documentElement.dataset.monkeytype ? window.__getMonkeytypeAppearance() : null;

export const useThemePreference = () => useSyncExternalStore(subscribe, window.__getThemePreference);
export const usePaperPalette = () => useSyncExternalStore(subscribe, savedPalette);
export const useMonkeytypeTheme = () => useSyncExternalStore(subscribe, window.__getMonkeytypeAppearance);

export function setTheme(theme: Theme, control?: HTMLElement) {
  localStorage.setItem('canopy.theme', theme);
  window.__applyTheme(control);
}

export function setMonkeytypeTheme(palette: Palette, control: HTMLElement) {
  localStorage.setItem('canopy.theme', JSON.stringify({ source: 'monkeytype', ...monkeytypeAppearance(palette) }));
  window.__applyTheme(control);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const monkeytype = useSyncExternalStore(subscribe, activeMonkeytype);
  useLayoutEffect(() => {
    if (!monkeytype) return;
    const style = document.documentElement.style;
    const accents = Object.entries(monkeytypeAccentVariables(monkeytype));
    for (const [key, value] of accents) style.setProperty(key, value);
    return () => { for (const [key] of accents) style.removeProperty(key); };
  }, [monkeytype]);
  return children;
}
