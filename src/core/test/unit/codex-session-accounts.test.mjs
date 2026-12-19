// A Codex chat and the account it runs on: what its process is started with, for Codex's own login and for an
// OpenAI API key pasted into Canopy, and what keeps a chat off any login but its own.
//
// The session is the real one, and so are the registry and the Codex half of it (accounts.mjs, accounts-codex.mjs):
// the launch each chat gets is the one the app would build. Codex is fake-codex.mjs, which treats model providers
// the way a real app-server was seen to (see the top of that file). No Codex is started, every key is made up, and
// nothing under any Codex folder is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFakeCodex } from '../fake-codex.mjs';
import { sleep, watch, within } from '../helpers.mjs';
import { Accounts } from '../../accounts.mjs';
import { KEY_PROVIDER, KEY_VAR, chatAccount, codexAccounts, isPastedKey } from '../../accounts-codex.mjs';
import { CodexSession } from '../../codex-session.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-codex-session-accounts-')));
const home = path.join(root, 'home');
const codexHome = path.join(root, 'codex-home');   // stands for the user's own Codex folder: nothing may appear in it
const work = path.join(root, 'work');
for (const dir of [home, codexHome, work]) fs.mkdirSync(dir, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const KEY = 'sk-proj-NOT-A-REAL-KEY-0123456789abcdefghijklmnopqrstuvwxyz-9zQx';
const KEY2 = 'sk-proj-NOT-A-REAL-KEY-zyxwvutsrqponmlkjihgfedcba9876543210-m3Xw';
// What the user's shell hands the app: their own variables, their Codex folder, and one that only looks like Canopy's.
const SHELL = Object.freeze({ PATH: '/usr/bin:/bin', HOME: home, CODEX_HOME: codexHome, OPENAI_API_KEY: 'sk-shell-own', MY_VAR: 'kept', CANOPY_OPENAI_API_KEY: 'from-the-shell' });
const AS_CODEX_GETS_IT = Object.freeze({ PATH: '/usr/bin:/bin', HOME: home, CODEX_HOME: codexHome, OPENAI_API_KEY: 'sk-shell-own', MY_VAR: 'kept' });
const PLAIN_ARGS = ['app-server', '--listen', 'stdio://'];
// A key's process: logins kept in files, and the provider chats begun on a key used to run on, named but not chosen.
const KEY_ARGS = [...PLAIN_ARGS,
  '-c', 'cli_auth_credentials_store="file"',
  '-c', 'model_providers.canopy-openai={ name = "OpenAI", base_url = "https://api.openai.com/v1", env_key = "CANOPY_OPENAI_API_KEY", wire_api = "responses", requires_openai_auth = false }'];
// Where a key's folder is (the host's part: src/codex-account-folders.mjs makes it and writes the key in it).
const keyDir = (id) => path.join(root, 'accounts', id);
const KEY_ENV = (id, key) => ({ ...AS_CODEX_GETS_IT, CODEX_HOME: keyDir(id), CODEX_SQLITE_HOME: codexHome, [KEY_VAR]: key });
const PLAN = { ok: true, signedIn: true, requiresAuth: true, account: { type: 'chatgpt', email: 'me@example.com', plan: 'plus' } };

const open = [];
const fakes = [];
afterEach(async () => {
  for (const s of open.splice(0)) { try { await within(s.dispose({ graceMs: 50 }), 4000, 'dispose'); } catch { /* reported by the test itself */ } }
  assert.equal(fakes.splice(0).flatMap((f) => f.alive()).length, 0, 'every process a session started is gone once it is disposed');
  assert.deepEqual(fs.readdirSync(codexHome), [], 'nothing was written into the Codex folder');
});

// A registry the way main builds one, with the keys held beside it (the vault's part), and Codex's login found.
async function world({ keys = { 'codex-key-1': KEY } } = {}) {
  const held = new Map(Object.entries(keys));
  const saved = [];
  const reg = new Accounts({
    engines: { codex: codexAccounts({
      account: async () => PLAN, installed: () => true, env: () => SHELL, checkKey: async () => ({ state: 'unknown' }),
      keyHome: (a) => { fs.mkdirSync(keyDir(a.id), { recursive: true }); return { codexHome, dir: keyDir(a.id) }; },
      keyDir: (a) => keyDir(a.id),
    }) },
    keyFor: (a) => held.get(a.id) ?? null, save: (state) => { saved.push(JSON.stringify(state)); },
  });
  await reg.refresh();
  for (const id of held.keys()) assert.equal(reg.add({ id, engine: 'codex', kind: 'key', keyHint: held.get(id).slice(-4), state: 'ok' }).ok, true);
  return { reg, held, saved };
}

// A chat as main makes one: on the account in use (or the one a saved chat began on), launched as the registry says.
function chat(W, { resume = null, began = null, script = {}, fake = null, ...opts } = {}) {
  // A key's folder holds an API-key login: that is what Codex says is signed in there.
  const byHome = Object.fromEntries(['codex-key-1', 'codex-key-2'].map((id) => [keyDir(id), { type: 'apiKey' }]));
  fake ??= createFakeCodex({ accountByHome: byHome, ...script });
  if (!fakes.includes(fake)) fakes.push(fake);
  const logs = [];
  const s = new CodexSession({
    cwd: work, codexPath: '/fake/codex', env: () => SHELL, spawnFn: fake.spawnFn, resume,
    account: chatAccount({ saved: !!resume, began, inUse: W.reg.pin('codex'), isKey: (id) => isPastedKey(W.reg.get('codex', id)) }),
    launch: (base) => W.reg.launchFor('codex', { account: s.accountId, base }),
    log: (level, msg, data) => logs.push(JSON.stringify([level, msg, data])),
    ...opts, timeouts: { restart: 15, secondPress: 0, ...opts.timeouts },
  });
  open.push(s);
  return { s, fake, w: watch(s), logs };
}
const idle = (w, from = 0) => w.waitFor((e) => e.kind === 'busy' && e.busy === false, { ms: 4000, from, label: 'busy:false' });
const until = async (cond, ms = 3000, label = 'condition') => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) assert.fail(`timed out waiting for ${label}`); await sleep(5); }
};
// Everything a chat said, shows or logged, and everything that was written to its Codex process.
const everything = ({ s, fake, w, logs }) => JSON.stringify([w.events, s.snapshot(), fake.received, fake.spawns.map((x) => x.args)]) + logs.join('\n');

