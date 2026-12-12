import type { CSSProperties } from 'react';

const revision = '19edba55cf5c9f4a1ff5224f378c77be4eaf1f16';
const path = 'frontend/src/ts/constants/themes.ts';
export const monkeytypeSource = 'https://github.com/monkeytypegame/monkeytype/blob/' + revision + '/' + path;
const catalogUrl = 'https://raw.githubusercontent.com/monkeytypegame/monkeytype/' + revision + '/' + path;
const cacheKey = 'canopy.monkeytype.catalog';
const hex = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const colors = ['bg', 'text', 'main', 'sub', 'subAlt'] as const;
export type Palette = { id: string } & Record<typeof colors[number], string>;
export type MonkeytypeAppearance = Palette & { dark: boolean; ink: string; onAccent: string; muted: string };

export const serikaDark: Palette = { id: 'serika_dark', bg: '#323437', text: '#d1d0c5', main: '#e2b714', sub: '#646669', subAlt: '#2c2e31' };
const cantGetMorePink: Palette = {
  id: 'cant_get_more_pink',
  bg: '#ffd7e9',
  main: '#ed80e9',
  subAlt: '#F0C0FE',
  text: '#472044',
  sub: '#713866',
};
const featured = ['serika_dark', 'serika', 'nord', 'catppuccin', 'rose_pine_dawn', 'dracula', 'matrix', 'botanical'];
export const paletteName = (id: string) => id === cantGetMorePink.id
  ? "Can't Get More Pink"
  : id.replaceAll('_', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());

export function withCanopyPalettes(palettes: Palette[]): Palette[] {
  return [cantGetMorePink, ...palettes.filter(palette => palette.id !== cantGetMorePink.id)];
}

function isPalette(value: unknown): value is Palette {
  if (!value || typeof value !== 'object') return false;
  const palette = value as Partial<Palette>;
  return typeof palette.id === 'string' && /^[a-z0-9_]+$/.test(palette.id)
    && colors.every(key => typeof palette[key] === 'string' && hex.test(palette[key]));
}

export function cachedMonkeytypePalettes(): Palette[] | null {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
    return data?.revision === revision && Array.isArray(data.palettes) && data.palettes.length
      && data.palettes.every(isPalette) ? data.palettes : null;
  } catch { return null; }
}

