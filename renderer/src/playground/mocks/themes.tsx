import { useLayoutEffect } from 'react';

export const title = 'Paper';
export const workspace = true;
export const note = 'Preview on your current workspace';

export default function Paper({ mode = 'light' }: { mode?: 'light' | 'dark' }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.themePreview = mode === 'light' ? 'paper' : 'paper-dark';
    window.__applyTheme();
    return () => {
      delete root.dataset.themePreview;
      window.__applyTheme();
    };
  }, [mode]);
  return null;
}
