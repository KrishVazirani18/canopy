// A scripted stand-in for the `agy acp` child (and for agy's own commands), for unit tests. No agy is started.
//
//   const fake = createFakeAgy({ ...knobs });
//   new AgySession({ spawnFn: fake.spawnFn, execFn: fake.execFn, ... })     // or AgyProcess, AgyService
//
// Each spawn gives a fake child (stdin, stdout, stderr, pid, kill, 'exit') that speaks ACP the way the recordings
// (fixtures/agy-*.jsonl) show agy 1.5.29 speaking it: newline-delimited JSON-RPC 2.0, `"jsonrpc":"2.0"` first and the
// `id` last in its answers, the initialize answer as recorded, `-32000 Authentication required` while signed out.
//
// By default it answers initialize, authenticate, session/new, session/load (replaying the saved conversation as
// session/update lines first), session/resume, session/fork, session/list, session/close, session/set_config_option,
// session/set_mode and session/set_model, and plays a one-word reply for every session/prompt: an
// `agent_message_chunk`, a `usage_update`, then the answer `{ stopReason: 'end_turn', usage }`. `session/cancel` (a
// notification) ends a turn that is running with `cancelled`. A second session/prompt while one runs is a steer: the
// first is answered `end_turn` and the turn carries on under the second (`steer: 'refuse'` refuses it instead).
// As agy 1.5.29's notes say it does, the replies and thinking of a turn carry a `messageId` (one per turn here), and
// `session/fork` with `_meta.jetbrains.air.fork.messageId` copies the chat up to the end of the turn holding that
// message (an id it never gave: -32602); without one it copies the whole chat. A copy replays nothing when made.
//
// `real: true` makes it speak in every detail the way the 1.5.29 recordings show (the defaults only do where the unit
// tests care): the one model the signed-in individual account has, `gemini-4-hydrogen`, with thinking levels low,
// medium, high (the default) and xhigh; `session/new`'s `models` list with the level folded into each id; a commands
// list and a `usage_update` after every session call; a `config_option_update` (and `available_commands_update`) after
// every setting; a title (`session_info_update`) once a chat's first prompt is running, and again after a load.
//
// Knobs, all changeable while a test runs (fake.<name> = …):
//   hang          Set of methods that are never answered
//   errors        { method: { code, message, once } | (params, child) => that | null }
//   handlers      { method: (params, child, id) => result | undefined }   undefined falls through to the default
//   holdTurns     a turn starts and then waits: the test ends it (child.playText(), child.endTurn(), child.die())
//   script        (child, turn) => void   replaces what follows a session/prompt (the test answers it: child.endTurn())
//   signedIn      false: session/new, load and list answer -32000 until `authenticate` with a method in `canSignIn`
//   canSignIn     the methods authenticate succeeds with while signed out (default none: signed out stays signed out)
//   signInLink    authenticate prints a sign-in link instead of answering (what agy does with no saved sign-in)
//   needsAuth     session/new and friends answer -32000 until authenticate, even when signed in
//   steer         'end' (default) | 'refuse'
//   refuseModes   mode ids set_config_option / set_mode refuse (besides the ones `modeIds` does not hold, which agy
//                 answers -32602 "Unknown mode")
//   modeIds, models, efforts, tier     what a session reports: its modes, models, thinking levels, and a speed option
//   noConfigOptions                    a session reports only the older `models` and `modes`
//   appends       initialize advertises `_meta.antigravity.systemPrompt.append` (default true)
//   known         saved sessions: session/load of any other answers `missing`
//   historyOf     { sessionId: [session/update params] } what a load replays (prompts add to it as they run)
//   sessions      what session/list gives back
//   autoResume    after a load, agy carries on a turn by itself (an agent_message_chunk) until it is cancelled
//   ignoreCancel, ignoreEof, ignoreTerm      the child does not react to session/cancel, to its input closing, to SIGTERM
//   spawnThrows / spawnError                 the launch fails at once / the way a missing binary does
//   sessionIds    the ids session/new hands out, in order (then made-up ones)
//   reply         the text a default turn says
//   cli           { 'login --status': { exit, stdout, stderr } | (args) => that, … } what execFn answers
//   missing       the error session/load answers for a session that is not saved
//   messageIds    false: replies and thinking carry no `messageId` (an older agy), live or replayed (agy's are `step-1`,
//                 `step-3`…: one per model step, counted through the whole chat)
//   title         what `session_info_update` says (a string, or (prompt text) => string) in `real` mode; false: none
//   fork          false: initialize does not offer `session/fork`, and the method is not found
//   dirs          false: initialize does not offer `additionalDirectories`
//
// Every line a child was sent is in child.received (and fake.received across children); every command execFn ran
// is in fake.execs; every copy session/fork made is in fake.forks ({ from, id, messageId, kept }). Nothing here touches
// disk except reading a fixture.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, 'fixtures');

