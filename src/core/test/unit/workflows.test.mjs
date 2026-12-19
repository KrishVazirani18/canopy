import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createAdapter } from '../../adapter.mjs';
import { rememberWorkflowRun, workflowAgents } from '../../../workflows.mjs';

test('each workflow reads its own agent journal during the run and from saved launch metadata', async (t) => {
  const configDir = await mkdtemp(path.join(os.tmpdir(), 'canopy-workflows-'));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const cwd = '/project';
  const bucket = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'); // as Claude Code names the folder: D--project on Windows
  const add = async (sessionId, taskId, runId, label, saved) => {
    const session = path.join(configDir, 'projects', bucket, sessionId);
    const dir = path.join(session, 'subagents', 'workflows', runId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'journal.jsonl'), JSON.stringify({ type: 'started', key: 'step-1', label }));
    if (saved) {
      await mkdir(path.join(session, 'workflows'), { recursive: true });
      await writeFile(path.join(session, 'workflows', runId + '.json'), JSON.stringify({ runId, taskId }));
    } else {
      const [launch] = createAdapter().adapt({ type: 'user', tool_use_result: { status: 'async_launched', taskId, runId },
        message: { content: [{ type: 'tool_result', tool_use_id: 'tool-' + taskId, content: 'Launched' }] } });
      rememberWorkflowRun(sessionId, launch.taskId, launch.workflowRunId);
    }
  };
  await add('first', 'old', 'wf_old', 'Check the report', true);
  await add('first', 'new', 'wf_new', 'Check the ZIP', false);
  await add('other', 'new', 'wf_other', 'Check the diagram', true);
  const labels = async (sessionId, taskId) => (await workflowAgents(cwd, sessionId, { taskId, configDir }))?.agents.map((a) => a.label);
  assert.deepEqual(await labels('first', 'new'), ['Check the ZIP']);
  assert.deepEqual(await labels('other', 'new'), ['Check the diagram']);
  assert.deepEqual(await labels('first', 'old'), ['Check the report']);
  assert.deepEqual(await labels('first', 'new'), ['Check the ZIP']);
  assert.equal(await labels('first', 'unrelated'), undefined);
});
