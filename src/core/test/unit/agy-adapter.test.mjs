// agy-adapter.mjs: `agy acp` traffic in, Canopy events out. Two groups of cases:
//  - every recording in fixtures/agy-*.jsonl (real traffic from agy, AGY-FIXTURES.md), fed the way a chat's session
//    would feed it: updates to adapt(), agy's requests to request(), each session/prompt response to endTurn(), and
//    what a session/load replayed to adaptHistory();
//  - lines written by hand in the shapes ACP v1 and the recordings use, for everything the recordings do not hold
//    and for input that is simply wrong.
// Nothing here starts agy or touches the network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as A from '../../agy-adapter.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const S = 'sess-1';
const MODEL = 'gemini-test-flash';

const kinds = (events) => events.map((e) => e.kind);
const of = (events, kind) => events.filter((e) => e.kind === kind);
const TOOLS = new Set(['tool-start', 'tool-result', 'tool-output']);

function chat(opts = {}) {
  const unknown = [];
  const a = A.createAdapter({ model: () => MODEL, sessionId: S, unknown: (label, keys) => unknown.push({ label, keys }), now: () => 1797000000000, ...opts });
  const feed = (...updates) => updates.flatMap((u) => a.adapt({ sessionId: S, update: u }));
  return { a, unknown, feed };
}
const say = (text) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const think = (text) => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
const user = (text) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
const call = (toolCallId, fields) => ({ sessionUpdate: 'tool_call', toolCallId, ...fields });
const update = (toolCallId, fields) => ({ sessionUpdate: 'tool_call_update', toolCallId, ...fields });
const usage = (used, size = 1048576) => ({ sessionUpdate: 'usage_update', used, size });
const ask = (toolCall, options, id = 0) => ({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId: S, toolCall, options } });
const OPTIONS = [
  { optionId: 'run-this-time', name: 'Allow', kind: 'allow_once' },
  { optionId: 'remember-this-command', name: 'Always allow', kind: 'allow_always', _meta: { 'agy.security.warning': { title: 'Careful', message: 'This lets every command like it run without asking.' } } },
  { optionId: 'stop-this-command', name: 'Deny', kind: 'reject_once' },
];

// ---- the recordings ----

const recordings = fs.readdirSync(FIXTURES).filter((f) => /^agy-.*\.jsonl$/.test(f)).sort();
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

// Feeds one recording the way a session would. Updates a session/load replays go to adaptHistory instead.
function play(name) {
  const rows = read(name);
  const unknown = [];
  const a = A.createAdapter({ model: () => MODEL, unknown: (label, keys) => unknown.push({ label, keys }) });
  const events = [];
  const requests = [];
  const ends = [];
  const histories = [];
  const prompts = new Set();
  const loads = new Map();
  let loading = null;
  for (const row of rows) {
    const m = row.msg;
    if (row.dir === 'out' && m?.method === 'session/prompt') prompts.add(m.id);
    if (row.dir === 'out' && m?.method === 'session/load') { loading = { id: m.id, sessionId: m.params?.sessionId, updates: [] }; loads.set(m.id, loading); }
    if (row.dir !== 'in' || !m) continue;
    if (m.method === 'session/update') {
      if (loading && m.params?.sessionId === loading.sessionId) { loading.updates.push(m.params); continue; }
      events.push(...a.adapt(m.params));
    } else if (typeof m.method === 'string' && m.id !== undefined) {
      const req = a.request(m);
      requests.push({ msg: m, req });
      if (req) events.push(...req.events);
    } else if (m.id !== undefined && prompts.has(m.id)) {
      const end = a.endTurn(m.error ? { error: m.error } : m.result);
      ends.push(end.at(-1));
      events.push(...end);
    } else if (m.id !== undefined && loads.has(m.id)) {
      const l = loads.get(m.id);
      histories.push({ ...l, ok: !m.error, events: A.adaptHistory(l.updates, { unknown: (label, keys) => unknown.push({ label, keys }) }) });
      loading = null;
    }
  }
  return { rows, events, requests, ends, histories, unknown, adapter: a };
}