// ---- nothing chosen ----

test('nothing chosen: a chat’s Codex is started exactly as before there were accounts, argument for argument and variable for variable', async () => {
  // As it was: a session nobody gave an account or a launch.
  const before = createFakeCodex();
  fakes.push(before);
  const old = new CodexSession({ cwd: work, codexPath: '/fake/codex', env: () => SHELL, spawnFn: before.spawnFn });
  open.push(old);
  await old.warm();

  // As it is: through the registry, with nothing chosen. And again with a key added but not chosen.
  const W = await world({ keys: {} });
  const now = chat(W);
  await now.s.warm();
  const K = await world();
  const beside = chat(K);
  await beside.s.warm();

  for (const { fake, s } of [now, beside]) {
    assert.deepEqual(fake.spawns[0], before.spawns[0], 'the whole launch is the same: command, arguments, environment, folder');
    assert.deepEqual([s.accountId, s.provider], [null, null]);
  }
  assert.deepEqual(before.spawns[0].args, PLAIN_ARGS, 'no -c flag at all');
  assert.deepEqual(before.spawns[0].options.env, AS_CODEX_GETS_IT, 'the user’s own environment, without what is the host’s');
  assert.ok(!(KEY_VAR in now.fake.spawns[0].options.env), 'a variable of Canopy’s own name in the shell never reaches Codex');
  // And what is asked of it is the same too.
  assert.deepEqual(now.fake.received, before.received);
  now.s.send('hello');
  await idle(now.w);
  assert.equal(now.w.find('turn-end').text, 'OK');
  assert.equal(now.fake.spawns.length, 1);
});

