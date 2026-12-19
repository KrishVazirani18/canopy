// A personal switch (a file under ~/.canopy) is read only when Canopy runs from source: the code that reads it is in
// src/dev, which the app never holds, and the build fails when anything in the app could read one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { personalSwitches, stageSource } from '../../../../scripts/build-app.mjs';

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-personal-'));
after(() => fs.rmSync(stage, { recursive: true, force: true }));

test('the app’s copy of src/ can read no personal switch, and leaves out the tests and src/dev', () => {
  stageSource(stage);
  assert.ok(fs.existsSync(path.join(stage, 'src', 'main.mjs')));
  assert.equal(fs.existsSync(path.join(stage, 'src', 'dev')), false);
  assert.equal(fs.existsSync(path.join(stage, 'src', 'core', 'test')), false);
  assert.deepEqual(personalSwitches(stage), []);
});

test('the build check finds a switch read anywhere in the app', () => {
  const planted = path.join(stage, 'src', 'planted.mjs');
  fs.writeFileSync(planted, "existsSync(path.join(home, '.canopy', 'sol-ultrafast'));\n");
  fs.mkdirSync(path.join(stage, 'src', 'dev'));
  try { assert.deepEqual(personalSwitches(stage), ['src/dev', 'src/planted.mjs (sol-ultrafast)']); }
  finally { fs.rmSync(planted); fs.rmSync(path.join(stage, 'src', 'dev'), { recursive: true }); }
});