test('the recordings are there, and every one is well formed', () => {
  assert.ok(recordings.length >= 2, `found ${recordings.join(', ')}`);
  for (const name of recordings) {
    const rows = read(name);
    assert.equal(rows[0].dir, 'note', `${name}: the first line is the note`);
    assert.match(rows[0].agy, /^\d+\.\d+\.\d+/, `${name}: the note names agy's version`);
    for (const r of rows.slice(1)) assert.ok(['out', 'in', 'in-text', 'cli'].includes(r.dir), `${name}: ${r.dir}`);
    const body = rows.map((r) => JSON.stringify(r)).join('\n');
    assert.doesNotMatch(body, /\/Users\/(?!test\b)[^/"]+/, `${name}: no real home folder`);
    assert.doesNotMatch(body, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/, `${name}: no email address`);
    assert.doesNotMatch(body, /\bya29\.|\bAIza[0-9A-Za-z_-]{30}|\beyJ[A-Za-z0-9_-]{10,}\./, `${name}: nothing token-shaped`);
  }
});

test('every recording replays: no adapter error, no update or request left unknown, every permission mapped', () => {
  for (const name of recordings) {
    const { events, requests, unknown, ends, rows } = play(name);
    assert.ok(!events.some((e) => e.kind === 'raw'), `${name}: nothing fell through as raw`);
    assert.deepEqual(unknown.filter((u) => !u.label.startsWith('agy/tool/')), [], `${name}: every update and request is known`);
    for (const { msg, req } of requests) {
      if (msg.method === 'session/request_permission' || msg.method === 'elicitation/create') {
        assert.ok(req, `${name}: ${msg.method} became a card`);
        assert.equal(req.base.engine, 'antigravity');
        assert.ok(['tool', 'question', 'elicitation'].includes(req.type), `${name}: card type ${req.type}`);
        if (req.type === 'tool' && req.base.toolUseId) {
          // The card sits on a row that was drawn before it.
          const start = events.find((e) => e.kind === 'tool-start' && e.id === req.base.toolUseId);
          assert.ok(start, `${name}: the row ${req.base.toolUseId} was drawn`);
        }
      } else assert.equal(req, null, `${name}: ${msg.method} is the session's to answer`);
    }
    // Every prompt that was answered ended exactly one turn, naming its model.
    const answered = rows.filter((r) => r.dir === 'out' && r.msg?.method === 'session/prompt').length;
    assert.equal(ends.length, rows.filter((r) => r.dir === 'in' && r.msg && !r.msg.method && rows.some((o) => o.dir === 'out' && o.msg?.method === 'session/prompt' && o.msg.id === r.msg.id)).length, `${name}: one turn-end per prompt response`);
    assert.ok(ends.length <= answered);
    for (const end of ends) { assert.equal(end.kind, 'turn-end'); assert.equal(end.model, MODEL); }
    // Every row that started was closed.
    const started = new Set(of(events, 'tool-start').map((e) => e.id));
    const closed = new Set(of(events, 'tool-result').map((e) => e.id));
    if (ends.length) for (const id of started) assert.ok(closed.has(id), `${name}: row ${id} has a result`);
  }
});

test('the signed-out recording: what initialize says, and the refusals', () => {
  const rows = read('agy-signed-out.jsonl');
  const init = rows.find((r) => r.dir === 'in' && r.msg?.id === 1).msg.result;
  const ev = A.initEvent({ init, sessionId: null });
  assert.equal(ev.kind, 'init');
  assert.equal(ev.engine, 'antigravity');
  assert.equal(ev.agentName, 'Antigravity ACP Server');
  assert.match(ev.version, /^1\.5\./);
  for (const c of ['load', 'resume', 'list', 'close', 'fork', 'image', 'audio', 'embeddedContext', 'mcp-http', 'logout', 'system-prompt-append']) assert.ok(ev.capabilities.includes(c), c);
  assert.deepEqual(ev.authMethods, ['oauth-personal', 'gemini-api-key', 'agent-platform']);
  assert.equal(A.appendsSystemPrompt(init), true);
  assert.equal(A.appendsSystemPrompt({ agentCapabilities: {} }), false);
  // Signed out, every session call is refused the same way: -32000 "Authentication required".
  const errors = rows.filter((r) => r.dir === 'in' && r.msg?.error).map((r) => r.msg.error);
  assert.equal(errors.length, 3);
  for (const e of errors) assert.deepEqual(e, { code: -32000, message: 'Authentication required' });
  // A prompt refused that way ends its turn as a sign-in problem.
  const c = chat();
  const out = c.a.endTurn({ error: errors[0] });
  assert.deepEqual(kinds(out), ['notice', 'turn-end']);
  assert.equal(out[0].errorCode, 'auth');
  assert.equal(out[0].text, 'Antigravity needs you to sign in again.');
  assert.deepEqual([out[1].isError, out[1].subtype, out[1].errorCode], [true, 'error', 'auth']);
});

test('the history in a recorded load replays as the chat it was', () => {
  for (const name of recordings) {
    for (const h of play(name).histories) {
      if (!h.ok || !h.updates.length) continue;
      assert.ok(!h.events.some((e) => e.kind === 'raw'), `${name}: ${h.sessionId}`);
      assert.ok(of(h.events, 'user-text').length >= 1, `${name}: ${h.sessionId} shows the user's message`);
      assert.ok(of(h.events, 'turn-end').length >= 1, `${name}: ${h.sessionId} ends its turns`);
      for (const e of h.events) if (e.kind === 'turn-end') assert.equal(e.history, true);
      assert.ok(!h.events.some((e) => e.kind === 'text-delta' || e.kind === 'thinking-delta' || e.kind === 'message-start' || e.kind === 'setting' || e.kind === 'context'), 'a replay has no streaming and no live settings');
    }
  }
});

// ---- words ----

test('a reply streams, then is said whole when the model call ends (usage_update)', () => {
  const c = chat();
  const out = c.feed(say('Hel'), say('lo.'), usage(5000));
  assert.deepEqual(kinds(out), ['message-start', 'text-delta', 'text-delta', 'assistant-text', 'context']);
  assert.deepEqual([out[0].model, out[0].turnId], [MODEL, 'turn-1']);
  assert.equal(out[1].messageId, out[2].messageId, 'one message, one id');
  assert.deepEqual([out[3].text, out[3].model, out[3].aborted, out[3].turnId], ['Hello.', MODEL, false, 'turn-1']);
  assert.deepEqual(out[4], { kind: 'context', totalTokens: 5000, maxTokens: 1048576, percentage: 0 });
  const end = c.a.endTurn({ stopReason: 'end_turn', usage: { totalTokens: 900, inputTokens: 700, outputTokens: 150, thoughtTokens: 50, cachedReadTokens: 50 } });
  assert.deepEqual(kinds(end), ['turn-end']);
  const t = end[0];
  assert.deepEqual([t.subtype, t.isError, t.interrupted, t.text, t.stopReason, t.model, t.turnId], ['success', false, false, 'Hello.', 'end_turn', MODEL, 'turn-1']);
  assert.deepEqual(t.turnUsage, { inputTokens: 700, outputTokens: 150, cacheReadInputTokens: 50, cacheCreationInputTokens: 0, thinkingTokens: 50, webSearchRequests: 0 });
  assert.deepEqual([t.contextTokens, t.contextWindow], [5000, 1048576]);
  assert.deepEqual(c.unknown, []);
  // The next turn is a new one.
  const next = c.feed(say('Again.'));
  assert.deepEqual([next[0].kind, next[0].turnId], ['message-start', 'turn-2']);
});

test('thinking streams, ends where the words begin, and words before more thinking are a message of their own', () => {
  const c = chat();
  const out = c.feed(think('Let me '), think('see.'), say('First.'), think('More.'), say('Second.'));
  assert.deepEqual(kinds(out), ['message-start', 'thinking-delta', 'thinking-delta', 'thinking', 'text-delta', 'assistant-text', 'thinking-delta', 'thinking', 'text-delta']);
  assert.equal(out[3].text, 'Let me see.');
  assert.equal(out[5].text, 'First.');
  assert.equal(out[7].text, 'More.');
  const end = c.a.endTurn({ stopReason: 'end_turn' });
  assert.deepEqual(kinds(end), ['assistant-text', 'turn-end']);
  assert.equal(end[1].text, 'Second.', 'the turn says its last words');
});

test('when agy names its messages, a chunk of a new one ends the one before it', () => {
  const c = chat();
  const out = c.feed({ ...say('One.'), messageId: 'm1' }, { ...say(' More.'), messageId: 'm1' }, { ...say('Two.'), messageId: 'm2' });
  assert.deepEqual(kinds(out), ['message-start', 'text-delta', 'text-delta', 'assistant-text', 'text-delta']);
  assert.deepEqual([out[3].text, out[3].messageId, out[4].messageId], ['One. More.', 'm1', 'm2']);
});

test('the turn id the session gives is used; without one, a turn is counted', () => {
  const c = chat();
  const [start] = c.a.adapt({ sessionId: S, update: say('x') }, { turnId: 'prompt-7' });
  assert.equal(start.turnId, 'prompt-7');
  assert.equal(c.a.endTurn({ stopReason: 'end_turn' }).at(-1).turnId, 'prompt-7');
});

test('a stopped turn: the words so far are kept as cut short, open rows are closed as interrupted', () => {
  const c = chat();
  c.feed(say('1\n2\n'), call('c1', { title: 'run_command', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'sleep 9' } }), say('3\n'));
  const end = c.a.endTurn({ stopReason: 'cancelled' });
  assert.deepEqual(kinds(end), ['assistant-text', 'tool-result', 'turn-end']);
  assert.equal(end[0].aborted, true);
  assert.deepEqual([end[1].id, end[1].interrupted, end[1].isError], ['c1', true, true]);
  assert.deepEqual([end[2].subtype, end[2].interrupted, end[2].isError], ['interrupted', true, false]);
});

test('a turn that failed: its error in plain words, then a turn end that says so', () => {
  const cases = [
    [{ code: -32603, message: 'RESOURCE_EXHAUSTED: quota exceeded for model' }, 'rate-limit'],
    [{ code: -32603, message: '503 UNAVAILABLE: the model is overloaded' }, 'overloaded'],
    [{ code: -32000, message: 'Authentication required' }, 'auth'],
    [{ code: -32603, message: 'something odd' }, 'api'],
  ];
  for (const [error, code] of cases) {
    const c = chat();
    c.feed(say('Working'));
    const out = c.a.endTurn({ error });
    assert.deepEqual(kinds(out), ['assistant-text', 'notice', 'turn-end']);
    assert.equal(out[0].aborted, true);
    assert.deepEqual([out[1].code, out[1].errorCode, out[1].level], ['api-error', code, 'warn']);
    assert.deepEqual([out[2].isError, out[2].errorCode], [true, code]);
    assert.ok(out[2].errors[0]);
  }
  // An Error the session's RPC layer made of the response reads the same.
  const err = Object.assign(new Error('Authentication required'), { code: -32000 });
  assert.equal(chat().a.endTurn(err).at(-1).errorCode, 'auth');
  // The model declined.
  const refused = chat().a.endTurn({ stopReason: 'refusal' }).at(-1);
  assert.deepEqual([refused.subtype, refused.isError, refused.errorCode], ['error', true, 'refusal']);
  // No words at all: still one turn end.
  assert.deepEqual(kinds(chat().a.endTurn({ stopReason: 'end_turn' })), ['turn-end']);
});

// ---- tools ----

test('a command: held until it says what it runs, drawn as Bash, and a non-zero exit is an error even when agy says completed', () => {
  const c = chat();
  assert.deepEqual(kinds(c.feed(call('c1', { title: 'Run command', kind: 'execute', status: 'pending' }))), ['message-start'], 'nothing to draw yet');
  const [start] = c.feed(update('c1', { rawInput: { CommandLine: 'npm test', Cwd: '/w' } }));
  assert.deepEqual([start.kind, start.id, start.name, start.input], ['tool-start', 'c1', 'Bash', { command: 'npm test', cwd: '/w' }]);
  assert.deepEqual(c.feed(update('c1', { status: 'in_progress' })), []);
  const [result] = c.feed(update('c1', { status: 'completed', rawOutput: { exitCode: 1 }, content: [{ type: 'content', content: { type: 'text', text: '2 failing' } }] }));
  assert.deepEqual([result.kind, result.id, result.isError, result.content, result.structured.exitCode], ['tool-result', 'c1', true, '2 failing', 1]);
  const [quiet] = chat().feed(call('c2', { kind: 'execute', status: 'completed', rawInput: { command_line: 'false' }, rawOutput: { exit_code: 2 } })).filter((e) => e.kind === 'tool-result');
  assert.deepEqual([quiet.isError, quiet.content], [true, 'Exit code 2'], 'a failure with nothing printed says its exit code');
  assert.deepEqual(c.unknown, []);
});

test('words before a tool call are a message of their own, said before the row', () => {
  const c = chat();
  const out = c.feed(say('Let me look.'), call('r1', { title: 'view_file', kind: 'read', status: 'pending', rawInput: { AbsolutePath: '/w/notes.txt', StartLine: 1, EndLine: 20 } }));
  assert.deepEqual(kinds(out), ['message-start', 'text-delta', 'assistant-text', 'tool-start']);
  assert.deepEqual([out[3].name, out[3].input], ['Read', { file_path: '/w/notes.txt', offset: 1, limit: 20 }]);
  const [done] = c.feed(update('r1', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'hello\n' } }] }));
  assert.deepEqual([done.content, done.isError], ['hello\n', false]);
});

