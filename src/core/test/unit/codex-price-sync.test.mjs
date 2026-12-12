import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createPriceLookup, parseCodexPrices } from '../../codex-price-sync.mjs';
import { AccountSpend } from '../../../account-spend.mjs';
import { CODEX_PRICES_SOURCE, codexRates, configureCodexPrices } from '../../codex-prices.mjs';

const url = CODEX_PRICES_SOURCE.url + '.md';
const day = new Date(2026, 11, 12).getTime();
const hour = 3600000;
const table = (name, model, input) => [
  name, '',
  '| Model | Short context output | Short context cached input | Short context input | Long context input | Short context 30m write |',
  '| --- | --- | --- | --- | --- | --- |',
  '| ' + model + ' | $40.00 | $0.35 | $' + input + ' | $16 | $21 |',
  '', '| Model | Input | Output | Cached input |', '| gpt-8-x | $4 | $1 | $0.01 |', '',
].join('\n');
const sheet = [
  table('### Standard pricing data', 'gpt-7-test', 7),
  table('### Fast pricing data', 'gpt-7-test', 12),
  table('### Ultrafast pricing data', 'gpt-7-test', 19),
  table('### Batch pricing data', 'gpt-7-test', 2),
  table('#### Flex', 'gpt-7-other', 3),
  table('### Grouped Pricing Table data', 'gpt-7-test', 1),
].join('\n');

test('uses named columns and exact tiers, never Batch or a different price table', () => {
  const rows = parseCodexPrices(sheet);
  assert.equal(rows.size, 4);
  assert.deepEqual(rows.get('gpt-7-test|default'), { input: 7, cached: 0.35, write: 21, output: 40 });
  assert.equal(rows.get('gpt-7-test|priority').input, 12);
  assert.equal(rows.get('gpt-7-test|ultrafast').input, 19);
  assert.ok(!rows.has('gpt-7-test|flex'));
  assert.equal(rows.get('gpt-7-other|flex').input, 3);
  for (const bad of ['offline', sheet.split('#### Flex')[0], sheet.replace('$7 ', '$0 '),
    sheet.replace('$7 ', '$7oops '), sheet.replace('Short context input', 'Changed'), sheet + '\n' + sheet]) {
    assert.throws(() => parseCodexPrices(bad));
  }
});

test('coalesces requests, backfills new prices and preserves historical changes across restarts', async () => {
  let time = day + hour, data = sheet, saved, changed = 0;
  const requests = [];
  const make = () => createPriceLookup({
    bundled: codexRates, url, cached: structuredClone(saved), now: () => time, changed: () => changed++,
    save: (cache) => { saved = cache; }, fetch: async (...args) => { requests.push(args); return new Response(data); },
  });
  const read = make();
  assert.equal(read('gpt-7-test', 'priority', day - hour), null);
  assert.equal(read('gpt-6.3-astra', 'default', day).input, 8);
  await tick();
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], 'https://developers.openai.com/api/docs/pricing.md');
  assert.equal(requests[0][1].credentials, 'omit');
  assert.equal(requests[0][1].redirect, 'error');
  assert.equal(changed, 1);
  assert.equal(read('gpt-7-test', 'priority', day - hour).input, 12);
  assert.equal(read('gpt-7-test', 'flex', day), null);
  assert.equal(make()('gpt-7-test', 'default', day).input, 7);
  assert.equal(requests.length, 1);
  time += 24 * hour;
  data = sheet.replace('$7 ', '$9 ');
  assert.equal(read('gpt-7-test', 'default', time).input, 7);
  await tick();
  const restart = make();
  assert.equal(restart('gpt-7-test', 'default', day).input, 7);
  assert.equal(restart('gpt-7-test', 'default', time).input, 9);
  assert.equal(changed, 2);
  assert.equal(requests.length, 2);
});

test('offline, oversized and invalid responses keep last good rates and throttle retries', async () => {
  let time = day, calls = 0, saves = 0;
  const answers = [new Response(sheet), new Response('unavailable', { status: 503 }), new Response('x'.repeat(524289)), new Response('schema changed')];
  const read = createPriceLookup({ bundled: codexRates, url, now: () => time, save: () => saves++,
    fetch: async () => { const res = answers[calls++]; if (!res) throw new Error('offline'); return res; } });
  read('gpt-7-test', 'default', time);
  await tick();
  for (let i = 1; i <= 4; i++) {
    time += hour / 4;
    read('gpt-unknown', 'default', time);
    await tick();
    assert.equal(read('gpt-unknown', 'default', time), null);
    assert.equal(read('gpt-7-test', 'default', time).input, 7);
    assert.equal(read('gpt-6.3-astra', 'priority', time).input, 16);
    assert.equal(calls, i + 1);
    assert.equal(saves, 1);
  }
});

test('a discovered model reprices recorded account and chat tokens without another turn', async () => {
  let saved;
  configureCodexPrices({ now: () => day, fetch: async () => new Response(sheet), save: (s) => { saved = s; } });
  const spend = new AccountSpend({ now: () => day, defaultAccount: () => 'me' });
  for (const model of ['gpt-6.3-astra', 'gpt-7-test']) {
    spend.addTurn('chat', 'me', { model, tier: 'priority', usage: { inputTokens: 1000000 } }, day);
  }
  assert.deepEqual(spend.codexChat('chat'), { amount: 16, unpriced: 1000000 });
  await tick();
  assert.deepEqual(spend.codexChat('chat'), { amount: 28, unpriced: 0 });
  assert.equal(spend.codex('me').today, 28);
  assert.equal(spend.codex('me').unpriced, undefined);
  configureCodexPrices({ cached: saved, now: () => day });
  assert.equal(codexRates('gpt-7-test-2026-12-10', 'priority', day).input, 12);
});
