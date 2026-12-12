// A third engine id in the main process (src/core/engines.mjs): wherever a chat, a row or a record names one, it is
// kept as itself rather than read as Claude's or Codex's; its accounts sit beside the others in the one registry; and
// wherever Canopy has no code for it (usage without a source, reading its transcript, Claude's sign-in) it is skipped
// without a throw. Antigravity is the third engine; nothing here looks for or starts `agy`. Stand-ins only: no tool,
// no login, nothing installed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Accounts, ENGINES as ACCOUNT_ENGINES } from '../../accounts.mjs';
import { checkKey, keyShape } from '../../account-keys.mjs';
import { MemoryStore } from '../../memory-store.mjs';
import { chatSources } from '../../read-chat.mjs';
import { Usage } from '../../usage.mjs';
import { moveUnusedChats, restartChatsOn } from '../../../account-actions.mjs';
import { engineOf } from '../../../chats.mjs';
import { Handoffs } from '../../../handoffs.mjs';
import { install, installRoutes, toolRuns } from '../../../installers.mjs';
import { registerSignIn } from '../../../signin-ipc.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-engines-third-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const AGY = 'antigravity';

// A stand-in for what an engine knows about its accounts (see accounts.mjs): one login it finds, `own`.
function engine() {
  return {
    ids: ['own'], asked: 0, base: () => ({ PATH: '/usr/bin' }),
    async detect() { this.asked += 1; return { known: true, accounts: [{ id: 'own', state: 'ok', kind: 'plan', email: 'me@example.com' }] }; },
    launchEnv: (a, base) => ({ ...base }), asFound: (list) => list.find((a) => a.id === 'own')?.id ?? null,
    label: () => 'Plan', agrees: () => null,
  };
}

// ---- reading an engine id ----

test('a session of a third engine is that engine; one that names none, or names what is not an engine, is Claude’s', () => {
  assert.equal(engineOf({ engine: AGY }), AGY);
  assert.equal(engineOf({ engine: 'codex' }), 'codex');
  for (const s of [{}, null, undefined, { engine: 'gemini' }, { engine: 'claude' }]) assert.equal(engineOf(s), 'claude', JSON.stringify(s) ?? String(s));
});

test('a switch of account moves only the chats of the engine it was for, a third engine’s included', () => {
  const moved = [];
  const chat = (name, eng) => ({ ...(eng && { engine: eng }), moveAccount: () => { moved.push(name); return true; }, accountId: 'acct', recycle: async () => { moved.push(`${name}:recycled`); } });
  const all = [chat('claude-chat'), chat('codex-chat', 'codex'), chat('agy-chat', AGY)];
  assert.equal(moveUnusedChats(all, 'acct', 'claude'), 1);
  assert.deepEqual(moved.splice(0), ['claude-chat'], 'an Antigravity chat is not taken for a Claude one');
  assert.equal(moveUnusedChats(all, 'acct', AGY), 1);
  assert.deepEqual(moved.splice(0), ['agy-chat']);
  assert.equal(restartChatsOn(all, 'acct', 'claude'), 1);
  assert.equal(restartChatsOn(all, 'acct', AGY), 1);
});

test('a chat moved to a third engine keeps that engine in its thread', () => {
  const links = {
    'agy-1': { from: { id: 'claude-1', engine: 'claude' }, to: { engine: AGY, model: 'Gemini' }, cwd: '/work', at: 10 },
    'odd-1': { from: { id: 'claude-2', engine: 'claude' }, to: { engine: 'gemini' }, cwd: '/work', at: 20 },
  };
  const h = new Handoffs({ load: () => links, dir: path.join(root, 'handoffs') });
  assert.deepEqual(h.thread('claude-1').segs.map((s) => [s.id, s.engine]), [['claude-1', 'claude'], ['agy-1', AGY]]);
  assert.deepEqual(h.thread('claude-2').segs.map((s) => s.engine), ['claude', 'claude'], 'what is not an engine is read as Claude, as before');
});

test('a memory note keeps the engine of the chat that saved it, a third one included', () => {
  const s = new MemoryStore({ dir: path.join(root, 'memory') });
  const saved = (engine, text) => s.save({ text, scope: 'me', source: 'user-said', engine }).note.engine;
  assert.equal(saved(AGY, 'Prefers short answers in every chat.'), AGY);
  assert.equal(saved('codex', 'Uses pnpm for every project here.'), 'codex');
  assert.equal(saved('gemini', 'Signs emails with a first name only.'), null, 'not an engine: no engine');
});

// ---- skipped where there is no code for it yet ----

