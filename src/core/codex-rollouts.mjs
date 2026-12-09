// Codex shares these archives and session files across accounts.
import { readdir } from 'node:fs/promises';
import path from 'node:path';

async function entries(dir) {
  try { return await readdir(dir, { withFileTypes: true }); } catch { return []; }
}

const rolloutId = (name) => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(name)?.[0];

export async function* codexRollouts(home, { last = '', thread = null } = {}) {
  if (!home) return;
  async function* files(dir) {
    const names = new Set((await entries(dir)).filter((e) => e.isFile()).map((e) => e.name));
    for (const name of names) {
      if (!/\.jsonl(?:\.zst)?$/.test(name) || (thread && rolloutId(name) !== thread)) continue;
      const zst = name.endsWith('.zst');
      if (zst && names.has(name.slice(0, -4))) continue; // the plain copy is still there during packing
      yield { file: path.join(dir, name), id: rolloutId(name) ?? name, zst };
    }
  }
  const numbered = async (dir, n) => (await entries(dir)).filter((e) => e.isDirectory() && e.name.length === n && /^\d+$/.test(e.name)).map((e) => e.name);
  const root = path.join(home, 'sessions');
  for (const year of await numbered(root, 4)) {
    for (const month of await numbered(path.join(root, year), 2)) {
      for (const day of await numbered(path.join(root, year, month), 2)) {
        if (!last || `${year}-${month}-${day}` <= last) yield* files(path.join(root, year, month, day));
      }
    }
  }
  yield* files(path.join(home, 'archived_sessions'));
}