test('an update of a call already running does not cut the reply streaming meanwhile in two', () => {
  const c = chat();
  c.feed(call('bg', { kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'npm run dev' } }), say('The server is '));
  assert.deepEqual(kinds(c.feed(update('bg', { content: [{ type: 'content', content: { type: 'text', text: 'listening' } }] }))), [], 'no message ends here');
  c.feed(say('starting.'));
  const end = c.a.endTurn({ stopReason: 'end_turn' });
  assert.equal(of(end, 'assistant-text')[0].text, 'The server is starting.');
  // A row drawn by an update does end the message before it.
  const d = chat();
  d.feed(call('e1', { kind: 'edit', status: 'pending' }), say('Editing now.'));
  assert.deepEqual(kinds(d.feed(update('e1', { content: [{ type: 'diff', path: '/w/a', oldText: 'a', newText: 'b' }] }))), ['assistant-text', 'tool-start']);
});

test('edits: Cascade\'s snippets, several chunks, a new file, and ACP\'s own diff', () => {
  const one = chat().feed(call('e1', { title: 'replace_file_content', kind: 'edit', status: 'pending', rawInput: { TargetFile: '/w/notes.txt', TargetContent: 'hello', ReplacementContent: 'goodbye', StartLine: 1, EndLine: 1 } }));
  assert.deepEqual([one[1].name, one[1].input], ['Edit', { file_path: '/w/notes.txt', old_string: 'hello', new_string: 'goodbye' }]);
  const many = chat().feed(call('e2', { title: 'multi_replace_file_content', kind: 'edit', status: 'pending', rawInput: { TargetFile: '/w/a.js', ReplacementChunks: [{ TargetContent: 'a', ReplacementContent: 'b' }, { TargetContent: 'c', ReplacementContent: 'd' }] } }));
  assert.deepEqual([many[1].name, many[1].input], ['MultiEdit', { file_path: '/w/a.js', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] }]);
  const write = chat().feed(call('e3', { title: 'write_to_file', kind: 'edit', status: 'pending', rawInput: { TargetFile: '/w/new.txt', CodeContent: 'hi there\n' } }));
  assert.deepEqual([write[1].name, write[1].input], ['Write', { file_path: '/w/new.txt', content: 'hi there\n' }]);
  const diff = chat().feed(call('e4', { title: 'Edit notes.txt', kind: 'edit', status: 'pending', content: [{ type: 'diff', path: '/w/notes.txt', oldText: 'hello\n', newText: 'goodbye\n' }] }));
  assert.deepEqual([diff[1].name, diff[1].input], ['Edit', { file_path: '/w/notes.txt', old_string: 'hello\n', new_string: 'goodbye\n' }]);
  const created = chat().feed(call('e5', { title: 'Write g.txt', kind: 'edit', status: 'pending', content: [{ type: 'diff', path: '/w/g.txt', oldText: null, newText: 'x' }] }));
  assert.deepEqual([created[1].name, created[1].input], ['Write', { file_path: '/w/g.txt', content: 'x' }]);
  // An edit whose change has not arrived waits for it, then draws it.
  const c = chat();
  assert.deepEqual(kinds(c.feed(call('e6', { title: 'Edit', kind: 'edit', status: 'pending', locations: [{ path: '/w/n.txt' }] }))), ['message-start']);
  const later = c.feed(update('e6', { content: [{ type: 'diff', path: '/w/n.txt', oldText: 'a', newText: 'b' }] }));
  assert.deepEqual([later[0].kind, later[0].input.old_string, later[0].input.new_string], ['tool-start', 'a', 'b']);
  const [ok] = c.feed(update('e6', { status: 'completed' }));
  assert.deepEqual([ok.content, ok.isError], ['File updated', false]);
});

test('searches, the web, and a folder listing', () => {
  const row = (fields) => chat().feed(call('x', { status: 'pending', ...fields }))[1];
  assert.deepEqual([row({ title: 'grep_search', kind: 'search', rawInput: { Query: 'hello', SearchPath: '/w', Includes: ['*.txt'] } }).name, row({ title: 'grep_search', kind: 'search', rawInput: { Query: 'hello', SearchPath: '/w', Includes: ['*.txt'] } }).input], ['Grep', { pattern: 'hello', path: '/w', glob: '*.txt' }]);
  assert.deepEqual(row({ title: 'find_by_name', kind: 'search', rawInput: { Pattern: '*.md', SearchDirectory: '/w' } }).input, { pattern: '*.md', path: '/w' });
  assert.equal(row({ title: 'find_by_name', kind: 'search', rawInput: { Pattern: '*.md', SearchDirectory: '/w' } }).name, 'Glob');
  assert.deepEqual([row({ title: 'list_dir', kind: 'read', rawInput: { DirectoryPath: '/w' } }).name, row({ title: 'list_dir', kind: 'read', rawInput: { DirectoryPath: '/w' } }).input], ['Glob', { pattern: '/w', path: '/w' }]);
  assert.deepEqual([row({ title: 'read_url_content', kind: 'fetch', rawInput: { Url: 'https://example.com' } }).name, row({ title: 'read_url_content', kind: 'fetch', rawInput: { Url: 'https://example.com' } }).input], ['WebFetch', { url: 'https://example.com' }]);
  assert.deepEqual([row({ title: 'search_web', kind: 'fetch', rawInput: { query: 'acp spec' } }).name, row({ title: 'search_web', kind: 'fetch', rawInput: { query: 'acp spec' } }).input], ['WebSearch', { query: 'acp spec' }]);
  assert.equal(row({ title: 'search_web', kind: 'search', rawInput: { query: 'acp spec' } }).name, 'WebSearch', 'a web search is not a code search, whatever its kind');
});

test('agy asking the user is the AskUserQuestion row, the card coming from its request', () => {
  const [, start] = chat().feed(call('interaction_1', { title: 'ask_question', kind: 'other', status: 'pending', rawInput: { questions: [{ question: 'Which word?', options: ['world', 'there'] }] } }));
  assert.deepEqual([start.name, start.input], ['AskUserQuestion', { questions: [{ question: 'Which word?', header: '', options: [{ label: 'world', description: '' }, { label: 'there', description: '' }], multiSelect: false }] }]);
});

