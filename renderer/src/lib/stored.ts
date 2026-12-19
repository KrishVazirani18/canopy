// Values the window keeps in localStorage. Most are read as their module loads, before anything is drawn, so a value
// of the wrong shape (`null`, an array, text that is not JSON, an older Canopy's) must never stop the window: each
// reader says what it accepts, and anything else is set aside: removed, and read as nothing saved.
// Plain TypeScript with no run-time imports, so node runs it as it is in tests.

export const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * The value saved under `key`, as `accept` takes it (the value itself, or a cleaned copy), or `fallback` when nothing
 * is saved, it is not JSON, or `accept` returns undefined. A value that was not accepted is removed, so it cannot
 * break the next launch either. Never throws.
 */
export function readStored<T>(key: string, accept: (v: unknown) => T | undefined, fallback: () => T): T {
  let raw: string | null = null;
  try { raw = localStorage.getItem(key); } catch { return fallback(); }
  if (raw === null) return fallback();
  try {
    const v = accept(JSON.parse(raw));
    if (v !== undefined) return v;
  } catch { /* not JSON */ }
  try { localStorage.removeItem(key); } catch { /* blocked: read as nothing all the same */ }
  return fallback();
}
