// The window's engine registry (renderer/src/lib/engine-registry.ts): the one place that says which engines there are
// and what differs between them. Plain TypeScript with no imports, run by node as it is.
//
// What matters most here is that adding Antigravity changes nothing a person sees while only Claude Code and Codex
// are on the Mac: "the other maker" is still the one other, Antigravity is never found until main says where `agy`
// is, and onboarding still installs only the two.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as R from '../../../../renderer/src/lib/engine-registry.ts';

test('three engines, Claude Code first, each with its maker and names', () => {
  assert.deepEqual(R.ENGINE_IDS, ['claude', 'codex', 'antigravity']);
  assert.deepEqual(R.MAKER_IDS, ['claude', 'openai', 'google']);
  const names = Object.fromEntries(R.ENGINE_IDS.map((e) => [e, [R.ENGINES[e].maker, R.ENGINES[e].tool, R.ENGINES[e].makerName]]));
  assert.deepEqual(names, {
    claude: ['claude', 'Claude Code', 'Claude'],
    codex: ['openai', 'Codex', 'OpenAI'],
    antigravity: ['google', 'Antigravity', 'Antigravity'],
  });
  for (const e of R.ENGINE_IDS) assert.equal(R.ENGINES[e].id, e, 'each entry says its own id');
});

test('every engine says every field, and the registry cannot be changed from outside', () => {
  const fields = Object.keys(R.ENGINES.claude).sort();
  for (const e of R.ENGINE_IDS) assert.deepEqual(Object.keys(R.ENGINES[e]).sort(), fields, e);
  assert.ok(Object.isFrozen(R.ENGINES) && Object.isFrozen(R.ENGINES.codex) && Object.isFrozen(R.ENGINE_IDS));
  assert.throws(() => { 'use strict'; R.ENGINES.codex.tool = 'x'; });
});

test('only Claude Code has the terminal, Code Mode and workflows; its picks are the top level', () => {
  assert.deepEqual(R.ENGINE_IDS.filter((e) => R.ENGINES[e].terminal), ['claude']);
  assert.deepEqual(R.ENGINE_IDS.filter((e) => R.ENGINES[e].codeMode), ['claude']);
  assert.deepEqual(R.ENGINE_IDS.filter((e) => R.ENGINES[e].workflows), ['claude']);
  assert.deepEqual(R.ENGINE_IDS.map((e) => R.ENGINES[e].picks), [null, 'codex', 'antigravity']);
});

test('onboarding sets up Claude Code and Codex, never Antigravity; past chats come from all three', () => {
  assert.deepEqual(R.ENGINE_IDS.filter((e) => R.ENGINES[e].setup), ['claude', 'codex']);
  assert.deepEqual(R.ENGINE_IDS.filter((e) => R.ENGINES[e].imports), ['claude', 'codex', 'antigravity']);
});

test('isEngine and isMaker take only the known ids', () => {
  for (const e of ['claude', 'codex', 'antigravity']) assert.equal(R.isEngine(e), true, e);
  for (const v of ['openai', 'google', 'Claude', '', null, undefined, 3, {}, ['codex']]) assert.equal(R.isEngine(v), false, String(v));
  for (const m of ['claude', 'openai', 'google']) assert.equal(R.isMaker(m), true, m);
  for (const v of ['codex', 'antigravity', 'gemini', '', null]) assert.equal(R.isMaker(v), false, String(v));
});

test('maker and engine map both ways; anything else reads as Claude', () => {
  assert.deepEqual(R.ENGINE_IDS.map(R.makerOf), ['claude', 'openai', 'google']);
  assert.deepEqual(R.MAKER_IDS.map(R.engineOfMaker), ['claude', 'codex', 'antigravity']);
  for (const v of [undefined, null, '', 'gpt', 42]) {
    assert.equal(R.makerOf(v), 'claude');
    assert.equal(R.engineOfMaker(v), 'claude');
    assert.equal(R.toolName(v), 'Claude Code');
  }
  assert.deepEqual(R.ENGINE_IDS.map(R.toolName), ['Claude Code', 'Codex', 'Antigravity']);
});

test('the other engines: with two present, the one other, as it always was', () => {
  const two = ['claude', 'codex'];
  assert.deepEqual(R.otherEngines('claude', two), ['codex']);
  assert.deepEqual(R.otherEngines('codex', two), ['claude']);
  assert.deepEqual(R.otherEngines('claude', ['claude']), [], 'only one engine here: nowhere else to go');
});

test('the other engines: with all three present, both others, in the registry order', () => {
  assert.deepEqual(R.otherEngines('claude'), ['codex', 'antigravity'], 'every engine, unless said');
  assert.deepEqual(R.otherEngines('codex'), ['claude', 'antigravity']);
  assert.deepEqual(R.otherEngines('antigravity'), ['claude', 'codex']);
  // the order is the registry's, whatever order `present` comes in
  assert.deepEqual(R.otherEngines('codex', ['antigravity', 'claude']), ['claude', 'antigravity']);
  // an engine that is not one is "none of them": all present ones are other
  assert.deepEqual(R.otherEngines('gemini', ['codex', 'claude']), ['claude', 'codex']);
  assert.deepEqual(R.otherEngines('claude', null), []);
  assert.deepEqual(R.otherEngines('claude', ['codex', 'bogus', 7]), ['codex']);
});

test('present engines come from where main found each tool; Antigravity never, until main says where agy is', () => {
  assert.deepEqual(R.presentEngines({ claudePath: '/usr/local/bin/claude', codexPath: '/opt/homebrew/bin/codex' }), ['claude', 'codex']);
  assert.deepEqual(R.presentEngines({ claudePath: '/usr/local/bin/claude', codexPath: null }), ['claude']);
  assert.deepEqual(R.presentEngines({ claudePath: '', codexPath: '/bin/codex' }), ['codex']);
  // today's main sends no agyPath at all
  assert.deepEqual(R.presentEngines({ claudePath: '/c', codexPath: '/x', version: '2.1', codexVersion: '0.98' }), ['claude', 'codex']);
  assert.deepEqual(R.presentEngines({ claudePath: '/c', codexPath: '/x', agyPath: '/Applications/Antigravity.app/agy' }), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(R.presentEngines(null), []);
  assert.deepEqual(R.presentEngines(undefined), []);
  assert.deepEqual(R.presentEngines({ claudePath: true, codexPath: 3 }), [], 'only a path is a path');
});

test('the engines a list of models has rows for, in the registry order', () => {
  assert.deepEqual(R.enginesIn([{ engine: 'codex' }, { engine: 'claude' }, { engine: 'codex' }]), ['claude', 'codex']);
  assert.deepEqual(R.enginesIn([{ engine: 'antigravity' }, { engine: 'claude' }]), ['claude', 'antigravity']);
  assert.deepEqual(R.enginesIn([{ engine: 'gemini' }, null, 'codex', { maker: 'openai' }]), []);
  assert.deepEqual(R.enginesIn(null), []);
});