test('MCP tools by their own names, Canopy\'s own as a Claude chat knows them, without agy\'s added summary', () => {
  const c = chat();
  const [, viaInput] = c.feed(call('m1', { title: 'MCP Tool echo', kind: 'other', status: 'pending', rawInput: { ServerName: 'echo', ToolName: 'echo', Arguments: { text: 'hi', toolSummary: 'echo hi' } } }));
  assert.deepEqual([viaInput.name, viaInput.input], ['mcp__echo__echo', { text: 'hi' }]);
  const [viaTitle] = c.feed(call('m2', { title: 'Run mcp_echo_echo', kind: 'other', status: 'pending', rawInput: { text: 'x' } }));
  assert.deepEqual([viaTitle.name, viaTitle.input], ['mcp__echo__echo', { text: 'x' }]);
  const [own] = c.feed(call('m3', { title: 'MCP Tool look', kind: 'other', status: 'pending', rawInput: { ServerName: 'canopy', ToolName: 'look', Arguments: { url: 'http://localhost:3000' } } }));
  assert.equal(own.name, 'mcp__canopy_look__look');
  // A server whose name has an underscore, known from the session: the title is split where the server ends.
  const d = A.createAdapter({ sessionId: S, mcpServers: ['canopy_chrome'] });
  const [chrome] = d.adapt({ sessionId: S, update: call('m4', { title: 'Run mcp_canopy_chrome_list_pages', kind: 'other', status: 'pending' }) }).filter((e) => e.kind === 'tool-start');
  assert.equal(chrome.name, 'mcp__canopy_chrome__list_pages');
  const [result] = c.feed(update('m1', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'echo: hi' } }, { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' } }] }));
  assert.deepEqual([result.content, result.images], ['echo: hi\n[image]', [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }]]);
  assert.deepEqual(c.unknown, []);
});

test('a sub-agent is an Agent row with its prompt and its result', () => {
  const c = chat();
  const [, start] = c.feed(call('a1', { title: 'invoke_subagent', kind: 'other', status: 'pending', rawInput: { Role: 'researcher', Prompt: 'Read notes.txt and report.' } }));
  assert.deepEqual([start.name, start.input], ['Agent', { description: 'Researcher', prompt: 'Read notes.txt and report.', subagent_type: 'researcher' }]);
  const [done] = c.feed(update('a1', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'It says hello.' } }] }));
  assert.deepEqual([done.content, done.isError], ['It says hello.', false]);
  assert.deepEqual(chat().feed(call('a2', { title: 'swarm', kind: 'other', status: 'pending', rawInput: { action: 'wait' } })).filter((e) => e.kind === 'tool-start'), [], 'only handing work out is a row');
});

// What agy 1.5.29 sent for `/swarm` with two readers (recorded live, 2026-12-12): handing work out is "completed" at
// once with nothing said, the workers' steps come only when they ask, with the worker's id ahead of the call's, and the
// coordinator waits on its board and kills each worker by name before its reply.
const W1 = '47ed96b7-38d9-4449-837d-96c62ee61c67';
const W2 = '06545eda-d7d9-4eed-b81c-46b1f94d5ce2';
const add = (id, name, brief) => [call(id, { name: 'swarm', title: 'Run swarm', kind: 'other', status: 'in_progress', rawInput: { action: 'add', name, brief } }), update(id, { status: 'completed' })];
const chore = (id, name, rawInput = {}) => [call(id, { name, title: `Run ${name}`, kind: 'other', status: 'in_progress', rawInput }), update(id, { status: 'completed' })];

test('an agent handed work works on until it is done: killed by name, or the turn ends', () => {
  const c = chat();
  const started = c.feed(...add('s1', 'reader-a', 'Read a.txt and post it to @coordinator.'), ...add('s2', 'reader-b', 'Read b.txt and post it.'));
  assert.deepEqual(of(started, 'tool-start').map((e) => [e.name, e.input.subagent_type]), [['Agent', 'reader-a'], ['Agent', 'reader-b']]);
  assert.deepEqual(of(started, 'tool-result'), [], 'agy says done at once; the agents are only starting');
  const chores = c.feed(...chore('b1', 'read_board', { since: 3 }), ...chore('w1', 'swarm_wait', { since: 4 }), ...chore('p1', 'post_message', { text: '[done]' }),
    ...chore('st', 'swarm', { action: 'status' }),
    call('pl', { name: 'write_file', title: 'File plan.json', kind: 'edit', status: 'completed', rawInput: { Path: '/Users/x/.gemini/antigravity-cli/brain/abc/.system_generated/swarm/plan.json', Content: '{}' } }));
  assert.deepEqual(chores.filter((e) => TOOLS.has(e.kind)), [], 'the swarm\'s bookkeeping draws no rows');
  const killA = c.feed(...chore('k1', 'swarm', { action: 'kill', name: 'reader-a' }));
  assert.deepEqual(of(killA, 'tool-result').map((e) => [e.id, e.isError]), [['s1', false]], 'only the worker named is done');
  const end = c.a.endTurn({ stopReason: 'end_turn' });
  assert.deepEqual(of(end, 'tool-result').map((e) => [e.id, e.isError, !!e.interrupted]), [['s2', false, false]], 'the rest are done with the turn');

  const d = chat();
  d.feed(...add('s1', 'reader-a', 'Read a.txt.'));
  assert.deepEqual(of(d.a.endTurn({ stopReason: 'cancelled' }), 'tool-result').map((e) => [e.id, !!e.interrupted]), [['s1', true]], 'a stopped turn stops its agents\' rows');
  const e = chat();
  e.feed(...add('s1', 'a', 'x'), ...add('s2', 'b', 'y'));
  assert.deepEqual(of(e.feed(...chore('k', 'swarm', { action: 'kill' })), 'tool-result').map((x) => x.id), ['s1', 's2'], 'a kill with no name is every worker');
});

test('a worker\'s steps go under its agent\'s row when it can be told which one; its questions say a subagent asks', () => {
  const c = chat();
  c.feed(...add('s1', 'reader-a', 'Read a.txt.'), ...add('m', 'monitor', 'You are this swarm\'s stall monitor. Load the swarm_monitor skill and follow it.'));
  const [step] = of(c.feed(call(`${W1}:call_1`, { name: 'run_command', kind: 'execute', status: 'pending', title: 'xxd a.txt', rawInput: { CommandLine: 'xxd a.txt' } })), 'tool-start');
  assert.deepEqual([step.name, step.parent, step.agentId], ['Bash', 's1', W1], 'one agent at work besides the monitor: it is that one');
  const [res] = of(c.feed(update(`${W1}:call_1`, { status: 'completed', rawOutput: { output: 'alpha', exit_code: 0 } })), 'tool-result');
  assert.deepEqual([res.parent, res.agentId], ['s1', W1]);

  const d = chat();
  d.feed(...add('s1', 'reader-a', 'Read a.txt.'), ...add('s2', 'reader-b', 'Read b.txt.'));
  const [loose] = of(d.feed(call(`${W2}:call_9`, { name: 'run_command', kind: 'execute', status: 'pending', title: 'xxd b.txt', rawInput: { CommandLine: 'xxd b.txt' } })), 'tool-start');
  assert.deepEqual([loose.parent, loose.agentId], [null, null], 'two could be it: a row of the chat\'s own, never under the wrong agent');
  const req = d.a.request(ask({ toolCallId: `${W2}:call_9`, name: 'run_command', kind: 'execute', title: 'xxd b.txt', rawInput: { CommandLine: 'xxd b.txt' } }, OPTIONS));
  assert.equal(req.base.agentId, W2, 'its card says a subagent asks');
});

