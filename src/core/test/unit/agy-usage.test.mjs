// Antigravity's usage limits: the one reader of `agy usage --json` (agy-quota.mjs) and what the Usage tab makes of it
// (usage.mjs's agyPlan, agySource and the fold). agy's answers are made up in the shape agy 1.5 prints; the run, the
// clock and the registry are the test's. No agy is started.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { core } from '../helpers.mjs';

const Q = await core('agy-quota.mjs');
const U = await core('usage.mjs');
const missing = Q.__missing ? `agy-quota.mjs: ${Q.__missing}` : U.__missing ? `usage.mjs: ${U.__missing}` : false;

const OWN = 'antigravity-default';
const T0 = 1_800_000_000_000;
const RESET = T0 + 3_600_000;
const data = (gemini5h = 0.66, plan) => ({
  groups: [
    { name: 'Gemini Models', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: gemini5h, reset_time: new Date(RESET).toISOString() }, { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }] },
    { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 0.05, reset_time: RESET / 1000 }] },
  ],
  ...(plan && { tierDisplayName: plan }),
});
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function quota({ inUse = OWN, wanted = false, answers } = {}) {
  const t = { now: T0, runs: 0, inUse, wanted, answers: answers ?? [{ ok: true, usage: data(0.66, 'Google AI Pro') }], reads: [], release: null, hold: false };
  const q = new Q.AgyQuota({
    read: async () => {
      t.runs += 1;
      if (t.hold) await new Promise((r) => { t.release = r; });
      return t.answers.length > 1 ? t.answers.shift() : t.answers[0];
    },
    inUse: () => t.inUse, wanted: () => t.wanted, onRead: (a) => t.reads.push(a), now: () => t.now,
  });
  return { q, t };
}

// ---- one run ----

test('readAgyUsage: one run of `agy usage --json`, read as data, signed out, or not read', { skip: missing }, async () => {
  const parse = (stdout) => (stdout.startsWith('{') ? { ok: true, data: JSON.parse(stdout) } : { ok: false, code: 'signed-out' });
  const asked = [];
  const cli = (answer) => async (args) => { asked.push(args); return answer; };
  assert.deepEqual(await Q.readAgyUsage({ cli: cli({ ok: true, exit: 0, stdout: '{"groups":[]}', stderr: '' }), parse }), { ok: true, usage: { groups: [] } });
  assert.deepEqual(asked, [['usage', '--json']]);
  assert.deepEqual(await Q.readAgyUsage({ cli: cli({ ok: true, exit: 1, stdout: '', stderr: 'Error: Please sign in to view account usage.' }), parse }), { ok: false, code: 'signed-out' });
  assert.deepEqual(await Q.readAgyUsage({ cli: cli({ ok: false, code: 'timeout' }), parse }), { ok: false, code: 'timeout' });
  assert.deepEqual(await Q.readAgyUsage({ cli: cli({ ok: false, code: 'something-new' }), parse }), { ok: false, code: 'failed' });
  assert.deepEqual(await Q.readAgyUsage({ cli: async () => { throw new Error('x'); }, parse }), { ok: false, code: 'failed' });
});

test('no limits to read (a Google Cloud project): not an error, not logged, and not asked again for an hour', { skip: missing }, async () => {
  const parse = () => ({ ok: false, code: 'no-limits', message: 'no limits' });
  const cli = async () => ({ ok: true, exit: 1, stdout: '', stderr: 'Error: no quota summary is available for this account' });
  assert.deepEqual(await Q.readAgyUsage({ cli, parse }), { ok: false, code: 'no-limits' });
  const logs = [];
  const { q, t } = quota({ answers: [{ ok: false, code: 'no-limits' }] });
  q.logFn = (m) => logs.push(m);
  assert.deepEqual((await q.get()).code, 'no-limits');
  assert.deepEqual(logs, [], 'it is an answer, not a failure');
  assert.deepEqual(t.reads.map((r) => r.code), ['no-limits']);
  t.now += 10 * 60_000;
  assert.equal((await q.get()).code, 'no-limits');
  assert.equal(t.runs, 1, 'ten minutes on is not asked again (a failure would be)');
  t.now += 51 * 60_000;
  await q.get();
  assert.equal(t.runs, 2, 'an hour on it is');
  t.now += 31_000;
  await q.get({ click: true });
  assert.equal(t.runs, 3, 'a click asks again after half a minute');
  assert.deepEqual(q.last(), null, 'nothing to show as numbers');
});

