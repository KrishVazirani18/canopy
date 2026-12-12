// The Usage tab's words (renderer/src/lib/usage-rules.ts): how a window, an amount, a moment and an account read.
// The file is plain TypeScript with no run-time imports, so node runs it as it is: no build and no window.
// Times are pinned to en-US so the test reads the same on any Mac; the window itself uses the Mac's own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as R from '../../../../renderer/src/lib/usage-rules.ts';

const US = 'en-US';
const at = (day, h, m = 0) => new Date(2026, 10, day, h, m).getTime(); // November 2026, local time
const acct = (over) => ({ id: 'claude-default', engine: 'claude', kind: 'plan', label: 'Max', email: 'me@example.com', org: null, plan: 'max', via: null, keyHint: null, state: 'ok', why: null, found: true, ...over });
const section = (over = {}) => ({ engine: 'claude', account: acct({}), shape: 'plan', at: null, loading: false, error: null, plan: 'max', windows: [], extra: null, credits: null, near: null, offer: null, ...over });

test('a window: its percent, its bar, and amber only at 90 and above', () => {
  assert.deepEqual([0, 0.4, 1, 33.5, 89.6, 99.4, 100, 140, -3].map(R.percentText), ['0%', '<1%', '1%', '34%', '90%', '99%', '100%', '100%', '0%']);
  assert.deepEqual([0, 0.4, 34, 100, 140].map(R.barWidth), [1.5, 1.5, 34, 100, 100], 'never too thin to see, never past the end');
  const now = at(16, 14);
  assert.deepEqual([89.9, 90, 100].map((percent) => R.isHot({ percent, resetsAt: now + 1 }, now)), [false, true, true]);
  assert.equal(R.isHot({ percent: 95, resetsAt: null }, now), true, 'no reset time known: the number stands');
  assert.deepEqual([now, now - 3_600_000].map((resetsAt) => R.isHot({ percent: 95, resetsAt }, now)), [false, false], 'a window that has started over since it was read is not shown as near its limit');
  assert.equal(R.HOT, 90);
});

test('when a window starts over: the time today, the weekday this week, the date beyond, and nothing once it has passed', () => {
  const now = at(16, 14, 5); // Monday 2:05 PM
  assert.equal(R.resetText(at(16, 15, 40), now, US), 'Resets 3:40 PM');
  assert.equal(R.resetText(at(16, 23, 59), now, US), 'Resets 11:59 PM');
  assert.equal(R.resetText(at(17, 0, 30), now, US), 'Resets Tue 12:30 AM', 'after midnight is tomorrow, and says so');
  assert.equal(R.resetText(at(21, 23, 0), now, US), 'Resets Sat 11:00 PM');
  assert.equal(R.resetText(at(23, 9, 0), now, US), 'Resets Nov 23', 'a week out, the same weekday would read as today');
  assert.equal(R.resetText(new Date(2026, 11, 14, 9).getTime(), now, US), 'Resets Dec 14');
  for (const none of [null, undefined, now, now - 1, at(15, 9), NaN, '2026-11-17']) assert.equal(R.resetText(none, now, US), '');
  assert.match(R.resetText(at(16, 15, 40), now), /^Resets /, 'with no locale given it still answers, in the Mac’s own');
});

test('how old the numbers are', () => {
  const now = at(16, 14);
  const ago = (ms) => R.ageText(now - ms, now, US);
  assert.deepEqual([0, 59_000, 60_000, 150_000, 59 * 60_000, 60 * 60_000, 5 * 3_600_000, 23.9 * 3_600_000].map(ago),
    ['Updated just now', 'Updated just now', 'Updated 1 min ago', 'Updated 2 min ago', 'Updated 59 min ago', 'Updated 1 hr ago', 'Updated 5 hr ago', 'Updated 23 hr ago']);
  assert.equal(ago(3 * 86_400_000), 'Updated Nov 13');
  assert.equal(R.ageText(now + 5000, now, US), 'Updated just now', 'a clock that moved back is not a negative age');
});