test('the turn running says what it has used so far (agy\'s turnUsage), and nothing between turns', () => {
  const c = chat();
  assert.equal(c.a.turnSoFar(), null);
  c.feed(say('Working'), { sessionUpdate: 'usage_update', used: 20000, size: 1048576, _meta: { antigravity: { turnUsage: { inputTokens: 10352, outputTokens: 89, cachedReadTokens: 500, cachedWriteTokens: 0, thoughtTokens: 10, totalTokens: 10941 } } } });
  assert.deepEqual(c.a.turnSoFar(), { inputTokens: 10352, outputTokens: 89, cacheReadInputTokens: 500, cacheCreationInputTokens: 0, thinkingTokens: 10, webSearchRequests: 0 });
  c.a.endTurn({ stopReason: 'end_turn' });
  assert.equal(c.a.turnSoFar(), null, 'the ended turn is counted from the ledger, not twice');
});

test('a worker\'s step in the middle of the coordinator\'s words waits until they end: the reply is not cut', () => {
  const c = chat();
  c.feed(...add('s1', 'fixer', 'Fix it.'));
  const mid = c.feed(say('Assigned all fixes, bounded PR'), call(`${W1}:call_1`, { name: 'run_command', kind: 'execute', status: 'in_progress', title: 'ls', rawInput: { CommandLine: 'ls' } }), say('-link scanning, and coalesced saves.'));
  assert.deepEqual(kinds(mid).filter((k) => k !== 'text-delta'), [], 'nothing breaks the reply while it streams');
  const after = c.feed(usage(30000));
  assert.deepEqual(of(after, 'assistant-text').map((e) => e.text), ['Assigned all fixes, bounded PR-link scanning, and coalesced saves.']);
  const step = of(after, 'tool-start')[0];
  assert.deepEqual([step.name, step.parent, step.agentId], ['Bash', 's1', W1], 'the step comes right after, under its agent');
  assert.ok(kinds(after).indexOf('assistant-text') < kinds(after).indexOf('tool-start'));

  const d = chat();
  d.feed(...add('s1', 'a', 'x'), ...add('s2', 'b', 'y'), say('Working on it'));
  d.feed(call(`${W2}:call_2`, { name: 'run_command', kind: 'execute', status: 'pending', title: 'rm x', rawInput: { CommandLine: 'rm x' } }));
  const req = d.a.request(ask({ toolCallId: `${W2}:call_2`, name: 'run_command', kind: 'execute', title: 'rm x', rawInput: { CommandLine: 'rm x' } }, OPTIONS));
  assert.deepEqual(kinds(req.events), ['assistant-text', 'tool-start'], 'a worker asking ends the words there, so its card has its row');
  const e = chat();
  e.feed(say('Last words'), call(`${W1}:call_3`, { name: 'run_command', kind: 'execute', status: 'in_progress', title: 'ls', rawInput: { CommandLine: 'ls' } }));
  const end = e.a.endTurn({ stopReason: 'end_turn' });
  assert.ok(kinds(end).includes('tool-start') && kinds(end).indexOf('tool-start') < kinds(end).indexOf('turn-end'), 'a step still waiting at the turn\'s end is drawn before it');
});

test('an agent whose call comes back with words is done with them', () => {
  const c = chat();
  c.feed(call('a1', { title: 'invoke_subagent', kind: 'other', status: 'pending', rawInput: { Role: 'researcher', Prompt: 'Read notes.txt.' } }));
  const [done] = of(c.feed(update('a1', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'It says hello.' } }] })), 'tool-result');
  assert.equal(done.content, 'It says hello.');
});

test('agy\'s to-do list (update_steps) and ACP\'s plan are the TodoWrite row, said once per change', () => {
  const c = chat();
  const steps = (s) => call(`s${Math.random()}`, { title: 'update_steps', kind: 'other', status: 'completed', rawInput: { steps: s } });
  const out = c.feed(steps([{ title: 'Read the file', status: 'completed' }, { title: 'Change it', status: 'in_progress' }, { title: 'Check', status: 'pending' }]));
  const [start, result] = out.filter((e) => e.kind !== 'message-start');
  assert.deepEqual([start.kind, start.name, result.kind, result.id], ['tool-start', 'TodoWrite', 'tool-result', start.id]);
  assert.deepEqual(start.input.todos, [
    { content: 'Read the file', status: 'completed', activeForm: 'Read the file' },
    { content: 'Change it', status: 'in_progress', activeForm: 'Change it' },
    { content: 'Check', status: 'pending', activeForm: 'Check' },
  ]);
  assert.deepEqual(c.feed(steps([{ title: 'Read the file', status: 'completed' }, { title: 'Change it', status: 'in_progress' }, { title: 'Check', status: 'pending' }])), [], 'the same list again is no new row');
  const plan = c.feed({ sessionUpdate: 'plan', entries: [{ content: 'One', priority: 'high', status: 'completed' }] });
  assert.deepEqual([plan[0].name, plan[0].input.todos], ['TodoWrite', [{ content: 'One', status: 'completed', activeForm: 'One' }]]);
  assert.deepEqual(c.unknown, []);
});

test('a tool agy has that Canopy does not know is drawn under its own name, and reported', () => {
  const c = chat();
  const [, start] = c.feed(call('o1', { title: 'view_code_item', kind: 'other', status: 'pending', rawInput: { NodePath: 'Foo.bar' } }));
  assert.deepEqual([start.name, start.input], ['view_code_item', { NodePath: 'Foo.bar', title: 'view_code_item' }]);
  assert.deepEqual(c.unknown.map((u) => u.label), ['agy/tool/other:view_code_item']);
  c.feed(update('o1', { status: 'in_progress' }));
  assert.equal(c.unknown.length, 1, 'reported once per call');
  assert.deepEqual(chat().feed(call('t1', { title: 'Thinking', kind: 'think', status: 'completed' })).filter((e) => e.kind.startsWith('tool')), [], 'thinking out loud is not a step');
});

test('a running command\'s output, only when asked for, throttled', () => {
  let now = 0;
  const c = chat({ toolOutput: true, now: () => now });
  c.feed(call('c1', { kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'make' } }));
  const out = (text) => update('c1', { content: [{ type: 'content', content: { type: 'text', text } }] });
  assert.deepEqual(c.feed(out('a\n')), [{ kind: 'tool-output', id: 'c1', text: 'a\n' }]);
  now += 10;
  assert.deepEqual(c.feed(out('a\nb\n')), [], 'held back for the throttle');
  now += 200;
  assert.deepEqual(c.feed(out('a\nb\nc\n')), [{ kind: 'tool-output', id: 'c1', text: 'b\nc\n' }]);
  now += 200;
  assert.deepEqual(c.feed(out('new')), [{ kind: 'tool-output', id: 'c1', text: 'new', replace: true }], 'output that is not a continuation replaces what was shown');
  assert.deepEqual(chat().feed(call('c2', { kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'make' } }), update('c2', { content: [{ type: 'content', content: { type: 'text', text: 'x' } }] })).filter((e) => e.kind === 'tool-output'), [], 'off by default');
});

// ---- the chat's own state ----

