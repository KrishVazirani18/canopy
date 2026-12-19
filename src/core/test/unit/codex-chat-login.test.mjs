// A Codex chat begun on a second ChatGPT login (one kept in a folder of its own) carries on on that login: through a
// restart of Canopy, after the login in use changes, and never on Codex's own when that login is gone. Before a turn
// is sent, the process itself must say it keeps its login in that folder.
//
// The registry, the chat list, the session and the account recipe are the real ones, wired as main wires them
// (src/main.mjs `create`); Codex is fake-codex.mjs. No Codex is started and nothing under a real Codex folder is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFakeCodex } from '../fake-codex.mjs';
import { watch, within } from '../helpers.mjs';
import { Accounts } from '../../accounts.mjs';
import { chatAccount, codexAccounts, isFolderLogin, isPastedKey } from '../../accounts-codex.mjs';
import { CodexSession } from '../../codex-session.mjs';
import { CodexChats } from '../../../codex-chats.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-codex-chat-login-')));
const second = path.join(root, 'second'), codexHome = path.join(root, 'default'), work = path.join(root, 'work');
for (const dir of [second, codexHome, work]) fs.mkdirSync(dir, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));
const SHELL = Object.freeze({ HOME: root, CODEX_HOME: codexHome, PATH: '/usr/bin:/bin' });
const ID = 'codex-0123ab';

const open = [];
afterEach(async () => { for (const s of open.splice(0)) await within(s.dispose({ graceMs: 50 }), 4000, 'dispose').catch(() => {}); });

function world() {
  const accounts = new Accounts({ engines: { codex: codexAccounts({ home: () => ({ codexHome }), installed: () => true, env: () => SHELL }) } });
  assert.ok(accounts.add({ engine: 'codex', kind: 'plan', id: ID, dir: second, state: 'ok' }).ok);
  assert.ok(accounts.setActive('codex', ID).ok);
  let saved = null;
  const list = () => new CodexChats({ load: () => saved, save: (s) => { saved = structuredClone(s); } }); // a new one: a restart
  return { accounts, list };
}

// One turn on a chat made as main makes it. Resolves to what Codex was started with and asked.
async function turn(W, chats, { resume = null, fake = createFakeCodex() } = {}) {
  const s = new CodexSession({
    cwd: work, codexPath: '/fake/codex', env: () => SHELL, spawnFn: fake.spawnFn, resume,
    account: chatAccount({
      saved: !!resume, began: resume ? chats.accountOf(resume) : null, inUse: W.accounts.pin('codex'),
      isKey: (k) => isPastedKey(W.accounts.get('codex', k)), login: resume ? chats.loginOf(resume)?.login ?? null : null,
      beganOn: resume && isFolderLogin(W.accounts.get('codex', chats.accountOf(resume))) ? 'login' : null,
    }),
    launch: (base) => W.accounts.launchFor('codex', { account: s.accountId, base }),
  });
  open.push(s);
  s.on('event', (ev) => chats.onEvent(ev, { sessionId: s.sessionId, cwd: work }, s));
  const w = watch(s);
  s.send('probe');
  const end = await w.waitFor((e) => (e.kind === 'busy' && !e.busy) || e.kind === 'error' || (e.kind === 'notice' && e.level === 'error'), { ms: 4000 }).catch(() => null);
  return {
    s, end, sessionId: s.sessionId,
    home: fake.spawns.at(-1)?.options.env.CODEX_HOME ?? null,
    turns: fake.received.filter((x) => x.method === 'turn/start').length,
    errors: w.events.filter((e) => e.kind === 'error' || (e.kind === 'notice' && e.level === 'error')).map((e) => e.text ?? e.message ?? ''),
  };
}

test('a chat begun on a second login is resumed on it, after a restart and with another login in use', async () => {
  const W = world();
  const fake = createFakeCodex(); // one Codex install: what one process wrote, the next one finds
  const first = await turn(W, W.list(), { fake });
  assert.equal(first.home, second);
  assert.equal(first.turns, 1);
  const id = first.sessionId;
  await first.s.dispose({ graceMs: 50 });
  // Canopy restarts, and new chats now use Codex's own login.
  assert.ok(W.accounts.setActive('codex', null).ok);
  const chats = W.list();
  assert.deepEqual(chats.loginOf(id), { login: 'folder', account: ID });
  const again = await turn(W, chats, { resume: id, fake });
  assert.equal(again.sessionId, id);
  assert.equal(again.s.accountId, ID);
  assert.equal(again.home, second, 'the process is pointed at the login it began on, not the default');
  assert.equal(again.turns, 2);
});

test('the login a chat began on is gone: it says so, and nothing is sent on another login', async () => {
  const W = world();
  const first = await turn(W, W.list());
  await first.s.dispose({ graceMs: 50 });
  assert.ok(W.accounts.remove('codex', ID).ok);
  const fake = createFakeCodex();
  const again = await turn(W, W.list(), { resume: first.sessionId, fake });
  assert.equal(fake.spawns.length, 0, 'no process at all');
  assert.equal(fake.received.filter((x) => x.method === 'turn/start').length, 0);
  assert.match(again.errors.join(' '), /no longer in Canopy/);
});

test('a process that does not say it keeps its login in the login\'s folder is sent nothing', async () => {
  const W = world();
  // It came up in Codex's own folder, whatever it was launched with.
  const fake = createFakeCodex({ handlers: { initialize: () => ({ userAgent: 'canopy/0.169.0 (Mac OS 26.5.1; arm64) fake', codexHome, platformFamily: 'unix', platformOs: 'macos' }) } });
  const wrong = await turn(W, W.list(), { fake });
  assert.equal(wrong.home, second, 'launched for the second login');
  assert.equal(fake.received.filter((x) => x.method === 'turn/start' || x.method === 'thread/start').length, 0, 'nothing asked of it');
  assert.match(wrong.errors.join(' '), /did not start in the folder of this chat’s login/);
});