// ---- on a pasted key ----

test('a chat on a pasted key: its process runs in the key’s folder on Codex’s own provider, and the key is nowhere else', async () => {
  const W = await world();
  W.reg.setActive('codex', 'codex-key-1');
  const c = chat(W, { extended: ['send-state'] });
  assert.equal(c.s.accountId, 'codex-key-1');
  c.s.send('hello');
  await idle(c.w);

  const { command, args, options } = c.fake.spawns[0];
  assert.equal(command, '/fake/codex');
  assert.deepEqual(args, KEY_ARGS);
  assert.deepEqual(options.env, KEY_ENV('codex-key-1', KEY), 'its folder for the login, the user’s for the chat index, and the one variable');
  assert.ok(!args.join(' ').includes(KEY), 'never on the command line');
  // The chat came up on Codex's own provider (as every login's chats do), and ran.
  assert.deepEqual([c.s.provider, c.s.home, c.fake.providerOf[c.s.sessionId]], [null, keyDir('codex-key-1'), 'openai']);
  assert.equal(c.w.find('turn-end').text, 'OK');
  assert.deepEqual(c.fake.received.map((m) => m.method), ['initialize', 'initialized', 'model/list', 'account/read', 'config/read', 'skills/extraRoots/set', 'thread/start', 'turn/start']);
  assert.equal(c.s.account?.type, 'apiKey', 'Codex says the key’s folder is on an API key');
  assert.equal(c.s.snapshot().accountId, 'codex-key-1');
  // No event, snapshot, log line, or line written to Codex holds the key. Nor does what the registry saved.
  assert.ok(c.w.events.length > 8 && c.fake.received.length === 8);
  for (const secret of [KEY, 'sk-proj', 'NOT-A-REAL-KEY']) assert.ok(!everything(c).includes(secret) && !W.saved.join('').includes(secret), secret);
  // No call about the account was made that Canopy does not make, and none that hands Codex a key.
  assert.deepEqual(c.fake.received.map((m) => m.method).filter((m) => m.startsWith('account/')), ['account/read']);
});

test('what Codex prints about a key is cut out before a chat shows or logs it', async () => {
  const W = await world();
  W.reg.setActive('codex', 'codex-key-1');
  const c = chat(W, { script: { holdTurns: true }, autoRestart: false, timeouts: { restart: 15 } });
  c.s.send('hello');
  await c.w.waitFor('message-start', { ms: 3000 });
  c.fake.last.stderr.write(`fatal: request failed with Authorization: Bearer ${KEY} (key ${KEY})\n`);
  await sleep(20);
  c.fake.last.die(1);
  await c.w.waitFor((e) => e.kind === 'stopped', { ms: 3000 });
  await sleep(30);
  const all = everything(c);
  assert.ok(all.includes('[redacted]'), 'what Codex printed is passed on');
  assert.ok(!all.includes(KEY) && !all.includes('NOT-A-REAL-KEY'), 'without the key in it');
});

