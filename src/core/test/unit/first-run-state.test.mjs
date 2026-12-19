// first-run-state.mjs with state-file.mjs, as main.mjs wires them: a first run quit at any step runs again at the next
// launch, and a profile from before onboarding existed is settled once. Real files in a throwaway folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { onboardingOnLoad } from '../../../first-run-state.mjs';
import { StateFile } from '../../../state-file.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-first-run-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let seq = 0;
const place = () => { const dir = path.join(root, `p${++seq}`); fs.mkdirSync(dir); return path.join(dir, 'state.json'); };
// One launch of Canopy: what main.mjs's onboarding:get answers, after `before` ran (the saves of that launch).
async function launch(file, before = () => {}) {
  const state = new StateFile({ file, saveMs: 1, onLoad: onboardingOnLoad });
  before(state);
  const done = state.load().onboarded === true;
  await state.settled();
  return done;
}
// What a first launch saves on its own while onboarding is up (the audit found exactly these).
const firstSaves = (s) => { s.save({ accounts: { claude: [] } }); s.save({ upkeep: { lastCheck: null } }); s.save({ window: { width: 1200 } }); };

test('a new install says it is not done before anything else is saved, and quitting at any step runs the first run again', async () => {
  const file = place();
  const seen = [];
  const s = new StateFile({ file, saveMs: 1, onLoad: onboardingOnLoad, log: (m) => seen.push(m) });
  s.load();
  await s.settled();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { onboarded: false, ...(process.platform === 'win32' && { windowsWelcomePending: true }) }, 'the first thing on disk');
  // Quit at Hello, after signing in, after choosing providers: each launch after it still runs the first run.
  for (const step of [firstSaves, (x) => x.save({ canopyAccount: { id: 'u1' } }), (x) => x.save({ projects: ['/p'], lastFolder: '/p' })]) {
    assert.equal(await launch(file, step), false);
  }
  assert.equal(await launch(file), false);
  // The tour ends: done from then on.
  await launch(file, (x) => x.save({ onboarded: true }));
  assert.equal(await launch(file), true);
});

test('a profile from before onboarding is settled once: used means done, a quit first run means not', async () => {
  const used = place();
  fs.writeFileSync(used, JSON.stringify({ projects: ['/a'], lastFolder: '/a' }));
  assert.equal(await launch(used), true);
  assert.equal(JSON.parse(fs.readFileSync(used, 'utf8')).onboarded, true, 'recorded, so it is not decided again');
  const quit = place();
  fs.writeFileSync(quit, JSON.stringify({ accounts: {}, upkeep: {}, window: {} }));
  assert.equal(await launch(quit), false, 'the file an earlier Canopy left after a quit first run');
  assert.equal(JSON.parse(fs.readFileSync(quit, 'utf8')).onboarded, false);
  assert.equal(await launch(quit, (x) => x.save({ projects: ['/b'] })), false, 'and stays not done until the tour ends');
});

test('the rule on its own', () => {
  assert.deepEqual(onboardingOnLoad({}, { fresh: true }, 'darwin'), { onboarded: false });
  assert.equal(onboardingOnLoad({ onboarded: true }, { fresh: false }), null);
  assert.equal(onboardingOnLoad({ onboarded: false, projects: ['/a'] }, { fresh: false }), null, 'an explicit not-done is never overruled');
  assert.deepEqual(onboardingOnLoad({ lastSession: 'abc' }, { fresh: false }), { onboarded: true });
  assert.deepEqual(onboardingOnLoad({ projects: [] }, { fresh: false }), { onboarded: false });
});

test('the Windows welcome film is queued only for a fresh Windows profile', () => {
  assert.deepEqual(onboardingOnLoad({}, { fresh: true }, 'win32'), { onboarded: false, windowsWelcomePending: true });
  assert.equal(onboardingOnLoad({ onboarded: false }, { fresh: false }, 'win32'), null);
  assert.equal(onboardingOnLoad({ onboarded: false, windowsWelcomePending: false }, { fresh: false }, 'win32'), null);
  assert.deepEqual(onboardingOnLoad({ lastSession: 'saved' }, { fresh: false }, 'win32'), { onboarded: true });
});