test('amounts: dollars as Home writes them, tokens as the context meter does', () => {
  // Home's strip writes `$${n < 1000 ? n.toFixed(2) : Math.round(n).toLocaleString()}`: the two must read the same.
  const home = (n) => `$${n < 1000 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;
  for (const n of [0, 0.004, 0.31, 1.84, 27.4, 999.994, 999.996, 1000, 12345.6]) assert.equal(R.money(n), home(n), String(n));
  assert.deepEqual([0, 0.31, 27.4].map(R.money), ['$0.00', '$0.31', '$27.40']);
  assert.deepEqual([0, 1, 950, 1000, 12_345, 99_949, 100_000, 999_499, 999_500, 1_000_000, 1_250_000, -5, 2.6].map(R.tokenText),
    ['0 tokens', '1 token', '950 tokens', '1.0k tokens', '12.3k tokens', '99.9k tokens', '100k tokens', '999k tokens', '1M tokens', '1M tokens', '1.3M tokens', '0 tokens', '3 tokens']);
});

test('cost summaries keep dollars separate from unpriced tokens', () => {
  assert.deepEqual(R.spendAmount(0), { label: '$0.00' });
  assert.deepEqual(R.spendAmount(41.07), { label: '$41.07' });
  assert.deepEqual(R.spendAmount(41.07, 1_250_000), {
    label: '$41.07', detail: '1.3M tokens excluded because the price is unknown',
  });
  assert.deepEqual(R.spendAmount(0, 16_400_000), {
    label: 'Price unknown', detail: '16.4M tokens excluded because the price is unknown',
  });
});

test('extra usage and credits, in a few words', () => {
  const e = (over) => ({ enabled: true, percent: null, used: null, limit: null, currency: 'USD', ...over });
  assert.equal(R.extraText(e({ enabled: false, used: 5, limit: 50 }), US), 'Off');
  assert.equal(R.extraText(e({ used: 12.34, limit: 50, percent: 24.68 }), US), '$12.34 of $50.00');
  assert.equal(R.extraText(e({ used: 2.5 }), US), '$2.50 spent');
  assert.equal(R.extraText(e({ percent: 24.68 }), US), '25% used');
  assert.equal(R.extraText(e({}), US), 'On');
  assert.equal(R.extraText(e({ used: 1200, limit: 5000, currency: 'JPY' }), US), '¥1,200 of ¥5,000');
  assert.equal(R.extraText(e({ used: 1.5, limit: 3, currency: 'ZZ' }), US), '1.50 ZZ of 3.00 ZZ', 'a currency the Mac does not know is written out, never dropped');
  assert.deepEqual([R.creditsText({ unlimited: true, balance: '5' }), R.creditsText({ unlimited: false, balance: '12.50' }), R.creditsText({ unlimited: false, balance: null })], ['Unlimited', '12.50', null]);
});

test('Antigravity through a Google Cloud project: pay as you go, named by its project, and no limits to track', () => {
  const cloud = acct({ engine: 'antigravity', kind: 'external', via: 'cloud', project: 'sample-antigravity', label: 'Google Cloud', plan: null });
  const s = section({ engine: 'antigravity', shape: 'spend', account: cloud });
  assert.equal(R.accountLine(s), 'Google Cloud · sample-antigravity · Pay as you go');
  assert.equal(R.accountLine(section({ engine: 'antigravity', shape: 'spend', account: { ...cloud, project: null } })), 'Google Cloud · Pay as you go');
  assert.equal(R.spendNote([s]), 'Antigravity is billed through your Google Cloud project, so there are no limits.');
  assert.equal(R.spendNote([section({ engine: 'antigravity', shape: 'spend', account: { ...cloud, via: null } })]), null, 'an API key keeps no such line');
});

test('the line under the maker’s name: which account, and how it is paid for or what is wrong', () => {
  assert.deepEqual(R.MAKER, { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' });
  assert.equal(R.accountLine(section()), 'Max · me@example.com');
  assert.equal(R.accountLine(section({ plan: null, account: acct({ plan: 'pro', label: 'Pro' }) })), 'Pro · me@example.com', 'before the first read, the plan as the sign-in check named it');
  assert.equal(R.accountLine(section({ plan: 'max', account: acct({ plan: 'claude ultra', label: 'Claude ultra' }) })), 'Max · me@example.com', 'usage()’s name for the plan wins');
  assert.equal(R.accountLine(section({ plan: 'something_new', account: acct({ email: null }) })), 'Something_new');
  assert.equal(R.accountLine(section({ engine: 'codex', plan: 'pro', account: acct({ engine: 'codex', label: 'ChatGPT Pro', plan: 'pro' }) })), 'ChatGPT Pro · me@example.com');
  const spend = (a) => R.accountLine(section({ shape: 'spend', account: acct(a) }));
  // Each part of the line starts with a capital, for either maker.
  assert.equal(spend({ kind: 'console', label: 'Console' }), 'Console · Billed per use');
  assert.equal(spend({ kind: 'key', label: 'API key ••••4f2a' }), 'API key ••••4f2a · Billed per use');
  assert.equal(spend({ kind: 'external', via: 'ANTHROPIC_API_KEY', label: 'API key' }), 'API key · Billed per use');
  assert.equal(spend({ kind: 'external', via: 'bedrock', label: 'Amazon Bedrock' }), 'Amazon Bedrock · Billed by your provider');
  assert.equal(R.accountLine(section({ engine: 'codex', shape: 'spend', account: acct({ engine: 'codex', kind: 'key', label: 'API key', email: null }) })), 'API key · Billed per use');
  const wrong = (state, why = null) => R.accountLine(section({ shape: 'attention', account: acct({ state, why }) }));
  assert.deepEqual(['signed-out', 'expired', 'mismatch', 'missing', 'locked', 'invalid-key'].map((s) => wrong(s)),
    ['Max · Signed out', 'Max · Signed out', 'Max · Using a different login', 'Max · Its folder is missing', 'Max · Keychain is locked', 'Max · Key no longer works']);
  assert.equal(wrong('blocked', 'your Claude Code settings choose the login'), 'Max · Your Claude Code settings choose the login');
  assert.equal(wrong('blocked'), 'Max · Your settings choose the login');
});

test('an account that needs you: what to do, in words that fit what it is', () => {
  const say = (over, engine = 'claude') => R.attentionText(section({ engine, shape: 'attention', account: acct(over) }));
  assert.equal(say({ state: 'signed-out' }), 'Sign in again to see this account’s limits.');
  assert.equal(say({ state: 'expired', kind: 'console' }), 'Sign in again to see this account’s usage.');
  assert.equal(say({ state: 'mismatch' }), 'Claude Code is signed in as someone else, so this account’s limits can’t be read.');
  assert.equal(say({ state: 'mismatch', engine: 'codex' }, 'codex'), 'Codex is signed in as someone else, so this account’s limits can’t be read.');
  assert.match(say({ state: 'missing' }), /folder is missing/);
  assert.match(say({ state: 'locked', kind: 'key' }), /Keychain, so its usage can’t be read\.$/);
  assert.match(say({ state: 'invalid-key', kind: 'key' }), /no longer works/);
  assert.match(say({ state: 'blocked' }), /can’t be used right now/);
});

test('Antigravity signed out: one login for this Mac, agy’s own, so the words send you to its sign-in', () => {
  const agy = (over) => section({ engine: 'antigravity', shape: 'attention', plan: null, account: acct({ engine: 'antigravity', label: 'Google AI Pro', email: null, plan: 'Google AI Pro', ...over }) });
  for (const state of ['signed-out', 'expired']) {
    assert.equal(R.attentionText(agy({ state })), 'Sign in to Antigravity to see its usage.', state);
    assert.equal(R.accountLine(agy({ state })), 'Not signed in', state);
  }
  // A Gemini key pasted into Canopy is not agy's login: it reads as any key does.
  assert.equal(R.attentionText(agy({ state: 'invalid-key', kind: 'key', label: 'API key' })), R.attentionText(section({ shape: 'attention', account: acct({ state: 'invalid-key', kind: 'key', label: 'API key' }) })));
  assert.equal(R.accountLine(agy({ state: 'invalid-key', kind: 'key', label: 'API key' })), 'API key · Key no longer works');
  // Signed in: its plan, with no address (agy gives none).
  assert.equal(R.accountLine(section({ engine: 'antigravity', plan: null, account: acct({ engine: 'antigravity', label: 'Google AI Pro', email: null, plan: 'Google AI Pro' }) })), 'Google AI Pro');
});

test('near a limit: one plain line, and a button that names what it switches to', () => {
  const near = (key, percent, label = 'x') => R.nearText({ key, label, percent });
  assert.deepEqual([near('five_hour', 93), near('five_hour', 100), near('seven_day', 90), near('seven_day', 100)],
    ['Almost at this session’s limit.', 'This session’s limit is reached.', 'Almost at this week’s limit.', 'This week’s limit is reached.']);
  assert.deepEqual([near('model:Fable', 95, 'Fable this week'), near('primary', 100, 'Current window')], ['Fable this week is almost at its limit.', 'Current window is at its limit.']);
  assert.equal(R.offerLabel({ id: 'k', label: 'API key ••••4f2a' }), 'Use API key');
  assert.equal(R.offerLabel({ id: 'k', label: 'API key' }), 'Use API key');
  assert.equal(R.offerLabel({ id: 'c', label: 'Console' }), 'Use Console');
  assert.deepEqual(R.switchedText({ id: 'c', label: 'Console' }), { title: 'New chats use Console', description: 'Open chats stay on the account they started on.' });
  assert.equal(R.switchedText({ id: 'k', label: 'API key ••••4f2a' }).title, 'New chats use your API key');
});

test('Home’s today: a plan reads as how full it is, never dollars; only per-use accounts read in dollars', () => {
  const week = { key: 'seven_day', label: 'This week', percent: 34, resetsAt: null };
  const session = { key: 'five_hour', label: 'Current session', percent: 61, resetsAt: null };
  const key = acct({ id: 'codex-key', engine: 'codex', kind: 'key' });
  const spend = (today) => section({ engine: 'codex', account: key, shape: 'spend', windows: undefined, count: { unit: 'usd', today, month: today, since: null, chat: null } });

  const plan = R.dayUse([section({ windows: [session, week] })]);
  assert.deepEqual(plan, { plans: [{ engine: 'claude', percent: 34, what: 'this week’s limit' }], spend: null, dollars: false }, 'the week, even when the session comes first');
  assert.equal(R.planText(plan.plans), 'Claude is at 34% of this week’s limit');
  assert.equal(R.dayUse([section({ windows: [session] })]).plans[0].what, 'this session’s limit', 'no week: the window there is');

  const codexWeek = { key: 'secondary', label: 'This week', percent: 12, resetsAt: null };
  const both = R.dayUse([section({ windows: [week] }), section({ engine: 'codex', account: acct({ engine: 'codex' }), windows: [codexWeek] })]);
  assert.equal(R.planText(both.plans), 'Claude is at 34% of this week’s limit and Codex at 12% of this week’s limit');

  assert.deepEqual(R.dayUse([section({ windows: [week] }), spend(4.1)]), { plans: [{ engine: 'claude', percent: 34, what: 'this week’s limit' }], spend: 4.1, dollars: false }, 'mixed: dollars only for what was billed per use');
  assert.equal(R.dayUse([spend(4.1)]).dollars, true, 'every account billed per use: the day’s cost is the bill');
  assert.deepEqual(R.dayUse(null), { plans: [], spend: null, dollars: false }, 'nothing known yet: say neither');
  assert.deepEqual(R.dayUse([section({ windows: [] })]), { plans: [], spend: null, dollars: false }, 'a plan whose limits could not be read: no percent, and still no dollars');
  assert.equal(R.dayUse([section({ shape: 'attention' })]).dollars, false);
});