test('a replaced key reaches the chats on its account: at once when idle, after the turn when working, and never mid-turn', async () => {
  const W = await world();
  W.reg.setActive('codex', 'codex-key-1');
  const idleChat = chat(W);
  idleChat.s.send('one');
  await idle(idleChat.w);
  const busyChat = chat(W, { script: { holdTurns: true } });
  busyChat.s.send('two');
  await busyChat.w.waitFor('message-start', { ms: 3000 });

  W.held.set('codex-key-1', KEY2);
  assert.equal(await idleChat.s.recycle('account'), true);
  await until(() => idleChat.fake.spawns.length === 2 && idleChat.s.lifecycle === 'ready', 3000, 'the idle chat on its new process');
  assert.equal(idleChat.fake.spawns[1].options.env[KEY_VAR], KEY2);
  assert.deepEqual(idleChat.fake.spawns[1].args, KEY_ARGS);
  assert.equal(idleChat.fake.alive().length, 1, 'the process that held the old key is gone');
  assert.deepEqual(idleChat.w.of('stopped').map((e) => [e.reason, e.willRestart, e.why]), [['restart', true, 'account']]);
  assert.equal(idleChat.fake.sent('thread/resume').length, 1, 'the same conversation, opened again');
  idleChat.s.send('again');
  await idle(idleChat.w, idleChat.w.events.length);
  assert.equal(idleChat.fake.spawns.length, 2);

  // The one at work is left alone until its turn is over.
  assert.equal(await busyChat.s.recycle('account'), false);
  assert.deepEqual([busyChat.fake.spawns.length, busyChat.s.busy], [1, true]);
  busyChat.fake.last.playText('done');
  await until(() => busyChat.fake.spawns.length === 2 && busyChat.s.lifecycle === 'ready', 3000, 'the busy chat restarted once free');
  assert.equal(busyChat.w.find('turn-end').text, 'done', 'its turn ended as it would have');
  assert.equal(busyChat.fake.spawns[1].options.env[KEY_VAR], KEY2);
  // A chat with no process has nothing to restart: its next start is a new launch anyway.
  const cold = chat(W);
  assert.equal(await cold.s.recycle('account'), false);
  assert.equal(cold.fake.spawns.length, 0);
  for (const c of [idleChat, busyChat]) assert.ok(!everything(c).includes('NOT-A-REAL-KEY'));
});

test('a message sent while a chat’s process is being started again goes to the new one, once', async () => {
  const W = await world();
  W.reg.setActive('codex', 'codex-key-1');
  // The chat is still starting (its first process has not opened the conversation yet) when its key is replaced.
  const c = chat(W, { script: { hang: ['thread/start'] } });
  const warming = c.s.warm();
  await until(() => c.fake.sent('thread/start').length === 1, 3000, 'the first start to be under way');
  W.held.set('codex-key-1', KEY2);
  c.fake.hang.delete('thread/start');
  const restarting = c.s.recycle('account');
  const sent = c.s.send('while it restarts');
  assert.equal(sent.ok, true);
  assert.equal(await restarting, true);
  await idle(c.w);
  assert.deepEqual(c.fake.sent('turn/start').map((m) => m.params.input[0].text), ['while it restarts'], 'sent once, not lost with the start that was called off');
  assert.deepEqual(c.fake.spawns.map((x) => x.options.env[KEY_VAR]), [KEY, KEY2]);
  assert.equal(c.w.find('turn-end').text, 'OK');
  assert.equal((await warming).ok, false, 'the start that was under way on the old key was called off, quietly');
  assert.deepEqual(c.w.of('error'), []);
  assert.equal(c.fake.alive().length, 1);
});

// ---- choosing another account ----