test('the accounts registry keeps Antigravity’s accounts beside the others, and asks only an engine it was handed', async () => {
  assert.deepEqual(ACCOUNT_ENGINES, ['claude', 'codex', 'antigravity']);
  const claude = engine(), agy = engine();
  const saves = [];
  const reg = new Accounts({
    engines: { claude, antigravity: agy },
    load: () => ({ active: { claude: null, antigravity: 'g1' }, list: [{ id: 'g1', engine: AGY, kind: 'key', keyHint: 'abcd' }] }),
    save: (s) => saves.push(s),
  });
  assert.deepEqual(Object.keys(reg.engines), ['claude', 'antigravity']);
  const view = await reg.refresh();
  assert.equal(agy.asked, 1);
  assert.deepEqual(view.list.map((a) => [a.engine, a.id]), [['antigravity', 'g1'], ['claude', 'own'], ['antigravity', 'own']]);
  assert.deepEqual([Object.keys(view.active), Object.keys(view.inUse), Object.keys(view.own)], [ACCOUNT_ENGINES, ACCOUNT_ENGINES, ACCOUNT_ENGINES]);
  assert.deepEqual([view.active.antigravity, view.inUse.antigravity, view.own.antigravity], ['g1', 'g1', 'own']);
  assert.deepEqual(saves.at(-1).active, { claude: null, codex: null, antigravity: 'g1' });
  // An engine with accounts that was handed no engine object (Codex here) is listed in the view, and refuses to launch.
  assert.equal(reg.setActive('codex', null).code, 'unknown-engine');
  assert.throws(() => reg.envFor('codex'), (err) => err.code === 'unknown-engine');
});

test('usage shows no section for an engine it has no source for, even with an account in use, and drops its limit updates', () => {
  const plan = { id: 'g1', engine: AGY, kind: 'plan', email: 'me@example.com', plan: 'pro', state: 'ok' };
  const usage = new Usage({
    accounts: () => ({ inUse: { antigravity: 'g1' }, list: [plan], checking: false }),
    sources: { claude: { live: () => false, limits: async () => ({ ok: false, code: 'failed' }) } },
    save: () => assert.fail('nothing to save'),
  });
  assert.deepEqual(usage.read({ open: true }), { sections: [], checking: false });
  assert.deepEqual(usage.view(), { sections: [], checking: false });
  usage.limit(AGY, 'g1', { five_hour: 0.5 });
  usage.turnEnded(AGY, 'g1');
  assert.deepEqual(usage.refresh(AGY), { sections: [], checking: false });
});

test('installing: Antigravity has Google’s route; what is not an engine gets "Couldn’t find a way to install it." and nothing is run', async () => {
  const ran = [];
  const run = async (cmd) => { ran.push(cmd); return { code: 0, tail: '' }; };
  assert.deepEqual((await installRoutes(AGY, {}, async () => true)).map((r) => r.via), ['Google’s installer']);
  assert.deepEqual(await install('gemini', { env: {}, exists: async () => true, runs: async () => true, run }), { error: 'Couldn’t find a way to install it.' });
  for (const odd of ['constructor', '__proto__', 'gemini']) assert.deepEqual(await installRoutes(odd, {}, async () => true), [], odd);
  assert.deepEqual(ran, []);
  assert.equal(await toolRuns('gemini', { PATH: '/usr/bin:/bin' }), false, 'not an engine: there is no command to try');
});

test('a Gemini API key is Antigravity’s; for what is not an engine, nothing is taken and nothing is asked', async () => {
  const key = 'AIzaSyNOT-A-REAL-KEY-0123456789abcdefg';
  assert.equal(keyShape(AGY, key).ok, true);
  assert.equal(keyShape('gemini', key).code, 'unsupported');
  let asked = 0;
  const r = await checkKey(key, { engine: 'gemini', fetch: async () => { asked += 1; return { status: 200 }; } });
  assert.deepEqual([r.code, asked], ['unreachable', 0]);
});

test('read_chat lists an open chat of a third engine as itself, and has no transcript of it to give', async () => {
  const cwd = '/work/site';
  const sources = chatSources({ live: () => [{ sessionId: 'agy-1', engine: AGY, cwd, title: 'Fix the header', state: 'idle' }], listClaude: async () => [] });
  const [row] = await sources.list(cwd);
  assert.deepEqual([row.id, row.engine], ['agy-1', AGY]);
  assert.equal(await sources.load(row), null);
});

test('Claude Code’s sign-in leaves a third engine’s chats alone', async () => {
  let refreshed = 0;
  const accounts = {
    get: () => ({ id: 'claude-default', state: 'signed-out' }),
    view: () => ({ list: [] }), refresh: async () => { refreshed += 1; return { list: [] }; },
  };
  const signIn = registerSignIn(() => {}, { accounts, sessions: () => ({ all: [], shown: [] }), auth: () => ({ loggedIn: false }) });
  assert.equal(signIn.canWarm({ engine: AGY, accountId: 'claude-default' }), true, 'not Claude’s login to judge');
  assert.equal(signIn.canWarm({ accountId: 'claude-default' }), false, 'a Claude chat on a signed-out login still waits');
  signIn.chatEvent({ kind: 'turn-end', errorCode: 'auth' }, { engine: AGY });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(refreshed, 0, 'a third engine’s failed sign-in does not make Canopy ask Claude Code');
});