/** A recorded session as [{ t, dir: 'in' | 'out' | 'in-text' | 'note' | 'cli', msg?, text? }]. */
export function agyFixture(name) {
  return fs.readFileSync(path.join(FIXTURES, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** What a recording answered to the first call of `method`: { result } or { error }, or null. */
export function recordedAnswer(name, method) {
  const lines = agyFixture(name);
  const asked = lines.find((l) => l.dir === 'out' && l.msg?.method === method);
  const hit = asked ? lines.find((l) => l.dir === 'in' && !l.msg?.method && l.msg?.id === asked.msg.id) : null;
  return hit ? (hit.msg.error ? { error: hit.msg.error } : { result: hit.msg.result }) : null;
}

/** agy's own commands as a recording ran them: { 'login --status': { exit, stdout, stderr } }. */
export function recordedCli(name = 'agy-cli') {
  const out = {};
  for (const l of agyFixture(name)) if (l.dir === 'cli') out[l.args.join(' ')] = { exit: l.exit, signal: l.signal ?? null, stdout: l.stdout ?? '', stderr: l.stderr ?? '' };
  return out;
}

let initRecorded = null;
/** The initialize answer agy 1.5.29 gave (fixtures/agy-signed-out.jsonl). */
export const recordedInit = () => structuredClone(initRecorded ??= recordedAnswer('agy-signed-out', 'initialize')?.result ?? {});

export const FAKE_MODELS = Object.freeze([
  { value: 'gemini-3-flash', name: 'Gemini 3 Flash', description: 'Fast' },
  { value: 'gemini-3-pro', name: 'Gemini 3 Pro', description: 'Smart' },
  { value: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', description: 'Anthropic' },
]);
/** The one model a signed-in individual account has (agy-init.jsonl): `session/new`'s model option. */
export const REAL_MODELS = Object.freeze([{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', description: '' }]);
// agy 1.5.29's modes (agy-init.jsonl). Any other id (auto_edit, yolo) is answered -32602 "Unknown mode".
export const FAKE_MODES = Object.freeze(['default', 'accept-edits', 'auto', 'plan']);
const MODE_WORDS = { default: ['Default', 'Ask before edits and commands, per your permission settings.'], 'accept-edits': ['Accept edits', 'Approve file edits in the workspace without asking.'], auto: ['Auto', 'Approve edits and safe commands; ask before irreversible actions.'], plan: ['Plan', 'Plan carefully before executing a task.'] };
const EFFORTS = { 'gemini-3-flash': ['low', 'high'], 'gemini-3-pro': ['low', 'medium', 'high'], 'claude-sonnet-4-6': [], 'gemini-4-hydrogen': ['low', 'medium', 'high', 'xhigh'] };
const EFFORT_NAMES = { xhigh: 'Extra' };
const COMMANDS = Object.freeze([
  { name: 'goal', description: 'Run until the specified goal is completely finished.' },
  { name: 'compact', description: 'Compact the conversation now (summarize history to free up the context window).' },
  { name: 'plan', description: 'Plan carefully before executing a task.' },
]);
const SIZE = 1048576;
const titleCase = (s) => s.split(/\s+/).filter(Boolean).slice(0, 5).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

let nextPid = 71000;
let nextSession = 1;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOf = (blocks) => (Array.isArray(blocks) ? blocks : []).filter((b) => isObj(b) && b.type === 'text').map((b) => b.text).join('');

class FakeChild extends EventEmitter {
  constructor(fake, command, args, options) {
    super();
    this.fake = fake;
    this.command = command; this.args = args; this.options = options;
    this.pid = nextPid++;
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.received = [];
    this.exited = null;
    this.signals = [];
    this.buf = '';
    this.requestId = 0;
    this.answers = new Map();
    this.authed = null;       // the method authenticate succeeded with
    this.sessions = new Map(); // sessionId -> { model, effort, mode, tier, cwd, mcpServers, meta, dirs }
    this.turn = null;         // { sessionId, ids: [prompt rpc ids], params }
    this.resuming = null;     // a turn agy carries on by itself after a load
    const at = (Array.isArray(args) ? args : []).indexOf('--gemini-dir');
    this.geminiDir = at >= 0 ? args[at + 1] : null;
    this.stdin = new Writable({
      write: (chunk, _enc, cb) => { this.input(chunk); cb(); },
      final: (cb) => { cb(); if (!fake.ignoreEof) this.exit(0, null); },
    });
  }

  // ---- what tests call ----

  send(msg) { if (!this.exited) this.stdout.write(`${JSON.stringify(msg)}\n`); }
  /** Raw text: half a line, garbage, a sign-in link. */
  raw(text) { if (!this.exited) this.stdout.write(text); }
  answer(id, result) { this.send({ jsonrpc: '2.0', result, id }); }
  refuse(id, code, message, data) { this.send({ jsonrpc: '2.0', error: { code, message, ...(data !== undefined && { data }) }, id }); }
  /** One session/update for `sessionId` (the running turn's by default), also kept for a later load. */
  update(update, sessionId = this.turn?.sessionId ?? this.lastSession) {
    this.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
    if (sessionId && update.sessionUpdate !== 'usage_update') (this.fake.historyOf[sessionId] ??= []).push({ sessionId, update });
  }
  /** Ask the client something. Resolves with the client's whole answer line. */
  ask(method, params) {
    const id = `srv-${this.requestId++}`;
    const answer = new Promise((resolve) => this.answers.set(id, resolve));
    this.send({ jsonrpc: '2.0', id, method, params });
    return { id, answer };
  }
  sent(method) { return this.received.filter((m) => m.method === method); }
  die(code = 1, signal = null) { this.exit(code, signal); }
  get lastSession() { return [...this.sessions.keys()].at(-1) ?? null; }

  /** A reply streamed into the running turn (with the turn's message id, as agy gives one). */
  say(text = this.fake.reply, sessionId) { this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, ...this.stepId(sessionId) }, sessionId); }
  think(text = 'Thinking.') { this.update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text }, ...this.stepId() }); }
  // agy's message ids are `step-<n>`: one per model step, odd numbers counted through the whole chat (a tool call
  // ends a step, so the words after it are a new message). The count is read from what the chat holds, so a copy of
  // a chat carries on from where the chat was.
  stepId(sessionId) {
    if (!this.fake.messageIds || !this.turn || (sessionId && sessionId !== this.turn.sessionId)) return {};
    if (!this.turn.messageId) {
      const known = new Set((this.fake.historyOf[this.turn.sessionId] ?? []).map((p) => p.update?.messageId).filter((m) => typeof m === 'string' && m.startsWith('step-')));
      this.turn.messageId = `step-${2 * known.size + 1}`;
    }
    return { messageId: this.turn.messageId };
  }
  usage(used = 21800, size = SIZE) {
    const sid = this.turn?.sessionId ?? this.lastSession;
    if (sid) this.fake.contextUsed.set(sid, used);
    this.update({ sessionUpdate: 'usage_update', used, size });
  }

  /** End the running turn: every prompt still open is answered, the last with `stopReason`. */
  endTurn(stopReason = 'end_turn', { error = null } = {}) {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    const ids = turn.ids.splice(0);
    const last = ids.pop();
    for (const id of ids) this.answer(id, { stopReason: 'end_turn' });
    if (last === undefined) return;
    if (error) this.refuse(last, error.code ?? -32603, error.message ?? 'Internal error', error.data);
    else this.answer(last, { stopReason, usage: { inputTokens: 1200, outputTokens: 5, thoughtTokens: 0, cachedReadTokens: 0 } });
  }

  /** The whole default turn: a reply, token counts, the end. */
  playText(text = this.fake.reply) {
    if (!this.turn) return;
    this.say(text);
    this.usage();
    this.endTurn();
  }

  /**
   * A tool call as agy reports it before asking about it: a `tool_call` running, then an update saying it waits
   * (`pending`). A call agy does not ask about is `toolCall(call, { ask: false })`: only the first. A tool call ends a
   * model step, so the words after it are a message of their own.
   */
  toolCall(call, { ask = true } = {}) {
    if (this.turn) this.turn.messageId = null;
    this.update({ sessionUpdate: 'tool_call', status: 'in_progress', ...call });
    if (ask) this.update({ sessionUpdate: 'tool_call_update', ...call, status: 'pending' });
  }
  toolDone(toolCallId, extra = {}) { this.update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', ...extra }); }

  // What agy offers when it asks: allow once or deny, and nothing else (agy-command-allow.jsonl). `options` replaces them.
  get ALLOW_DENY() { return [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }]; }

  /** A command agy wants to run, and the permission request about it (its title is the command itself). */
  askCommand({ toolCallId = 'call-1', command = 'touch a.txt', options } = {}) {
    const rawInput = { CommandLine: command, WaitMsBeforeAsync: 5000, toolSummary: `Run ${command}` };
    const toolCall = { toolCallId, name: 'run_command', args: rawInput, kind: 'execute', title: command, rawInput };
    this.toolCall(toolCall);
    return this.ask('session/request_permission', {
      sessionId: this.turn?.sessionId ?? this.lastSession, toolCall: { sessionUpdate: 'tool_call', ...toolCall, status: 'pending' },
      options: options ?? this.ALLOW_DENY,
    });
  }

  /** A file edit agy wants to make (`edit_file`), and the permission request about it, which carries the diff. */
  askEdit({ toolCallId = 'edit-1', file = '/tmp/x.txt', from = 'a', to = 'b' } = {}) {
    const rawInput = { Path: file, Replacement: to, Target: from };
    const toolCall = { toolCallId, name: 'edit_file', args: rawInput, kind: 'edit', title: `File ${path.basename(file)}`, locations: [{ path: file }], rawInput };
    this.toolCall(toolCall);
    return this.ask('session/request_permission', {
      sessionId: this.turn?.sessionId ?? this.lastSession,
      toolCall: { sessionUpdate: 'tool_call', ...toolCall, status: 'pending', content: [{ type: 'diff', path: file, newText: to, oldText: from }] },
      options: this.ALLOW_DENY,
    });
  }

  /** An MCP tool call agy wants to make (a tool of `server`), and the permission request about it. */
  askMcp({ toolCallId = 'mcp-1', server = 'canopy', tool = 'look', args = {} } = {}) {
    const rawInput = { Arguments: args, ServerName: server, ToolName: tool };
    const toolCall = { toolCallId, name: 'call_mcp_tool', args: rawInput, kind: 'execute', title: `MCP Tool ${tool}`, rawInput };
    this.toolCall(toolCall);
    return this.ask('session/request_permission', {
      sessionId: this.turn?.sessionId ?? this.lastSession, toolCall: { sessionUpdate: 'tool_call', ...toolCall, status: 'pending' },
      options: this.ALLOW_DENY,
    });
  }

  /**
   * `ask_question` as agy 1.5.29 does it (agy-question.jsonl): no request to answer. The call stays `pending`, the
   * question is written out as the reply's words, and the turn ends. Your next message is the answer.
   */
  askQuestion({ question = 'Which one?', choices = ['A', 'B'], toolCallId = 'ask-1' } = {}) {
    const rawInput = { questions: [{ is_multi_select: false, options: choices, question }] };
    this.toolCall({ toolCallId, name: 'ask_question', args: rawInput, kind: 'other', title: 'Run ask_question', rawInput });
    this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `\n${question}\n${choices.map((c, i) => `- [${i + 1}] ${c}`).join('\n')}\n` } });
    this.endTurn();
  }

  /** A form as an `elicitation/create` request. agy 1.5.29 never sent one (agy asks with `ask_question`); the adapter still reads it. */
  askForm({ question = 'Which one?', choices = ['A', 'B'] } = {}) {
    return this.ask('elicitation/create', {
      sessionId: this.turn?.sessionId ?? this.lastSession, mode: 'form', message: 'A question',
      requestedSchema: { type: 'object', properties: { q1: { type: 'string', title: question, enum: choices }, q1_other: { type: 'string', title: 'Other' } } },
    });
  }

  /** Ask the client to read a file for agy. */
  readFile(file, extra = {}) { return this.ask('fs/read_text_file', { sessionId: this.lastSession, path: file, ...extra }); }

  // ---- the child process surface ----

  kill(signal = 'SIGTERM') {
    this.signals.push(signal);
    if (this.exited) return false;
    if (signal === 'SIGKILL' || !this.fake.ignoreTerm) this.exit(null, signal);
    return true;
  }

  exit(code, signal) {
    if (this.exited) return;
    this.exited = { code, signal };
    for (const resolve of this.answers.values()) resolve(null);
    this.answers.clear();
    setImmediate(() => { this.stdout.end(); this.stderr.end(); this.emit('exit', code, signal); });
  }

  // ---- the server ----

  input(chunk) {
    this.buf += chunk.toString('utf8');
    let at;
    while ((at = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, at);
      this.buf = this.buf.slice(at + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this.received.push(msg);
      this.fake.received.push(msg);
      if (this.exited) continue;
      if (typeof msg.method === 'string') {
        if (msg.id !== undefined) this.handle(msg);
        else this.notified(msg);
      } else { const resolve = this.answers.get(msg.id); this.answers.delete(msg.id); resolve?.(msg); }
    }
  }

  notified(msg) {
    if (msg.method !== 'session/cancel' || this.fake.ignoreCancel) return;
    const sid = msg.params?.sessionId;
    if (this.resuming === sid) this.resuming = null;
    if (this.turn && this.turn.sessionId === sid) this.endTurn('cancelled');
  }

  config(sid) {
    const s = this.sessions.get(sid);
    const fake = this.fake;
    if (fake.noConfigOptions) return {};
    const efforts = fake.efforts?.[s.model] ?? EFFORTS[s.model] ?? [];
    const word = (m) => MODE_WORDS[m] ?? [m, ''];
    return {
      configOptions: [
        { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: s.model, options: fake.models.map((m) => ({ value: m.value, name: m.name, description: m.description })) },
        ...(efforts.length ? [{ id: 'thought_level', name: fake.real ? 'Thinking Level' : 'Thinking', category: 'thought_level', type: 'select', currentValue: s.effort, options: efforts.map((e) => ({ value: e, name: EFFORT_NAMES[e] ?? (fake.real ? e[0].toUpperCase() + e.slice(1) : e) })) }] : []),
        { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: s.mode, options: fake.modeIds.map((m) => ({ value: m, name: word(m)[0], ...(word(m)[1] && { description: word(m)[1] }) })) },
        ...(fake.tier ? [{ id: 'tier', name: 'Speed', category: 'tier', type: 'select', currentValue: s.tier, options: [{ value: 'standard', name: 'Standard' }, { value: 'fast', name: 'Fast' }] }] : []),
      ],
    };
  }

  defaultEffort(model) {
    const levels = this.fake.efforts?.[model] ?? EFFORTS[model] ?? [];
    return this.fake.real && levels.includes('high') ? 'high' : levels[0] ?? null;
  }

  sessionAnswer(sid, withId) {
    const s = this.sessions.get(sid);
    const fake = this.fake;
    // Real agy folds the thinking level into the ids of the older `models` list (`gemini-4-hydrogen-high`), and names
    // the mode it is in with the words it uses for it.
    const levels = (m) => (fake.efforts?.[m.value] ?? EFFORTS[m.value] ?? []);
    const listed = fake.real ? fake.models.flatMap((m) => levels(m).map((e) => ({ id: `${m.value}-${e}`, name: `${m.name} (${e === 'xhigh' ? 'XHigh' : e[0].toUpperCase() + e.slice(1)})` }))) : fake.models.map((m) => ({ id: m.value, name: m.name, description: m.description }));
    const current = fake.real ? `${s.model}-${s.effort}` : s.model;
    return {
      ...(withId && { sessionId: sid }),
      models: { currentModelId: current, availableModels: listed.map((m) => ({ modelId: m.id, name: m.name, ...(m.description !== undefined && { description: m.description }) })) },
      modes: { currentModeId: s.mode, availableModes: fake.modeIds.map((m) => ({ id: m, name: (MODE_WORDS[m] ?? [m])[0], ...(MODE_WORDS[m]?.[1] && { description: MODE_WORDS[m][1] }) })) },
      ...this.config(sid),
      ...(fake.real && { _meta: { antigravity: { tier: { name: 'Antigravity Starter Quota', id: 'free-tier', upgradeUri: 'https://antigravity.google/docs/enterprise' } } } }),
    };
  }

  newSession(sid, params) {
    const first = this.fake.models[0]?.value ?? 'gemini-3-flash';
    // agy opens every session, new or loaded, at its default level (high), whatever the chat was last set to.
    this.sessions.set(sid, { model: first, effort: this.defaultEffort(first), mode: 'default', tier: 'standard', cwd: params.cwd, mcpServers: params.mcpServers, meta: params._meta ?? null, dirs: params.additionalDirectories ?? null });
  }

  signedOut() { return (this.fake.signedIn === false || this.fake.needsAuth) && !this.authed; }

  // What real agy says right after a session call: the commands, the context used so far, and (after a load or
  // resume, once the chat has one) its title. Only in `real` mode.
  chatter(sid, { title = false } = {}) {
    if (!this.fake.real) return;
    // In the recordings these come a few milliseconds after the answer (a write of their own), never in its read.
    setImmediate(() => {
      if (this.exited) return;
      const note = (update) => this.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update } });
      note({ sessionUpdate: 'available_commands_update', availableCommands: COMMANDS });
      note({ sessionUpdate: 'usage_update', used: this.fake.contextUsed.get(sid) ?? 0, size: SIZE });
      if (title && this.fake.titles.has(sid)) note({ sessionUpdate: 'session_info_update', title: this.fake.titles.get(sid) });
    });
  }

  // A setting took: agy tells the chat what it runs with now (and repeats its commands).
  settled(sid, mode = false) {
    if (!this.fake.real || this.exited) return;
    const note = (update) => this.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update } });
    if (mode) note({ sessionUpdate: 'current_mode_update', currentModeId: this.sessions.get(sid).mode });
    note({ sessionUpdate: 'config_option_update', configOptions: this.config(sid).configOptions });
    note({ sessionUpdate: 'available_commands_update', availableCommands: COMMANDS });
  }

  handle(msg) {
    const fake = this.fake;
    const { id, method } = msg;
    const params = isObj(msg.params) ? msg.params : {};
    const ok = (result) => this.answer(id, result ?? null);
    const no = (message, code = -32603, data) => this.refuse(id, code, message, data);
    if (fake.hang.has(method)) return;
    let err = fake.errors[method];
    if (typeof err === 'function') err = err(params, this);
    if (err) {
      if (err.once) delete fake.errors[method];
      return no(err.message ?? 'refused', err.code ?? -32603, err.data);
    }
    if (fake.handlers[method]) {
      const r = fake.handlers[method](params, this, id);
      if (r !== undefined) return ok(r);
    }
    const authNeeded = () => { if (this.signedOut()) { no('Authentication required', -32000); return true; } return false; };
    switch (method) {
      case 'initialize': {
        const info = recordedInit();
        info.agentInfo.version = fake.version;
        if (!fake.appends) delete info.agentCapabilities._meta.antigravity.systemPrompt;
        const caps = info.agentCapabilities.sessionCapabilities ?? {};
        if (!fake.fork) { delete caps.fork; delete info.agentCapabilities.session_capabilities?.fork; }
        if (!fake.dirs) { delete caps.additionalDirectories; delete info.agentCapabilities.session_capabilities?.additionalDirectories; }
        return ok(info);
      }
      case 'authenticate': {
        if (fake.signInLink) { this.raw(`Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/auth?client_id=fake&state=SECRET-STATE\n`); return; }
        if (fake.signedIn === false && !fake.canSignIn.includes(params.methodId)) return no('Authentication failed', -32000);
        this.authed = params.methodId;
        return ok({});
      }
      case 'session/new': {
        if (authNeeded()) return;
        const sid = fake.sessionIds.shift() ?? `agy-session-${nextSession++}`;
        this.newSession(sid, params);
        fake.known.add(sid);
        ok(this.sessionAnswer(sid, true));
        this.chatter(sid);
        return;
      }
      case 'session/load': case 'session/resume': {
        if (authNeeded()) return;
        const sid = params.sessionId;
        if (!fake.known.has(sid)) return no(fake.missing.message, fake.missing.code);
        this.newSession(sid, params);
        if (method === 'session/load') for (const p of fake.historyOf[sid] ?? []) this.send({ jsonrpc: '2.0', method: 'session/update', params: p });
        ok(this.sessionAnswer(sid, false));
        this.chatter(sid, { title: true });
        if (fake.autoResume && method === 'session/load') {
          this.resuming = sid;
          setImmediate(() => { if (this.resuming === sid && !this.exited) this.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Carrying on.' } } } }); });
        }
        return;
      }
      case 'session/fork': {
        if (!fake.fork) return no(`Method not found: ${method}`, -32601);
        if (authNeeded()) return;
        const from = params.sessionId;
        if (!fake.known.has(from)) return no(fake.missing.message, fake.missing.code);
        const saved = fake.historyOf[from] ?? [];
        const at = params._meta?.jetbrains?.air?.fork?.messageId;
        let kept = saved.length;
        if (at !== undefined) {
          if (typeof at !== 'string' || !at) return no('invalid fork point', -32602);
          const i = saved.findLastIndex((p) => p.update?.messageId === at && p.update.sessionUpdate !== 'user_message_chunk');
          if (i < 0) return no(`fork point message ${JSON.stringify(at)} is not a message of this agent`, -32602);
          kept = i + 1;
          while (kept < saved.length && saved[kept].update?.sessionUpdate !== 'user_message_chunk') kept += 1;
        }
        const sid = fake.sessionIds.shift() ?? `agy-session-${nextSession++}`;
        fake.historyOf[sid] = saved.slice(0, kept).map((p) => ({ ...p, sessionId: sid }));
        this.newSession(sid, params);
        fake.known.add(sid);
        fake.forks.push({ from, id: sid, messageId: at ?? null, kept });
        if (fake.titles.has(from)) fake.titles.set(sid, fake.titles.get(from));
        ok(this.sessionAnswer(sid, true));
        this.chatter(sid);
        return;
      }
      case 'session/list':
        if (authNeeded()) return;
        return ok({ sessions: fake.sessions, nextCursor: null });
      case 'session/close':
        this.sessions.delete(params.sessionId);
        return ok({});
      case 'session/set_config_option': {
        const s = this.sessions.get(params.sessionId);
        if (!s) return no('Session not found', -32002);
        const key = { model: 'model', thought_level: 'effort', mode: 'mode', tier: 'tier' }[params.configId];
        // agy's words for what it refuses (agy-config.jsonl, agy-bad-model.jsonl), all -32602.
        if (!key) return no(`Unknown config option: ${params.configId}`, -32602);
        if (key === 'mode' && (fake.refuseModes.includes(params.value) || !fake.modeIds.includes(params.value))) return no(`Unknown mode: ${params.value}`, -32602);
        if (key === 'model' && !fake.models.some((m) => m.value === params.value)) return no(`Unknown model ID: ${params.value}`, -32602);
        if (key === 'effort' && !(fake.efforts?.[s.model] ?? EFFORTS[s.model] ?? []).includes(params.value)) return no(`Thinking level "${params.value}" is not offered for model "${fake.models.find((m) => m.value === s.model)?.name ?? s.model}"`, -32602);
        s[key] = params.value;
        if (key === 'model') s.effort = this.defaultEffort(s.model);
        ok(this.config(params.sessionId));
        this.settled(params.sessionId, key === 'mode');
        return;
      }
      case 'session/set_mode': {
        const s = this.sessions.get(params.sessionId);
        if (!s) return no('Session not found', -32002);
        if (fake.refuseModes.includes(params.modeId) || !fake.modeIds.includes(params.modeId)) return no(`Unknown mode: ${params.modeId}`, -32602);
        s.mode = params.modeId;
        ok({});
        this.settled(params.sessionId, true);
        return;
      }
      case 'session/set_model': {
        const s = this.sessions.get(params.sessionId);
        if (!s) return no('Session not found', -32002);
        if (!fake.models.some((m) => m.value === params.modelId)) return no(`Unknown model ID: ${params.modelId}`, -32602);
        s.model = params.modelId;
        ok({});
        this.settled(params.sessionId);
        return;
      }
      case 'session/prompt': {
        const sid = params.sessionId;
        if (!this.sessions.has(sid)) return no('Session not found', -32002);
        (fake.historyOf[sid] ??= []).push({ sessionId: sid, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: textOf(params.prompt) } } });
        fake.prompts.push({ sessionId: sid, prompt: params.prompt, meta: params._meta ?? null });
        if (this.turn) {
          if (fake.steer === 'refuse') return no('A prompt is already running', -32603);
          // A steer: the running prompt is answered end_turn, and the turn carries on under this one.
          const earlier = this.turn.ids.splice(0);
          for (const old of earlier) this.answer(old, { stopReason: 'end_turn' });
          this.turn.ids.push(id);
          this.turn.params = params;
          if (!fake.holdTurns && !fake.script) setImmediate(() => this.playText(fake.reply));
          return;
        }
        this.turn = { sessionId: sid, ids: [id], params };
        if (fake.real && fake.title !== false && !fake.titles.has(sid)) {
          const text = textOf(params.prompt);
          const title = typeof fake.title === 'function' ? fake.title(text) : fake.title ?? titleCase(text.replace(/<canopy_instructions>[\s\S]*?<\/canopy_instructions>\s*/, ''));
          fake.titles.set(sid, title);
          // agy names the chat a moment after the prompt, while the turn runs.
          setImmediate(() => { if (!this.exited) this.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'session_info_update', title } } }); });
        }
        if (fake.script) { const turn = this.turn; setImmediate(() => { try { fake.script(this, turn); } catch (e) { fake.scriptError = e; } }); return; }
        if (!fake.holdTurns) setImmediate(() => this.playText(fake.reply));
        return;
      }
      default: return no(`Method not found: ${method}`, -32601);
    }
  }
}

