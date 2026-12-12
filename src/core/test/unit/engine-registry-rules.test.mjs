// The window's rules that used to know exactly two engines, now read off the registry (renderer/src/lib/
// engine-registry.ts): with Claude Code and Codex they answer as they always did, and with a third engine (Antigravity,
// Google's models) they take it in without a word changed for the first two. Plain TypeScript, run by node as it is.
//
// The Google rows are made up in the shape main is to hand the window (`models:list`):
// no main lists them yet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as A from '../../../../renderer/src/lib/account-rules.ts';
import * as E from '../../../../renderer/src/lib/engine-rules.ts';
import * as M from '../../../../renderer/src/lib/model-rules.ts';
import * as N from '../../../../renderer/src/lib/model-name.ts';
import * as V from '../../../../renderer/src/lib/move-rules.ts';
import * as U from '../../../../renderer/src/lib/usage-rules.ts';

const CLAUDE = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: 'Use the default model (currently Opus 5.5)' },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus', description: 'Opus 5.5 · Best for everyday, complex tasks' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet', description: 'Sonnet 5.5 · Efficient for routine tasks' },
];
const OPENAI = [
  { value: 'gpt-5.5', displayName: 'GPT-5.5', description: '', engine: 'codex', maker: 'openai', isDefault: true, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', supportsFastMode: true },
];
const googleRow = (id, over = {}) => ({
  key: M.modelKey('google', id), id, maker: 'google', engine: 'antigravity', label: id.replace(/^gemini-/, 'Gemini ').replace(/-pro$/, ' Pro'),
  description: '', isDefault: false, efforts: ['low', 'high'], defaultEffort: 'high', fast: false, family: id, version: null, resolved: null, ...over,
});
const GOOGLE = [googleRow('gemini-3-pro', { isDefault: true }), googleRow('gemini-3-flash', { label: 'Gemini 3 Flash' })];
const TWO = M.allModels(CLAUDE, OPENAI);
const THREE = [...TWO, ...GOOGLE];

// ---------- engine-rules ----------

test('the other maker: the one other with two engines, the first of both others with three', () => {
  assert.equal(E.otherMaker('claude', ['claude', 'codex']), 'codex');
  assert.equal(E.otherMaker('codex', ['claude', 'codex']), 'claude');
  assert.equal(E.otherMaker('antigravity'), 'claude');
  assert.equal(E.otherMaker('claude'), 'codex', 'Codex still comes first after Claude Code');
  assert.equal(E.otherMaker('claude', ['claude']), 'claude', 'nothing else here: Claude Code, as a chat that says nothing is');
});

test('when Claude Code cannot be used, new chats start on the first other engine with an account that works', () => {
  const list = (...rows) => ({ list: rows.map(([engine, state]) => ({ engine, state })) });
  assert.equal(E.readyInstead(list(['codex', 'ok'])), 'codex');
  assert.equal(E.readyInstead(list(['claude', 'ok'])), null, 'Claude Code is not "instead"');
  assert.equal(E.readyInstead(list(['codex', 'signed-out'])), null);
  assert.equal(E.readyInstead(null), null);
  assert.equal(E.readyInstead({}), null);
  // a third engine
  assert.equal(E.readyInstead(list(['antigravity', 'ok'])), 'antigravity');
  assert.equal(E.readyInstead(list(['antigravity', 'ok'], ['codex', 'ok'])), 'codex', 'the registry order, not the list order');
  assert.equal(E.readyInstead(list(['antigravity', 'ok'], ['codex', 'expired'])), 'antigravity');
  assert.equal(E.engineReady(list(['antigravity', 'ok']), 'antigravity'), true);
  assert.equal(E.engineReady(list(['antigravity', 'ok']), 'codex'), false);
  assert.equal(E.codexReady(list(['antigravity', 'ok'])), false);
});

test('a new chat opens on the engine picked last while the picker still offers it, any engine', () => {
  assert.equal(E.newChatEngine('antigravity', false, 0), 'antigravity', 'before the list is read, your pick stands');
  assert.equal(E.newChatEngine('antigravity', true, 2), 'antigravity');
  assert.equal(E.newChatEngine('antigravity', true, 0), 'claude', 'read, and nothing of it listed: Claude Code');
  assert.equal(E.newChatEngine('gemini', false, 3), 'claude', 'not an engine');
  assert.equal(E.newChatEngine('claude', true, 0), 'claude');
});

// ---------- model-rules ----------

test('the makers, their names, and the keys of their models', () => {
  assert.deepEqual(M.MAKERS, ['claude', 'openai', 'google']);
  assert.deepEqual(M.MAKER_NAME, { claude: 'Claude', openai: 'OpenAI', google: 'Antigravity' });
  assert.deepEqual(M.parseKey('google:gemini-3-pro'), { maker: 'google', id: 'gemini-3-pro' });
  assert.equal(M.parseKey('gemini:gemini-3-pro'), null);
  assert.deepEqual(['claude', 'openai', 'google'].map(M.makerEngine), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(['claude', 'codex', 'antigravity', undefined].map(M.engineMaker), ['claude', 'openai', 'google', 'claude']);
});

test('each engine but Claude Code keeps its picks in its own place', () => {
  const picks = { model: 'opus', effort: 'high', codex: { model: 'gpt-5.5', effort: 'low' }, antigravity: { model: 'gemini-3-flash', effort: 'high' } };
  assert.equal(M.ownPicks(picks, 'claude'), null, 'Claude’s are the top level');
  assert.deepEqual(M.ownPicks(picks, 'openai'), { model: 'gpt-5.5', effort: 'low' });
  assert.deepEqual(M.ownPicks(picks, 'google'), { model: 'gemini-3-flash', effort: 'high' });
  assert.deepEqual(M.ownPicks({}, 'google'), {}, 'nothing chosen yet');
  assert.deepEqual(['claude', 'openai', 'google'].map((m) => M.pickedModel(picks, m)), ['opus', 'gpt-5.5', 'gemini-3-flash']);
  assert.equal(M.pickedModel({ model: 'opus' }, 'google'), undefined, 'Claude’s pick is not Google’s');
  assert.equal(M.pickedEffort(GOOGLE[1], picks), 'high');
  assert.equal(M.pickedEffort(GOOGLE[1], { antigravity: { effort: 'medium' } }), null, 'a stop the model does not offer');
});

test('new chats start on the maker picked last, as long as it has models; else on Claude', () => {
  assert.equal(M.startsWith(THREE, { engine: 'antigravity' }).maker, 'google');
  assert.equal(M.startsWith(THREE, { engine: 'antigravity' }).model.id, 'gemini-3-pro', 'its default when nothing is picked');
  assert.equal(M.startsWith(THREE, { engine: 'antigravity', antigravity: { model: 'gemini-3-flash' } }).model.id, 'gemini-3-flash');
  assert.equal(M.startsWith(TWO, { engine: 'antigravity' }).maker, 'claude', 'no Google models: Claude');
  assert.equal(M.startsWith(THREE, { engine: 'codex' }).maker, 'openai');
  assert.equal(M.startsWith(THREE, {}).maker, 'claude');
});

test('a chat on Antigravity runs on a Google row', () => {
  assert.equal(M.chatModel(THREE, { engine: 'antigravity', model: 'gemini-3-flash' }, {}).id, 'gemini-3-flash');
  assert.equal(M.chatModel(THREE, { engine: 'antigravity', model: null }, {}).id, 'gemini-3-pro');
  assert.equal(M.chatModel(THREE, { engine: 'antigravity', model: 'gemini-9' }, {}), null, 'a model not in the lists');
  assert.equal(M.chatModel(TWO, { engine: 'antigravity', model: null }, {}), null);
});

test('Settings > Models: two status lines as before, a third only when there is word of Google', () => {
  const two = M.makerStatus({ loggedIn: true }, { installed: true, signedIn: true }, 1);
  assert.deepEqual(two.map((s) => s.maker), ['claude', 'openai']);
  const three = M.makerStatus({ loggedIn: true }, { installed: true, signedIn: true }, 1, { signedIn: true });
  assert.deepEqual(three.map((s) => [s.maker, s.name, s.line, s.ready]), [['claude', 'Claude', 'Signed in', true], ['openai', 'OpenAI', 'Signed in', true], ['google', 'Antigravity', 'Signed in', true]]);
  assert.deepEqual(three.slice(0, 2), two, 'the first two are untouched');
  assert.equal(M.makerStatus(null, null, 0, { signedIn: false })[2].line, 'Not signed in');
  assert.equal(M.makerStatus(null, null, 0, {})[2].line, '', 'nothing known: nothing said');
});

test('the model search knows Google’s words', () => {
  assert.deepEqual(M.searchModels(THREE, 'gemini').map((m) => m.id), ['gemini-3-pro', 'gemini-3-flash']);
  assert.ok(M.searchModels(THREE, 'google').every((m) => m.maker === 'google'));
});

// ---------- move-rules ----------

test('a chat can move to every other maker that has models; with two, the one other', () => {
  assert.deepEqual(V.movesTo('claude', TWO), ['codex']);
  assert.deepEqual(V.movesTo('codex', TWO), ['claude']);
  assert.deepEqual(V.movesTo('claude', THREE), ['codex', 'antigravity']);
  assert.deepEqual(V.movesTo('codex', THREE), ['claude', 'antigravity']);
  assert.deepEqual(V.movesTo('antigravity', THREE), ['claude', 'codex']);
  assert.deepEqual(V.movesTo('claude', M.allModels(CLAUDE, [])), [], 'Claude only: nowhere to move');
  assert.equal(V.otherEngine('claude', ['claude', 'codex']), 'codex');
});

test('moving to Antigravity lands on the Google model you picked, else the first in the menu, else its first', () => {
  assert.deepEqual(V.targetFor(THREE, 'antigravity', { antigravity: { model: 'gemini-3-flash' } }), { engine: 'antigravity', value: 'gemini-3-flash', label: 'Gemini 3 Flash' });
  assert.equal(V.targetFor(THREE, 'antigravity', {}).engine, 'antigravity');
  assert.equal(V.targetFor(TWO, 'antigravity', {}), null, 'no Google models: no row');
  assert.equal(V.moveItem('antigravity'), 'Move to Antigravity');
  assert.equal(V.moveItem('codex'), 'Move to OpenAI');
  assert.equal(V.moveItem('claude'), 'Move to Claude');
});

// ---------- model-name ----------

test('a Google model is named by its row, like an OpenAI one', () => {
  const lists = { claude: CLAUDE, openai: OPENAI, google: [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro' }] };
  assert.equal(N.modelName('antigravity', 'gemini-3-pro', lists), 'Gemini 3 Pro');
  assert.equal(N.modelName('antigravity', 'gemini-9', lists), 'gemini-9', 'not listed: its id');
  assert.equal(N.modelName('antigravity', 'gemini-3-pro', { claude: CLAUDE }), 'gemini-3-pro', 'no Google list yet');
  assert.equal(N.modelName('codex', 'gpt-5.5', lists), 'GPT-5.5');
});

// ---------- account-rules and usage-rules ----------

test('accounts: Antigravity’s key sheet, its name, and a launch check that reads every engine', () => {
  const words = A.keySheetWords('antigravity');
  assert.equal(words.placeholder, 'AIza…');
  assert.equal(words.note, 'Canopy checks it with Google, then keeps it in your Keychain. Only its last four characters are shown.');
  assert.equal(A.MAKER.antigravity, 'Antigravity');
  assert.equal(A.removeKeyQuestion({ engine: 'antigravity', label: 'Key' }, true).body.includes('New chats go back to the login Antigravity has.'), true);
  assert.deepEqual(A.troubles({ list: [], active: { claude: null, codex: null }, inUse: { claude: null, codex: null } }), [], 'a main that knows two engines');
});

test('usage: Antigravity is named from the registry, and a key account gets no Cloud line', () => {
  const acct = { id: 'antigravity-key', engine: 'antigravity', kind: 'key', label: 'API key', email: null, org: null, plan: null, via: null, keyHint: null, state: 'ok', why: null, found: true };
  const section = (engine) => ({ engine, account: { ...acct, engine }, shape: 'spend', at: null, loading: false, error: null, plan: null, windows: [], extra: null, credits: null, near: null, offer: null });
  assert.equal(U.spendNote([section('antigravity'), section('codex')]), null);
  assert.equal(U.MAKER.antigravity, 'Antigravity');
});
