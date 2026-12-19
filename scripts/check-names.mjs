// Names used in Canopy's own JavaScript but defined nowhere: a call to a function that a merge renamed, say. Plain
// JavaScript only fails on that when the line runs, which can be at startup ("Canopy couldn't start: userPrefs is
// not defined"), and no unit test opens the real window. TypeScript's checker finds every such name without running
// anything (errors TS2304 and TS2552 only; nothing else about types is asked here).
//
//   node scripts/check-names.mjs     exit 1 and list them when there are any
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const own = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && /\.(mjs|cjs)$/.test(e.name) && !path.join(e.parentPath ?? e.path, e.name).includes(`${path.sep}test${path.sep}`))
  .map((e) => path.join(e.parentPath ?? e.path, e.name));
const files = [...own('src'), ...own('scripts')];
const cfg = path.join(ROOT, '.check-names.tsconfig.json');
fs.writeFileSync(cfg, JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, noEmit: true, target: 'esnext', module: 'nodenext', moduleResolution: 'nodenext', skipLibCheck: true, types: ['node'] }, files }));
let out = '';
// TypeScript's own entry run by this Node: node_modules/.bin/tsc is a shell script, which Windows cannot start.
try { execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', cfg], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }); }
catch (err) { out = `${err.stdout ?? ''}${err.stderr ?? ''}`; }
finally { fs.rmSync(cfg, { force: true }); }
// Paths are written with / on every computer, so the filter below finds src\x.mjs on Windows too.
const found = out.split(/\r?\n/).filter((l) => /error TS(2304|2552)/.test(l))
  .map((l) => path.relative(ROOT, path.resolve(ROOT, l.split('(')[0])).split(path.sep).join('/') + l.slice(l.indexOf('(')))
  .filter((l) => /^(src|scripts)\//.test(l));
if (found.length) { console.error(`Names used but defined nowhere (${found.length}):\n${found.map((l) => `  ${l}`).join('\n')}`); process.exit(1); }
console.log(`No undefined names in ${files.length} files.`);
