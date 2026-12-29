import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chatStartMode, rememberPicks, savedPicks } from '../../../chat-picks.mjs';
import { lastCodexPicks } from '../../../codex-activity.mjs';
import { CodexSession } from '../../codex-session.mjs';
import { Session } from '../../session.mjs';
import { createFakeCodex, recordedModels } from '../fake-codex.mjs';
import { createFake } from '../fake-query.mjs';
import { watch } from '../helpers.mjs';

const id = '01a1e282-685c-7381-8055-19212d00bbc3';
const model = 'gpt-6.3-astra';

test('a cold resume restores the last actual turn and sends Medium even after another chat picks Max', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'canopy-picks-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = path.join(home, 'sessions', '2026', '12', '12');
  await mkdir(dir, { recursive: true });
  const lines = [
    ['turn_context', { model, effort: 'high' }],
    ['turn_context', { model, effort: 'medium', service_tier: 'default' }],
    ['event_msg', { type: 'thread_settings_applied', thread_settings: { model, effort: 'max', service_tier: 'priority' } }],
  ].map(([type, payload]) => JSON.stringify({ type, payload, timestamp: new Date().toISOString() }));
  await writeFile(path.join(dir, 'rollout-' + id + '.jsonl'), lines.join('\n') + '\n');
  const picks = await lastCodexPicks(home, id);
  assert.deepEqual(picks, { model, effort: 'medium', fast: false });
  const first = rememberPicks(null, 'codex', id, picks);
  const all = rememberPicks(first, 'codex', 'other', { model, effort: 'max', fast: true });
  assert.deepEqual(savedPicks(all, 'codex', 'other'), { model, effort: 'max', fast: true });
  assert.equal(savedPicks(all, 'claude', id), undefined);
  assert.equal(rememberPicks(all, 'codex', id, picks), null);
  const fake = createFakeCodex({ known: [id], models: [{ ...recordedModels()[0], id: model, model }] });
  const session = new CodexSession({ cwd: home, codexPath: '/fake/codex', env: { HOME: home }, spawnFn: fake.spawnFn,
    resume: id, ...savedPicks(JSON.parse(JSON.stringify(all)), 'codex', id) });
  try {
    const events = watch(session);
    session.send('test');
    await events.waitFor('turn-end', { ms: 4000 });
    const turn = fake.sent('turn/start')[0].params;
    assert.equal(turn.model, model);
    assert.equal(turn.effort, 'medium');
    assert.equal(turn.collaborationMode.settings.reasoning_effort, 'medium');
    assert.equal(turn.serviceTier, null);
    assert.equal(session.snapshot().settings.effort, 'medium');
  } finally { await session.dispose({ graceMs: 50 }); }
});

test('an explicit reset can forget a previous effort without losing the chat or changing Fast', () => {
  const all = rememberPicks({}, 'codex', id, { model, effort: 'max', fast: false });
  const reset = rememberPicks(all, 'codex', id, { model, fast: false });
  assert.deepEqual(savedPicks(reset, 'codex', id), { model, fast: false });
});

test('a cold Claude resume starts in its saved mode before the renderer or first message', async () => {
  const first = rememberPicks({}, 'claude', id, { permissionMode: 'auto' });
  const all = rememberPicks(first, 'claude', 'other', { permissionMode: 'default' });
  const picks = savedPicks(JSON.parse(JSON.stringify(all)), 'claude', id);
  const fake = createFake();
  const session = new Session({ cwd: tmpdir(), trusted: true, claudePath: '/usr/bin/true', queryFn: fake.queryFn,
    resume: id, permissionMode: chatStartMode(picks, { startMode: 'default' }) });
  try {
    assert.equal((await session.warm()).ok, true);
    assert.equal(fake.current.options.permissionMode, 'auto');
    assert.equal(session.snapshot().settings.permissionMode, 'auto');
  } finally { await session.dispose({ graceMs: 50 }); }
});

test('new and older chats can use the current default, and a provider handoff can carry its own mode', () => {
  const older = savedPicks({ [id]: { engine: 'claude', model: 'opus' } }, 'claude', id);
  assert.equal(chatStartMode(older, { startMode: 'auto' }), 'auto');
  assert.equal(chatStartMode(undefined, { startMode: 'auto' }), 'auto');
  assert.equal(chatStartMode({ permissionMode: 'default' }, { startMode: 'auto' }), 'default');
  assert.equal(chatStartMode({ permissionMode: 'default' }, { startMode: 'auto', handoffMode: 'plan' }), 'plan');
  const all = rememberPicks({}, 'claude', id, { model: 'opus', permissionMode: 'bypassPermissions' });
  assert.deepEqual(savedPicks(all, 'claude', id), { model: 'opus' });
});
