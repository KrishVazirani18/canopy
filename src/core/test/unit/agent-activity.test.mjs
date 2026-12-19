import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentSteps } from '../../../workflows.mjs';
import { CodexSession } from '../../codex-session.mjs';
import * as adapter from '../../codex-adapter.mjs';

test('Claude sends only the selected step, joining parallel calls to their results by id', async t => {
  const configDir = await mkdtemp(path.join(os.tmpdir(), 'canopy-agent-steps-'));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  // The folder Claude Code keeps /project's chats in: -project, and D--project on Windows (the drive is part of it).
  const dir = path.join(configDir, 'projects', path.resolve('/project').replace(/[^a-zA-Z0-9]/g, '-'), 'session', 'subagents');
  await mkdir(dir, { recursive: true });
  const call = (id, name, input) => ({ type: 'tool_use', name, id, input });
  const rows = [
    ['assistant', [call('a', 'Bash', { description: 'Check fit', command: 'check-fit' }), call('b', 'Read', { file_path: 'notes.md' })]],
    ['user', [{ type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'read-output' }, { type: 'image', source: { data: 'private-pixels' } }] }]],
    ['user', [{ type: 'tool_result', tool_use_id: 'a', content: 'bad-fit', is_error: true }]],
    ['assistant', [call('c', 'Bash', { command: 'sleep 1' }), call('d', 'StructuredOutput', {})]],
  ];
  await writeFile(path.join(dir, 'agent-child.jsonl'), rows.map(([type, content], i) => JSON.stringify({
    type, timestamp: new Date(1000 * (i + 1)).toISOString(), message: { content },
  })).join('\n') + '\n{"partial":');
  const read = detailId => agentSteps('/project', 'session', 'child', { configDir, detailId });
  const summary = await read();
  assert.deepEqual(summary.steps.map(s => s.id), ['a', 'b', 'c']);
  assert.equal(summary.startedAt, 1000);
  assert.equal(summary.detail, null);
  assert.doesNotMatch(JSON.stringify(summary), /read-output|private-pixels|check-fit/);
  assert.deepEqual((await read('a')).detail, { id: 'a', tool: 'Bash', input: { description: 'Check fit', command: 'check-fit' }, result: 'bad-fit', failed: true });
  assert.equal((await read('b')).detail.result, 'read-output\n[image]');
  assert.equal((await read('c')).detail.result, undefined);
  assert.equal((await read('unknown')).detail, null);
  assert.equal(await agentSteps('/project', 'other', 'child', { configDir }), null);
});

test('Codex merges saved and live child tool calls once and never reads another child on its behalf', async () => {
  const reads = [];
  const session = {
    agents: { has: id => id === 'child', isRunning: () => true },
    A: adapter, t: {}, turn: [
      { agentId: 'sibling', kind: 'tool-start', id: 'foreign', name: 'Bash', input: { command: 'foreign' } },
      { agentId: 'child', kind: 'tool-start', id: 'command', at: 2500, name: 'Bash', input: { command: 'pwd' } },
    ],
    q: { request: async (method, { threadId }) => {
      reads.push([method, threadId]);
      return { data: [{ id: 'turn', status: 'inProgress', startedAt: 1, items: [
        { type: 'commandExecution', id: 'command', command: 'pwd', aggregatedOutput: '/project', status: 'completed', exitCode: 0 },
        { type: 'reasoning', id: 'internal', summary: ['private'], content: [] },
      ] }] };
    } },
  };
  const read = (id, detailId) => CodexSession.prototype.agentSteps.call(session, id, detailId);
  assert.equal(await read('unknown', 'foreign'), null);
  const { steps, detail } = await read('child', 'command');
  assert.deepEqual(reads, [['thread/turns/list', 'child']]);
  assert.deepEqual(steps.map(s => [s.id, s.at]), [['command', 2500]]);
  assert.equal(detail.input.command, 'pwd');
  assert.match(detail.result, /\/project/);
  session.q = null;
  assert.equal((await read('child', 'command')).detail.result, undefined);
  session.tails = new Map([['command', { text: 'Still working' }], ['foreign', { text: 'Hidden' }]]);
  assert.equal((await read('child', 'command')).detail.result, 'Still working');
  assert.equal((await read('child', 'foreign')).detail, null);
});
