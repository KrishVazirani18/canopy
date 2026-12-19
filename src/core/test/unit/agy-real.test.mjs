// Canopy against what real agy 1.5.29 said: every recording in fixtures/agy-*.jsonl (AGY-FIXTURES.md), played into the
// adapter, the session and the host. The other agy tests use a scripted stand-in; these replay the real lines, so a
// change in what Canopy assumes about agy fails here first. Nothing here starts agy.
//
//   - pure: the shapes agy reported (models, modes, thinking levels), prices, the saved chats a load replayed
//   - the session: one real turn per recording played back through AgySession (fake-agy.mjs `real: true` and
//     agy-replay.mjs), checking the events Canopy's window would get and the answers Canopy sent back
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFakeAgy, recordedCli } from '../fake-agy.mjs';
import { answerOf, exchanges, loadsOf, replayScript, rowsOf, sentIn } from '../agy-replay.mjs';
import { sleep, watch, within } from '../helpers.mjs';
import { AgySession } from '../../agy-session.mjs';
import * as A from '../../agy-adapter.mjs';
import { AgyService, cheapestModel, lowestEffort, modelsOf } from '../../agy-host.mjs';
import { agyCost, agyPriced } from '../../agy-prices.mjs';
import { agyPickerRow } from '../../../agy-chats.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-agy-real-')));
const home = path.join(root, 'home');
const work = path.join(root, 'work');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(work, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const open = [];
const fakes = [];
afterEach(async () => {
  for (const s of open.splice(0)) { try { await within(s.dispose({ graceMs: 50 }), 4000, 'dispose'); } catch { /* reported by the test itself */ } }
  const left = fakes.splice(0).flatMap((f) => f.alive());
  assert.equal(left.length, 0, 'every process a session started is gone once it is disposed');
});

// A chat on the fake, with `name`'s recorded turns played at each prompt.
function chat(name, opts = {}, script = {}) {
  const fake = createFakeAgy({ cli: recordedCli(), real: true, title: false, ...script });
  if (name) fake.script = replayScript(fake, name);
  fakes.push(fake);
  const s = new AgySession({
    cwd: work, agyPath: '/fake/agy', env: { PATH: '/usr/bin:/bin', HOME: home }, spawnFn: fake.spawnFn, execFn: fake.execFn,
    ...opts, timeouts: { restart: 15, secondPress: 0, limitsEvery: 1e9, ...opts.timeouts },
  });
  open.push(s);
  return { s, fake, w: watch(s) };
}
const until = async (cond, ms = 3000, label = 'condition') => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) assert.fail(`timed out waiting for ${label}`); await sleep(5); }
};
const idle = (w, from = 0) => w.waitFor((e) => e.kind === 'busy' && e.busy === false, { ms: 4000, from, label: 'busy:false' });
const ok = (fake) => assert.equal(fake.scriptError, null, `the replay itself failed: ${fake.scriptError?.stack}`);
const ask = async (s, w, action = 'allow', from = 0) => { const card = await w.waitFor('permission', { ms: 3000, from }); assert.equal(s.respond(card.id, { action }).ok, true); return card; };
const live = (w) => w.events.filter((e) => !/delta|^busy$|^send-state$/.test(e.kind));
const commandsOf = (w) => w.all('meta').filter((e) => e.commands?.length).at(-1)?.commands ?? [];
const recordedClientAnswer = (name) => rowsOf(name).filter((r) => r.dir === 'out' && r.msg?.id === '1' && r.msg.result).map((r) => r.msg.result);

// ---- what agy reports when a session opens ----

