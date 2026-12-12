// engines.mjs: the one list of engines in the main process, and what main asks of it. Which engine a chat opens on
// (codex-chats.mjs `engineFor`) and whether it may open on this Mac (`missingTool`) are tested together here, as
// session:open and pane:open use them: the Claude Code gate is gone, and only the chat's own tool has to be there.
// Pure: no tool is looked for or started (Antigravity's `agy` least of all).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACCOUNT_ENGINES, DEFAULT_ENGINE, ENGINES, ENGINE_IDS, engineFrom, engineOfMaker, isEngine, makerOf, missingTool, toolName, toolPath,
} from '../../engines.mjs';
import { engineFor } from '../../../codex-chats.mjs';

const NOT_ENGINES = ['gemini', 'google', 'openai', 'agy', 'Claude', 'CODEX', '', ' claude', null, undefined, 7, {}, [], ['codex'], 'constructor', '__proto__', 'toString', 'hasOwnProperty'];
const CLAUDE = '/Users/someone/.local/bin/claude';
const CODEX = '/opt/homebrew/bin/codex';

// ---- the registry ----

test('three engines, Claude first, each described in full', () => {
  assert.deepEqual(ENGINE_IDS, ['claude', 'codex', 'antigravity']);
  assert.deepEqual(Object.keys(ENGINES), ENGINE_IDS, 'one description per id, in the same order');
  assert.deepEqual(ENGINES.claude, { id: 'claude', maker: 'claude', makerName: 'Claude', tool: 'Claude Code', agent: 'Claude', bin: 'claude', pathKey: 'claudePath', accounts: true });
  assert.deepEqual(ENGINES.codex, { id: 'codex', maker: 'openai', makerName: 'OpenAI', tool: 'Codex', agent: 'Codex', bin: 'codex', pathKey: 'codexPath', accounts: true });
  assert.deepEqual(ENGINES.antigravity, { id: 'antigravity', maker: 'google', makerName: 'Antigravity', tool: 'Antigravity', agent: 'Antigravity', bin: 'agy', pathKey: 'agyPath', accounts: true });
  for (const id of ENGINE_IDS) assert.equal(ENGINES[id].id, id);
  assert.equal(new Set(ENGINE_IDS.map((e) => ENGINES[e].maker)).size, ENGINE_IDS.length, 'one engine per maker');
  assert.equal(DEFAULT_ENGINE, 'claude');
});

test('the registry cannot be changed by whoever reads it', () => {
  for (const frozen of [ENGINE_IDS, ENGINES, ACCOUNT_ENGINES, ...Object.values(ENGINES)]) assert.ok(Object.isFrozen(frozen));
  assert.throws(() => ENGINE_IDS.push('gemini'));
  assert.throws(() => { ENGINES.codex.tool = 'Something else'; });
  assert.equal(ENGINES.codex.tool, 'Codex');
});

test('Canopy keeps accounts for all three: Claude Code, Codex and Antigravity', () => {
  assert.deepEqual(ACCOUNT_ENGINES, ['claude', 'codex', 'antigravity']);
});

test('isEngine: the three ids, and nothing else (gemini is not an engine)', () => {
  for (const id of ENGINE_IDS) assert.equal(isEngine(id), true, id);
  for (const v of NOT_ENGINES) assert.equal(isEngine(v), false, JSON.stringify(v) ?? String(v));
});

test('engineFrom: an engine id stays itself; anything else is a Claude chat, as a Claude session names no engine', () => {
  for (const id of ENGINE_IDS) assert.equal(engineFrom(id), id);
  for (const v of NOT_ENGINES) assert.equal(engineFrom(v), 'claude', JSON.stringify(v) ?? String(v));
});

test('makers: each engine has one, each maker one engine, and what is neither has none', () => {
  assert.deepEqual(ENGINE_IDS.map(makerOf), ['claude', 'openai', 'google']);
  assert.deepEqual(['claude', 'openai', 'google'].map(engineOfMaker), ['claude', 'codex', 'antigravity']);
  for (const id of ENGINE_IDS) assert.equal(engineOfMaker(makerOf(id)), id, 'there and back');
  for (const v of NOT_ENGINES) {
    assert.equal(makerOf(v), null, `makerOf ${String(v)}`);
    if (v !== 'openai' && v !== 'google') assert.equal(engineOfMaker(v), null, `engineOfMaker ${String(v)}`);
  }
  assert.equal(engineOfMaker('codex'), null, 'an engine id is not a maker id');
});

test('toolName: what a person reads, or null', () => {
  assert.deepEqual(ENGINE_IDS.map(toolName), ['Claude Code', 'Codex', 'Antigravity']);
  for (const v of NOT_ENGINES) assert.equal(toolName(v), null);
});

test('toolPath: where the environment check found the engine’s own tool, never another engine’s', () => {
  const env = { claudePath: CLAUDE, codexPath: CODEX };
  assert.equal(toolPath('claude', env), CLAUDE);
  assert.equal(toolPath('codex', env), CODEX);
  assert.equal(toolPath('antigravity', env), null, 'nothing finds agy yet');
  assert.equal(toolPath('antigravity', { ...env, agyPath: '/Users/someone/.local/bin/agy' }), '/Users/someone/.local/bin/agy', 'once the check reports it');
  assert.equal(toolPath('codex', { claudePath: CLAUDE }), null);
  assert.equal(toolPath('claude', { codexPath: CODEX }), null);
  for (const bad of [null, undefined, {}, { claudePath: '' }, { claudePath: null }, { claudePath: 5 }]) assert.equal(toolPath('claude', bad), null);
  assert.equal(toolPath('gemini', env), CLAUDE, 'what is not an engine is asked about as Claude’s');
});