test('the Usage tab on a Cloud sign-in is a count in dollars, never an unreadable-limits error', { skip: missing }, async () => {
  const cloud = { id: OWN, engine: 'antigravity', kind: 'external', label: 'Google Cloud', email: 'a@example.com', plan: null, via: 'cloud', project: 'sample-antigravity', keyHint: null, state: 'ok', why: null, found: true };
  const reg = { inUse: { claude: null, codex: null, antigravity: OWN }, list: [cloud], checking: false };
  const { q, t } = quota({ answers: [{ ok: false, code: 'no-limits' }] });
  const usage = new U.Usage({
    accounts: () => reg, now: () => t.now, timers: { set: () => null, clear: () => {} },
    sources: { antigravity: U.agySource({ quota: q, screen: () => null, dollars: () => ({ unit: 'usd', today: 1.5, month: 4, since: null }), chatDollars: () => null }) },
  });
  usage.read({ open: true });
  await flush();
  const s = usage.view().sections[0];
  assert.deepEqual([s.shape, s.error, s.count], ['spend', null, { unit: 'usd', today: 1.5, month: 4, since: null, chat: null }]);
  assert.equal(t.runs, 0, 'no `agy usage` is run for it');
  // Asked as a plan account anyway (before the row said Cloud), the source says no-limits, which is held, not failed.
  const src = U.agySource({ quota: q, screen: () => null });
  assert.deepEqual(await src.limits({ id: OWN }, { probe: true }), { ok: false, code: 'no-limits', via: 'probe' });
});

// ---- the reader ----

test('only agy’s own sign-in, only while it is in use: a key has none, and nothing found yet is nothing to read', { skip: missing }, async () => {
  const { q, t } = quota({ inUse: 'antigravity-key-1' });
  assert.deepEqual(await q.get(), { ok: false, code: 'unsupported' });
  t.inUse = null;
  assert.deepEqual(await q.get({ click: true }), { ok: false, code: 'skipped' });
  assert.equal(t.runs, 0);
  assert.equal(q.last(), null);
});

test('one run at a time, at most every few minutes; a click reads again after half a minute', { skip: missing }, async () => {
  const { q, t } = quota();
  t.hold = true;
  const a = q.get(), b = q.get({ click: true });
  await flush();
  assert.equal(t.runs, 1, 'a second ask while one runs shares it');
  t.release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual(ra, { ok: true, usage: data(0.66, 'Google AI Pro'), plan: 'Google AI Pro', at: T0 });
  assert.deepEqual(rb, ra);
  assert.deepEqual(t.reads.map((r) => r.plan), ['Google AI Pro'], 'the host hears once, with the plan agy named');
  t.hold = false;
  t.now += Q.QUOTA_CLICK_MS - 1;
  assert.deepEqual(await q.get({ click: true }), ra);
  t.now += 1;
  t.now += 60_000;
  assert.deepEqual((await q.get()).at, T0, 'not yet a few minutes old');
  assert.equal(t.runs, 1);
  assert.equal((await q.get({ click: true })).at, t.now, 'a click, half a minute on');
  assert.equal(t.runs, 2);
  t.now += Q.QUOTA_EVERY_MS;
  await q.get();
  assert.equal(t.runs, 3);
  assert.equal(Q.QUOTA_EVERY_MS >= 3 * 60_000, true);
});

test('a failure is kept like an answer (no run again for minutes); forget lets everything go, and a run in flight lands nowhere', { skip: missing }, async () => {
  const { q, t } = quota({ answers: [{ ok: false, code: 'timeout' }, { ok: true, usage: data(0.5) }] });
  assert.deepEqual(await q.get(), { ok: false, code: 'timeout', at: T0 });
  assert.deepEqual(await q.get(), { ok: false, code: 'timeout', at: T0 });
  assert.equal(q.last(), null, 'a failure is not a reading');
  assert.equal(t.runs, 1);
  q.forget();
  t.hold = true;
  const p = q.get();
  await flush();
  q.forget();
  t.release();
  assert.deepEqual(await p, { ok: false, code: 'skipped' });
  assert.equal(q.last(), null);
  assert.equal(t.reads.length, 1, 'the host never hears of a run for an account that is gone');
});

