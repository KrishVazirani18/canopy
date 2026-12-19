// Skipped unit tests that nobody meant to skip. A skip usually means a test could not load its code (helpers.mjs
// `core()` turns a missing or broken file into a skip), so CI treats every skip as a failure, except a test that
// runs on the other platform's CI: those are skipped with exactly 'runs on Windows only' or 'runs on macOS only'
// (helpers.mjs `onlyOn`). Reads the log `node --test` printed, with the spec reporter (the default) or TAP.
//
//   node scripts/check-skips.mjs test.log     exit 1 and name every other skipped test when there are any
import fs from 'node:fs';

const PLATFORM_ONLY = new Set(['runs on Windows only', 'runs on macOS only']);

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/check-skips.mjs <node --test log>'); process.exit(2); }
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

const skipped = []; // { name, reason }
let total = null; // what the run's own summary says
for (const line of lines) {
  // spec: "﹣ name (0.08ms) # reason", indented under its parent when nested.
  let m = line.match(/^\s*﹣ (.*?) \([\d.]+m?s\) # (.*)$/);
  if (m) { skipped.push({ name: m[1], reason: m[2].trim() }); continue; }
  // TAP: "ok 12 - name # SKIP reason" ("# SKIP" alone when skip is just true); a # in a name comes escaped as \#.
  m = line.match(/^\s*ok \d+ - (.*?) # SKIP(?: (.*))?$/i);
  if (m) { skipped.push({ name: m[1].replace(/\\#/g, '#'), reason: (m[2] ?? '').trim() }); continue; }
  // The summary: "ℹ skipped 14" (spec) or "# skipped 14" (TAP).
  m = line.match(/^(?:ℹ|#) skipped (\d+)\s*$/);
  if (m) total = Number(m[1]);
}

if (total === null) { console.error(`${file} has no test summary: the run did not finish, or this is not a node --test log.`); process.exit(1); }
const platformOnly = skipped.filter((s) => PLATFORM_ONLY.has(s.reason));
const other = skipped.filter((s) => !PLATFORM_ONLY.has(s.reason));
const counts = [...PLATFORM_ONLY].map((r) => `${platformOnly.filter((s) => s.reason === r).length} ${r.replace('runs ', '')}`).join(', ');
if (other.length || skipped.length !== total) {
  if (other.length) console.error(`Skipped tests that are not for the other platform (${other.length}):\n${other.map((s) => `  ${s.name}${s.reason ? `  # ${s.reason}` : ''}`).join('\n')}`);
  if (skipped.length !== total) console.error(`The summary counts ${total} skipped, but ${skipped.length} skipped tests were found in the log: read it for the rest.`);
  process.exit(1);
}
console.log(`No unexplained skips: ${total} skipped, all for the other platform (${counts}).`);