test('commands, settings and the title: said when they change', () => {
  const c = chat();
  const cmds = { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact the conversation', input: null }, { name: 'goal', description: 'Set a goal', input: { hint: 'objective' } }] };
  assert.deepEqual(c.feed(cmds), [{ kind: 'meta', engine: 'antigravity', commands: [{ name: 'compact', description: 'Compact the conversation', argumentHint: '' }, { name: 'goal', description: 'Set a goal', argumentHint: 'objective' }] }]);
  assert.deepEqual(c.feed(cmds), []);
  assert.deepEqual(c.feed({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' }), [{ kind: 'setting', key: 'mode', value: 'plan', engine: 'antigravity' }]);
  const config = (model, level) => ({ sessionUpdate: 'config_option_update', configOptions: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: [] },
    { id: 'thought_level', name: 'Thinking', category: 'thought_level', type: 'select', currentValue: level, options: [] },
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'plan', options: [] },
  ] });
  assert.deepEqual(c.feed(config('gemini-a', 'low')).map((e) => [e.key, e.value]), [['model', 'gemini-a'], ['effort', 'low']], 'the mode was already said');
  assert.deepEqual(c.feed(config('gemini-a', 'high')).map((e) => [e.key, e.value]), [['effort', 'high']]);
  assert.deepEqual(c.feed({ sessionUpdate: 'session_info_update', title: '  Fix the  login bug ' }), [{ kind: 'meta', engine: 'antigravity', title: 'Fix the login bug' }]);
  assert.deepEqual(c.feed({ sessionUpdate: 'session_info_update', title: 'Fix the login bug', updatedAt: '2026-12-11T00:00:00Z' }), []);
  assert.deepEqual(c.feed({ sessionUpdate: 'session_info_update', updatedAt: '2026-12-11T00:00:00Z' }), []);
  assert.deepEqual(c.unknown, []);
  // None of these starts a turn.
  assert.equal(c.a.endTurn({ stopReason: 'end_turn' }).at(-1).turnId, 'turn-1');
});

test('usage(): the context ring and the token counts, null until agy has said', () => {
  const c = chat();
  assert.equal(c.a.usage(), null);
  c.feed(usage(2000, 100000));
  assert.deepEqual(c.a.usage(), { contextTokens: 2000, contextWindow: 100000, total: null, last: null, cost: null });
  c.a.endTurn({ stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } });
  c.a.endTurn({ stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1, cachedReadTokens: 3 } });
  const u = c.a.usage();
  assert.deepEqual([u.total.inputTokens, u.total.outputTokens, u.total.cacheReadInputTokens, u.last.inputTokens], [11, 6, 3, 1]);
  c.a.reset();
  assert.equal(c.a.usage(), null);
});

test('another session\'s updates are dropped; unknown updates are reported and, in debug, shown raw', () => {
  const c = chat();
  assert.deepEqual(c.a.adapt({ sessionId: 'other', update: say('x') }), []);
  assert.deepEqual(c.feed({ sessionUpdate: 'brand_new_thing', x: 1 }), []);
  assert.deepEqual(c.unknown, [{ label: 'agy/update/brand_new_thing', keys: ['sessionUpdate', 'x'] }]);
  const d = chat({ debug: true });
  const [raw] = d.feed({ sessionUpdate: 'brand_new_thing' });
  assert.deepEqual([raw.kind, raw.label], ['raw', 'agy/update/brand_new_thing']);
});

test('whatever it is given, it never throws', () => {
  const c = chat();
  const junk = [null, undefined, 1, 'x', [], {}, { update: null }, { update: 5 }, { sessionId: S, update: { sessionUpdate: 'tool_call' } },
    { sessionId: S, update: { sessionUpdate: 'tool_call_update', toolCallId: 'n', content: 'nope', rawInput: 7, locations: {} } },
    { sessionId: S, update: { sessionUpdate: 'agent_message_chunk', content: 42 } }, { sessionId: S, update: { sessionUpdate: 'usage_update', used: 'a' } },
    { sessionId: S, update: { sessionUpdate: 'available_commands_update', availableCommands: [null, 3, { name: 5 }] } },
    { sessionId: S, update: { sessionUpdate: 'plan', entries: 'x' } }];
  for (const j of junk) { assert.doesNotThrow(() => c.a.adapt(j)); assert.doesNotThrow(() => A.adapt(j)); }
  const cyclic = { sessionId: S, update: { sessionUpdate: 'tool_call', toolCallId: 'cy', kind: 'other', status: 'pending' } };
  cyclic.update.rawInput = { self: null }; cyclic.update.rawInput.self = cyclic.update.rawInput;
  assert.doesNotThrow(() => c.a.adapt(cyclic));
  for (const j of [null, 1, 'x', {}, { stopReason: 5 }, new Error('x'), { error: null }]) assert.doesNotThrow(() => c.a.endTurn(j));
  for (const j of [null, 1, {}, { id: 1 }, { method: 'x' }, { id: 1, method: 'session/request_permission', params: 'x' }]) {
    assert.doesNotThrow(() => c.a.request(j));
    assert.doesNotThrow(() => A.requestOf(j));
    assert.doesNotThrow(() => A.replyTo(j, j));
  }
  for (const j of [null, 1, 'x', {}, [null, 1, { update: {} }]]) assert.doesNotThrow(() => A.adaptHistory(j));
  for (const j of [null, 1, 'x', {}, { init: 5, session: 'x' }]) assert.doesNotThrow(() => A.initEvent(j));
  assert.ok(!c.a.adapt(cyclic).some((e) => e.label === 'adapter-error'));
});

test('without memory, adapt says only what one update can', () => {
  const start = A.adapt({ sessionId: S, update: call('c1', { kind: 'execute', status: 'pending', rawInput: { CommandLine: 'ls' } }) });
  assert.deepEqual(kinds(start), ['tool-start']);
  const done = A.adapt({ sessionId: S, update: update('c1', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'a' } }] }) });
  assert.deepEqual([kinds(done), done[0].content], [['tool-result'], 'a']);
  assert.deepEqual(kinds(A.adapt({ sessionId: S, update: say('hi') })), ['text-delta']);
  assert.deepEqual(kinds(A.adapt({ method: 'session/update', params: { sessionId: S, update: say('hi') } })), ['text-delta'], 'the whole notification reads the same');
});

test('an agent\'s updates come out under its Agent row and never start or end the chat\'s turn', () => {
  const c = chat();
  c.feed(say('Starting an agent.'));
  const child = (u) => c.a.adapt({ sessionId: 'child-1', update: u }, { sessionId: 'child-1', parent: 'a1' });
  assert.deepEqual(child(say('working')), [], 'an agent\'s words are not streamed into the reply');
  const [said, start] = child(call('cc1', { kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'ls' } }));
  assert.deepEqual([said.kind, said.text, said.parent, said.agentId], ['assistant-text', 'working', 'a1', 'child-1'], 'its words, whole, when its step begins');
  assert.deepEqual([start.kind, start.name, start.parent, start.agentId], ['tool-start', 'Bash', 'a1', 'child-1']);
  child(usage(900000, 1000000));
  assert.equal(c.a.usage(), null, 'an agent\'s context is not the chat\'s');
  const end = c.a.endTurn({ stopReason: 'end_turn' });
  assert.deepEqual(kinds(end), ['assistant-text', 'turn-end']);
});

// ---- history ----

const rec = (u) => ({ sessionId: S, update: u });

test('a replay: user messages start turns, tool calls keep their results, thinking and words in order', () => {
  const events = A.adaptHistory([
    rec(user('Change ')), rec(user('hello.')),
    rec(think('Plan it.')),
    rec(say('Editing.')),
    rec(call('e1', { title: 'replace_file_content', kind: 'edit', status: 'pending', rawInput: { TargetFile: '/w/n.txt', TargetContent: 'hello', ReplacementContent: 'goodbye' } })),
    rec(update('e1', { status: 'completed' })),
    rec(say('Done.')), rec(usage(3000)),
    rec({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: '' }] }),
    rec(user('Thanks')), rec(say('Welcome.')),
  ], { sessionId: S, model: MODEL });
  assert.deepEqual(kinds(events), ['user-text', 'thinking', 'assistant-text', 'tool-start', 'tool-result', 'assistant-text', 'turn-end', 'user-text', 'assistant-text', 'turn-end']);
  assert.equal(events[0].text, 'Change hello.');
  assert.deepEqual([events[3].name, events[3].input.new_string], ['Edit', 'goodbye']);
  assert.equal(events[6].text, 'Done.');
  assert.deepEqual([events[6].history, events[6].model, events[6].contextTokens], [true, null, 3000]);
  assert.deepEqual([events[8].text, events[9].turnId], ['Welcome.', 'turn-2']);
});