test('a chat’s read: a key never, and a process only while the window wants the numbers', { skip: missing }, async () => {
  const { q, t } = quota();
  assert.deepEqual(await q.forChat('antigravity-key-1'), { ok: false, code: 'unsupported' }, 'the chat stops asking');
  assert.deepEqual(await q.forChat(null), { ok: false, code: 'skipped' }, 'nobody is looking: nothing is run');
  assert.equal(t.runs, 0);
  t.wanted = true;
  const r = await q.forChat(OWN);
  assert.equal(r.ok, true);
  assert.equal(t.runs, 1);
  t.wanted = false;
  t.now += Q.QUOTA_EVERY_MS * 2;
  assert.deepEqual(await q.forChat(null), r, 'not looking: what was read last');
  assert.equal(t.runs, 1);
  t.inUse = 'antigravity-key-1';
  assert.deepEqual(await q.forChat(null), { ok: false, code: 'skipped' }, 'agy’s sign-in is not the account in use now');
  assert.equal(q.last(), null);
});

// ---- what the tab draws ----

test('agyPlan: each group’s windows, named, with the group to head them; nothing to draw is no report', { skip: missing }, () => {
  assert.deepEqual(U.agyPlan(data(0.66), 'Google AI Pro'), {
    available: true, plan: 'Google AI Pro', windows: [
      { key: 'gemini_5h', label: 'Gemini 5-hour limit', percent: 34, resetsAt: RESET, group: 'Gemini models' },
      { key: 'gemini_weekly', label: 'Gemini weekly limit', percent: 0, resetsAt: null, group: 'Gemini models' },
      { key: 'other_5h', label: 'Claude and GPT 5-hour limit', percent: 95, resetsAt: RESET, group: 'Claude and GPT models' },
    ],
  });
  for (const none of [{ groups: [] }, null, 'x', {}]) assert.deepEqual(U.agyPlan(none), { available: false });
  const report = { plan: 'Google AI Pro', windows: U.agyPlan(data(0.66)).windows };
  assert.equal(U.agyLimitsFold(report, data(0.66)), report, 'nothing new: the same report');
  assert.equal(U.agyLimitsFold(report, { groups: [] }), report, 'a reading with nothing in it changes nothing');
  const next = U.agyLimitsFold(report, data(0.1));
  assert.deepEqual([next.plan, next.windows[0].percent], ['Google AI Pro', 90]);
});

test('agySource: a click is passed on; without leave to run, only what was read; a key spends, uncounted for now', { skip: missing }, async () => {
  const asked = [];
  const reading = { ok: true, usage: data(0.66), plan: null, at: T0 - 90_000 };
  const src = U.agySource({ quota: { get: async (o) => { asked.push(o); return reading; }, last: () => null }, screen: () => null });
  assert.equal(src.live(OWN), false, 'a chat is no cheaper a way to ask');
  assert.deepEqual(await src.limits({ id: OWN }, { probe: false }), { ok: false, code: 'skipped', via: 'live' });
  const r = await src.limits({ id: OWN }, { probe: true, click: true });
  assert.deepEqual([r.ok, r.via, r.at, r.report.windows.length, r.unknown], [true, 'probe', T0 - 90_000, 3, []]);
  assert.deepEqual(asked, [{ click: true }]);
  const empty = U.agySource({ quota: { get: async () => ({ ok: true, usage: { groups: [] } }), last: () => null } });
  assert.deepEqual(await empty.limits({ id: OWN }, { probe: true }), { ok: false, code: 'no-limits', via: 'probe' });
  for (const [code, want] of [['unsupported', 'unsupported'], ['signed-out', 'failed'], ['timeout', 'timeout'], ['skipped', 'skipped']]) {
    const s = U.agySource({ quota: { get: async () => ({ ok: false, code }), last: () => null } });
    assert.equal((await s.limits({ id: OWN }, { probe: true })).code, want, code);
  }
  assert.deepEqual(await src.count({ id: 'antigravity-key-1', kind: 'key' }), { ok: false, code: 'unsupported', via: 'count' }, 'with no count handed in');
  // With Canopy's own count (account-spend.mjs), the key spends: its sums and the chat on screen's.
  const sums = { unit: 'usd', today: 1.5, month: 4, since: null, unpriced: { today: 0, month: 7, models: ['m'] } };
  const counted = U.agySource({ quota: { get: async () => reading, last: () => null }, screen: (id) => (id === 'antigravity-key-1' ? 'chat-1' : null), dollars: (id) => ({ ...sums, id }), chatDollars: async (c) => ({ amount: 0.5, unpriced: c === 'chat-1' ? 3 : 0 }) });
  assert.deepEqual(await counted.count({ id: 'antigravity-key-1' }), { ok: true, via: 'count', report: { ...sums, id: 'antigravity-key-1', chat: { id: 'chat-1', amount: 0.5, unpriced: 3 } } });
  assert.equal((await counted.count({ id: 'antigravity-key-2' })).report.chat, null, 'no chat of this account on screen');
});