test('choosing another account moves every open chat: an idle one at once, one at work once its turn ends', async () => {
  const W = await world();
  const fake = createFakeCodex({ accountByHome: { [keyDir('codex-key-1')]: { type: 'apiKey' } } });
  const fresh = chat(W, { fake });
  await fresh.s.warm();
  assert.deepEqual([fresh.s.accountId, fake.spawns[0].args], [null, PLAIN_ARGS]);
  const used = chat(W, { fake });
  used.s.send('hello');
  await idle(used.w);
  const busy = chat(W, { fake, script: {} });
  fake.holdTurns = true;
  busy.s.send('working');
  await busy.w.waitFor('message-start', { ms: 3000 });
  const busyChild = fake.last;
  fake.holdTurns = false; // only that turn waits
  const spawned = fake.spawns.length;

  W.reg.setActive('codex', 'codex-key-1');
  for (const c of [fresh, used, busy]) assert.equal(c.s.moveAccount(W.reg.pin('codex')), true);
  assert.deepEqual([fresh.s.accountId, used.s.accountId, busy.s.accountId], ['codex-key-1', 'codex-key-1', 'codex-key-1']);
  assert.deepEqual(used.w.of('meta').at(-1).accountId, 'codex-key-1', 'whoever shows the chat is told');
  await until(() => fresh.s.lifecycle === 'ready' && used.s.lifecycle === 'ready' && fake.spawns.length === spawned + 2, 3000, 'the idle chats started again on the key');
  for (const x of fake.spawns.slice(spawned)) assert.deepEqual([x.args, x.options.env], [KEY_ARGS, KEY_ENV('codex-key-1', KEY)]);
  // The chat with a conversation carries it on there: the same chat, opened again on the key.
  used.s.send('on the key now');
  await idle(used.w, used.w.events.length);
  assert.equal(fake.sent('thread/resume').filter((m) => m.params.threadId === used.s.sessionId).length, 1);
  assert.equal(used.w.of('turn-end').at(-1).text, 'OK');
  // The one at work finishes its turn where it began it, then moves.
  assert.equal(fake.spawns.length, spawned + 2, 'never mid-turn');
  busyChild.playText('done');
  await until(() => fake.spawns.length === spawned + 3 && busy.s.lifecycle === 'ready', 3000, 'the busy chat restarted once free');
  assert.equal(busy.w.find('turn-end').text, 'done');
  assert.deepEqual(fake.spawns.at(-1).options.env, KEY_ENV('codex-key-1', KEY));
  assert.equal(fresh.s.moveAccount('codex-key-1'), false, 'already there');

  // And back: as Codex finds itself again, with nothing of the key left on its process.
  W.reg.setActive('codex', 'codex-default');
  assert.equal(used.s.moveAccount(W.reg.pin('codex')), true);
  await until(() => fake.spawns.length === spawned + 4 && used.s.lifecycle === 'ready', 3000, 'back on Codex’s own login');
  assert.deepEqual([fake.spawns.at(-1).args, fake.spawns.at(-1).options.env, used.s.home], [PLAIN_ARGS, AS_CODEX_GETS_IT, null]);
  // A chat that was never started moves without starting anything.
  const cold = chat(W);
  assert.equal(cold.s.moveAccount('codex-key-1'), true);
  assert.equal(cold.fake.spawns.length, 0);
});

test('a chat that moves to another account leaves the plan’s limits behind, and reads them again when it moves back', async () => {
  const W = await world();
  // Codex's own login is a ChatGPT plan, whose limits a chat reads for its context ring.
  const { s, fake } = chat(W, { script: { account: { type: 'chatgpt', email: 'me@example.com', planType: 'plus' } } });
  await s.warm();
  await until(() => s.limits().length === 2, 3000, 'the plan’s limits to be read');

  // On the key, Codex's own login is not in play: its plan's limits are not this chat's, and nothing is asked about a plan.
  W.reg.setActive('codex', 'codex-key-1');
  assert.equal(s.moveAccount(W.reg.pin('codex')), true);
  assert.deepEqual(s.limits(), [], 'gone with the move, not once the new process is up');
  await until(() => fake.spawns.length === 2 && s.lifecycle === 'ready', 3000, 'warmed up again on the key');
  await sleep(30);
  assert.deepEqual(fake.children[1].received.map((m) => m.method).filter((m) => m?.startsWith('account/')), ['account/read']);
  assert.deepEqual(s.limits(), [], 'and still none once the key’s process is up');

  // Back on Codex's own login: whether it has limits is found out again.
  W.reg.setActive('codex', 'codex-default');
  assert.equal(s.moveAccount(W.reg.pin('codex')), true);
  await until(() => s.limits().length === 2, 3000, 'the limits to be read again');
});

// ---- an account that cannot be launched ----