test('a replay closes calls that never finished, unless the last turn is still running', () => {
  const updates = [rec(user('Run it')), rec(call('c1', { kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'sleep 9' } }))];
  const closed = A.adaptHistory(updates);
  assert.deepEqual(kinds(closed), ['user-text', 'tool-start', 'tool-result', 'turn-end']);
  assert.deepEqual([closed[2].interrupted, closed[2].history], [true, true]);
  const running = A.adaptHistory(updates, { inFlight: true });
  assert.deepEqual(kinds(running), ['user-text', 'tool-start'], 'still running: left open, no turn end');
});

test('a replayed message with a picture keeps its thumbnail; a Canopy note riding in it is not the user\'s words', () => {
  const [ev] = A.adaptHistory([rec({ sessionUpdate: 'user_message_chunk', content: { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' } }), rec(user('What is this?'))]);
  assert.deepEqual([ev.kind, ev.text, ev.images, ev.imageData], ['user-text', 'What is this?', 1, [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }]]);
  const [only] = A.adaptHistory([rec({ sessionUpdate: 'user_message_chunk', content: { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' } })]);
  assert.equal(only.text, '[image]');
  assert.deepEqual(A.adaptHistory([]), []);
  assert.deepEqual(A.adaptHistory([rec(user('x'))], { sessionId: 'other' }), [], 'another session\'s replay is not this chat\'s');
});

test('a replayed first message: Canopy\'s standing note, a moved chat\'s digest and a note are not the user\'s words', () => {
  const standing = `${A.INSTRUCTIONS_OPEN}\nBe brief.\n${A.INSTRUCTIONS_CLOSE}\n\n`;
  const digest = '<canopy_handoff>\nWhat the chat said.\n</canopy_handoff>\n\n';
  const note = '<canopy_note>\nThe user undid a.ts.\n</canopy_note>\n\n';
  const [plain, moved, cutShort] = [standing + 'Fix it', digest + note + standing + 'Fix it', `${A.INSTRUCTIONS_OPEN}\nnever closed`]
    .map((t) => A.adaptHistory([rec(user(t))])[0]);
  assert.deepEqual([plain.text, moved.text], ['Fix it', 'Fix it']);
  assert.equal(cutShort, undefined, 'all note: nothing the user said');
  assert.equal(A.stripInstructions('Quoting <canopy_instructions> later on'), 'Quoting <canopy_instructions> later on');
  assert.equal(A.stripInstructions(null), '');
});

test('savedHistory: a replayed message without an id is known by its place; forkPoint finds the turn before it', () => {
  const sid = 'saved-1';
  const r = (u) => ({ sessionId: sid, update: u });
  const said = (text, messageId) => r({ ...say(text), ...(messageId && { messageId }) });
  const updates = [
    r(user(`${A.INSTRUCTIONS_OPEN}\nx\n${A.INSTRUCTIONS_CLOSE}\nOne`)), r({ ...think('Hm.'), messageId: 't1' }), said('First', 'm1'), r(usage(10)),
    r(user('Two')), said('Second'),
    r(user('Three')), said('Third', 'm3'),
    r(user('Four')),
  ];
  const events = A.savedHistory(updates, sid);
  const users = events.filter((e) => e.kind === 'user-text');
  assert.deepEqual(users.map((e) => [e.uuid, e.text]), [['saved-1#1', 'One'], ['saved-1#2', 'Two'], ['saved-1#3', 'Three'], ['saved-1#4', 'Four']]);
  assert.deepEqual(A.savedHistory(updates, sid, { idBase: 'first' }).filter((e) => e.kind === 'user-text').map((e) => e.uuid)[1], 'first#2');
  const at = (n) => events.indexOf(users[n - 1]);
  assert.equal(A.forkPoint(updates, events, at(1)), null, 'the first message has nothing before it');
  assert.deepEqual(A.forkPoint(updates, events, at(2)), { messageId: 'm1', cut: 4 }, 'after the first turn, its usage kept');
  assert.equal(A.forkPoint(updates, events, at(3)), null, 'the turn before carries no id of agy\'s');
  assert.deepEqual(A.forkPoint(updates, events, at(4)), { messageId: 'm3', cut: 8 });
  assert.equal(A.forkPoint(updates, events, at(4) - 1), null, 'not a user message');
  assert.equal(A.forkPoint(null, null, 0), null);
});

test('Canopy\'s browser in a replay and in a request: canopy_chrome, not canopy\'s chrome_click', () => {
  const [, row] = A.adaptHistory([rec(user('Open it')), rec(call('c1', { title: 'Run mcp_canopy_chrome_click', kind: 'other', status: 'pending', rawInput: { uid: 'e1' } }))]);
  assert.equal(row.name, 'mcp__canopy_chrome__click');
  const c = chat();
  const req = c.a.request(ask({ toolCallId: 'c2', title: 'Run mcp_canopy_chrome_new_page', kind: 'other', rawInput: { url: 'https://example.com' } }, OPTIONS));
  assert.deepEqual([req.name, req.base.toolName, req.base.mcpServer], ['mcp__canopy_chrome__new_page', 'mcp__canopy_chrome__new_page', 'canopy_chrome']);
  assert.equal(req.events.find((e) => e.kind === 'tool-start')?.name, 'mcp__canopy_chrome__new_page', 'the row it draws');
});

// ---- requests ----

test('a command approval: a Bash card on the command\'s row; Allow, Always, Deny and Stop in ACP\'s words', () => {
  const c = chat();
  c.feed(call('c1', { title: 'Run command', kind: 'execute', status: 'pending', rawInput: { CommandLine: 'touch a.txt', Cwd: '/w' } }));
  const req = c.a.request(ask({ toolCallId: 'c1', title: 'Run touch a.txt?' }, OPTIONS, 4));
  assert.deepEqual([req.rpcId, req.method, req.type, req.name, req.itemId, req.sessionId, req.turnId], [4, 'session/request_permission', 'tool', 'Bash', 'c1', S, 'turn-1']);
  assert.deepEqual(req.events, [], 'the row was already drawn');
  assert.deepEqual([req.base.type, req.base.toolName, req.base.toolUseId, req.base.engine, req.base.hasSuggestions, req.base.cwd, req.base.denyStops], ['tool', 'Bash', 'c1', 'antigravity', true, '/w', undefined]);
  assert.equal(req.base.input.command, 'touch a.txt');
  assert.equal(req.base.description, 'This lets every command like it run without asking.', 'agy\'s warning for "always" is on the card');
  assert.deepEqual(req.fallback, { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(A.replyTo(req, { action: 'allow' }), { result: { outcome: { outcome: 'selected', optionId: 'run-this-time' } }, stops: false });
  assert.deepEqual(A.replyTo(req, { action: 'always' }), { result: { outcome: { outcome: 'selected', optionId: 'remember-this-command' } }, stops: false });
  assert.deepEqual(A.replyTo(req, { action: 'deny' }), { result: { outcome: { outcome: 'selected', optionId: 'stop-this-command' } }, stops: false });
  assert.deepEqual(A.replyTo(req, { action: 'deny', stop: true }), { result: { outcome: { outcome: 'cancelled' } }, stops: true });
  // Denied, then agy reports the call failed: the row says it was not approved.
  A.replyTo(req, { action: 'deny' });
  const [result] = c.feed(update('c1', { status: 'failed' }));
  assert.deepEqual([result.isError, result.declined, result.content], [true, true, 'Not approved, so it did not run.']);
});

test('a request about a call agy had not described yet draws its row, so the card has one to sit on', () => {
  const c = chat();
  c.feed(call('e1', { title: 'Edit', kind: 'edit', status: 'pending' }));
  const req = c.a.request(ask({ toolCallId: 'e1', title: 'Edit notes.txt?', rawInput: { TargetFile: '/w/notes.txt', TargetContent: 'a', ReplacementContent: 'b' } }, OPTIONS));
  assert.deepEqual(kinds(req.events), ['tool-start']);
  assert.deepEqual([req.events[0].name, req.events[0].input], ['Edit', { file_path: '/w/notes.txt', old_string: 'a', new_string: 'b' }]);
  assert.deepEqual([req.name, req.base.blockedPath], ['Edit', '/w/notes.txt']);
  assert.deepEqual(c.feed(update('e1', { status: 'in_progress' })), [], 'not drawn twice');
  A.replyTo(req, { action: 'allow' });
  const [ok] = c.feed(update('e1', { status: 'completed' }));
  assert.deepEqual([ok.isError, ok.declined], [false, undefined]);
});

test('the question a request asks does not rename the call it is about', () => {
  const c = chat();
  c.feed(call('v1', { title: 'view_code_item', kind: 'other', status: 'pending', rawInput: { NodePath: 'A.b' } }));
  const req = c.a.request(ask({ toolCallId: 'v1', title: 'Allow this?' }, OPTIONS));
  assert.equal(req.name, 'view_code_item');
  assert.equal(req.base.reason, 'Allow this?', 'the question is the card\'s reason');
});

test('no plain "no" offered: Deny stops the turn, and the card says so', () => {
  const req = A.requestOf(ask({ toolCallId: 'c9', kind: 'execute', rawInput: { CommandLine: 'rm -rf build' } }, [OPTIONS[0]]));
  assert.equal(req.base.denyStops, true);
  assert.equal(req.base.hasSuggestions, false);
  assert.deepEqual(A.replyTo(req, { action: 'deny' }), { result: { outcome: { outcome: 'cancelled' } }, stops: true });
  assert.deepEqual(A.replyTo(req, { action: 'always' }), { result: { outcome: { outcome: 'selected', optionId: 'run-this-time' } }, stops: false }, 'no "always": once is the closest yes');
});

test('a question put as a permission request (interaction_…): the question card, answered with the chosen option', () => {
  const req = A.requestOf(ask({ toolCallId: 'interaction_42', title: 'Which word should be added?' }, [{ optionId: 'o1', name: 'world', kind: 'allow_once' }, { optionId: 'o2', name: 'there', kind: 'allow_once' }], 3));
  assert.deepEqual([req.type, req.name, req.base.type, req.base.toolName], ['question', 'AskUserQuestion', 'question', 'AskUserQuestion']);
  assert.deepEqual(req.input.questions, [{ question: 'Which word should be added?', header: '', options: [{ label: 'world', description: '' }, { label: 'there', description: '' }], multiSelect: false, otherOff: true }]);
  assert.deepEqual(A.replyTo(req, { action: 'answers', answers: { 'Which word should be added?': 'there' } }), { result: { outcome: { outcome: 'selected', optionId: 'o2' } }, stops: false });
  assert.deepEqual(A.replyTo(req, { action: 'answers', answers: { 'Which word should be added?': 'neither' } }).result, { outcome: { outcome: 'cancelled' } }, 'not one of the choices');
  assert.deepEqual(A.replyTo(req, { action: 'question-skip' }).result, { outcome: { outcome: 'cancelled' } });
});

test('ask_question (an elicitation form of questions): the question card; choices and free text go back by field', () => {
  const msg = { jsonrpc: '2.0', id: 9, method: 'elicitation/create', params: { sessionId: S, mode: 'form', message: 'A question for you', requestedSchema: { type: 'object', properties: {
    q1: { type: 'string', title: 'Which word?', enum: ['world', 'there'] },
    q1_other: { type: 'string', title: 'Other' },
    q2: { type: 'array', title: 'Which files?', items: { type: 'string', enum: ['a.txt', 'b.txt'] } },
  }, required: ['q1'] } } };
  const req = A.requestOf(msg);
  assert.deepEqual([req.type, req.name, req.rpcId, req.base.engine, req.base.reason], ['question', 'AskUserQuestion', 9, 'antigravity', 'A question for you']);
  assert.deepEqual(req.input.questions.map((q) => [q.question, q.options.map((o) => o.label), q.multiSelect, q.otherOff]), [['Which word?', ['world', 'there'], false, undefined], ['Which files?', ['a.txt', 'b.txt'], true, true]]);
  assert.deepEqual(A.replyTo(req, { action: 'answers', answers: { 'Which word?': 'there', 'Which files?': ['b.txt'] } }), { result: { action: 'accept', content: { q1: 'there', q2: ['b.txt'] } }, stops: false });
  assert.deepEqual(A.replyTo(req, { action: 'answers', answers: { 'Which word?': 'planet' } }).result, { action: 'accept', content: { q1_other: 'planet' } }, 'your own words go in the free-text field');
  assert.deepEqual(A.replyTo(req, { action: 'question-skip' }).result, { action: 'decline' });
  assert.deepEqual(A.replyTo(req, { action: 'deny' }).result, { action: 'cancel' });
});

test('any other elicitation is the ordinary form card', () => {
  const req = A.requestOf({ jsonrpc: '2.0', id: 2, method: 'elicitation/create', params: { sessionId: S, mode: 'form', message: 'Your name?', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' } }, required: ['name'] } } });
  assert.deepEqual([req.type, req.base.type, req.base.ask, req.fields.map((f) => f.key)], ['elicitation', 'elicitation', 'form', ['name']]);
  assert.deepEqual(A.replyTo(req, { action: 'elicit-accept', content: { name: 'Ada', extra: 1 } }).result, { action: 'accept', content: { name: 'Ada' } });
  assert.deepEqual(A.replyTo(req, { action: 'elicit-decline' }).result, { action: 'decline' });
  assert.deepEqual(A.replyTo(req, {}).result, { action: 'cancel' });
});

test('the requests the session answers itself are not cards; unknown ones are reported', () => {
  const unknown = [];
  for (const method of ['fs/read_text_file', 'fs/write_text_file', 'terminal/create']) assert.equal(A.requestOf({ id: 1, method, params: {} }, { unknown: (l) => unknown.push(l) }), null);
  assert.equal(A.requestOf({ id: 1, method: 'brand/new', params: {} }, { unknown: (l) => unknown.push(l) }), null);
  assert.deepEqual(unknown, ['agy/request/brand/new']);
  assert.equal(A.requestOf({ method: 'session/request_permission', params: {} }), null, 'a notification is not a request');
  assert.equal(A.requestOf(ask({ toolCallId: 'c1' }, OPTIONS), { sessionId: 'other' }), null, 'another session\'s');
  assert.deepEqual(A.replyTo(null, { action: 'allow' }), { result: { outcome: { outcome: 'cancelled' } }, stops: false });
});

// ---- the chat's start ----

test('init: models, thinking levels and modes from configOptions, the old models/modes when that is all there is', () => {
  const session = { sessionId: 's9', configOptions: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'gemini-a', options: [{ value: 'gemini-a', name: 'Gemini A' }, { group: 'Other', name: 'Other', options: [{ value: 'claude-x', name: 'Claude X', description: 'third party' }] }] },
    { id: 'thought_level', name: 'Thinking', category: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Default' }, { value: 'plan', name: 'Plan' }] },
  ] };
  const ev = A.initEvent({ session, cwd: '/w' }, { permissionMode: 'default' });
  assert.deepEqual([ev.kind, ev.engine, ev.sessionId, ev.model, ev.effort, ev.mode, ev.cwd, ev.permissionMode], ['init', 'antigravity', 's9', 'gemini-a', 'low', 'default', '/w', 'default']);
  assert.deepEqual(ev.models.map((m) => m.id), ['gemini-a', 'claude-x']);
  assert.deepEqual(ev.efforts.map((m) => m.id), ['low', 'high']);
  assert.deepEqual(ev.modes.map((m) => m.id), ['default', 'plan']);
  assert.deepEqual(ev.settingIds, { model: 'model', effort: 'thought_level', mode: 'mode' });
  assert.equal(A.initEvent(session).sessionId, 's9', 'a session result alone is read as one');
  const old = A.settingsOf({ models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'M one' }] }, modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] } });
  assert.deepEqual([old.model, old.models, old.mode, old.modes.map((m) => m.id), old.effort], ['m1', [{ id: 'm1', name: 'M one', description: null }], 'default', ['default'], null]);
});