export function createFakeAgy(script = {}) {
  const fake = {
    children: [], spawns: [], received: [], execs: [], prompts: [], forks: [], steps: 0,
    version: '1.5.29',
    hang: new Set(), errors: {}, handlers: {},
    holdTurns: false, script: null, scriptError: null, reply: 'OK',
    signedIn: true, canSignIn: [], signInLink: false, needsAuth: false,
    steer: 'end', refuseModes: [], modeIds: [...FAKE_MODES], models: FAKE_MODELS.map((m) => ({ ...m })), efforts: null, tier: false,
    real: false, title: undefined, titles: new Map(), contextUsed: new Map(),
    noConfigOptions: false, appends: true,
    known: new Set(), historyOf: {}, sessions: [], autoResume: false,
    ignoreCancel: false, ignoreEof: false, ignoreTerm: false,
    spawnThrows: null, spawnError: null,
    sessionIds: [],
    missing: { code: -32002, message: 'Resource not found: session' },
    cli: {},
    messageIds: true, fork: true, dirs: true,
    ...script,
  };
  if (fake.real) {
    if (!script.models) fake.models = REAL_MODELS.map((m) => ({ ...m }));
    fake.efforts ??= null;
  }
  fake.hang = new Set(fake.hang);
  fake.known = new Set(fake.known);
  Object.defineProperty(fake, 'last', { get: () => fake.children.at(-1) ?? null });
  fake.sent = (method) => fake.received.filter((m) => m.method === method);
  fake.alive = () => fake.children.filter((c) => !c.exited);
  fake.spawnFn = (command, args, options) => {
    fake.spawns.push({ command, args, options });
    if (fake.spawnThrows) throw fake.spawnThrows;
    const child = new FakeChild(fake, command, args, options);
    if (fake.spawnError) {
      const error = fake.spawnError;
      child.pid = undefined;
      child.exited = { code: null, signal: null };
      setImmediate(() => child.emit('error', error));
      return child;
    }
    fake.children.push(child);
    return child;
  };
  // execFile's shape: (file, args, options, callback) -> a child with stdin. Answers from `fake.cli` by the arguments.
  fake.execFn = (file, args, options, callback) => {
    fake.execs.push({ file, args: [...args], options });
    const key = args.join(' ');
    let r = fake.cli[key];
    if (typeof r === 'function') r = r(args, options);
    const child = new EventEmitter();
    child.stdin = new Writable({ write: (_c, _e, cb) => cb() });
    setImmediate(() => {
      if (!r) return callback(Object.assign(new Error(`no answer for agy ${key}`), { code: 2 }), '', `unknown command ${key}\n`);
      if (r.hang) return callback(Object.assign(new Error('timed out'), { killed: true, signal: 'SIGKILL', code: null }), '', '');
      if (r.spawnError) return callback(r.spawnError, '', '');
      const err = r.exit === 0 && !r.signal ? null : Object.assign(new Error(`Command failed: agy ${key}`), { code: r.exit ?? null, signal: r.signal ?? null });
      callback(err, r.stdout ?? '', r.stderr ?? '');
    });
    return child;
  };
  return fake;
}
