import { useSyncExternalStore, type ReactNode } from 'react';
import { TurnActivityContext, forestActivity } from '@/components/canopy/turn-activity';
import { paperTurnActivity } from './paper-turn-activity';
import './paper.css';
import './paper-dark.css';
import './theme-switch.css';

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
const isPaper = () => !!document.documentElement.dataset.paper;

export const useThemePreference = () => useSyncExternalStore(subscribe, window.__getThemePreference);
export const usePaperPalette = () => useSyncExternalStore(subscribe, savedPalette);

export function setTheme(theme: Theme, control?: HTMLElement) {
  localStorage.setItem('canopy.theme', theme);
  window.__applyTheme(control);
}

export function setPaperPalette(palette: PaperPalette) {
  localStorage.setItem('canopy.paperPalette', palette);
  window.__applyTheme();
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const paper = useSyncExternalStore(subscribe, isPaper);
  return (
    <TurnActivityContext.Provider value={paper ? paperTurnActivity : forestActivity}>{children}</TurnActivityContext.Provider>
  );
}
