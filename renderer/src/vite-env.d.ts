/// <reference types="vite/client" />

interface Window {
  __getThemePreference(): import('./themes/theme').Theme | 'monkeytype';
  __getMonkeytypeAppearance(): import('./themes/monkeytype').MonkeytypeAppearance | null;
  __applyTheme(control?: Element, instant?: boolean): void;
}

// The widget frame's page, bundled to one script (see canopyFrame in vite.config.ts).
declare module 'virtual:canopy-frame' {
  const js: string;
  export default js;
}