test('the Usage tab: Antigravity’s section reads through the one reader, folds a chat’s reading, and a key is said once', { skip: missing }, async () => {
  const own = { id: OWN, engine: 'antigravity', kind: 'plan', label: 'Google AI Pro', email: null, plan: 'Google AI Pro', via: null, keyHint: null, state: 'ok', why: null, found: true };
  const key = { id: 'antigravity-key-1', engine: 'antigravity', kind: 'key', label: 'API key ••••eQ7x', email: null, plan: null, via: null, keyHint: 'eQ7x', state: 'ok', why: null, found: false };
  const reg = { inUse: { claude: null, codex: null, antigravity: OWN }, list: [own, key], checking: false };
  const { q, t } = quota({ answers: [{ ok: true, usage: data(0.66, 'Google AI Pro') }] });
  const logs = [], drift = [];
  const usage = new U.Usage({
    accounts: () => reg, sources: { antigravity: U.agySource({ quota: q, screen: () => null }) }, now: () => t.now,
    log: (m) => logs.push(m), onDrift: (l) => drift.push(l), timers: { set: () => null, clear: () => {} },
  });
  t.inUse = OWN;
  usage.read({ open: true });
  await flush();
  let s = usage.view().sections[0];
  assert.deepEqual([s.engine, s.shape, s.at, s.error, s.windows.map((w) => [w.key, w.percent, w.group])], ['antigravity', 'plan', T0, null, [['gemini_5h', 34, 'Gemini models'], ['gemini_weekly', 0, 'Gemini models'], ['other_5h', 95, 'Claude and GPT models']]]);
  assert.deepEqual(s.near, { key: 'other_5h', label: 'Claude and GPT 5-hour limit', percent: 95 });
  assert.equal(t.runs, 1);
  // Reopened a minute and a half on: the reader has what it read, and no process is started for it.
  t.now += 90_000;
  usage.read({ open: true });
  await flush();
  assert.equal(t.runs, 1);
  assert.equal(usage.view().sections[0].at, T0, 'the numbers keep the time they were read');
  // A click, more than half a minute on: read again.
  t.answers = [{ ok: true, usage: data(0.5) }];
  usage.refresh('antigravity');
  await flush();
  assert.deepEqual([t.runs, usage.view().sections[0].windows[0].percent, usage.view().sections[0].at], [2, 50, t.now]);
  // A chat's own reading, folded in at once.
  usage.limit('antigravity', OWN, data(0.2));
  assert.equal(usage.view().sections[0].windows[0].percent, 80);
  // The key in use: billed per use, not counted yet. Said once, not asked again every few seconds, and not noted as drift.
  reg.inUse.antigravity = key.id;
  t.inUse = key.id;
  q.forget();
  usage.read({ open: true });
  await flush();
  s = usage.view().sections[0];
  assert.deepEqual([s.account.id, s.shape, s.error, s.count], [key.id, 'spend', 'unsupported', null]);
  const said = logs.length;
  for (let i = 0; i < 5; i++) { t.now += 15_000; usage.read(); await flush(); }
  assert.equal(logs.length, said);
  assert.deepEqual(drift, []);
  assert.equal(t.runs, 2);
});