test('session/new, as recorded: one model with its thinking levels beside it, four modes, the older lists with the level in each id', () => {
  const made = answerOf('init', 'session/new').result;
  const s = A.settingsOf(made);
  // The model option is the model; the level is its own option. The older `models` list folds the level into each id.
  assert.deepEqual([s.model, s.effort, s.mode], ['gemini-4-hydrogen', 'high', 'default']);
  assert.deepEqual(s.models.map((m) => m.id), ['gemini-4-hydrogen']);
  assert.deepEqual(s.efforts.map((e) => [e.id, e.name]), [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra']]);
  assert.deepEqual(s.modes.map((m) => m.id), ['default', 'accept-edits', 'auto', 'plan']);
  assert.deepEqual(s.ids, { model: 'model', effort: 'thought_level', mode: 'mode' });
  assert.deepEqual(made.models.availableModels.map((m) => m.modelId), ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low']);
  assert.equal(made.models.currentModelId, 'gemini-4-hydrogen-high');
  assert.equal(made._meta.antigravity.tier.id, 'free-tier');
  const ev = A.initEvent({ init: answerOf('init', 'initialize').result, session: made, cwd: '/tmp/agy-rec-init' });
  assert.deepEqual([ev.model, ev.effort, ev.mode, ev.version, ev.agentName], ['gemini-4-hydrogen', 'high', 'default', '1.5.29', 'Antigravity ACP Server']);
  assert.deepEqual(ev.efforts.map((e) => e.id), ['low', 'medium', 'high', 'xhigh']);
});

test('the model picker row from the recorded session: one model, its levels known, the default high', () => {
  const rows = modelsOf(answerOf('init', 'session/new').result);
  assert.equal(rows.length, 1, 'the suffixed ids of the older list are not models of their own');
  assert.deepEqual([rows[0].value, rows[0].displayName, rows[0].isDefault, rows[0].effortsKnown, rows[0].supportedEffortLevels, rows[0].defaultEffort], ['gemini-4-hydrogen', 'Gemini 4 Hydrogen', true, true, ['low', 'medium', 'high', 'xhigh'], 'high']);
  const row = agyPickerRow(rows[0]);
  assert.deepEqual([row.engine, row.maker, row.supportsEffort, row.effortsKnown], ['antigravity', 'google', true, true]);
  assert.equal(cheapestModel(rows), 'gemini-4-hydrogen');
  assert.equal(lowestEffort(answerOf('init', 'session/new').result.configOptions[1].options.map((o) => o.value)), 'low');
});

test('`agy models` lists the same four ids the older list has, and every one is priced as gemini-4-hydrogen', () => {
  const cli = recordedCli();
  const ids = cli.models.stdout.trim().split('\n').map((l) => l.split('\t')[0]);
  assert.deepEqual(ids, answerOf('init', 'session/new').result.models.availableModels.map((m) => m.modelId));
  assert.equal(cli['login --status'].exit, 0);
  const at = Date.UTC(2026, 11, 11);
  for (const id of [...ids, 'gemini-4-hydrogen']) { assert.equal(agyPriced(id), true, id); assert.equal(agyCost(id, [1e6, 1e6, 0, 1e6], at), agyCost('gemini-4-hydrogen', [1e6, 1e6, 0, 1e6], at), id); }
  // A real turn: agy's usage (input without the cached reads, output with the thinking) at the list price.
  const usage = answerOf('read', 'session/prompt').result.usage;
  assert.deepEqual([usage.inputTokens, usage.cachedReadTokens, usage.outputTokens, usage.totalTokens], [13003, 8770, 124, 21897]);
  assert.equal(usage.totalTokens, usage.inputTokens + usage.cachedReadTokens + usage.outputTokens, 'the total counts all three');
  assert.ok(Math.abs(agyCost('gemini-4-hydrogen-high', [usage.inputTokens, usage.cachedReadTokens, 0, usage.outputTokens], at) - (13003 * 1.5 + 8770 * 0.075 + 124 * 7.5) / 1e6) < 1e-12);
});

// ---- the settings agy takes ----

test('settings on the wire, against what agy took and refused (agy-config.jsonl)', async () => {
  const taken = sentIn('config', 'session/set_config_option').filter((p, i) => answerOf('config', 'session/set_config_option', i)?.result).map((p) => `${p.configId}=${p.value}`);
  for (const t of ['model=gemini-4-hydrogen', 'thought_level=low', 'thought_level=xhigh', 'mode=accept-edits', 'mode=auto', 'mode=plan']) assert.ok(taken.includes(t), `agy took ${t}`);
  const { s, fake, w } = chat('text', { permissionMode: 'acceptEdits' }, { holdTurns: true });
  await s.set('effort', 'xhigh');
  s.send('hello');
  await until(() => fake.sent('session/prompt').length === 1);
  assert.deepEqual(fake.sent('session/set_config_option').map((m) => `${m.params.configId}=${m.params.value}`), ['mode=accept-edits', 'thought_level=xhigh'], 'Accept Edits is agy\'s own accept-edits; the level is its thought_level');
  fake.last.playText();
  await idle(w);
  // What agy refuses (-32602) never goes out: a level the model lacks, a model agy does not list, the older id with the level in it.
  assert.equal((await s.set('effort', 'no-such-level')).ok, false);
  assert.equal((await s.set('effort', 'max')).ok, false);
  assert.equal((await s.set('model', 'gemini-4-hydrogen-high')).ok, false, 'the older list\'s id is not the model option\'s');
  assert.equal((await s.set('model', 'no-such-model')).ok, false);
  await sleep(30);
  assert.equal(fake.sent('session/set_config_option').length, 2);
  assert.equal(fake.sent('session/set_model').length, 0);
});

test('Full Access has no mode in agy: none is sent (yolo and auto_edit are refused as unknown), and every card is a yes here', async () => {
  const refused = sentIn('config', 'session/set_mode').filter((p, i) => answerOf('config', 'session/set_mode', i)?.error).map((p) => p.modeId);
  assert.deepEqual(refused, ['auto_edit', 'yolo', 'no-such-mode']);
  assert.equal(answerOf('config', 'session/set_mode', 4).error.message, 'Unknown mode: auto_edit');
  const { s, fake, w } = chat('command-allow', { permissionMode: 'bypassPermissions', allowBypass: true });
  s.send('Run this exact shell command: ls');
  await idle(w);
  ok(fake);
  assert.equal(w.of('permission').length, 0, 'no card in Full Access');
  assert.deepEqual(fake.replayed.map((r) => r.reply), [{ outcome: { outcome: 'selected', optionId: 'allow' } }]);
  assert.equal(fake.sent('session/set_config_option').filter((m) => m.params.configId === 'mode').length, 0, 'agy stays in default');
});

// ---- a turn, as agy told it ----

test('text: the reply, the title agy gave mid-turn, the context size and the token counts', async () => {
  const { s, fake, w } = chat('text');
  s.send('Reply with exactly: OK');
  await idle(w);
  ok(fake);
  const end = w.find('turn-end');
  assert.deepEqual([end.subtype, end.text, end.stopReason, end.model], ['success', 'OK', 'end_turn', 'gemini-4-hydrogen']);
  assert.deepEqual(end.turnUsage, { inputTokens: 10806, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, thinkingTokens: 0, webSearchRequests: 0 });
  assert.deepEqual([end.contextTokens, end.contextWindow], [10808, 1048576]);
  assert.equal(w.find((e) => e.kind === 'meta' && e.title).title, 'Acknowledge Test Instruction');
  assert.equal(w.find('init').effort, 'high');
  assert.deepEqual(commandsOf(w).map((c) => c.name).slice(0, 2), ['goal', 'compact']);
});

test('thinking: agy counts the thinking in its tokens but sends none of it at a low level', async () => {
  const { s, fake, w } = chat('thinking');
  s.send('A bat and a ball cost 1.10 in total…');
  await idle(w);
  ok(fake);
  assert.equal(w.of('thinking').length + w.of('thinking-delta').length, 0);
  const end = w.find('turn-end');
  assert.equal(end.text, '0.05');
  assert.deepEqual([end.turnUsage.outputTokens, end.turnUsage.thinkingTokens], [233, 228], 'the output includes the thinking');
});

test('a read is a row with its result and no question; the next message of agy is its own', async () => {
  const { s, fake, w } = chat('read');
  s.send('Read the file notes.txt…');
  await idle(w);
  ok(fake);
  const start = w.find('tool-start');
  assert.deepEqual([start.name, start.input], ['Read', { file_path: '/tmp/agy-rec-read/notes.txt' }]);
  assert.deepEqual([w.find('tool-result').content, w.find('tool-result').isError], ['Showing lines 1-1 of 1\n1: hello', false]);
  assert.equal(w.of('permission').length, 0, 'agy asks about nothing it only reads');
  assert.equal(fake.received.filter((m) => m.method === 'fs/read_text_file').length, 0);
  assert.equal(w.find('turn-end').text, 'hello');
});

test('search: this account has no search tools, so the turn is words only', async () => {
  const { s, fake, w } = chat('search');
  s.send('Using your search tools…');
  await idle(w);
  ok(fake);
  assert.equal(w.of('tool-start').length, 0);
  assert.match(w.find('turn-end').text, /do not have local file or content search tools/);
  assert.equal(w.all('assistant-text').length, 1, 'chunks of one message are one message');
});

test('a command: the card shows the command alone, allow goes back as agy\'s own option, the result is what it printed', async () => {
  const { s, fake, w } = chat('command-allow');
  s.send('Run this exact shell command: ls\nThen reply with exactly: DONE');
  const card = await ask(s, w);
  assert.deepEqual([card.toolName, card.input, card.reason, card.hasSuggestions], ['Bash', { command: 'ls' }, null, false], 'a title that is the command says nothing more');
  await idle(w);
  ok(fake);
  assert.deepEqual(fake.replayed.map((r) => r.reply), recordedClientAnswer('command-allow'));
  const result = w.find('tool-result');
  assert.deepEqual([result.content, result.isError, result.structured.exitCode], ['notes.txt\ttodo.md\r\n', false, 0], 'agy\'s "Command exited with code 0." lead is not part of the output');
  assert.equal(w.find('turn-end').text, 'DONE');
});

test('a command that is denied: the row says it was not run, and agy ends the turn without a word', async () => {
  const { s, fake, w } = chat('command-deny');
  s.send('Run this exact shell command: touch denied.txt');
  await ask(s, w, 'deny');
  await idle(w);
  ok(fake);
  assert.deepEqual(fake.replayed.map((r) => r.reply), recordedClientAnswer('command-deny'));
  const result = w.find('tool-result');
  assert.deepEqual([result.isError, result.declined, result.content], [true, true, 'Not approved, so it did not run.']);
  const end = w.find('turn-end');
  assert.deepEqual([end.subtype, end.isError, end.text], ['success', false, ''], 'a denial is not a failed turn');
});

test('an edit: the row has the change from its first line (edit_file carries Target and Replacement), the card the same', async () => {
  const { s, fake, w } = chat('edit');
  s.send('In notes.txt, change the word hello to goodbye…');
  const card = await ask(s, w);
  assert.deepEqual([card.toolName, card.input, card.blockedPath, card.reason], ['Edit', { file_path: '/tmp/agy-rec-edit/notes.txt', old_string: 'hello', new_string: 'goodbye' }, '/tmp/agy-rec-edit/notes.txt', null]);
  await idle(w);
  ok(fake);
  assert.deepEqual(w.find('tool-start').input, card.input, 'the row was drawn with the change, not empty');
  assert.deepEqual(fake.replayed.map((r) => r.reply), recordedClientAnswer('edit'));
  assert.deepEqual([w.find('tool-result').content, w.find('tool-result').isError], ['File updated', false]);
});

test('a new file: a Write row with its content, asked about and allowed', async () => {
  const { s, fake, w } = chat('write');
  s.send('Create a new file named greeting.txt…');
  const card = await ask(s, w);
  assert.deepEqual([card.toolName, card.input], ['Write', { file_path: '/tmp/agy-rec-write/greeting.txt', content: 'hi there\n' }]);
  await idle(w);
  ok(fake);
  assert.equal(w.find('tool-result').content, 'File created');
});

test('an MCP tool: named as Claude names one, asked about with its arguments, its text as the result', async () => {
  const { s, fake, w } = chat('mcp');
  s.send('Call the echo tool of the echo MCP server…');
  const card = await ask(s, w);
  assert.deepEqual([card.toolName, card.input, card.mcpServer], ['mcp__echo__echo', { text: 'canopy' }, 'echo']);
  await idle(w);
  ok(fake);
  assert.deepEqual(w.all('tool-start').map((e) => e.name), ['Read', 'mcp__echo__echo'], 'agy first read the tool\'s description file');
  assert.equal(w.all('tool-result').at(-1).content, 'echo: canopy');
  assert.equal(w.find('turn-end').text, 'echo: canopy');
});

test('a sub-agent: one Agent row that is done at once, then agy\'s words in two messages', async () => {
  const { s, fake, w } = chat('subagent');
  s.send('Use a sub-agent…');
  await idle(w);
  ok(fake);
  const start = w.find('tool-start');
  assert.deepEqual([start.name, start.input.subagent_type, start.input.prompt.startsWith('Read the file')], ['Agent', 'File Reader', true]);
  assert.equal(w.find('tool-result').isError, false);
  assert.equal(w.all('assistant-text').length, 2);
  assert.equal(w.of('tool-start').length, 1, 'no child session, no steps of the sub-agent');
});

test('a question: agy asks in words and ends the turn, so there is no card and your next message answers', async () => {
  const { s, fake, w } = chat('question');
  s.send('Before anything else, use your tool for asking the user a question…');
  await idle(w);
  ok(fake);
  assert.equal(w.of('permission').length, 0, 'nothing for the window to answer');
  const row = w.find('tool-start');
  assert.deepEqual([row.name, row.input.questions[0].options.map((o) => o.label)], ['AskUserQuestion', ['world', 'there']]);
  assert.deepEqual([w.find('tool-result').isError, w.find('tool-result').interrupted ?? false], [false, false]);
  const end = w.find('turn-end');
  assert.deepEqual([end.subtype, end.interrupted], ['success', false]);
  assert.match(end.text, /Which word should be added to notes\.txt\?\n- \[1\] world\n- \[2\] there/);
});

test('Plan mode: agy writes its plan to a file of its own without asking, and the plan card holds what it wrote', async () => {
  const { s, fake, w } = chat('plan', { permissionMode: 'plan' });
  s.send('I want a second line, world, added to notes.txt…');
  await idle(w);
  ok(fake);
  assert.deepEqual(fake.sent('session/set_config_option').map((m) => `${m.params.configId}=${m.params.value}`), ['mode=plan']);
  assert.equal(w.of('permission').filter((p) => p.type !== 'plan').length, 0, 'writing the plan is not asked about');
  const card = w.find((e) => e.kind === 'permission' && e.type === 'plan');
  assert.match(card.input.plan, /^# Add Second Line to notes\.txt\n\n## Goal Description/);
  assert.match(card.input.plan, /Append `world` on a new line after `hello`/);
  assert.equal(w.of('thinking').length, 1, 'at this level agy sent its thinking');
});

test('Stop: session/cancel, the words so far kept, a turn that is interrupted and says so', async () => {
  const { s, fake, w } = chat('interrupt');
  s.send('Count from 1 to 500, one number per line, and nothing else.');
  await until(() => w.all('text-delta').map((e) => e.text).join('').includes('\n17\n'), 3000, 'the first words');
  await s.interrupt();
  await idle(w);
  ok(fake);
  assert.equal(fake.sent('session/cancel').length, 1);
  const end = w.find('turn-end');
  assert.deepEqual([end.subtype, end.interrupted, end.isError, end.stopReason], ['interrupted', true, false, 'cancelled']);
  assert.equal(w.all('assistant-text').at(-1).aborted, true);
  assert.match(w.all('assistant-text').at(-1).text, /^1\n2\n3\n/);
});

test('steering: agy answers the first prompt end_turn at once and goes on writing; one turn, ended by the second prompt\'s answer', async () => {
  const { s, fake, w } = chat('steer');
  const one = s.send('Count from 1 to 400, one number per line, and nothing else.');
  await until(() => w.all('text-delta').map((e) => e.text).join('').includes('\n22\n'), 3000, 'the first words');
  const two = s.send('Stop counting. Reply with exactly: STEERED');
  await idle(w);
  ok(fake);
  assert.deepEqual(w.all('turn-end').map((e) => e.subtype), ['success'], 'the first prompt\'s answer ends nothing');
  const end = w.find('turn-end');
  assert.deepEqual(end.userUuids, [one.id, two.id]);
  assert.match(end.text, /STEERED$/);
  const said = w.all('assistant-text').map((e) => e.text).join('');
  assert.match(said, /^1\n2\n3\n/);
  assert.match(said, /\n399\n400\n*STEERED$/, 'agy did not stop counting');
  assert.equal(end.turnUsage.outputTokens, 1538, 'the usage is the second prompt\'s, which holds both');
  assert.equal(fake.sent('session/prompt').length, 2);
});

test('an image goes as an ACP image block and agy answers about it', async () => {
  const sent = exchanges('image', 'session/prompt')[0].params.prompt;
  const { s, fake, w } = chat('image');
  s.send(sent[0].text, [{ mediaType: sent[1].mimeType, data: sent[1].data }]);
  await idle(w);
  ok(fake);
  assert.deepEqual(fake.sent('session/prompt')[0].params.prompt, sent, 'the same blocks the recording sent');
  assert.equal(w.find('turn-end').text, 'Red');
});

test('the system prompt goes in _meta.antigravity.systemPrompt.append, the shape the recording sent', async () => {
  const recorded = exchanges('system-prompt', 'session/new')[0].params;
  assert.deepEqual(Object.keys(recorded._meta.antigravity.systemPrompt), ['append']);
  const { s, fake, w } = chat('system-prompt');
  s.send('What is the code word for this chat?');
  await idle(w);
  ok(fake);
  const sent = fake.sent('session/new')[0].params;
  assert.deepEqual(Object.keys(sent._meta.antigravity), ['systemPrompt']);
  assert.equal(typeof sent._meta.antigravity.systemPrompt.append, 'string');
  assert.equal(fake.sent('session/prompt')[0].params.prompt[0].text.includes('canopy_instructions'), false, 'agy takes it, so the first prompt carries none');
  assert.equal(w.find('turn-end').text, 'TANGERINE');
});

test('commands: the list comes from agy, /compact goes as plain text and ends with no words, and a title can come after the turn', async () => {
  const { s, fake, w } = chat('commands');
  s.send('Reply with exactly: OK');
  await idle(w);
  const second = s.send('/compact');
  await until(() => w.all('turn-end').length === 2, 3000, 'the second turn');
  await idle(w, w.indexOf(w.all('turn-end')[0]));
  ok(fake);
  assert.deepEqual(fake.sent('session/prompt').map((m) => m.params.prompt[0].text), ['Reply with exactly: OK', '/compact']);
  assert.ok(commandsOf(w).some((c) => c.name === 'compact'));
  const ends = w.all('turn-end');
  assert.deepEqual([ends[1].subtype, ends[1].text], ['success', ''], 'a compaction says nothing');
  assert.equal(ends[1].userUuid, second.id);
  // agy sent the title around the first turn's answer: it names the chat and starts no turn of its own.
  assert.equal(w.find((e) => e.kind === 'meta' && e.title).title, 'Acknowledge System Instruction');
  assert.equal(ends.length, 2);
});

// ---- saved chats ----

test('every chat agy replayed on a load is a chat Canopy can show: your messages by place, agy\'s ids on its words, every turn ended', () => {
  const every = loadsOf('load');
  assert.equal(every.length, 19);
  // A chat that is not saved: load answers -32002 "Session not found", which is what the session reads as gone.
  assert.deepEqual([every.at(-1).error.code, every.at(-1).error.message], [-32002, 'Session not found: 00000000-0000-0000-0000-000000000000']);
  assert.match(every.at(-1).error.message, /not found/);
  const loads = every.filter((l) => !l.error);
  assert.equal(loads.length, 18);
  for (const l of loads) {
    assert.ok(l.updates.length, l.sessionId);
    // A message can arrive in several chunks ("/plan" then " I want…"): one message is a run of user chunks.
    const users = l.updates.filter((p, i) => p.update.sessionUpdate === 'user_message_chunk' && l.updates[i - 1]?.update.sessionUpdate !== 'user_message_chunk');
    assert.ok(l.updates.every((p) => p.update.sessionUpdate !== 'user_message_chunk' || p.update.messageId == null), 'agy gave no ids to your messages');
    const events = A.savedHistory(l.updates, l.sessionId);
    assert.ok(!events.some((e) => e.kind === 'raw'), l.sessionId);
    assert.deepEqual(events.filter((e) => e.kind === 'user-text').map((e) => e.uuid), users.map((_, i) => `${l.sessionId}#${i + 1}`));
    const ended = events.filter((e) => e.kind === 'turn-end').length;
    assert.ok(ended >= 1 && ended <= users.length, 'every answer is closed (two steered messages are one answer)');
    assert.ok(events.every((e) => e.kind !== 'user-text' || e.text.length > 0));
    for (const e of events.filter((x) => x.kind === 'assistant-text')) assert.match(e.messageId ?? 'step-0', /^step-\d+$|^turn-\d+:m\d+$/);
  }
  // What the replay holds for the rows that need a second look.
  const by = (cwd) => { const l = loads.find((x) => x.cwd === cwd); assert.ok(l, cwd); return A.savedHistory(l.updates, l.sessionId); };
  assert.deepEqual(by('/tmp/agy-rec-command-deny').filter((e) => e.kind === 'tool-result').map((e) => e.isError), [true]);
  assert.deepEqual(by('/tmp/agy-rec-question').filter((e) => e.kind === 'tool-result').map((e) => [e.isError, e.content]), [[false, '']], 'agy marks the unanswered question failed; it was asked, not broken');
  assert.equal(by('/tmp/agy-rec-plan').filter((e) => e.kind === 'thinking').length, 1);
  assert.deepEqual(by('/tmp/agy-rec-edit').filter((e) => e.kind === 'tool-start').map((e) => e.input), [{ file_path: '/tmp/agy-rec-edit/notes.txt', old_string: 'hello', new_string: 'goodbye' }]);
  assert.equal(by('/tmp/agy-rec-image')[0].text, 'What colour is this picture? Reply with one word.');
});

test('a fork kept the whole chat: the copy replays what its original did, and fork points are agy\'s step ids', () => {
  const fork = loadsOf('fork')[0];
  const original = loadsOf('load').find((l) => l.cwd === '/tmp/agy-rec-steer');
  const words = (l) => A.savedHistory(l.updates, l.sessionId).filter((e) => ['user-text', 'assistant-text', 'turn-end'].includes(e.kind)).map((e) => [e.kind, e.text]);
  assert.equal(fork.sessionId !== original.sessionId, true);
  assert.deepEqual(words(fork), words(original));
  assert.equal(words(fork).filter(([k]) => k === 'user-text').length, 2, 'both of your messages came along');
  const events = A.savedHistory(original.updates, original.sessionId);
  const at = events.findIndex((e) => e.kind === 'user-text' && e.uuid.endsWith('#2'));
  const point = A.forkPoint(original.updates, events, at);
  assert.equal(point.messageId, 'step-1', 'the reply before your second message, by agy\'s id');
});

test('resume answers like a session does, with no replay; a chat that is not saved is an error that names session/load', () => {
  const rows = exchanges('resume', 'session/resume');
  assert.ok(rows[0].answer.result.sessionId);
  assert.ok(!rowsOf('resume').some((r) => r.msg?.params?.update?.sessionUpdate === 'user_message_chunk'), 'no replay');
  assert.deepEqual([rows[1].answer.error.code, rows[1].answer.error.message], [-32603, 'Failed to read session 00000000-0000-0000-0000-000000000000; retry, or load it with session/load']);
  assert.deepEqual(exchanges('fork', 'session/fork')[1].answer.error, { code: -32002, message: 'Session not found: 00000000-0000-0000-0000-000000000000' });
});

test('a reopened chat starts at agy\'s default level again: what you chose is sent again before the next prompt', async () => {
  const sid = 'saved-1';
  const updates = loadsOf('load')[0].updates.map((p) => ({ ...p, sessionId: sid }));
  const { s, fake, w } = chat(null, { resume: sid, effort: 'low' }, { known: [sid], historyOf: { [sid]: updates } });
  await s.warm();
  assert.equal(fake.sent('session/load').length, 1);
  assert.equal(answerOf('load', 'session/load').result.configOptions.find((o) => o.id === 'thought_level').currentValue, 'high', 'the recording: a load answers with the default level');
  const history = await s.history();
  assert.deepEqual(history.events.filter((e) => e.kind === 'user-text').map((e) => [e.text, e.uuid]), [['Reply with exactly: OK', `${sid}#1`]]);
  s.send('again');
  await until(() => fake.sent('session/prompt').length === 1);
  assert.ok(fake.sent('session/set_config_option').some((m) => m.params.configId === 'thought_level' && m.params.value === 'low'));
  await idle(w);
});

test('agy lists every saved chat whatever folder it is asked about; asked about one, Canopy keeps that folder\'s', async () => {
  const listed = exchanges('list', 'session/list');
  const all = listed[0].answer.result.sessions;
  assert.equal(listed[1].answer.result.sessions.length, all.length, 'agy ignored cwd: /tmp gave the same list as /tmp/agy-rec-text');
  assert.equal(all.length, 18);
  assert.deepEqual(Object.keys(all[0]).sort(), ['cwd', 'sessionId', 'title', 'updatedAt']);
  const fake = createFakeAgy({ cli: recordedCli(), sessions: all });
  fakes.push(fake);
  const svc = new AgyService({ agyPath: '/fake/agy', env: { HOME: home, PATH: '/usr/bin' }, spawnFn: fake.spawnFn, execFn: fake.execFn, scratch: work, lingerMs: 10 });
  try {
    const every = await svc.listSessions({});
    assert.equal(every.sessions.length, 18);
    const one = await svc.listSessions({ cwd: '/tmp/agy-rec-text' });
    assert.deepEqual(one.sessions.map((x) => [x.cwd, x.title]), [['/tmp/agy-rec-text', 'Acknowledge Test Instruction']]);
    // /tmp is /private/tmp on a Mac, and agy may spell it either way. Windows has no such folder to spell twice.
    if (process.platform !== 'win32') assert.equal((await svc.listSessions({ cwd: '/private/tmp/agy-rec-text' })).sessions.length, 1, 'agy\'s /private spelling is the same folder');
    assert.equal((await svc.listSessions({ cwd: '/tmp/nowhere' })).sessions.length, 0);
  } finally { await svc.dispose?.(); await sleep(40); }
});