// ---- the gate: session:open and pane:open ----

// What session:open and pane:open do first: the chat's engine (main's engineToOpen, for a chat that is not a fork
// draft), then whether that engine's tool is on this Mac.
const gate = (env, { resume = null, engine, has = () => false, signedIn = null } = {}) =>
  missingTool(engineFor({ resume, engine, has, codexPath: env?.codexPath, signedIn }), env);

test('a Mac with only Codex opens Codex chats, new and saved', () => {
  const onlyCodex = { claudePath: null, codexPath: CODEX };
  assert.equal(gate(onlyCodex, { engine: 'codex' }), null, 'a new chat on an OpenAI model');
  assert.equal(gate(onlyCodex, { engine: 'codex', signedIn: true }), null);
  assert.equal(gate(onlyCodex, { resume: 'codex-thread', has: (id) => id === 'codex-thread' }), null, 'a saved Codex chat');
  // What it cannot open says Claude Code is missing, in the words it always used.
  assert.equal(gate(onlyCodex, {}), 'Claude Code is not installed.', 'a new chat that asked for no engine is a Claude chat');
  assert.equal(gate(onlyCodex, { resume: 'claude-session' }), 'Claude Code is not installed.', 'a saved Claude chat');
  assert.equal(gate(onlyCodex, { engine: 'codex', signedIn: false }), 'Claude Code is not installed.', 'signed out of Codex: falls back to Claude, which is not there');
});

test('a Mac with only Claude Code opens what it always did, and a saved Codex chat now says Codex is missing', () => {
  const onlyClaude = { claudePath: CLAUDE, codexPath: null };
  assert.equal(gate(onlyClaude, {}), null);
  assert.equal(gate(onlyClaude, { resume: 'claude-session' }), null);
  assert.equal(gate(onlyClaude, { engine: 'codex' }), null, 'a new chat that asked for Codex becomes a Claude chat, as before');
  assert.equal(gate(onlyClaude, { resume: 'codex-thread', has: () => true }), 'Codex is not installed.', 'a saved Codex chat is never handed to Claude Code');
});

test('with both tools nothing is refused, and with neither every chat is', () => {
  const both = { claudePath: CLAUDE, codexPath: CODEX };
  for (const o of [{}, { engine: 'codex' }, { resume: 'x' }, { resume: 'x', has: () => true }]) assert.equal(gate(both, o), null, JSON.stringify(o));
  for (const env of [{ claudePath: null, codexPath: null }, null, undefined]) {
    assert.equal(gate(env, {}), 'Claude Code is not installed.', 'the environment check has not answered, or found nothing');
    assert.equal(gate(env, { resume: 'x', has: () => true }), 'Codex is not installed.');
  }
});

test('Antigravity is never present yet: asking for it opens a Claude chat, and its own chat would be refused', () => {
  const both = { claudePath: CLAUDE, codexPath: CODEX };
  assert.equal(engineFor({ engine: 'antigravity', codexPath: CODEX }), 'claude', 'nothing says agy can run');
  assert.equal(gate(both, { engine: 'antigravity' }), null, 'so it is a Claude chat, which can open');
  assert.equal(missingTool('antigravity', both), 'Antigravity is not installed.');
  assert.equal(missingTool('gemini', both), null, 'not an engine: checked as a Claude chat');
  assert.equal(missingTool('gemini', { codexPath: CODEX }), 'Claude Code is not installed.');
});

// ---- which engine a chat opens on, with a third engine ----

test('engineFor keeps Codex’s rule and no longer reads "not Codex" as Claude when another list knows the chat', () => {
  const has = (id) => id === 'codex-thread';
  const savedOn = (id) => (id === 'agy-session' ? 'antigravity' : id === 'odd' ? 'gemini' : null);
  assert.equal(engineFor({ resume: 'codex-thread', has, savedOn }), 'codex', 'Codex’s own list first');
  assert.equal(engineFor({ resume: 'agy-session', has, savedOn }), 'antigravity', 'another engine’s list names it');
  assert.equal(engineFor({ resume: 'claude-session', has, savedOn }), 'claude', 'on no list: a Claude chat');
  assert.equal(engineFor({ resume: 'odd', has, savedOn }), 'claude', 'a list naming what is not an engine is not believed');
  assert.equal(engineFor({ resume: 'agy-session', has, savedOn: () => { throw new Error('boom'); } }), 'claude', 'never throws');
  assert.equal(engineFor({ resume: 'agy-session', has }), 'claude', 'without the other list, as before');
});

test('engineFor: a new chat on another engine needs `ready` to say it can run; Codex and Claude ignore it', () => {
  const ready = (e) => e === 'antigravity';
  assert.equal(engineFor({ engine: 'antigravity', ready }), 'antigravity');
  assert.equal(engineFor({ engine: 'antigravity', ready: () => false }), 'claude');
  assert.equal(engineFor({ engine: 'antigravity', ready: () => 'yes' }), 'claude', 'only a plain yes counts');
  assert.equal(engineFor({ engine: 'antigravity', ready: () => { throw new Error('boom'); } }), 'claude');
  assert.equal(engineFor({ engine: 'gemini', ready: () => true }), 'claude', 'not an engine, whatever `ready` says');
  assert.equal(engineFor({ engine: 'codex', codexPath: null, ready: () => true }), 'claude', 'Codex goes by its own rule');
  assert.equal(engineFor({ engine: 'claude', ready: () => false }), 'claude');
  assert.equal(engineFor({ resume: 'x', engine: 'antigravity', ready }), 'claude', 'a saved chat ignores the hint');
});