export async function loadMonkeytypePalettes(signal: AbortSignal): Promise<Palette[]> {
  const response = await fetch(catalogUrl, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Theme catalog is unavailable');
  const source = await response.text();
  // The pinned catalog is data for Canopy. Only read the color fields and never run its code or CSS.
  const palettes = Array.from(source.matchAll(/^  "?([a-z0-9_]+)"?: \{\n([\s\S]*?)^  \},$/gm), ([, id, fields]) => ({
    id, ...Object.fromEntries(Array.from(fields.matchAll(/^    (\w+): "(#[0-9a-f]{3,8})",$/gmi), ([, key, value]) => [key, value])),
  })).filter(isPalette).map(({ id, bg, text, main, sub, subAlt }) => ({ id, bg, text, main, sub, subAlt }));
  if (!palettes.length) throw new Error('Theme catalog has no palettes');
  const rank = (id: string) => featured.includes(id) ? featured.indexOf(id) : featured.length;
  palettes.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  try { localStorage.setItem(cacheKey, JSON.stringify({ revision, palettes })); } catch { /* available for this visit */ }
  return palettes;
}

function rgba(hex: string) {
  const rgb = hex.length <= 5 ? hex.slice(1).replace(/./g, value => value + value) : hex.slice(1);
  const channel = (start: number) => Number.parseInt(rgb.slice(start, start + 2), 16) / 255;
  return { rgb: [channel(0), channel(2), channel(4)], alpha: rgb.length === 8 ? channel(6) : 1 };
}

function luminance(channels: number[]) {
  const [red, green, blue] = channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

const mix = (a: number[], b: number[], weight: number) => a.map((channel, i) => channel * weight + b[i] * (1 - weight));
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const toHex = (channels: number[]) => '#' + channels.map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('');

function contrast(ink: string, bg: string) {
  const foreground = rgba(ink), background = rgba(bg).rgb;
  return ratio(luminance(mix(foreground.rgb, background, foreground.alpha)), luminance(background));
}

export const isDarkPalette = (bg: string) => luminance(rgba(bg).rgb) <= 0.179;
const readable = (ink: string, bg: string) => contrast(ink, bg) >= 4.5 ? ink : isDarkPalette(bg) ? '#ffffff' : '#000000';

const hueFamilies = {
  red: { hue: 0, range: 24, words: 'red crimson scarlet' },
  orange: { hue: 28, range: 34, words: 'orange coral peach amber' },
  yellow: { hue: 54, range: 28, words: 'yellow gold golden' },
  green: { hue: 113, range: 60, words: 'green lime mint olive emerald sage' },
  teal: { hue: 171, range: 40, words: 'teal cyan turquoise aqua' },
  blue: { hue: 219, range: 48, words: 'blue navy cobalt' },
  purple: { hue: 276, range: 48, words: 'purple violet lavender lilac plum indigo' },
  pink: { hue: 333, range: 58, words: 'pink rose magenta blush fuchsia salmon' },
  brown: { hue: 27, range: 40, words: 'brown tan coffee chocolate' },
  cream: { hue: 46, range: 33, words: 'cream beige ivory' },
};
type Family = keyof typeof hueFamilies | 'black' | 'white' | 'gray';
const colorWords = new Map<string, Family>([
  ['black', 'black'], ['white', 'white'], ['gray', 'gray'], ['grey', 'gray'],
  ...Object.entries(hueFamilies).flatMap(([family, { words }]) => words.split(' ').map(word => [word, family as Family] as const)),
]);
const clamp = (value: number) => Math.max(0, Math.min(1, value));

function paletteColor(hex: string, background: string) {
  const { rgb, alpha } = rgba(hex);
  const base = rgba(background).rgb;
  const [red, green, blue] = rgb.map((channel, i) => channel * alpha + base[i] * (1 - alpha));
  const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
  const chroma = high - low, lightness = (high + low) / 2;
  const sector = !chroma ? 0 : high === red ? (green - blue) / chroma : high === green ? (blue - red) / chroma + 2 : (red - green) / chroma + 4;
  return { hue: (sector * 60 + 360) % 360, lightness, chroma };
}

type PaletteColor = ReturnType<typeof paletteColor>;

function colorMatch(color: PaletteColor, family: Family) {
  const { hue, lightness, chroma } = color;
  if (family === 'black') return clamp(1 - lightness / .25) * clamp(1 - chroma / .32);
  if (family === 'white') return clamp((lightness - .72) / .28) * clamp(1 - chroma / .3);
  if (family === 'gray') return clamp(1 - chroma / .16) * clamp(1 - Math.abs(lightness - .52) / .48);
  const { hue: center, range } = hueFamilies[family];
  const distance = Math.abs((hue - center + 540) % 360 - 180);
  const saturation = family === 'cream' ? clamp(chroma / .12) : clamp(chroma / .24);
  const tone = {
    pink: clamp((lightness - .33) / .32),
    brown: clamp(1 - Math.abs(lightness - .36) / .28),
    cream: clamp((lightness - .63) / .25),
  }[family as 'pink' | 'brown' | 'cream'] ?? 1;
  return clamp(1 - distance / range) * saturation * tone;
}

const phrase = (value: string) => value.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const filler = /\b(?:a|an|the|some|me|find|show|something|that|is|looks|like|theme|themes|palette|palettes)\b/g;
type ColorSample = readonly [PaletteColor, number];
const bestMatch = (samples: ColorSample[], match: (color: PaletteColor) => number) =>
  Math.max(...samples.map(([color, weight]) => match(color) * weight));

export function searchMonkeytypePalettes(palettes: Palette[], query: string) {
  const search = phrase(phrase(query).replace(filler, ''));
  if (!search) return palettes;
  const [base, accents = ''] = search.split(/\bwith\b/);
  const terms = (value: string) => value.trim().split(/\s+/);
  const primary = terms(base);
  const accentOnly = /\baccents?\b/.test(base);
  const backgroundOnly = /\bbackgrounds?\b/.test(base);
  const families = (words: string[]) => words.flatMap(word => colorWords.get(word) ?? []);
  const baseColors = accentOnly && !accents ? [] : families(primary);
  const accentColors = families(terms(accents)).concat(accentOnly && !accents ? families(primary) : []);
  const requestedColors = [...baseColors, ...accentColors];
  const dark = primary.some(word => word === 'dark' || word === 'darker');
  const light = primary.some(word => word === 'light' || word === 'lighter');
  const pastel = primary.some(word => ['pastel', 'soft', 'pale'].includes(word));
  const neon = primary.some(word => ['neon', 'vibrant', 'bright'].includes(word));
  const muted = primary.some(word => ['muted', 'subtle', 'desaturated'].includes(word));
  const descriptive = baseColors.length || accentColors.length || dark || light || pastel || neon || muted;
  const names = palettes.map(p => ({ p, name: phrase(p.id) })).filter(({ name }) => name.includes(search));
  const exact = names.filter(({ name }) => name === search);
  if (!descriptive || (search.includes(' ') && names.length)) {
    return [...exact, ...names.filter(({ name }) => name !== search)].map(({ p }) => p);
  }
  return palettes.map(p => {
    const name = phrase(p.id);
    if (name === search) return { p, score: 3 };
    const nameMatch = name.includes(search);
    if ((dark || light) && isDarkPalette(p.bg) !== dark) return { p, score: nameMatch ? 1 : 0 };
    const sample = (key: typeof colors[number], weight: number): ColorSample => [paletteColor(p[key], p.bg), weight];
    const surfaces = [sample('bg', 1), sample('subAlt', .7)];
    const details = [sample('main', .9), sample('text', .8)];
    const all = [...surfaces, ...details, sample('sub', .45)];
    const baseSamples = backgroundOnly ? [surfaces[0]] : accents ? surfaces : all;
    const matches = [
      ...baseColors.map(color => bestMatch(baseSamples, value => colorMatch(value, color))),
      ...accentColors.map(color => bestMatch(details, value => colorMatch(value, color))),
    ];
    const relevant = (color: PaletteColor) => requestedColors.length
      ? Math.max(...requestedColors.map(family => colorMatch(color, family))) : 1;
    if (pastel) matches.push(bestMatch(all, color => relevant(color) * clamp((color.lightness - .58) / .23) * clamp(color.chroma / .2)));
    if (neon) matches.push(bestMatch(details, color => relevant(color) * clamp((color.chroma - .35) / .45)));
    if (muted) matches.push(bestMatch(all, color => relevant(color) * clamp(1 - color.chroma / .48)));
    const score = matches.length ? Math.min(...matches) : 1;
    return { p, score: score >= .21 ? score + (nameMatch ? .1 : 0) : nameMatch && !accents ? .21 : 0 };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ p }) => p);
}

export function monkeytypeAppearance(p: Palette): MonkeytypeAppearance {
  const ink = readable(p.text, p.bg);
  return { ...p, dark: isDarkPalette(p.bg), ink, onAccent: readable(p.bg, p.main), muted: contrast(p.sub, p.bg) >= 4.5 ? p.sub : ink };
}

function accentForSurface(p: MonkeytypeAppearance, surface: number[]) {
  const main = rgba(p.main);
  const accent = mix(main.rgb, surface, main.alpha);
  const ink = rgba(p.ink);
  const foreground = mix(ink.rgb, surface, ink.alpha);
  const light = luminance(surface);
  // Retain as much of the palette accent as possible while keeping small text readable.
  const target = ratio(luminance(foreground), light) >= 4.55 ? foreground : light > .179 ? [0, 0, 0] : [1, 1, 1];
  for (let share = 1; share > 0; share -= 1 / 16) {
    const color = mix(accent, target, share);
    const fill = toHex(color);
    if (ratio(luminance(rgba(fill).rgb), light) >= 4.5) return { fill, shine: toHex(mix(color, target, .7)) };
  }
  const fill = toHex(target);
  return { fill, shine: fill };
}

export function monkeytypeAccentVariables(p: MonkeytypeAppearance): Record<string, string> {
  const background = rgba(p.bg).rgb;
  const foreground = rgba(p.ink).rgb;
  const secondary = rgba(p.subAlt);
  // Pair the accents with the sidebar hover and selection fills in monkeytype.css.
  const sidebar = mix(secondary.rgb, background, .8 * secondary.alpha);
  const brand = accentForSurface(p, background);
  const row = accentForSurface(p, mix(sidebar, foreground, .94));
  const selected = accentForSurface(p, mix(sidebar, foreground, .87));
  return {
    '--monkeytype-brand': brand.fill, '--monkeytype-brand-shine': brand.shine,
    '--monkeytype-sidebar-brand': row.fill, '--monkeytype-sidebar-shine': row.shine,
    '--monkeytype-selected-brand': selected.fill, '--monkeytype-selected-shine': selected.shine,
  };
}

export function monkeytypeVariables(p: MonkeytypeAppearance): CSSProperties {
  return {
    ...monkeytypeAccentVariables(p),
    '--monkeytype-bg': p.bg, '--monkeytype-ink': p.ink, '--monkeytype-main': p.main,
    '--monkeytype-onAccent': p.onAccent, '--monkeytype-muted': p.muted, '--monkeytype-subAlt': p.subAlt,
  } as CSSProperties;
}
