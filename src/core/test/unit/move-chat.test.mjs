// Moving a chat to another maker, window side (renderer/src/lib/move.ts): what you had typed goes with that one move,
// as it is when you pick the model, into the message box of the chat the move opened, and nowhere else. The window is
// stood in for with a plain EventTarget; App.tsx and multi-view.tsx answer a move with `moveDone`, as here.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HERE } from '../helpers.mjs';

const SRC = path.resolve(HERE, '../../../renderer/src');
// The renderer imports its own files without an extension, and by `@/` (the bundler's ways).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/renderer/src/') && (specifier.startsWith('.') || specifier.startsWith('@/')) && !path.extname(specifier)) {
      const base = specifier.startsWith('@/') ? path.join(SRC, specifier.slice(2)) : fileURLToPath(new URL(specifier, context.parentURL));
      for (const ext of ['.ts', '.tsx']) { try { return nextResolve(pathToFileURL(base + ext).href, context); } catch { /* the next one */ } }
    }
    return nextResolve(specifier, context);
  },
});

globalThis.window = new EventTarget();
const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
window.canopy = { models: async () => ({ openai: [{ value: 'gpt', displayName: 'GPT', engine: 'codex', maker: 'openai' }], google: [{ value: 'gemini', displayName: 'Gemini', engine: 'antigravity', maker: 'google' }] }) };

const lib = (file) => import(pathToFileURL(path.join(SRC, 'lib', file)).href);
const { moveChat, moveDone } = await lib('move.ts');
const { drafts } = await lib('composer-drafts.ts');
const { loadModels } = await lib('engines.ts');
loadModels();
await new Promise((r) => setTimeout(r, 10));

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const saved = (id, engine = 'claude') => ({ meta: { sessionId: id, engine, models: [], busy: false }, items: [], interrupt: async () => {} });

// What the window is asked for, and what reaches a message box.
const asked = [];
const prefills = [];
window.addEventListener('canopy:other-maker', (e) => asked.push(e.detail));
window.addEventListener('canopy:prefill', (e) => prefills.push(e.detail));
const reset = () => { asked.length = 0; prefills.length = 0; };
const ticketOf = (d) => (d.move ?? d.back).ticket;

test('what travels is what is in the box when the model is picked, not the copy saved a moment later', async () => {
  reset();
  drafts.set('s:source', 'first part');
  await tick(350); // the saved copy has this much
  drafts.set('s:source', 'first part and important final sentence'); // typed just before picking the model
  assert.equal(await moveChat(saved('source'), 'codex', 'GPT', 'Opus'), true);
  moveDone(ticketOf(asked[0]), true);
  await tick();
  assert.deepEqual(prefills, [{ text: 'first part and important final sentence', pane: null }]);
});

test('a refused move takes what you typed nowhere, not into the next move\'s chat', async () => {
  reset();
  drafts.set('s:A', 'unsent draft in project A');
  await moveChat(saved('A'), 'codex', 'GPT', 'Opus');
  moveDone(ticketOf(asked[0]), false); // refused: A stays on screen with its own text
  await moveChat(saved('B'), 'codex', 'GPT', 'Opus');
  moveDone(ticketOf(asked[1]), true);
  await tick();
  assert.deepEqual(prefills, [], 'B had nothing typed, and gets nothing of A');
  assert.equal(drafts.get('s:A'), 'unsent draft in project A', 'A keeps its own text');
});

test('a move that never answered is cancelled by the next one, and an answer for it is ignored', async () => {
  reset();
  drafts.set('s:A', 'text of A');
  await moveChat(saved('A'), 'codex', 'GPT', 'Opus'); // no answer: the window never opened it
  await moveChat(saved('B'), 'codex', 'GPT', 'Opus');
  window.dispatchEvent(new Event('canopy:moved')); // an answer that names no move is nobody's
  moveDone(ticketOf(asked[1]), true);
  moveDone(ticketOf(asked[0]), true); // late, for the move that was overtaken
  await tick();
  assert.deepEqual(prefills, []);
});

test('with two panes, the text goes to the pane the move opened in, said by name', async () => {
  reset();
  drafts.set('s:left', 'for the left pane');
  await moveChat(saved('left'), 'codex', 'GPT', 'Opus');
  moveDone(ticketOf(asked[0]), true, 'pane-left');
  moveDone(ticketOf(asked[0]), true, 'pane-right'); // said twice: the second is nobody's
  await tick();
  assert.deepEqual(prefills, [{ text: 'for the left pane', pane: 'pane-left' }]);
});

// A chat moved from Claude to OpenAI that has had no message yet (it is still the Claude chat underneath).
const pendingFromClaude = () => ({
  meta: { sessionId: null, engine: 'codex', models: [], busy: false }, interrupt: async () => {},
  items: [{ t: 'handoff', ev: { kind: 'handoff', dir: 'switch', pending: true, from: { engine: 'claude', id: 'old-claude', model: 'Opus' }, to: { engine: 'codex', id: null, model: 'GPT' } } }],
});

test('a pending move redone to a third maker moves on from the old chat; only its own maker goes back to it', async () => {
  for (const withHost of [false, true]) {
    reset();
    if (withHost) window.canopy.moveTarget = async (from, engine) => (from === 'old-claude' && engine === 'claude' ? 'old-claude' : null);
    else delete window.canopy.moveTarget;
    await moveChat(pendingFromClaude(), 'antigravity', 'Gemini', 'GPT');
    assert.equal(asked[0].back, undefined, 'never back to the Claude chat for Gemini');
    assert.equal(asked[0].move.from, 'old-claude');
    await moveChat(pendingFromClaude(), 'claude', 'Opus', 'GPT');
    assert.equal(asked[1].back.to, 'old-claude', 'back to Claude: that chat again');
    assert.equal(asked[1].back.from, 'old-claude');
    assert.equal(asked[1].back.engine, 'claude', 'main is told the maker, and opens nothing of another');
  }
  delete window.canopy.moveTarget;
});

test('where a move goes back to is main\'s word, from the saved links, even when the switch is off screen', async () => {
  reset();
  window.canopy.moveTarget = async (from, engine) => (from === 'codex-long' && engine === 'claude' ? 'claude-first' : null);
  await moveChat(saved('codex-long', 'codex'), 'claude', 'Opus', 'GPT'); // its switch line is in turns not shown yet
  assert.deepEqual({ to: asked[0].back.to, from: asked[0].back.from }, { to: 'claude-first', from: 'codex-long' });
  delete window.canopy.moveTarget;
});