test('a chat whose account cannot be launched does not start: it says why, hands the message back, and never runs on another login', async () => {
  const W = await world();
  W.reg.setActive('codex', 'codex-key-1');
  const cases = [
    ['account-locked', /could not be (read from the Keychain|unlocked on this computer)/, () => W.held.delete('codex-key-1'), () => W.held.set('codex-key-1', KEY)],
    ['account-invalid-key', /no longer works/, () => W.reg.note('codex-key-1', { state: 'invalid-key' }), () => W.reg.note('codex-key-1', { state: 'ok' })],
  ];
  for (const [code, words, breakIt, mendIt] of cases) {
    const c = chat(W);
    breakIt();
    const sent = c.s.send('hello');
    const err = await c.w.waitFor('error', { ms: 3000 });
    assert.deepEqual([err.code, err.recoverable, err.prompts], [code, false, [{ id: sent.id, text: 'hello' }]], code);
    assert.match(err.message, words);
    assert.deepEqual([c.fake.spawns.length, c.s.busy, c.s.outbox.size], [0, false, 0], 'no process at all: not on the key, and not on Codex’s login');
    // Mended: the same chat starts on its account.
    mendIt();
    c.s.send('hello again');
    await idle(c.w, c.w.events.length);
    assert.deepEqual([c.fake.spawns.length, c.fake.spawns[0].options.env[KEY_VAR]], [1, KEY]);
  }
  // Removed from Canopy while a chat was on it: its next start refuses the same way.
  const c = chat(W);
  c.s.send('one');
  await idle(c.w);
  await c.s.stop();
  W.reg.remove('codex', 'codex-key-1');
  c.s.send('two');
  const gone = await c.w.waitFor('error', { ms: 3000, from: c.w.events.length - 1 });
  assert.deepEqual([gone.code, gone.message], ['account-missing', 'The account this chat uses is no longer in Canopy.']);
  assert.equal(c.fake.spawns.length, 1, 'nothing was started for it');
  // Warming up such a chat is only a notice: there is no message to hand back.
  const warm = chat(W, { account: 'codex-key-1' });
  const r = await warm.s.warm();
  assert.deepEqual([r.ok, r.code, warm.fake.spawns.length], [false, 'account-missing', 0]);
  assert.deepEqual(warm.w.of('notice').map((e) => [e.code, e.text]), [['account-missing', 'The account this chat uses is no longer in Canopy.']]);
});

// ---- a saved chat carries on with the account in use ----

test('a saved chat opens on the account in use, whatever it began on', async () => {
  const W = await world({ keys: { 'codex-key-1': KEY, 'codex-key-2': KEY2 } });
  const fake = createFakeCodex({ accountByHome: { [keyDir('codex-key-1')]: { type: 'apiKey' }, [keyDir('codex-key-2')]: { type: 'apiKey' } } });
  // One chat begun on Codex's own login, one on a pasted key: both on Codex's own provider.
  const own = chat(W, { fake });
  own.s.send('on the login');
  await idle(own.w);
  W.reg.setActive('codex', 'codex-key-1');
  const keyed = chat(W, { fake });
  keyed.s.send('on the key');
  await idle(keyed.w);
  const [ownId, keyedId] = [own.s.sessionId, keyed.s.sessionId];
  assert.deepEqual([fake.providerOf[ownId], fake.providerOf[keyedId]], ['openai', 'openai']);
  await own.s.dispose();
  await keyed.s.dispose();

  // Reopened with the key in use: the login's chat carries on with the key.
  const ownAgain = chat(W, { fake, resume: ownId, began: null });
  ownAgain.s.send('more');
  await idle(ownAgain.w);
  assert.deepEqual([ownAgain.s.accountId, fake.spawns.at(-1).args, fake.spawns.at(-1).options.env], ['codex-key-1', KEY_ARGS, KEY_ENV('codex-key-1', KEY)]);
  assert.equal(ownAgain.w.find('turn-end').text, 'OK');
  await ownAgain.s.dispose();
  // Reopened with Codex's login in use: the key's chat carries on with the login.
  W.reg.setActive('codex', 'codex-default');
  const keyedAgain = chat(W, { fake, resume: keyedId, began: 'codex-key-1' });
  keyedAgain.s.send('more');
  await idle(keyedAgain.w);
  assert.deepEqual([keyedAgain.s.accountId, fake.spawns.at(-1).args, fake.spawns.at(-1).options.env], [null, PLAIN_ARGS, AS_CODEX_GETS_IT]);
  assert.equal(keyedAgain.w.find('turn-end').text, 'OK');
  await keyedAgain.s.dispose();
  // Its key gone, another in use: that one.
  W.reg.remove('codex', 'codex-key-1');
  W.reg.setActive('codex', 'codex-key-2');
  const onOther = chat(W, { fake, resume: keyedId, began: 'codex-key-1' });
  onOther.s.send('more');
  await idle(onOther.w);
  assert.deepEqual([onOther.s.accountId, fake.spawns.at(-1).options.env], ['codex-key-2', KEY_ENV('codex-key-2', KEY2)]);
});

