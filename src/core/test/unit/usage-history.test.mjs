import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AgyActivity } from '../../../agy-activity.mjs';
import { readUsageHistory, usageHistoryReader } from '../../../usage-history.mjs';

test('local usage distinguishes Canopy activity, deduplicates replies, and keeps unpriced tokens', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'canopy-usage-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const claude = path.join(root, 'claude'), codex = path.join(root, 'codex');
  const project = path.join(claude, 'projects', '-Users-sam-code');
  const archive = path.join(codex, 'archived_sessions');
  await Promise.all([mkdir(project, { recursive: true }), mkdir(archive, { recursive: true })]);
  const now = Date.now(), timestamp = new Date(now - 250).toISOString();
  const write = (file, rows) => writeFile(file, `${rows.map(row => JSON.stringify({ timestamp, ...row })).join('\n')}\n`);
  const reply = (id, entrypoint, input, model = 'claude-sonnet-5') => ({ type: 'assistant', entrypoint, message: { id, model, usage: { input_tokens: input, cache_read_input_tokens: 10, output_tokens: 20 } } });
  const token = { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 80, cached_input_tokens: 30, output_tokens: 20 }, total_token_usage: { total_tokens: 100 } } } };
  await Promise.all([
    write(path.join(project, 'known.jsonl'), [reply('known-msg', 'sdk-ts', 10), reply('known-msg', 'sdk-ts', 40), reply('mixed-msg', 'cli', 5)]),
    write(path.join(project, 'other.jsonl'), [reply('external-msg', 'cli', 12, 'future-claude-model'), { ...reply('known-msg', 'cli', 1000), forkedFrom: {} }]),
    write(path.join(archive, 'canopy.jsonl'), [
      { type: 'session_meta', payload: { id: 'codex-chat', cwd: '/Users/sam/code', originator: 'canopy', model_provider: 'openai' } },
      { type: 'turn_context', payload: { model: 'future-codex-model' } }, token, token,
    ]),
  ]);
  const { rows } = await readUsageHistory({ claudeDirs: [claude, claude], codexHome: codex, canopyIds: { claude: ['known'] }, now });
  assert.equal(rows.filter(row => row.canopy).reduce((sum, row) => sum + row.tokens, 0), 170);
  assert.equal(rows.reduce((sum, row) => sum + row.tokens, 0), 247);
  assert.equal(rows.reduce((sum, row) => sum + row.unpriced, 0), 142);
  assert.equal(rows.find(row => row.engine === 'codex').cached, 30);
  assert.ok(rows.find(row => row.model === 'claude-sonnet-5' && row.canopy).cost > 0);
});

test('the background report shares a scan, caches it, and returns the requested date window', async () => {
  let scans = 0;
  const read = usageHistoryReader(() => { scans++; return {}; });
  const [left, right] = await Promise.all([read(), read()]);
  assert.equal(left, right);
  assert.equal(left.days, 7);
  assert.equal(await read(), left);
  assert.equal(scans, 1);
  const month = await read(false, 30);
  assert.equal(month.days, 30);
  assert.equal(scans, 2);
});

test('Antigravity history uses the recorded billing mode and counts each token once', async () => {
  const now = new Date(2026, 11, 20, 12).getTime();
  const day = 24 * 60 * 60_000;
  const ledger = new AgyActivity({ now: () => now });
  const model = 'gemini-3.7-flash';
  ledger.record({ chat: 'cloud-chat', model, to: now - 100, billing: 'cloud', usage: {
    inputTokens: 1_000_000, cacheReadInputTokens: 200_000, cacheCreationInputTokens: 100_000, outputTokens: 300_000, thinkingTokens: 180_000,
  } });
  ledger.record({ chat: 'key-chat', model, to: now - 200, billing: 'api', usage: {
    inputTokens: 50, cacheReadInputTokens: 10, cacheCreationInputTokens: 5, outputTokens: 35, thinkingTokens: 20,
  } });
  ledger.record({ chat: 'old-chat', model: 'gemini-pro-orchestrator', to: now - 12 * day, billing: 'cloud', usage: { inputTokens: 25, outputTokens: 10 } });
  ledger.record({ chat: 'future-chat', model, to: now + 100, billing: 'cloud', usage: { inputTokens: 5000 } });
  ledger.record({ chat: 'empty-chat', model: 'gemini-4-carbon', from: now - 1000, to: now - 500 });

  const read = usageHistoryReader(() => ({ agyTurns: ledger.turns(), now }));
  const week = await read();
  assert.deepEqual(week.rows, [{ day: '2026-12-20', engine: 'antigravity', model, canopy: true,
    cost: 1.965, tokens: 1_600_100, input: 1_300_065, cached: 200_010, unpriced: 100 }]);
  const month = await read(false, 30);
  assert.equal(month.rows.length, 2);
  assert.deepEqual(month.rows.find(row => row.model === 'gemini-pro-orchestrator'), {
    day: '2026-12-08', engine: 'antigravity', model: 'gemini-pro-orchestrator', canopy: true,
    cost: 0, tokens: 35, input: 25, cached: 0, unpriced: 35,
  });
});
