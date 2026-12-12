// core/agy-prices.mjs: Google's list prices for the Gemini models Antigravity runs, and what a turn's tokens cost.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_PRICES_SOURCE, agyCost, agyPriced, agyRates } from '../../agy-prices.mjs';

const DEC = Date.UTC(2026, 11, 11);
const M = 1_000_000;

test('list prices per million tokens, by model', () => {
  assert.deepEqual(agyRates('gemini-4-neon', DEC), { input: 3, cached: 0.15, write: 3, output: 15 });
  const standard = (m) => { const r = agyRates(m, DEC); return [r.input, r.cached, r.output]; };
  assert.deepEqual(['gemini-4-carbon', 'gemini-4-argon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview', 'gemini-3.1-pro-preview-customtools', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite'].map(standard),
    [[4, 0.2, 20], [4, 0.2, 20], [1.5, 0.075, 7.5], [0.75, 0.075, 3.75], [0.75, 0.075, 3.75], [0.3, 0.03, 2.5], [2, 0.2, 12], [2, 0.2, 12], [0.25, 0.025, 1.5], [0.5, 0.05, 3], [0.1, 0.01, 0.4]]);
  assert.match(AGY_PRICES_SOURCE.url, /^https:\/\/ai\.google\.dev\//);
  assert.equal(AGY_PRICES_SOURCE.read, '2026-12-11');
});

test('the dated changes on the page: Flash doubles on 2027-01-01, Gemini 4 cache writes cost 1.25x input from 2027-01-12', () => {
  assert.deepEqual([Date.UTC(2027, 0, 1, 7), Date.UTC(2027, 0, 1, 9)].map((at) => agyRates('gemini-3.8-flash', at).input), [0.75, 1.5]);
  const late = agyRates('gemini-3.8-flash', Date.UTC(2027, 1, 1));
  assert.deepEqual([late.cached, late.output, late.write], [0.15, 7.5, 1.5], 'a Flash write stays at its (doubled) input price');
  assert.equal(agyRates('gemini-4-neon', Date.UTC(2027, 0, 11)).write, 3);
  assert.equal(agyRates('gemini-4-neon', Date.UTC(2027, 0, 13)).write, 3.75);
  assert.equal(agyRates('gemini-3.1-pro-preview', Date.UTC(2027, 5, 1)).input, 2, 'a model with no dated change keeps its price');
});

test('a turn costs its tokens at those prices; thinking is inside the output and not counted again', () => {
  // 1M fresh input + 1M cached + 1M written + 1M output on gemini-4-neon: 3 + 0.15 + 3 + 15.
  assert.equal(agyCost('gemini-4-neon', [M, M, M, M], DEC), 21.15);
  assert.equal(agyCost('gemini-4-neon', [0, 0, 0, 0], DEC), 0);
  assert.equal(agyCost('gemini-4-neon', [-5, NaN, undefined, 'x'], DEC), 0, 'what is not a count is nothing');
  assert.equal(agyCost('gemini-4-neon', undefined, DEC), null);
});

test('a model with no price on the page is never priced, whatever its name looks like', () => {
  for (const m of ['gemini-2.5-pro', 'gemini-4-neon-2026-12-01', 'claude-opus-5-5', 'gpt-6-sol', 'Gemini-4-Neon', '', null, undefined, 7, 'toString', '__proto__']) {
    assert.equal(agyRates(m, DEC), null, String(m));
    assert.equal(agyCost(m, [M, M, M, M], DEC), null, String(m));
    assert.equal(agyPriced(m), false, String(m));
  }
  assert.equal(agyPriced('gemini-4-carbon'), true);
});

// ---- a Google Cloud project (Vertex AI / Agent Platform prices) ----

import { agyBillingFor, agyBillingOf } from '../../agy-prices.mjs';

test('the Cloud list: every model the Cloud project offers, priced from the Vertex AI page (Global endpoint)', () => {
  const std = (m) => { const r = agyRates(m, DEC, 'cloud'); return r && [r.input, r.cached, r.output]; };
  const ids = ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.1-pro'];
  assert.deepEqual(ids.map(std), [[4, 0.2, 20], [3, 0.15, 15], [1.5, 0.075, 7.5], [4, 0.2, 20], [0.75, 0.075, 3.75], [0.75, 0.075, 3.75], [0.75, 0.075, 3.75], [2, 0.2, 12]]);
  // agy's `agy models` ids carry the level: every one of the Cloud project's is priced, at its base model's price.
  const levels = { 'gemini-4-carbon': ['low', 'medium', 'high'], 'gemini-4-neon': ['low', 'medium', 'high', 'xhigh'], 'gemini-4-hydrogen': ['low', 'medium', 'high'], 'gemini-4-argon': ['low', 'medium', 'high'],
    'gemini-3.8-flash': ['low', 'medium', 'high'], 'gemini-3.7-flash': ['low', 'medium', 'high'], 'gemini-3.6-flash': ['low', 'medium', 'high'], 'gemini-3.1-pro': ['low', 'high'] };
  for (const [base, ls] of Object.entries(levels)) for (const l of ls) assert.deepEqual(std(`${base}-${l}`), std(base), `${base}-${l}`);
  assert.equal(agyPriced('gemini-3.7-flash-high', 'cloud'), true);
  assert.equal(agyPriced('gemini-pro-orchestrator', 'cloud'), false, 'Orchestrator is on no price page: unpriced, never guessed');
  assert.equal(agyCost('gemini-pro-orchestrator', [M, M, M, M], DEC, 'cloud'), null);
  assert.match(AGY_PRICES_SOURCE.cloudUrl, /^https:\/\/cloud\.google\.com\/vertex-ai\//);
});

test('the two lists are kept apart: a key keeps the Gemini API table, a Cloud project the Cloud one', () => {
  // Only the Cloud page has these two.
  assert.equal(agyRates('gemini-3.7-flash', DEC), null);
  assert.equal(agyRates('gemini-3.1-pro', DEC), null);
  assert.equal(agyRates('gemini-3.1-pro-preview', DEC, 'cloud'), null, 'the Cloud table uses agy’s own id');
  // Only the API table has these.
  assert.equal(agyPriced('gemini-3.1-flash-lite', 'cloud'), false);
  assert.equal(agyPriced('gemini-3.1-flash-lite'), true);
  // The same id, the same price on both pages; what differs is the cache write on Carbon and Argon, which the Cloud page does not list.
  const late = Date.UTC(2027, 1, 1);
  assert.equal(agyRates('gemini-4-carbon', late).write, 5);
  assert.equal(agyRates('gemini-4-carbon', late, 'cloud').write, 4);
  assert.equal(agyRates('gemini-4-neon', late, 'cloud').write, 3.75);
  assert.equal(agyRates('gemini-3.7-flash', Date.UTC(2027, 0, 2), 'cloud').input, 1.5, 'Flash doubles on 2027-01-01 on the Cloud page too');
  assert.equal(agyCost('gemini-3.7-flash', [M, M, 0, M], DEC, 'cloud'), 0.75 + 0.075 + 3.75);
  assert.equal(agyCost('gemini-3.7-flash', [M, M, 0, M], DEC), null, 'a key is never priced from the Cloud table');
});

test('how a turn is billed: as noted when it ran, else the list that has its model, the API list first', () => {
  assert.equal(agyBillingOf('antigravity-default', 'cloud'), 'cloud', 'a turn noted as on a Cloud project');
  assert.deepEqual(['antigravity-default', 'antigravity-key-1', '', null].map((id) => agyBillingOf(id)), ['api', 'api', 'api', 'api'], 'a Google plan, a key, or a turn noted before billing was: the API list');
  assert.equal(agyBillingOf('antigravity-default', null, 'gemini-3.7-flash-high'), 'cloud', 'a turn noted before billing was, on a model only the Cloud list has');
  assert.equal(agyBillingOf('antigravity-default', 'api', 'gemini-4-neon'), 'api', 'what was noted wins');
  assert.deepEqual([agyBillingFor({ via: 'cloud' }), agyBillingFor({ via: 'google' }), agyBillingFor({ kind: 'key' }), agyBillingFor(null)], ['cloud', 'api', 'api', 'api']);
});