test('a chat begun on a key before keys had folders carries on with any key in use, and says so on a plan', async () => {
  const W = await world();
  const fake = createFakeCodex({ known: ['old-key-chat'], providerOf: { 'old-key-chat': KEY_PROVIDER }, accountByHome: { [keyDir('codex-key-1')]: { type: 'apiKey' } } });
  // A plan in use: Codex refuses it (its provider is not set up there), and the chat says what would open it.
  const onPlan = chat(W, { fake, resume: 'old-key-chat' });
  const sent = onPlan.s.send('hello');
  const refused = await onPlan.w.waitFor('error', { ms: 3000 });
  assert.deepEqual([refused.code, refused.prompts], ['account-kept', [{ id: sent.id, text: 'hello' }]]);
  assert.match(refused.message, /began on an API key.*Set an API key as In use in Settings → Codex/);
  assert.equal(fake.sent('turn/start').length, 0);
  await onPlan.s.dispose();
  // A key in use: the provider is named on that process, and the chat runs on it, with the key in use.
  W.reg.setActive('codex', 'codex-key-1');
  const onKey = chat(W, { fake, resume: 'old-key-chat' });
  onKey.s.send('hello');
  await idle(onKey.w);
  assert.equal(onKey.w.find('turn-end').text, 'OK');
  assert.equal(fake.spawns.at(-1).options.env[KEY_VAR], KEY);
});

// ---- what a chat says about its account ----

test('a chat says which account it is on when its first turn starts, in the host’s words, and only then', async () => {
  const W = await world();
  W.reg.setActive('codex', 'codex-key-1');
  const asked = [];
  const c = chat(W, { accountNotice: (reported, id) => { asked.push([reported, id]); return 'This chat uses API key ••••9zQx.'; } });
  await c.s.warm();
  assert.deepEqual([asked, c.w.of('notice').filter((e) => e.code === 'account')], [[], []], 'a chat that is opened and never used says nothing');
  c.s.send('one');
  await idle(c.w);
  c.s.send('two');
  await idle(c.w, c.w.events.length);
  assert.deepEqual(asked, [[{ provider: null }, 'codex-key-1']], 'asked once: no provider of Canopy’s own, a key runs on Codex’s');
  assert.deepEqual(c.w.of('notice').filter((e) => e.code === 'account').map((e) => e.text), ['This chat uses API key ••••9zQx.']);
  const order = c.w.events.map((e) => (e.kind === 'notice' ? e.code : e.kind));
  assert.ok(order.indexOf('account') > order.indexOf('init') && order.indexOf('account') < order.indexOf('message-start'), 'before the turn it belongs to');
  // A host with nothing to say, or one that throws, says nothing; a chat on Codex's login reports no provider.
  for (const accountNotice of [() => null, () => '', () => { throw new Error('boom'); }]) {
    const quiet = chat(await world(), { accountNotice });
    quiet.s.send('hello');
    await idle(quiet.w);
    assert.deepEqual(quiet.w.of('notice').filter((e) => e.code === 'account'), []);
  }
  const own = [];
  const plain = chat(await world(), { accountNotice: (reported, id) => { own.push([reported, id]); return null; } });
  plain.s.send('hello');
  await idle(plain.w);
  assert.deepEqual(own, [[{ provider: null }, null]]);
});
