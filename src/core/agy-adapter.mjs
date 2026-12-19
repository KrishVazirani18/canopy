// Antigravity adapter: translates `agy acp` traffic (the Agent Client Protocol, JSON-RPC 2.0) into Canopy's own event
// format, the same one adapter.mjs produces for Claude Code and codex-adapter.mjs for Codex. The UI only ever sees
// these events, so an Antigravity chat reuses the transcript, the approval cards and the sidebar. If agy changes what
// it sends, only this file changes. Nothing here throws and nothing here does I/O: input that cannot be read becomes a
// `raw` event labelled `adapter-error`, and input the adapter does not know is dropped unless `debug` is set.
//
//   adapt(params, opts)          the `params` of one `session/update` in, zero or more events out, no memory
//   createAdapter(opts)          one per chat: { adapt, endTurn, request, reset, usage }, with the memory one update
//                                lacks (the reply and thinking being streamed, open tool calls, token counts, what
//                                was already said). ACP has no "turn started" or "turn ended" notification: a turn
//                                starts with its first update and ends with the *response* to `session/prompt`, which
//                                the session hands to endTurn().
//   adaptHistory(updates, opts)  the `session/update` params a `session/load` replayed, in order, as the events a
//                                saved chat shows: a `turn-end` per turn, unfinished tool calls closed as interrupted
//   savedHistory(updates, id)    adaptHistory as a chat shows it: every user message with an id (`<id>#<n>` by its
//                                place when agy gave none), Canopy's leads and standing note taken out
//   forkPoint(updates, events, at)   where `session/fork` cuts to keep everything before the user message `events[at]`:
//                                { messageId, cut }, or null when the turn before it carries no id of agy's
//   requestOf(msg, opts)         a request from agy (`session/request_permission`, `elicitation/create`) described for
//                                Canopy's card, or null when it is not a question for the user
//   replyTo(request, answer)     Canopy's answer as the result agy expects: { result, stops }. `stops` means the answer
//                                ends the turn (the session then also sends `session/cancel`).
//   initEvent(info, extra)       `initialize` + `session/new` (or `session/load` / `session/resume`) as an `init` event
//
// What agy sends (fixtures/AGY-FIXTURES.md has the evidence):
//   - A reply streams as `agent_message_chunk`, thinking as `agent_thought_chunk`. Nothing marks the end of a message:
//     it ends where something else begins (a tool call, thinking after text), at `usage_update` (agy closes every
//     model reply with one), and at the turn's end.
//   - A tool call is `tool_call` then `tool_call_update`s. Every field but `toolCallId` is optional in an update, and an
//     update's `content` replaces what was there. agy names its tools in `title` and `rawInput` (Cascade's argument
//     names: `CommandLine`, `TargetFile`, `TargetContent`…), so a row is named from those, the way Claude's rows are
//     named: Bash, Read, Edit, MultiEdit, Write, Grep, Glob, WebFetch, WebSearch, Agent, TodoWrite, MCP tools by
//     their own names. A call whose details have not arrived yet is held back until they do (or it runs), so a row is
//     never drawn empty.
//   - agy's to-do list is `update_steps` tool calls (`rawInput.steps`); ACP's own `plan` update is read the same way.
//     Either becomes the TodoWrite row Claude's and Codex's to-do lists are drawn as.
//   - Its questions are `elicitation/create` forms (`ask_question`: fields q1, q1_other…) and permission requests
//     whose tool call id starts `interaction_` (the options are the choices).
//
// What the session does with it (the Codex session's pattern):
//   - every `session/update` notification: `for (const ev of adapter.adapt(msg.params, { sessionId })) emit(ev)`
//   - every `session/prompt` response or error: `adapter.endTurn(resultOrError)`, the only place a turn ends. A turn
//     that will never get one (agy crashed, a forced stop) is ended with `endTurn({ error: { message } })`.
//   - a request from agy: `const req = adapter.request(msg, { sessionId })`. null: answer it yourself (fs/…) or refuse
//     it. Otherwise emit `req.events` first (a row agy asked about before describing it), then the `permission` event
//     from `req.base`; keep `req` and answer with `replyTo(req, answer)`. `stops: true` means also send
//     `session/cancel`. Nobody to answer: `req.fallback`.
//   - kinds this file emits that a session usually routes through its own bookkeeping: `meta {engine, title}` and
//     `meta {engine, commands}` (the Codex session's publishMeta), `setting {key: 'model' | 'effort' | 'mode', value}`
//     (`mode` is agy's own mode id, for the session to map to Canopy's permission modes), and
//     `context {totalTokens, maxTokens, percentage}` from each `usage_update` (the session may add `limits`).
//
// opts: {
//   sessionId   this chat's session: updates that name another session are dropped
//   parent      createAdapter only: the update belongs to an agent of this chat (`sessionId` is then the agent's)
//               whose work is drawn under the Agent row with this id
//   turnId      createAdapter only, per call: the id the session gives the turn now running (else one is made up)
//   model       string or () => string: stamped on assistant-text and turn-end (agy does not say per message)
//   debug       emit `raw` for unknown input (capped at 8 KB)
//   unknown     (label, keys) => void: told about every update, tool or request this file does not know, debug or
//               not, so the host can notice agy changing under it. Gets the keys of the payload, never its content.
//   verbose     also surface agy's own chatter (none known yet)
//   images      true | false: carry tool-result image data (default: live yes, history no)
//   toolOutput  emit `tool-output` while a command prints (a kind the renderer has to opt in to)
//   inFlight    adaptHistory only: the last turn is still running, so leave it open
//   now         clock (tests)
// }
import { stripLeads } from './notes.mjs';
import { peerEvent, unwrapPeer } from './peer-text.mjs';
import { CANOPY_SERVER, shownName } from './tool-registry.mjs';
import { CHROME_SERVER } from './background-chrome.mjs';
import { toolIcons } from './tool-icons.mjs';
import { answerOf as elicitAnswer, describe as describeElicitation } from './elicitation.mjs';

export const ENGINE = 'antigravity';

// Canopy's own MCP servers, known to every chat and every replay: agy names their tools `mcp_<server>_<tool>`, and
// `canopy_chrome` starts with `canopy_`, so without them `mcp_canopy_chrome_click` would read as the `canopy` server's
// `chrome_click`.
const OWN_SERVERS = Object.freeze([CANOPY_SERVER, CHROME_SERVER]);

// Canopy's standing note, carried ahead of a session's first prompt when agy takes no system prompt (agy-session.mjs).
export const INSTRUCTIONS_OPEN = '<canopy_instructions>';
export const INSTRUCTIONS_CLOSE = '</canopy_instructions>';

/** A message's text without Canopy's standing note ahead of it. An unclosed note takes the whole text. */
export function stripInstructions(text) {
  const s = typeof text === 'string' ? text : '';
  if (!s.trimStart().startsWith(INSTRUCTIONS_OPEN)) return s;
  const end = s.indexOf(INSTRUCTIONS_CLOSE);
  return end < 0 ? '' : s.slice(end + INSTRUCTIONS_CLOSE.length).replace(/^\s+/, '');
}

// What the user typed, from what agy replays: a moved chat's digest, a note and the standing note taken out, in the
// order a prompt carries them (digest, note, standing note, words), whatever order they come in.
const userWords = (text) => stripLeads(stripInstructions(stripLeads(text)));

const KB = 1024;
const TEXT_CAP = 128 * KB;
const TEXT_HEAD = 96 * KB;
const TEXT_TAIL = 32 * KB;
const INPUT_CAP = 32 * KB;
const IMAGE_MAX = 4;
const IMAGE_CHARS = 2 * KB * KB;
const STRUCTURED_CAP = 256 * KB;
const RAW_CAP = 8 * KB;
const NOTICE_CAP = 2000;
const THROTTLE_MS = 100;
const OPEN_MAX = 512;
const SAID_MAX = 64;
const TODO_MAX = 200;
const CHILD_MAX = 64;
const CARD_OPTIONS = 12;
// A swarm's own tools that are not steps (the board, waiting on the workers).
const SWARM_CHORES = new Set(['read_board', 'swarm_wait', 'post_message']);
// A step a worker of this chat took (a swarm's worker, a sub-agent): agy sends it on the chat with the worker's
// conversation id ahead of the call's own id.
const WORKER_CALL = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):./i;

const COMMAND_LEAD = /^Command exited with code (-?\d+)\.\s*\n\s*\nCommand output:\n?/;
const NOT_RUN = 'Not approved, so it did not run.';
const NOT_CHANGED = 'Not approved, so nothing was changed.';

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// The updates this file reads, and the ones that are known and say nothing.
const UPDATES = new Set([
  'agent_message_chunk', 'agent_thought_chunk', 'user_message_chunk', 'tool_call', 'tool_call_update', 'plan',
  'available_commands_update', 'current_mode_update', 'config_option_update', 'session_info_update', 'usage_update',
]);
// What an agent's update may say in the chat: its steps and its words, under its Agent row.
const CHILD_KINDS = new Set(['tool-start', 'tool-result', 'tool-output', 'assistant-text', 'thinking', 'raw']);

// Requests agy makes of the client that are questions for the user, and the ones the session answers itself.
const PROMPTS = new Set(['session/request_permission', 'elicitation/create']);
const OTHER_REQUESTS = new Set(['fs/read_text_file', 'fs/write_text_file', 'terminal/create', 'terminal/output', 'terminal/release',
  'terminal/wait_for_exit', 'terminal/kill']);

// ACP's stop reasons, as a turn's end says them.
const STOPS = { end_turn: 'success', max_tokens: 'success', max_turn_requests: 'success', refusal: 'error', cancelled: 'interrupted' };

// ---- small helpers ----

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v : []);
const strip = (v) => str(v).replace(ANSI, '');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const plain = (v) => isObj(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

function rawEvent(label, payload) {
  let s;
  try { s = JSON.stringify(payload); } catch { s = undefined; }
  if (s === undefined) return { kind: 'raw', label, raw: String(payload), truncated: true };
  return s.length > RAW_CAP ? { kind: 'raw', label, raw: s.slice(0, RAW_CAP), truncated: true } : { kind: 'raw', label, raw: payload };
}

// Input this file does not know. The host hears about it (opts.unknown); the transcript only in debug.
function unknownFrame(opts, label, payload) {
  try { opts?.unknown?.(label, isObj(payload) ? Object.keys(payload).slice(0, 24) : []); } catch { /* observers never break the adapter */ }
  return opts?.debug ? [rawEvent(label, payload)] : [];
}

// The renderer rewrites notices that start with these two prefixes into fixed sentences.
function noticeText(text) {
  let t = strip(text).trim();
  if (t.length > NOTICE_CAP) t = `${t.slice(0, NOTICE_CAP)}…`;
  return /^(Rate limited|Auth: )/.test(t) ? `Antigravity: ${t}` : t;
}

function capText(s) {
  if (s.length <= TEXT_CAP) return { text: s, truncated: false };
  let head = TEXT_HEAD;
  let tail = s.length - TEXT_TAIL;
  if ((s.charCodeAt(head - 1) & 0xfc00) === 0xd800) head--;
  if ((s.charCodeAt(tail) & 0xfc00) === 0xdc00) tail++;
  return { text: `${s.slice(0, head)}\n\n… [${tail - head} characters not shown] …\n\n${s.slice(tail)}`, truncated: true };
}

// True when `v` would serialize to more than `limit` characters, without serializing it.
function exceeds(v, limit) {
  let n = 0;
  const walk = (x, depth) => {
    if (typeof x === 'string') { n += x.length + 2; return; }
    if (x === null || typeof x !== 'object') { n += 8; return; }
    if (depth > 64) { n = limit + 1; return; }
    n += 2;
    if (Array.isArray(x)) { for (let i = 0; i < x.length && n <= limit; i++) walk(x[i], depth + 1); return; }
    for (const k of Object.keys(x)) { n += k.length + 4; walk(x[k], depth + 1); if (n > limit) return; }
  };
  walk(v, 0);
  return n > limit;
}

function modelOf(opts, state) {
  let m = opts?.model;
  if (typeof m === 'function') { try { m = m(); } catch { m = null; } }
  return (typeof m === 'string' && m) || state?.model || null;
}

function grow(have, more) {
  if (have.length >= TEXT_CAP) return have;
  return have.length + more.length > TEXT_CAP ? have + more.slice(0, TEXT_CAP - have.length) : have + more;
}

// One field of agy's tool arguments, whichever way it is spelled (Cascade writes PascalCase; other tools camelCase or
// snake_case).
function field(raw, ...names) {
  if (!isObj(raw)) return undefined;
  for (const n of names) if (raw[n] !== undefined && raw[n] !== null) return raw[n];
  const want = new Set(names.map((n) => n.replace(/[_-]/g, '').toLowerCase()));
  for (const [k, v] of Object.entries(raw)) if (v !== undefined && v !== null && want.has(k.replace(/[_-]/g, '').toLowerCase())) return v;
  return undefined;
}
const fstr = (raw, ...names) => { const v = field(raw, ...names); return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''; };
const fnum = (raw, ...names) => { const v = field(raw, ...names); const n = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };

// ---- content blocks ----

// ACP content blocks (text, image, audio, resource, resource_link) as text plus the pictures worth carrying.
function contentParts(blocks, keepImages) {
  const lines = [];
  const images = [];
  let omitted = 0;
  let chars = 0;
  for (const b of list(blocks)) {
    if (b == null) continue;
    if (typeof b === 'string') { lines.push(b); continue; }
    if (!isObj(b)) continue;
    switch (b.type) {
      case 'text': lines.push(str(b.text)); break;
      case 'image': {
        lines.push('[image]');
        const mediaType = str(b.mimeType ?? b.mediaType).toLowerCase();
        const ok = keepImages && typeof b.data === 'string' && IMAGE_TYPES.has(mediaType) && images.length < IMAGE_MAX && chars + b.data.length <= IMAGE_CHARS;
        if (ok) { chars += b.data.length; images.push({ mediaType, data: b.data }); } else omitted++;
        break;
      }
      case 'audio': lines.push('[audio]'); break;
      case 'resource': {
        const r = isObj(b.resource) ? b.resource : {};
        lines.push(typeof r.text === 'string' ? r.text : `[resource${r.uri ? `: ${r.uri}` : ''}]`);
        break;
      }
      case 'resource_link': lines.push(b.uri ? `${b.name ? `${b.name}\n` : ''}${b.uri}` : '[resource]'); break;
      default: lines.push(`[${typeof b.type === 'string' ? b.type : 'unknown'}]`);
    }
  }
  return { text: lines.join('\n'), images, omitted };
}

// A tool call's `content`: [{ type: 'content', content: block } | { type: 'diff', path, oldText, newText } |
// { type: 'terminal', terminalId }]. The blocks and the diffs, apart.
function callContent(content) {
  const blocks = [];
  const diffs = [];
  let terminal = null;
  for (const c of list(content)) {
    if (!isObj(c)) continue;
    if (c.type === 'content' && c.content != null) blocks.push(c.content);
    else if (c.type === 'diff') diffs.push({ path: str(c.path), oldText: typeof c.oldText === 'string' ? c.oldText : null, newText: str(c.newText) });
    else if (c.type === 'terminal') terminal = str(c.terminalId) || terminal;
  }
  return { blocks, diffs, terminal };
}

// ---- naming a tool call ----

// agy's own name for the tool, when it says one: the call's `name` (agy 1.5.29 sends it on every call: `read_file`,
// `run_command`, `edit_file`, `write_file`, `call_mcp_tool`, `ask_question`, `invoke_subagent`), `_meta`, or as the
// title's first word ("Run ask_question"). Lower case with underscores, or ''.
function agyToolName(call) {
  const meta = isObj(call._meta) ? call._meta : {};
  const said = [call.name, meta.toolName, meta.tool_name, meta.antigravity?.toolName, meta.antigravity?.tool_name, meta['agy.toolName']].find((v) => typeof v === 'string' && /^[a-z][a-z0-9_]*$/.test(v));
  if (said) return said;
  const t = str(call.title).trim();
  // A snake_case name at the start ("replace_file_content: notes.txt"), or a title that is one lower-case word.
  const m = /^(?:Run\s+)?([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/.exec(t) ?? /^([a-z][a-z0-9]*)$/.exec(t);
  return m ? m[1] : '';
}

// An MCP tool's name, as Claude Code writes one. Canopy's own tools reach agy through one server (tool-relay.mjs) and
// go by the name a Claude chat calls them.
const mcpName = (server, tool) => shownName(server, tool) ?? `mcp__${server || 'server'}__${tool || 'tool'}`;

// The server and tool of an MCP call: `rawInput {ServerName, ToolName, Arguments}`, a title `Run mcp_<server>_<tool>`
// or `MCP Tool <tool>`. Null when the call is not an MCP call.
function mcpOf(call, servers) {
  const raw = isObj(call.rawInput) ? call.rawInput : {};
  const server = fstr(raw, 'ServerName', 'serverName', 'server_name', 'server');
  const tool = fstr(raw, 'ToolName', 'toolName', 'tool_name');
  if (server && tool) return { server, tool, args: field(raw, 'Arguments', 'arguments', 'args') };
  const title = str(call.title).trim();
  if (/^(?:Run\s+)?mcp_/.test(title)) {
    const rest = title.replace(/^Run\s+/, '').split(/\s+/)[0].slice(4);
    // mcp_<server>_<tool>: a known server name decides where the server ends; else the first part is the server.
    const known = [...(servers ?? OWN_SERVERS)].filter((s) => rest.startsWith(`${s}_`)).sort((a, b) => b.length - a.length)[0];
    const sv = known ?? rest.split('_')[0];
    const tl = rest.slice(sv.length + 1);
    if (sv && tl) return { server: sv, tool: tl, args: Object.keys(raw).length ? raw : undefined };
  }
  const m = /^MCP Tool:?\s+(\S+)/.exec(title);
  if (m) return { server: server || 'mcp', tool: m[1], args: Object.keys(raw).length ? raw : undefined };
  return null;
}

function argsOf(v) {
  if (v == null) return {};
  if (!isObj(v)) return { value: typeof v === 'string' ? clip(v, INPUT_CAP) : v };
  const { toolSummary, ...rest } = v; // agy adds a one-line summary of its own to every MCP call
  return exceeds(rest, STRUCTURED_CAP) ? { truncated: true } : rest;
}

const firstPath = (call) => str(list(call.locations).find((l) => isObj(l) && typeof l.path === 'string')?.path);

// The to-do list a call carries: `update_steps` (`steps: [{title, status}]`) or a `todos` list.
function stepsOf(call) {
  const raw = isObj(call.rawInput) ? call.rawInput : {};
  const steps = field(raw, 'steps', 'Steps', 'todos', 'Todos');
  if (!Array.isArray(steps)) return null;
  return steps.filter(isObj).slice(0, TODO_MAX).map((s) => {
    const content = clip(str(s.title ?? s.Title ?? s.content ?? s.step ?? s.description), NOTICE_CAP);
    const st = str(s.status ?? s.Status).toLowerCase().replace(/[\s-]/g, '_');
    const status = st === 'in_progress' || st === 'inprogress' || st === 'active' || st === 'running' ? 'in_progress'
      : st === 'completed' || st === 'done' || st === 'complete' ? 'completed' : 'pending';
    return { content, status, activeForm: content };
  }).filter((t) => t.content);
}

// What a call is, as Canopy draws it: { name, input } for a row, { todo } for the to-do list, { silent: true } for a
// call with no row of its own, and `known: false` when nothing about it was recognised (reported, drawn plainly).
function rowOf(call, servers) {
  const raw = isObj(call.rawInput) ? call.rawInput : {};
  const kind = str(call.kind);
  const tool = agyToolName(call);
  const title = str(call.title).trim();
  const { diffs } = callContent(call.content);

  const todos = tool === 'update_steps' || field(raw, 'steps', 'Steps') !== undefined ? stepsOf(call) : null;
  if (todos) return { todo: todos };
  if (tool === 'update_steps') return { todo: [] };

  const mcp = mcpOf(call, servers);
  if (mcp) return { name: mcpName(mcp.server, mcp.tool), input: argsOf(mcp.args), mcp };

  // agy asking the user (`ask_question`; its permission request's id starts `interaction_`): the row Claude's
  // AskUserQuestion draws, with the questions as far as agy says them. The card itself comes from the request.
  if (tool === 'ask_question' || tool === 'ask_user' || str(call.toolCallId).startsWith('interaction_')) {
    const asked = field(raw, 'questions', 'Questions');
    const qs = (Array.isArray(asked) ? asked : Object.keys(raw).length ? [raw] : []).filter(isObj).slice(0, 12).map((q) => ({
      question: clip(fstr(q, 'question', 'Question', 'text', 'title', 'Title'), NOTICE_CAP), header: '',
      options: list(field(q, 'options', 'Options', 'choices', 'Choices')).slice(0, CARD_OPTIONS).map((o) => ({ label: clip(typeof o === 'string' ? o : fstr(o, 'label', 'Label', 'title', 'name', 'value'), 500), description: '' })).filter((o) => o.label),
      multiSelect: field(q, 'multiSelect', 'MultiSelect', 'multiple', 'is_multi_select') === true,
    })).filter((q) => q.question);
    return { name: 'AskUserQuestion', input: { questions: qs }, question: true };
  }

  // A swarm's bookkeeping (its board, waiting on it, the plan its Overview reads) is not a step: the agents' own rows
  // say the swarm is working.
  if (SWARM_CHORES.has(tool)) return { silent: true };
  if (/\/\.system_generated\/swarm\//.test(fstr(raw, 'TargetFile', 'targetFile', 'Path', 'path', 'AbsolutePath') || firstPath(call))) return { silent: true };

  // Sub-agents: `invoke_subagent {Role, Prompt}`, `swarm {action: 'add', …}`. Only handing an agent work is a row.
  if (tool === 'invoke_subagent' || tool === 'swarm' || (field(raw, 'Prompt', 'prompt') !== undefined && field(raw, 'Role', 'role', 'Agent', 'agent', 'SubagentType', 'subagent_type') !== undefined)) {
    const action = fstr(raw, 'action', 'Action');
    if (tool === 'swarm' && action && action !== 'add') return { silent: true };
    const prompt = fstr(raw, 'Prompt', 'prompt', 'Task', 'task', 'Instruction', 'instruction', 'brief', 'Brief');
    const role = fstr(raw, 'Role', 'role', 'Agent', 'agent', 'SubagentType', 'subagent_type', 'Name', 'name');
    const description = fstr(raw, 'TaskSummary', 'Description', 'description', 'Summary', 'summary') || (role ? `${role[0].toUpperCase()}${role.slice(1)}` : 'Agent');
    return { name: 'Agent', input: { description: clip(description, NOTICE_CAP), prompt: clip(prompt, INPUT_CAP), ...(role && { subagent_type: clip(role, 120) }) }, agent: true, agentName: role || null, monitor: /swarm_monitor|stall monitor/i.test(prompt) };
  }

  const command = fstr(raw, 'CommandLine', 'commandLine', 'command_line', 'command', 'Command', 'cmd');
  if (command || kind === 'execute' || tool === 'run_command') {
    const cwd = fstr(raw, 'Cwd', 'cwd', 'workingDirectory', 'WorkingDirectory');
    return { name: 'Bash', input: { command: clip(command || title.replace(/^Run(?: command)?:?\s*/i, ''), INPUT_CAP), ...(cwd && { cwd }) }, command: true };
  }

  // Files changed: a diff ACP's way ({path, oldText, newText}), or Cascade's snippets.
  const target = fstr(raw, 'TargetFile', 'targetFile', 'target_file', 'file_path', 'filePath', 'FilePath', 'AbsolutePath', 'absolutePath', 'path', 'Path') || diffs[0]?.path || firstPath(call);
  const chunks = field(raw, 'ReplacementChunks', 'replacementChunks', 'replacement_chunks', 'edits', 'Edits');
  if (Array.isArray(chunks) && chunks.length) {
    const edits = chunks.filter(isObj).slice(0, 100).map((c) => ({ old_string: clip(fstr(c, 'TargetContent', 'targetContent', 'old_string', 'oldText'), INPUT_CAP), new_string: clip(fstr(c, 'ReplacementContent', 'replacementContent', 'new_string', 'newText'), INPUT_CAP) }));
    if (edits.length === 1) return { name: 'Edit', input: { file_path: target, ...edits[0] }, edit: true };
    return { name: 'MultiEdit', input: { file_path: target, edits }, edit: true };
  }
  const oldS = field(raw, 'TargetContent', 'targetContent', 'target_content', 'old_string', 'oldString', 'oldText', 'Target');
  const newS = field(raw, 'ReplacementContent', 'replacementContent', 'replacement_content', 'new_string', 'newString', 'newText', 'Replacement');
  if (typeof oldS === 'string' || typeof newS === 'string') {
    return { name: 'Edit', input: { file_path: target, old_string: clip(str(oldS), INPUT_CAP), new_string: clip(str(newS), INPUT_CAP) }, edit: true };
  }
  const code = field(raw, 'CodeContent', 'codeContent', 'code_content', 'content', 'Content', 'FileContent');
  if (typeof code === 'string' && target && (tool === 'write_to_file' || kind === 'edit' || field(raw, 'TargetFile', 'targetFile') !== undefined)) {
    return { name: 'Write', input: { file_path: target, content: clip(code, INPUT_CAP) }, edit: true };
  }
  if (diffs.length) {
    const d = diffs[0];
    const rest = diffs.slice(1, 100).map((x) => ({ file_path: x.path, old_string: clip(x.oldText ?? '', INPUT_CAP), new_string: clip(x.newText, INPUT_CAP) }));
    if (d.oldText === null) return { name: 'Write', input: { file_path: d.path || target, content: clip(d.newText, INPUT_CAP), ...(rest.length && { more: rest }) }, edit: true };
    return { name: 'Edit', input: { file_path: d.path || target, old_string: clip(d.oldText, INPUT_CAP), new_string: clip(d.newText, INPUT_CAP), ...(rest.length && { more: rest }) }, edit: true };
  }
  if (kind === 'delete') return { name: 'Edit', input: { file_path: target, old_string: '', new_string: '', deleted: true }, edit: true };
  if (kind === 'move') {
    const to = fstr(raw, 'Destination', 'destination', 'NewPath', 'newPath', 'to');
    return { name: 'Edit', input: { file_path: target, old_string: '', new_string: '', ...(to && { moved_to: to }) }, edit: true };
  }
  if (kind === 'edit' || /^(?:replace_file_content|multi_replace_file_content|write_to_file|edit_file)$/.test(tool)) {
    return { name: 'Edit', input: { file_path: target, old_string: '', new_string: '' }, edit: true, thin: true };
  }

  // The web: a page (read_url_content), a search (search_web). Before the code searches, which share `query`.
  const url = fstr(raw, 'Url', 'url', 'URL');
  if (tool === 'search_web' || (field(raw, 'query') !== undefined && field(raw, 'domain') !== undefined) || (kind === 'fetch' && !url && field(raw, 'query', 'Query') !== undefined)) {
    return { name: 'WebSearch', input: { query: clip(fstr(raw, 'query', 'Query') || title, INPUT_CAP) } };
  }
  if (url || kind === 'fetch' || tool === 'read_url_content') return { name: 'WebFetch', input: { url: url || title } };

  // Searches: text in files (grep_search), file names (find_by_name), a folder's listing (list_dir).
  const query = fstr(raw, 'Query', 'query', 'Pattern', 'pattern', 'SearchQuery', 'regex');
  const where = fstr(raw, 'SearchPath', 'searchPath', 'search_path', 'SearchDirectory', 'searchDirectory', 'DirectoryPath', 'directoryPath', 'directory', 'path', 'Path') || firstPath(call);
  if (tool === 'find_by_name' || (field(raw, 'SearchDirectory', 'searchDirectory') !== undefined && field(raw, 'Pattern', 'pattern') !== undefined)) {
    return { name: 'Glob', input: { pattern: query || where, ...(where && { path: where }) } };
  }
  if (tool === 'list_dir' || (field(raw, 'DirectoryPath', 'directoryPath') !== undefined && !query)) {
    return { name: 'Glob', input: { pattern: where || title, ...(where && { path: where }) } };
  }
  if (tool === 'grep_search' || tool === 'codebase_search' || (kind === 'search' && query)) {
    const includes = field(raw, 'Includes', 'includes', 'glob');
    const glob = Array.isArray(includes) ? includes.filter((s) => typeof s === 'string').join(',') : str(includes);
    return { name: 'Grep', input: { pattern: query || title, ...(where && { path: where }), ...(glob && { glob }) } };
  }

  // Reading a file (view_file).
  if (kind === 'read' || /^(?:view_file|view_code_item|view_file_outline|read_file)$/.test(tool)) {
    const file = target;
    if (file || kind === 'read') {
      const start = fnum(raw, 'StartLine', 'startLine', 'start_line', 'offset');
      const end = fnum(raw, 'EndLine', 'endLine', 'end_line');
      const limit = fnum(raw, 'limit') ?? (start !== null && end !== null && end >= start ? end - start + 1 : null);
      return { name: 'Read', input: { file_path: file, ...(start !== null && { offset: start }), ...(limit !== null && { limit }) } };
    }
  }
  if (kind === 'search') return { name: 'Grep', input: { pattern: query || title, ...(where && { path: where }) } };

  // Thinking out loud and switching mode are not steps.
  if (kind === 'think' || kind === 'switch_mode') return { silent: true };

  // Anything else: drawn under agy's own name with what it was given.
  const name = tool || clip(title, 80) || 'Tool';
  const input = exceeds(raw, STRUCTURED_CAP) ? { truncated: true } : { ...raw };
  if (title && !('title' in input)) input.title = clip(title, NOTICE_CAP);
  return { name, input, known: false };
}

// Enough is known to draw the row: a command, a file, a pattern… Before that the call is held back.
function drawable(row) {
  if (!row || row.silent || row.todo) return false;
  const i = row.input ?? {};
  switch (row.name) {
    case 'Bash': return !!str(i.command);
    case 'Read': return !!str(i.file_path);
    case 'Edit': return !!str(i.file_path) && !row.thin;
    case 'MultiEdit': return !!str(i.file_path) && list(i.edits).length > 0;
    case 'Write': return !!str(i.file_path);
    case 'Grep': case 'Glob': return !!str(i.pattern);
    case 'WebFetch': return !!str(i.url);
    case 'WebSearch': return !!str(i.query);
    case 'Agent': return !!str(i.prompt);
    default: return true;
  }
}

const finished = (status) => status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'canceled';

// ---- tool events ----

function common(id, ctx) {
  return { parent: null, uuid: id ?? null, at: ctx.at, messageId: id ?? null, agentId: null, turnId: ctx.turnId ?? null };
}

function startEvent(id, row, call, ctx) {
  const icons = toolIcons(isObj(call._meta) ? call._meta : null);
  return { kind: 'tool-start', id, name: row.name, input: row.input ?? {}, ...common(id, ctx), ...(icons.length ? { icons } : {}) };
}

// What a finished call says: { text, isError, images, omitted, structured, declined }.
function outcome(call, row, ctx, rec) {
  const o = { text: '', isError: false, images: [], omitted: 0, structured: null, declined: false };
  const keepImages = ctx.history ? ctx.opts.images === true : ctx.opts.images !== false;
  const status = str(call.status);
  const parts = contentParts(callContent(call.content).blocks, keepImages);
  const out = isObj(call.rawOutput) ? call.rawOutput : null;
  const said = parts.text || (out ? strip(fstr(out, 'combinedOutput', 'combined_output', 'output', 'Output', 'stdout', 'result', 'text', 'content')) : typeof call.rawOutput === 'string' ? call.rawOutput : '');
  o.text = strip(said); o.images = parts.images; o.omitted = parts.omitted;
  const rejected = (rec?.request?.decided ?? rec?.decided) === 'reject';
  if (row.command) {
    let code = out ? fnum(out, 'exitCode', 'ExitCode', 'exit_code', 'code') : null;
    // agy 1.5.29 writes "Command exited with code 0.\n\nCommand output:\n" ahead of what the command printed: the
    // exit code is read from it when the structured output lacks one, and the row shows only what was printed.
    const lead = COMMAND_LEAD.exec(o.text);
    if (lead) { if (code === null) code = Number(lead[1]); o.text = o.text.slice(lead[0].length); }
    o.structured = { status: status || null, exitCode: code };
    // agy says `completed` for a command that exited non-zero: the exit code is what says it failed.
    if (status === 'failed' || (code !== null && code !== 0)) {
      o.isError = true;
      if (rejected) { o.declined = true; o.text = NOT_RUN; } else if (!o.text.trim()) o.text = code !== null ? `Exit code ${code}` : 'The command failed.';
    }
    return o;
  }
  if (row.edit) {
    o.structured = { status: status || null, path: row.input?.file_path ?? null };
    if (status === 'failed') {
      o.isError = true;
      if (rejected) { o.declined = true; o.text = NOT_CHANGED; } else o.text = o.text.trim() ? `This change could not be made.\n${o.text.trim()}` : 'This change could not be made.';
    } else if (!o.text.trim()) o.text = row.name === 'Write' ? 'File created' : row.input?.deleted ? 'File deleted' : 'File updated';
    return o;
  }
  // A question agy put as plain words (see `ask_question` in rowOf) is "failed" in a replay and never finishes live: it
  // was asked, not broken, so its row says nothing more than the question.
  if (row.question) { o.text = ''; return o; }
  if (status === 'failed') {
    o.isError = true;
    if (rejected) { o.declined = true; o.text = NOT_RUN; } else if (!o.text.trim()) o.text = row.mcp ? 'The tool call failed.' : row.agent ? 'The agent could not be reached.' : 'This step failed.';
  }
  if (out && !o.text && !row.agent) o.structured = exceeds(out, STRUCTURED_CAP) ? { truncated: true } : out;
  return o;
}

function resultEvent(id, row, call, ctx, rec) {
  const o = outcome(call, row, ctx, rec);
  const capped = capText(o.text);
  const ev = {
    kind: 'tool-result', id, content: capped.text, isError: o.isError, parent: null, uuid: id ?? null, at: ctx.at,
    images: o.images, imagesOmitted: o.omitted, truncated: capped.truncated, fullLength: o.text.length,
    structured: o.structured, detached: false,
  };
  if (o.declined) ev.declined = true;
  return ev;
}

// A call that never got its result: the turn was stopped, failed, or the app closed.
function interruptedResult(id, start, history) {
  const ev = {
    kind: 'tool-result', id, content: '', isError: true, interrupted: true,
    parent: start?.parent ?? null, uuid: start?.uuid ?? null, at: start?.at ?? null, ...(start?.agentId && { agentId: start.agentId }),
    images: [], imagesOmitted: 0, truncated: false, fullLength: 0, structured: null, detached: false,
  };
  if (history) ev.history = true;
  return ev;
}

// The to-do list: the same TodoWrite row Claude's and Codex's lists are drawn as, said once per change.
function todoEvents(todos, ctx, key) {
  if (!todos.length) return [];
  const state = ctx.state;
  let n = 0;
  if (state) {
    const said = JSON.stringify(todos);
    if (state.lastPlan === said) return [];
    state.lastPlan = said;
    n = ++state.plans;
  }
  const id = `plan:${key ?? ctx.turnId ?? 'turn'}:${n}`;
  const shared = { parent: null, uuid: null, at: ctx.at };
  return [
    { kind: 'tool-start', id, name: 'TodoWrite', input: { todos }, ...shared, messageId: null, agentId: null, turnId: ctx.turnId ?? null },
    { kind: 'tool-result', id, content: 'To-do list updated', isError: false, ...shared, images: [], imagesOmitted: 0, truncated: false, fullLength: 18, structured: null, detached: false },
  ];
}

// Remembers a call while it is open.
function openCall(state, id) {
  if (!state || typeof id !== 'string' || !id) return null;
  let rec = state.calls.get(id);
  if (!rec) {
    if (state.calls.size >= OPEN_MAX) state.calls.delete(state.calls.keys().next().value);
    rec = { call: { toolCallId: id }, row: null, start: null, done: false, out: '', pending: '', sentAt: -Infinity, decided: null };
    state.calls.set(id, rec);
  }
  return rec;
}

// What a permission request says about its call, laid over what the call said itself. The request's title is a
// question ("Run edit_file?"); the call's own title, which helps name the row, is kept when it has one.
function askedAbout(call, asked) {
  const next = merge(call, asked);
  if (typeof call.title === 'string' && call.title) next.title = call.title;
  return next;
}

// An update's fields laid over the call: every field but the id is optional, and a field sent replaces the old one.
function merge(call, u) {
  const next = { ...call };
  for (const [k, v] of Object.entries(u)) if (k !== 'sessionUpdate' && v !== undefined) next[k] = v;
  return next;
}

// ---- agents ----
//
// agy marks handing an agent work (`invoke_subagent`, `swarm {action: 'add'}`) done at once, while the agent works on
// in its own conversation. Its row is held open (`held`) until the agent is done: the coordinator kills it by name
// (`swarm {action: 'kill', name}`), or the turn ends. A worker's steps come on this chat only when they need an answer
// from you, each with the worker's conversation id ahead of its own (WORKER_CALL). They go under the worker's row
// when it can be told which one that is: the one agent still working that has no worker yet. Otherwise they stay rows
// of the chat's own, as before.

/** The rows of agents that are done: the one named `name`, or every one. */
function agentsDone(state, name, ctx) {
  const out = [];
  for (const [id, rec] of state.calls) {
    if (!rec.held || (name && rec.row?.agentName !== name)) continue;
    out.push(resultEvent(id, rec.row, { ...rec.call, status: 'completed' }, ctx, rec));
    state.calls.delete(id);
  }
  return out;
}

/** The agent row a worker's step goes under ({ parent, agentId }), or null when it cannot be told. */
function workerOf(state, id) {
  const m = state ? WORKER_CALL.exec(id) : null;
  if (!m) return null;
  const worker = m[1].toLowerCase();
  let parent = state.workers.get(worker);
  if (!parent) {
    const taken = new Set(state.workers.values());
    const free = [...state.calls].filter(([k, r]) => r.held && !r.row?.monitor && !taken.has(k));
    if (free.length !== 1) return null;
    parent = free[0][0];
    if (state.workers.size >= CHILD_MAX) state.workers.delete(state.workers.keys().next().value);
    state.workers.set(worker, parent);
  }
  return { parent, agentId: worker };
}

const TOOL_KINDS = new Set(['tool-start', 'tool-result', 'tool-output']);
function underWorker(events, id, w) {
  if (w) for (const ev of events) if (ev.id === id && TOOL_KINDS.has(ev.kind)) { ev.parent = w.parent; ev.agentId = w.agentId; }
  return events;
}

function toolEvents(u, ctx) {
  const id = str(u.toolCallId);
  const state = ctx.state;
  // A worker's step comes in the middle of whatever the coordinator is saying: it waits until those words end (the
  // next tool call, usage_update or the turn's end), so the reply is not cut mid-sentence.
  if (state?.turn && WORKER_CALL.test(id) && (state.turn.text.trim() || state.turn.thinking.trim())) {
    state.waiting.push(...underWorker(callEvents(u, { ...ctx, keepWords: true }), id, workerOf(state, id)));
    if (state.waiting.length > OPEN_MAX) state.waiting.splice(0, state.waiting.length - OPEN_MAX);
    return [];
  }
  return underWorker(callEvents(u, ctx), id, id ? workerOf(state, id) : null);
}

function callEvents(u, ctx) {
  const id = str(u.toolCallId);
  if (!id) return unknownFrame(ctx.opts, `agy/${u.sessionUpdate}`, u);
  const state = ctx.state;
  const out = [];
  // A new call ends the message before it. An update of a call already open (a command still running in the
  // background) does not: the reply streaming meanwhile is one message, unless the update draws a row.
  if (state && u.sessionUpdate === 'tool_call') out.push(...words(ctx));
  const rec = openCall(state, id);
  const call = rec ? merge(rec.call, u) : merge({ toolCallId: id }, u);
  if (rec) rec.call = call;
  const row = rowOf(call, state?.servers);
  // The coordinator is done with a worker (or all of them): its row says so now.
  const raw = isObj(call.rawInput) ? call.rawInput : {};
  if (state && agyToolName(call) === 'swarm' && fstr(raw, 'action', 'Action') === 'kill' && finished(str(call.status)) && !rec?.killed) {
    if (rec) rec.killed = true;
    out.push(...agentsDone(state, fstr(raw, 'name', 'Name') || null, ctx));
  }
  if (row.todo) {
    if (rec) { rec.row = row; if (finished(str(call.status))) state.calls.delete(id); }
    const todo = todoEvents(row.todo, ctx, id);
    if (todo.length && state && u.sessionUpdate !== 'tool_call') out.push(...words(ctx));
    return [...out, ...todo];
  }
  if (row.silent) { if (rec && finished(str(call.status))) state.calls.delete(id); return out; }
  if (row.known === false && !(rec?.reported)) {
    if (rec) rec.reported = true;
    unknownFrame(ctx.opts, `agy/tool/${str(call.kind) || 'other'}:${clip(row.name, 60)}`, isObj(call.rawInput) ? call.rawInput : {});
  }
  const status = str(call.status);
  const done = finished(status);
  // No memory: a result can be said, a start only when the update says enough on its own.
  if (!rec) {
    if (u.sessionUpdate === 'tool_call' && (drawable(row) || status === 'in_progress' || done)) out.push(startEvent(id, row, call, ctx));
    if (done && (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update')) {
      out.push(status === 'cancelled' || status === 'canceled' ? interruptedResult(id, null, ctx.history) : resultEvent(id, row, call, ctx, null));
    }
    return out;
  }
  rec.row = row;
  if (!rec.start && (drawable(row) || status === 'in_progress' || done || rec.asked)) {
    if (u.sessionUpdate !== 'tool_call') out.push(...words(ctx));
    rec.start = startEvent(id, row, call, ctx);
    out.push(rec.start);
  }
  if (!done) {
    // What a running call has printed so far (agy has no terminal here, so it comes as content).
    if (ctx.opts.toolOutput && rec.start && !ctx.history) {
      const text = strip(contentParts(callContent(call.content).blocks, false).text);
      if (text && text !== rec.out) {
        const more = text.startsWith(rec.out) ? text.slice(rec.out.length) : null;
        rec.pending = more === null ? text : grow(rec.pending, more);
        rec.replace = rec.replace || more === null;
        rec.out = text;
        const now = state.now();
        if (now - rec.sentAt >= THROTTLE_MS) {
          rec.sentAt = now;
          out.push({ kind: 'tool-output', id, text: rec.pending, ...(rec.replace && { replace: true }) });
          rec.pending = ''; rec.replace = false;
        }
      }
    }
    return out;
  }
  // An agent handed its work: agy says done, the agent is only starting. Its row works on until the agent is done.
  const said = strip(contentParts(callContent(call.content).blocks, false).text).trim() || call.rawOutput != null;
  if (row.agent && status === 'completed' && rec.start && !said) { rec.held = true; return out; }
  if (status === 'cancelled' || status === 'canceled') out.push(interruptedResult(id, rec.start, ctx.history));
  else out.push(resultEvent(id, row, call, ctx, rec));
  state.calls.delete(id);
  return out;
}

// ---- words ----

const chunkText = (u) => {
  const c = u.content;
  if (isObj(c)) return c.type === 'text' ? str(c.text) : contentParts([c], false).text;
  if (Array.isArray(c)) return contentParts(c, false).text;
  return '';
};

function assistantEvent(text, ctx, aborted, id) {
  const ev = { kind: 'assistant-text', text, model: modelOf(ctx.opts, ctx.state), ...common(id, ctx), aborted, phase: null };
  if (ctx.state && !aborted && ctx.state.turn) ctx.state.turn.answer = text;
  return ev;
}

// The reply and the thinking being streamed end where something else begins; workers' steps that waited for them
// to end come right after.
function flushWords(ctx, aborted = false) {
  const t = ctx.state?.turn;
  const waited = ctx.state?.waiting?.length ? ctx.state.waiting.splice(0) : [];
  if (!t) return waited;
  const out = [];
  if (t.thinking.trim()) out.push({ kind: 'thinking', text: t.thinking, ...common(t.thinkingId, ctx) });
  t.thinking = ''; t.thinkingId = null;
  if (t.text.trim()) out.push(assistantEvent(t.text, ctx, aborted, t.textId));
  t.text = ''; t.textId = null;
  return [...out, ...waited];
}
/** flushWords, except while a worker's step is being put aside (`keepWords`): the coordinator's words go on. */
const words = (ctx) => (ctx.keepWords ? [] : flushWords(ctx));

function beginTurn(ctx) {
  const state = ctx.state;
  if (!state || state.turn) return [];
  state.seq++;
  const id = typeof ctx.opts.turnId === 'string' && ctx.opts.turnId ? ctx.opts.turnId : `turn-${state.seq}`;
  state.turn = { id, text: '', textId: null, thinking: '', thinkingId: null, answer: '', parts: 0, plans: 0 };
  state.lastPlan = null;
  ctx.turnId = id;
  if (ctx.history) return [];
  return [{ kind: 'message-start', model: modelOf(ctx.opts, state), messageId: id, turnId: id }];
}

function messageChunk(u, ctx) {
  const text = chunkText(u);
  if (!text) return [];
  const state = ctx.state;
  const out = [];
  if (state) {
    const t = state.turn;
    if (t.thinking.trim()) { out.push({ kind: 'thinking', text: t.thinking, ...common(t.thinkingId, ctx) }); t.thinking = ''; t.thinkingId = null; }
    // A chunk of another message (when agy names its messages) ends the one before it.
    if (typeof u.messageId === 'string' && u.messageId && t.textId && u.messageId !== t.textId && t.text.trim()) {
      out.push(assistantEvent(t.text, ctx, false, t.textId)); t.text = ''; t.textId = null;
    }
    if (!t.textId) t.textId = str(u.messageId) || `${t.id}:m${++t.parts}`;
    t.text = grow(t.text, text);
  }
  if (!ctx.history) out.push({ kind: 'text-delta', text, index: 0, messageId: state?.turn?.textId ?? (str(u.messageId) || null) });
  return out;
}

function thoughtChunk(u, ctx) {
  const text = chunkText(u);
  if (!text) return [];
  const state = ctx.state;
  const out = [];
  if (state) {
    const t = state.turn;
    // Thinking after words is the next step's: the words before it are a message of their own.
    if (t.text.trim()) { out.push(assistantEvent(t.text, ctx, false, t.textId)); t.text = ''; t.textId = null; }
    if (!t.thinkingId) t.thinkingId = str(u.messageId) || `${t.id}:t${++t.parts}`;
    t.thinking = grow(t.thinking, text);
  }
  if (!ctx.history) out.push({ kind: 'thinking-delta', text, index: 0, messageId: state?.turn?.thinkingId ?? (str(u.messageId) || null) });
  return out;
}

// ---- the chat's own state ----

function contextEvent(u, ctx) {
  const used = typeof u.used === 'number' && Number.isFinite(u.used) ? u.used : null;
  const size = typeof u.size === 'number' && Number.isFinite(u.size) ? u.size : null;
  const out = ctx.state ? flushWords(ctx) : [];
  if (ctx.state) ctx.state.usage = { used, size, cost: isObj(u.cost) ? u.cost : ctx.state.usage?.cost ?? null };
  // agy closes every model reply with what the turn has used so far: the turn's cost while it runs (a swarm can run long).
  const soFar = isObj(u._meta) && isObj(u._meta.antigravity) ? u._meta.antigravity.turnUsage : null;
  if (ctx.state?.turn && isObj(soFar)) ctx.state.turnSoFar = soFar;
  if (used === null || size === null || size <= 0 || ctx.history) return out;
  out.push({ kind: 'context', totalTokens: used, maxTokens: size, percentage: Math.min(100, Math.round((used / size) * 100)) });
  return out;
}

function commandsEvent(u, ctx) {
  const commands = list(u.availableCommands).filter((c) => isObj(c) && typeof c.name === 'string' && c.name).slice(0, 200).map((c) => ({
    name: c.name.replace(/^\//, ''), description: clip(str(c.description), 500), argumentHint: clip(str(c.input?.hint), 200),
  }));
  const key = JSON.stringify(commands);
  if (ctx.state) { if (ctx.state.commandsKey === key) return []; ctx.state.commandsKey = key; }
  // A saved chat's commands are the live chat's business: a replay says nothing about them.
  return ctx.history ? [] : [{ kind: 'meta', engine: ENGINE, commands }];
}

// The settings agy reports. `model` and `effort` are Canopy's own words for two of them; agy's mode keeps its id
// (`mode`), which the session maps to Canopy's permission modes.
const SETTING_KEYS = { model: 'model', thought_level: 'effort', mode: 'mode' };

function settingEvents(pairs, ctx) {
  const out = [];
  for (const [key, value] of pairs) {
    if (typeof value !== 'string') continue;
    if (ctx.state) { if (ctx.state.settings.get(key) === value) continue; ctx.state.settings.set(key, value); }
    if (key === 'model' && ctx.state) ctx.state.model = value;
    if (!ctx.history) out.push({ kind: 'setting', key, value, engine: ENGINE });
  }
  return out;
}

function configEvents(u, ctx) {
  const pairs = [];
  for (const o of list(u.configOptions)) {
    if (!isObj(o)) continue;
    const key = SETTING_KEYS[str(o.category)] ?? SETTING_KEYS[str(o.id)];
    if (key) pairs.push([key, typeof o.currentValue === 'string' ? o.currentValue : null]);
  }
  return settingEvents(pairs, ctx);
}

function titleEvent(u, ctx) {
  const title = str(u.title).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!title) return [];
  if (ctx.state) { if (ctx.state.title === title) return []; ctx.state.title = title; }
  return [{ kind: 'meta', engine: ENGINE, title }];
}

function userChunk(u, ctx) {
  // Live, the window drew the message when it was sent. In a replay it is the start of a turn.
  if (!ctx.history) return [];
  const t = ctx.state?.user;
  const c = u.content;
  const blocks = Array.isArray(c) ? c : [c];
  for (const b of blocks) {
    if (!isObj(b) || !t) continue;
    if (b.type === 'text') t.text = grow(t.text, str(b.text));
    else if (b.type === 'image') {
      t.images++;
      const mediaType = str(b.mimeType).toLowerCase();
      if (IMAGE_TYPES.has(mediaType) && typeof b.data === 'string' && t.imageData.length < 6 && b.data.length <= 2_000_000) t.imageData.push({ mediaType, data: b.data });
    } else if (b.type === 'resource' || b.type === 'resource_link') t.documents++;
  }
  if (t && !t.uuid && typeof u.messageId === 'string') t.uuid = u.messageId;
  return [];
}

// ---- turns ----

function claudeShaped(u) {
  if (!isObj(u)) return null;
  const cached = num(u.cachedReadTokens ?? u.cached_read_tokens);
  const written = num(u.cachedWriteTokens ?? u.cached_write_tokens);
  const thought = num(u.thoughtTokens ?? u.thought_tokens);
  // agy 1.5 counts cached reads apart from the input already, and thinking inside the output.
  return {
    inputTokens: num(u.inputTokens ?? u.input_tokens), outputTokens: num(u.outputTokens ?? u.output_tokens),
    cacheReadInputTokens: cached, cacheCreationInputTokens: written, thinkingTokens: thought, webSearchRequests: 0,
  };
}

function add(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = num(a[k]) + num(b[k]);
  return out;
}

// Reads what endTurn() was given: a `session/prompt` result, a JSON-RPC error, or an Error the session's RPC layer
// made of one.
function endOf(x) {
  if (isObj(x) && isObj(x.result)) return { result: x.result, error: null };
  if (isObj(x) && isObj(x.error)) return { result: null, error: x.error };
  if (x instanceof Error) return { result: null, error: { message: x.message, code: x.code ?? null, data: x.data ?? null } };
  if (isObj(x) && typeof x.stopReason === 'string') return { result: x, error: null };
  if (isObj(x) && (typeof x.message === 'string' || typeof x.code === 'number')) return { result: null, error: x };
  return { result: isObj(x) ? x : {}, error: null };
}

// The words agy uses when a turn could not be run. JSON-RPC errors carry a code and a message; agy's own words
// decide which of Canopy's sentences fits.
function errorInfo(error) {
  const e = isObj(error) ? error : {};
  const text = `${str(e.message)} ${typeof e.data === 'string' ? e.data : isObj(e.data) ? JSON.stringify(e.data).slice(0, 2000) : ''}`;
  if (/auth(?:entication|orization)? required|not signed in|sign in|UNAUTHENTICATED|\b401\b/i.test(text)) return { code: 'auth', text: 'Antigravity needs you to sign in again.' };
  if (/RESOURCE_EXHAUSTED|\b429\b|rate.?limit|quota/i.test(text)) return { code: 'rate-limit', text: 'You hit a usage limit. Try again later.' };
  if (/\b50[0-9]\b|\bUNAVAILABLE\b|\bINTERNAL\b|DEADLINE_EXCEEDED/.test(text) || /overloaded/i.test(text)) return { code: 'overloaded', text: 'Google had a problem on its side. Try again.' };
  if (/context|too long|token limit/i.test(text) && /exceed|too long|limit/i.test(text)) return { code: 'prompt-too-long', text: 'This chat is too long for the model. Start a new chat to carry on.' };
  return { code: 'api', text: null };
}

function errorNotice(error, at, history) {
  const e = isObj(error) ? error : {};
  const info = errorInfo(e);
  const own = noticeText(e.message);
  const ev = { kind: 'notice', level: 'warn', code: 'api-error', apiError: typeof e.code === 'number' ? String(e.code) : null, errorCode: info.code, apiStatus: null, text: info.text || own || 'Antigravity reported an error.', at };
  if (info.text && own && own !== info.text) ev.detail = own;
  if (history) ev.history = true;
  return ev;
}

function turnEndEvent(ctx, { result, error, text, turnUsage, history }) {
  const stopReason = typeof result?.stopReason === 'string' ? result.stopReason : null;
  const subtype = error ? 'error' : STOPS[stopReason] ?? 'success';
  const interrupted = subtype === 'interrupted';
  const failed = subtype === 'error';
  const usage = ctx.state?.usage ?? null;
  const message = error ? noticeText(error.message) : stopReason === 'refusal' ? 'The model declined to answer.' : '';
  const info = error ? errorInfo(error) : null;
  const ev = {
    kind: 'turn-end', subtype, isError: failed,
    cost: null, durationMs: null, turns: null,
    errors: failed ? [message || 'Antigravity reported an error.'] : [], text: text ?? '',
    fastState: null, fastReason: null,
    interrupted, turnCost: null, turnUsage: turnUsage ?? null,
    apiMs: null, ttftMs: null, ttftStreamMs: null, timeToRequestMs: null,
    stopReason, terminalReason: null, apiStatus: null,
    usage: turnUsage ?? null, modelUsage: null,
    denials: [], queued: 0, origin: null,
    userUuid: null, userUuids: [], sessionId: ctx.opts.sessionId ?? null,
    localCommand: null, startupFailure: null, credentialExpiresAt: null,
    errorCode: failed ? (info?.code ?? (stopReason === 'refusal' ? 'refusal' : 'api')) : null,
    reason: null,
    turnId: ctx.turnId ?? null, startedAt: null, completedAt: null, at: ctx.at,
    contextTokens: usage?.used ?? null, contextWindow: usage?.size ?? null,
    model: history ? null : modelOf(ctx.opts, ctx.state),
  };
  if (history) ev.history = true;
  return ev;
}

// The turn ends: what was still streaming is said, every row without a result is closed, then `turn-end`.
function closeTurn(ctx, end, history) {
  const state = ctx.state;
  const out = [];
  const { result, error } = end;
  const cancelled = result?.stopReason === 'cancelled';
  out.push(...flushWords(ctx, cancelled || !!error));
  for (const [id, rec] of state.calls) {
    if (!rec.start) continue;
    // agy puts `ask_question` as the reply's last words and ends the turn with the call still `pending`: the question
    // stands, and your next message is its answer, so the row is closed as asked, not as stopped.
    if (rec.row?.question && !cancelled && !error) out.push(resultEvent(id, rec.row, { ...rec.call, status: 'completed' }, ctx, rec));
    // An agent still working when its coordinator's turn ends cleanly: the coordinator had what it needed from it.
    else if (rec.held && !cancelled && !error) out.push(resultEvent(id, rec.row, { ...rec.call, status: 'completed' }, ctx, rec));
    else out.push(interruptedResult(id, rec.start, history));
  }
  state.calls.clear();
  if (error) out.push(errorNotice(error, ctx.at, history));
  const turnUsage = claudeShaped(result?.usage);
  if (turnUsage) { state.total = add(state.total, turnUsage); state.last = turnUsage; }
  out.push(turnEndEvent(ctx, { result, error, text: state.turn?.answer ?? '', turnUsage, history }));
  state.turn = null;
  state.turnSoFar = null;
  state.lastPlan = null;
  return out;
}

// ---- entry points ----

function adapterError(err, m) {
  const error = String(err?.stack ?? err).slice(0, 2000);
  let frame;
  try { frame = JSON.stringify(m); } catch { frame = undefined; }
  if (frame === undefined) return [{ kind: 'raw', label: 'adapter-error', raw: { error } }];
  return [{ kind: 'raw', label: 'adapter-error', raw: frame.length > RAW_CAP ? { error, message: frame.slice(0, RAW_CAP), truncated: true } : { error, message: m } }];
}

const foreign = (p, opts) => {
  const mine = opts?.sessionId;
  return typeof mine === 'string' && !!mine && typeof p.sessionId === 'string' && p.sessionId !== mine;
};

// Accepts the params of a session/update ({sessionId, update}), the whole notification, or a bare update.
function updateOf(m) {
  if (!isObj(m)) return null;
  if (m.method === 'session/update' && isObj(m.params)) return { p: m.params, u: isObj(m.params.update) ? m.params.update : null };
  if (isObj(m.update)) return { p: m, u: m.update };
  if (typeof m.sessionUpdate === 'string') return { p: {}, u: m };
  return null;
}

// Updates that are about the chat, not the turn: they never start one.
const OUTSIDE = new Set(['available_commands_update', 'current_mode_update', 'config_option_update', 'session_info_update', 'usage_update']);

function run(m, opts, state, history = false) {
  try {
    const found = updateOf(m);
    if (!found) return unknownFrame(opts, 'agy/unknown', m);
    const { p, u } = found;
    if (!u) return unknownFrame(opts, 'agy/update/unknown', p);
    if (foreign(p, opts)) return [];
    const kind = typeof u.sessionUpdate === 'string' ? u.sessionUpdate : '';
    const now = state?.now ?? Date.now;
    const ctx = { opts, state, at: history ? null : now(), turnId: state?.turn?.id ?? null, history };
    if (!UPDATES.has(kind)) return unknownFrame(opts, `agy/update/${kind || 'unknown'}`, u);
    const out = [];
    if (state && !OUTSIDE.has(kind) && !(kind === 'user_message_chunk')) out.push(...beginTurn(ctx));
    switch (kind) {
      case 'agent_message_chunk': out.push(...messageChunk(u, ctx)); break;
      case 'agent_thought_chunk': out.push(...thoughtChunk(u, ctx)); break;
      case 'user_message_chunk': out.push(...userChunk(u, ctx)); break;
      case 'tool_call': case 'tool_call_update': out.push(...toolEvents(u, ctx)); break;
      case 'plan': {
        if (state) out.push(...flushWords(ctx));
        const todos = list(u.entries).filter(isObj).slice(0, TODO_MAX).map((e) => {
          const content = clip(str(e.content), NOTICE_CAP);
          return { content, status: e.status === 'in_progress' ? 'in_progress' : e.status === 'completed' ? 'completed' : 'pending', activeForm: content };
        }).filter((t) => t.content);
        out.push(...todoEvents(todos, ctx, null));
        break;
      }
      case 'usage_update': out.push(...contextEvent(u, ctx)); break;
      case 'available_commands_update': out.push(...commandsEvent(u, ctx)); break;
      case 'current_mode_update': out.push(...settingEvents([['mode', str(u.currentModeId) || null]], ctx)); break;
      case 'config_option_update': out.push(...configEvents(u, ctx)); break;
      case 'session_info_update': out.push(...titleEvent(u, ctx)); break;
      default: break;
    }
    return out;
  } catch (err) {
    return adapterError(err, m);
  }
}

export function adapt(params, opts = {}) {
  return run(params, opts ?? {}, null);
}

const freshState = (base) => ({
  now: typeof base.now === 'function' ? base.now : Date.now,
  calls: new Map(),      // tool call id -> { call (merged), row, start, done, out, pending, sentAt, decided, asked, held }
  workers: new Map(),    // a worker's conversation id -> the id of its agent row (see workerOf)
  turn: null,            // the turn running: { id, text, textId, thinking, thinkingId, answer, parts }
  seq: 0,                // turns started, for made-up turn ids
  model: null,
  usage: null,           // { used, size, cost } from the last usage_update
  total: null, last: null,
  plans: 0, lastPlan: null,
  turnSoFar: null,       // agy's `turnUsage` for the turn running, as its last usage_update said
  waiting: [],           // a worker's events put aside until the coordinator's words end (see toolEvents)
  settings: new Map(),   // 'model' | 'effort' | 'mode' -> what agy last said
  commandsKey: null, title: null,
  servers: new Set([...OWN_SERVERS, ...(Array.isArray(base.mcpServers) ? base.mcpServers.filter((s) => typeof s === 'string') : [])]),
  user: null,            // adaptHistory: the user's message being replayed
});

// One per chat. Remembers what one update cannot know: the reply and thinking being streamed, the open tool calls,
// the token counts, the model, and what was already said.
export function createAdapter(opts = {}) {
  const base = opts ?? {};
  let state = freshState(base);
  let children = new Map();
  const childOf = (o, make) => {
    const id = typeof o.parent === 'string' && o.parent && typeof o.sessionId === 'string' && o.sessionId ? o.sessionId : null;
    if (!id) return null;
    let mem = children.get(id) ?? null;
    if (!mem && make) {
      if (children.size >= CHILD_MAX) children.delete(children.keys().next().value);
      mem = freshState(base);
      children.set(id, mem);
    }
    return { id, state: mem };
  };
  const optsOf = (o) => (o ? { ...base, ...o } : base);
  return {
    adapt: (params, o) => {
      const opts = optsOf(o);
      const child = childOf(opts, true);
      if (!child) return run(params, opts, state);
      const out = [];
      for (const ev of run(params, opts, child.state)) {
        if (!CHILD_KINDS.has(ev.kind)) continue;
        if (ev.kind !== 'raw') { if (!ev.parent) ev.parent = opts.parent; ev.agentId = child.id; }
        out.push(ev);
      }
      return out;
    },
    // The response to `session/prompt` ({stopReason, usage}), or the error it failed with. A turn that never got
    // one (agy crashed, the chat was force-stopped) is ended with an error ({ message }) so its rows are closed.
    endTurn: (x, o) => {
      try {
        const opts = optsOf(o);
        const end = endOf(x);
        const ctx = { opts, state, at: state.now(), turnId: state.turn?.id ?? (typeof opts.turnId === 'string' ? opts.turnId : null), history: false };
        if (!state.turn) {
          // A turn with no update at all (refused at once, or answered with nothing): it still ends.
          state.seq++;
          state.turn = { id: ctx.turnId ?? `turn-${state.seq}`, text: '', textId: null, thinking: '', thinkingId: null, answer: '', parts: 0 };
          ctx.turnId = state.turn.id;
        }
        return closeTurn(ctx, end, false);
      } catch (err) { state.turn = null; return adapterError(err, x); }
    },
    // The card a request from agy asks for, with the tool call it is about looked up from this chat's open calls.
    // `events`: a call agy asks about before its details had arrived is drawn now, so the card has a row to sit on.
    request: (msg, o) => {
      try {
        const opts = optsOf(o);
        const child = childOf(opts, false);
        const mem = child ? child.state : state;
        const id = str(msg?.params?.toolCall?.toolCallId);
        const rec = mem && id ? mem.calls.get(id) ?? null : null;
        const r = requestOf(msg, { ...opts, call: rec?.call ?? null, turnId: mem?.turn?.id ?? null, servers: mem?.servers });
        if (!r) return null;
        const events = [];
        // A worker asks while its step is put aside: what was being said ends here, and the step is drawn, so the card
        // has its row (you have to answer it now).
        if (!child && mem?.waiting?.length && WORKER_CALL.test(id)) events.push(...flushWords({ opts, state: mem, at: mem.now(), turnId: mem.turn?.id ?? null, history: false }));
        if (mem && id && r.type === 'tool') {
          const call = openCall(mem, id);
          call.asked = true;
          if (isObj(msg.params.toolCall)) call.call = askedAbout(call.call, msg.params.toolCall);
          call.request = r;
          if (!call.start) {
            const row = rowOf(call.call, mem.servers);
            if (!row.silent && !row.todo) {
              call.row = row;
              call.start = startEvent(id, row, call.call, { opts, state: mem, at: mem.now(), turnId: mem.turn?.id ?? null });
              events.push(child ? { ...call.start, parent: opts.parent, agentId: child.id } : call.start);
            }
          }
        }
        if (child && isObj(r.base)) r.base.agentId = child.id;
        const w = !child && mem && id ? workerOf(mem, id) : null;
        underWorker(events, id, w);
        const worker = !child && id ? WORKER_CALL.exec(id)?.[1]?.toLowerCase() : null; // a worker asks, whichever it is
        if (worker && isObj(r.base)) r.base.agentId = worker;
        r.events = events;
        return r;
      } catch { return null; }
    },
    // What the turn running has used so far (Claude's shape), from agy's last usage_update: null between turns.
    turnSoFar: () => (state.turn ? claudeShaped(state.turnSoFar) : null),
    // How full the context is, for the ring: null until agy has said.
    usage: () => {
      const u = state.usage;
      if (!u && !state.total) return null;
      return { contextTokens: u?.used ?? null, contextWindow: u?.size ?? null, total: state.total, last: state.last, cost: u?.cost ?? null };
    },
    reset: () => { state = freshState(base); children = new Map(); },
  };
}

// ---- history ----

// A saved chat, from the updates `session/load` replayed (or the whole notifications). A user's message starts a
// turn; the turn before it ends there. Replays carry no times and no stop reasons, so each turn ends as a success.
export function adaptHistory(updates, opts = {}) {
  const o = { ...(opts ?? {}), history: true };
  const out = [];
  if (!updates || typeof updates[Symbol.iterator] !== 'function' || typeof updates === 'string') return out;
  let all;
  try { all = [...updates]; } catch { return out; }
  const state = freshState(o);
  const ctx = () => ({ opts: o, state, at: null, turnId: state.turn?.id ?? null, history: true });
  const endTurn = () => { if (state.turn) out.push(...closeTurn(ctx(), { result: { stopReason: 'end_turn' }, error: null }, true)); };
  const sayUser = () => {
    const u = state.user;
    state.user = null;
    if (!u) return;
    const text = userWords(u.text);
    if (!text.trim() && !u.images && !u.documents) return;
    // Another chat's message, sent through Canopy (peer-text.mjs): a prompt only in form.
    const peer = u.images || u.documents ? null : unwrapPeer(text);
    if (peer) { out.push(peerEvent(peer, { uuid: u.uuid ?? null, at: null })); return; }
    const ev = { kind: 'user-text', text: text || (u.images === 1 ? '[image]' : u.images ? `[${u.images} images]` : '[document]'), images: u.images, documents: u.documents, uuid: u.uuid ?? null, at: null };
    if (u.imageData.length) ev.imageData = u.imageData;
    out.push(ev);
  };
  for (const m of all) {
    const found = updateOf(m);
    const kind = str(found?.u?.sessionUpdate);
    if (found?.u && foreign(found.p, o)) continue;
    if (kind === 'user_message_chunk') {
      // A new message: the turn before it is over.
      if (!state.user) { endTurn(); state.user = { text: '', images: 0, documents: 0, imageData: [], uuid: null }; }
      // A second message id while one is being read is a second message.
      else if (typeof found.u.messageId === 'string' && state.user.uuid && found.u.messageId !== state.user.uuid) { sayUser(); state.user = { text: '', images: 0, documents: 0, imageData: [], uuid: null }; }
      run(m, o, state, true);
      continue;
    }
    if (state.user && kind && !OUTSIDE.has(kind)) sayUser();
    const events = run(m, o, state, true);
    for (const ev of events) out.push(ev);
  }
  sayUser();
  if (state.turn) {
    if (o.inFlight) {
      // Still running: what it has said so far is shown, its open rows stay open.
      out.push(...flushWords(ctx()));
    } else endTurn();
  }
  return out;
}

/**
 * A saved chat's events as a chat shows them (AgyService.loadSession's `updates`, or an open chat's own record): every
 * message agy replayed without an id is known by its place, `<idBase>#<n>` (n counts the user's messages shown, from
 * 1), which is what an edit finds it by. `idBase` defaults to the session's id.
 */
export function savedHistory(updates, sessionId, { idBase } = {}) {
  const sid = str(sessionId);
  const base = str(idBase) || sid || 'agy';
  const out = [];
  let n = 0;
  for (const ev of adaptHistory(Array.isArray(updates) ? updates : [], { ...(sid && { sessionId: sid }) })) {
    if (ev?.kind === 'user-text') {
      n += 1;
      if (!ev.uuid) ev.uuid = `${base}#${n}`;
    }
    out.push(ev);
  }
  return out;
}

const REPLY_KINDS = new Set(['agent_message_chunk', 'agent_thought_chunk']);

/**
 * Where `session/fork` cuts a chat so that it keeps everything before the user message `events[at]` (`events` being
 * savedHistory of `updates`). agy branches after the turn holding a message whose id it gave (`messageId` on its
 * replies and thinking), so the point is one of the turn just before that message: { messageId, cut }, `cut` being
 * where that turn ends in `updates`. Null when there is no turn before it (the first message) or that turn carries
 * no id of agy's (an older agy, or a turn stopped before it said anything).
 */
export function forkPoint(updates, events, at) {
  const shown = Array.isArray(events) ? events : [];
  const all = Array.isArray(updates) ? updates : [];
  if (!Number.isInteger(at) || at < 0 || at >= shown.length || shown[at]?.kind !== 'user-text') return null;
  let prev = -1;
  for (let i = at - 1; i >= 0; i--) if (shown[i]?.kind === 'user-text') { prev = i; break; }
  if (prev < 0) return null;
  const last = new Map(); // agy's message id -> the last update that carried it
  all.forEach((m, i) => {
    const u = updateOf(m)?.u;
    if (u && REPLY_KINDS.has(str(u.sessionUpdate)) && str(u.messageId)) last.set(u.messageId, i);
  });
  let messageId = null;
  for (let i = at - 1; i > prev && !messageId; i--) {
    const ev = shown[i];
    if ((ev?.kind === 'assistant-text' || ev?.kind === 'thinking') && last.has(str(ev.messageId))) messageId = ev.messageId;
  }
  if (!messageId) return null;
  let cut = last.get(messageId) + 1;
  while (cut < all.length && str(updateOf(all[cut])?.u?.sessionUpdate) !== 'user_message_chunk') cut += 1;
  return { messageId, cut };
}

// ---- requests from agy ----

function permissionBase(type, name, input, toolUseId, extra) {
  return {
    type, toolName: name, input, hasSuggestions: false, reason: null, blockedPath: null, toolUseId: toolUseId ?? null, agentId: null,
    suggestions: [], title: null, displayName: null, description: null, defaultToNo: false, requiresInteraction: false,
    mcpServer: null, matchedAskRule: null, engine: ENGINE, ...extra,
  };
}

// The options of a permission request, by what they do.
function offersOf(options) {
  const o = { once: null, always: null, reject: null, rejectAlways: null };
  for (const x of list(options)) {
    if (!isObj(x) || typeof x.optionId !== 'string') continue;
    if (x.kind === 'allow_once' && !o.once) o.once = x.optionId;
    else if (x.kind === 'allow_always' && !o.always) o.always = x.optionId;
    else if (x.kind === 'reject_once' && !o.reject) o.reject = x.optionId;
    else if (x.kind === 'reject_always' && !o.rejectAlways) o.rejectAlways = x.optionId;
  }
  return o;
}

// A question with choices, put as a permission request (`interaction_…`): each option is an answer.
function choiceRequest(p) {
  const call = isObj(p.toolCall) ? p.toolCall : {};
  const options = list(p.options).filter((x) => isObj(x) && typeof x.optionId === 'string').slice(0, CARD_OPTIONS);
  const question = clip(str(call.title).trim() || 'Question', NOTICE_CAP);
  const choices = {};
  for (const x of options) choices[clip(str(x.name) || x.optionId, 500)] = x.optionId;
  const input = { questions: [{ question, header: '', options: Object.keys(choices).map((label) => ({ label, description: '' })), multiSelect: false, otherOff: true }] };
  return {
    type: 'question', name: 'AskUserQuestion', input, choices, question,
    base: permissionBase('question', 'AskUserQuestion', input, str(call.toolCallId) || null, { blocking: true }),
    fallback: { outcome: { outcome: 'cancelled' } },
  };
}

function permissionRequest(p, known, servers) {
  const asked = isObj(p.toolCall) ? p.toolCall : {};
  const id = str(asked.toolCallId);
  if (id.startsWith('interaction_')) return choiceRequest(p);
  const call = askedAbout(isObj(known) ? known : { toolCallId: id }, asked);
  let row = rowOf(call, servers ?? OWN_SERVERS);
  if (row.silent || row.todo) row = { name: str(call.title) || 'Tool', input: isObj(call.rawInput) ? { ...call.rawInput } : {} };
  const input = { ...(row.input ?? {}) };
  const offers = offersOf(p.options);
  const options = list(p.options).filter(isObj);
  // agy's own warning for "always" (`_meta["agy.security.warning"] {title, message}`) is what the card says under it.
  const warnOf = (x) => (isObj(x?._meta?.['agy.security.warning']) ? x._meta['agy.security.warning'] : null);
  const warning = options.map(warnOf).find(Boolean) ?? warnOf(p);
  // The request's title says why only when it is a question ("Run edit_file?"). agy 1.5.29's are labels of the call
  // itself (the command, "File notes.txt", "MCP Tool echo"): the row already says that.
  const titled = noticeText(asked.title ?? call.title);
  const reason = /\?$/.test(titled) ? titled : null;
  if (row.name === 'Bash' && reason && !/^Run\b/i.test(reason)) input.description = reason;
  const name = row.name;
  const extra = {
    hasSuggestions: !!offers.always, reason,
    ...(row.mcp && { mcpServer: row.mcp.server }),
    ...(warning && { description: clip(noticeText(warning.message) || noticeText(warning.title), NOTICE_CAP), warning: { title: clip(str(warning.title), 200) || null, message: clip(str(warning.message), NOTICE_CAP) || null } }),
    // No plain "no" offered: the only one left stops the turn.
    ...(!offers.reject && !offers.rejectAlways && { denyStops: true }),
    ...(isObj(call.rawInput) && str(fstr(call.rawInput, 'Cwd', 'cwd')) && { cwd: fstr(call.rawInput, 'Cwd', 'cwd') }),
    ...(row.edit && str(input.file_path) && { blockedPath: input.file_path }),
  };
  return {
    type: 'tool', name, input, offers, options: options.map((x) => ({ optionId: str(x.optionId), name: str(x.name), kind: str(x.kind) })),
    base: permissionBase('tool', name, input, id || null, extra),
    fallback: { outcome: { outcome: 'cancelled' } },
  };
}

// `ask_question`: an elicitation form whose fields are questions (q1, q2…, each with its choices) and their
// free-text twins (q1_other…). It is drawn as the question card; anything else is an ordinary form.
function questionsOf(schema) {
  if (!isObj(schema) || !isObj(schema.properties)) return null;
  const props = schema.properties;
  const questions = [];
  const ids = {};
  const other = {};
  for (const [key, prop] of Object.entries(props)) {
    if (!isObj(prop) || /_other$/i.test(key)) continue;
    const many = prop.type === 'array';
    const src = many && isObj(prop.items) ? prop.items : prop;
    const titled = list(src.oneOf ?? src.anyOf).filter((x) => isObj(x) && typeof x.const === 'string').map((x) => ({ label: clip(str(x.title) || x.const, 500), value: x.const }));
    const choices = titled.length ? titled : list(src.enum).filter((v) => typeof v === 'string').map((v) => ({ label: clip(v, 500), value: v }));
    if (!choices.length) return null; // a field without choices: an ordinary form
    let text = clip(str(prop.title).trim() || str(prop.description).trim() || key, NOTICE_CAP);
    for (let n = 2; text in ids; n++) text = `${clip(str(prop.title).trim() || key, NOTICE_CAP)} (${n})`;
    ids[text] = { key, values: Object.fromEntries(choices.map((c) => [c.label, c.value])), many };
    const twin = Object.keys(props).find((k) => k.toLowerCase() === `${key.toLowerCase()}_other`);
    if (twin) other[key] = twin;
    questions.push({
      question: text, header: clip(str(prop.title).trim() && str(prop.description).trim() ? str(prop.title).trim() : '', 200),
      options: choices.slice(0, CARD_OPTIONS).map((c) => ({ label: c.label, description: '' })), multiSelect: many,
      ...(!twin && { otherOff: true }),
    });
  }
  return questions.length ? { questions, ids, other } : null;
}

function elicitationRequest(p) {
  const schema = isObj(p.requestedSchema) && !exceeds(p.requestedSchema, STRUCTURED_CAP) ? p.requestedSchema : null;
  const q = p.mode !== 'url' ? questionsOf(schema) : null;
  if (q) {
    const input = { questions: q.questions };
    const message = noticeText(p.message) || null;
    return {
      type: 'question', name: 'AskUserQuestion', input, ids: q.ids, other: q.other, elicitation: true,
      base: permissionBase('question', 'AskUserQuestion', input, str(p.toolCallId) || null, { blocking: true, reason: message }),
      fallback: { action: 'cancel' },
    };
  }
  const server = str(p.serverName) || null;
  const d = describeElicitation({ serverName: server ?? 'Antigravity', mode: p.mode === 'url' ? 'url' : 'form', url: p.url, elicitationId: p.elicitationId, message: p.message, requestedSchema: schema });
  return {
    type: 'elicitation', name: 'elicitation', input: {}, fields: d.fields,
    base: permissionBase('elicitation', server ?? 'Antigravity', {}, null, {
      server, message: d.message, mode: d.mode, ask: d.ask, url: d.url, fields: d.fields, title: d.title,
      schema: d.mode === 'form' ? schema : null, elicitationId: p.elicitationId ?? null, mcpServer: server,
    }),
    fallback: { action: 'cancel' },
  };
}

// `opts.call`: the tool call the request is about, as this chat knows it (createAdapter's request() passes it).
// `opts.servers`: the MCP servers the chat has, which decide where `mcp_<server>_<tool>` splits (Canopy's own by default).
export function requestOf(msg, opts = {}) {
  try {
    const o = opts ?? {};
    if (!isObj(msg) || typeof msg.method !== 'string' || msg.id === undefined || msg.id === null) return null;
    const p = isObj(msg.params) ? msg.params : {};
    if (!PROMPTS.has(msg.method)) {
      if (!OTHER_REQUESTS.has(msg.method)) unknownFrame(o, `agy/request/${msg.method}`, p);
      return null;
    }
    if (foreign(p, o)) return null;
    const r = msg.method === 'session/request_permission' ? permissionRequest(p, o.call, o.servers) : elicitationRequest(p);
    const itemId = msg.method === 'session/request_permission' ? str(p.toolCall?.toolCallId) || null : str(p.toolCallId) || null;
    return { rpcId: msg.id, method: msg.method, sessionId: p.sessionId ?? null, turnId: o.turnId ?? null, itemId, at: Date.now(), ...r };
  } catch {
    return null;
  }
}

const selected = (optionId) => ({ outcome: { outcome: 'selected', optionId } });
const CANCELLED = { outcome: { outcome: 'cancelled' } };

// Canopy's answer as the result agy expects. Never throws: an answer that cannot be read is a "no".
// Answers: { action: 'allow' | 'always' | 'answers' | 'question-skip' | 'elicit-accept' | 'elicit-decline' | anything
// else = deny, stop, answers, content }. The request remembers what was decided (`decided`), so the row's result can
// say "Not approved" when agy then reports the call failed.
export function replyTo(request, answer) {
  try {
    const r = isObj(request) ? request : {};
    const a = isObj(answer) ? answer : {};
    const action = str(a.action);
    const decide = (d) => { try { r.decided = d; } catch { /* a frozen request is still answered */ } };
    if (r.method === 'session/request_permission' && r.type === 'question') {
      if (action === 'answers' && plain(a.answers) && plain(r.choices)) {
        const said = a.answers[r.question] ?? Object.values(a.answers)[0];
        const label = String((Array.isArray(said) ? said[0] : said) ?? '').trim();
        if (Object.hasOwn(r.choices, label)) { decide('answer'); return { result: selected(r.choices[label]), stops: false }; }
      }
      decide('cancel');
      return { result: CANCELLED, stops: a.stop === true };
    }
    if (r.method === 'session/request_permission') {
      const o = isObj(r.offers) ? r.offers : {};
      if (action === 'allow' && (o.once || o.always)) { decide('allow'); return { result: selected(o.once ?? o.always), stops: false }; }
      if (action === 'always' && (o.always || o.once)) { decide('allow'); return { result: selected(o.always ?? o.once), stops: false }; }
      // Stop: the session cancels the turn, and ACP wants every open request answered `cancelled` then.
      if (a.stop === true) { decide('reject'); return { result: CANCELLED, stops: true }; }
      const no = o.reject ?? o.rejectAlways;
      decide('reject');
      if (no) return { result: selected(no), stops: false };
      return { result: CANCELLED, stops: true };
    }
    if (r.method === 'elicitation/create' && r.elicitation) {
      if (action === 'answers' && plain(a.answers) && plain(r.ids)) {
        const content = {};
        for (const [question, value] of Object.entries(a.answers)) {
          const q = Object.hasOwn(r.ids, question) ? r.ids[question] : null;
          if (!isObj(q)) continue;
          const said = (Array.isArray(value) ? value : [value]).map((v) => String(v ?? '').trim()).filter(Boolean);
          if (!said.length) continue;
          const picked = said.filter((s) => Object.hasOwn(q.values, s)).map((s) => q.values[s]);
          const own = said.filter((s) => !Object.hasOwn(q.values, s));
          if (picked.length) content[q.key] = q.many ? picked : picked[0];
          const twin = isObj(r.other) ? r.other[q.key] : null;
          if (own.length && twin) content[twin] = own.join(', ');
        }
        decide('answer');
        return { result: { action: 'accept', content }, stops: false };
      }
      decide(action === 'question-skip' ? 'decline' : 'cancel');
      return { result: { action: action === 'question-skip' ? 'decline' : 'cancel' }, stops: a.stop === true };
    }
    if (r.method === 'elicitation/create') {
      const said = elicitAnswer(r.fields, a);
      decide(said.action);
      if (said.action !== 'accept') return { result: { action: said.action }, stops: false };
      const content = Array.isArray(r.fields) && r.fields.length ? said.content : plain(a.content) && r.base?.schema ? a.content : {};
      return { result: { action: 'accept', content }, stops: false };
    }
    return { result: isObj(r.fallback) ? r.fallback : CANCELLED, stops: false };
  } catch {
    try { return { result: isObj(request?.fallback) ? request.fallback : CANCELLED, stops: false }; } catch { return { result: CANCELLED, stops: false }; }
  }
}

// ---- chat start ----

// The values of a select config option, groups flattened.
function valuesOf(opt) {
  const out = [];
  for (const o of list(opt?.options)) {
    if (!isObj(o)) continue;
    if (Array.isArray(o.options)) { for (const x of o.options) if (isObj(x) && typeof x.value === 'string') out.push(x); } else if (typeof o.value === 'string') out.push(o);
  }
  return out;
}

/** The models, thinking levels and modes a session reports, read from `configOptions` (or ACP's older `models` and
 *  `modes`): { model, effort, mode, models: [{id, name, description}], efforts: [...], modes: [...] }. */
export function settingsOf(session) {
  const s = isObj(session) ? session : {};
  const options = list(s.configOptions).filter(isObj);
  const pick = (cat) => options.find((o) => o.category === cat) ?? options.find((o) => o.id === cat) ?? null;
  const rows = (opt) => valuesOf(opt).slice(0, 100).map((v) => ({ id: v.value, name: clip(str(v.name) || v.value, 200), description: clip(str(v.description), 500) || null }));
  const model = pick('model');
  const effort = pick('thought_level');
  const mode = pick('mode');
  const models = model ? rows(model) : list(s.models?.availableModels).filter(isObj).slice(0, 100).map((m) => ({ id: str(m.modelId), name: clip(str(m.name) || str(m.modelId), 200), description: clip(str(m.description), 500) || null })).filter((m) => m.id);
  const modes = mode ? rows(mode) : list(s.modes?.availableModes).filter(isObj).slice(0, 50).map((m) => ({ id: str(m.id), name: clip(str(m.name) || str(m.id), 200), description: clip(str(m.description), 500) || null })).filter((m) => m.id);
  return {
    model: (model && typeof model.currentValue === 'string' ? model.currentValue : null) ?? (typeof s.models?.currentModelId === 'string' ? s.models.currentModelId : null),
    effort: effort && typeof effort.currentValue === 'string' ? effort.currentValue : null,
    mode: (mode && typeof mode.currentValue === 'string' ? mode.currentValue : null) ?? (typeof s.modes?.currentModeId === 'string' ? s.modes.currentModeId : null),
    models, efforts: effort ? rows(effort) : [], modes,
    ids: { model: model?.id ?? null, effort: effort?.id ?? null, mode: mode?.id ?? null },
  };
}

// What `initialize` says agy can do, in a word each.
function capabilitiesOf(init) {
  const c = isObj(init?.agentCapabilities) ? init.agentCapabilities : {};
  const out = [];
  if (c.loadSession === true) out.push('load');
  const sc = isObj(c.sessionCapabilities) ? c.sessionCapabilities : {};
  for (const k of ['resume', 'close', 'list', 'fork', 'additionalDirectories']) if (sc[k] != null) out.push(k);
  const pc = isObj(c.promptCapabilities) ? c.promptCapabilities : {};
  for (const k of ['image', 'audio', 'embeddedContext']) if (pc[k] === true) out.push(k);
  if (c.mcpCapabilities?.http === true) out.push('mcp-http');
  if (c.mcpCapabilities?.sse === true) out.push('mcp-sse');
  if (c.auth?.logout != null) out.push('logout');
  const ag = c._meta?.antigravity;
  if (ag?.systemPrompt?.append === true) out.push('system-prompt-append');
  if (ag?.autoReview === true) out.push('auto-review');
  if (ag?.tier === true) out.push('tier');
  return out;
}

/** True when `initialize` says agy honours `_meta.antigravity.systemPrompt.append` on session/new. */
export const appendsSystemPrompt = (init) => isObj(init) && init.agentCapabilities?._meta?.antigravity?.systemPrompt?.append === true;

// What a chat opened with, in the shape Claude's `init` has. `info` is { init: initialize result, session:
// session/new (or load / resume) result, sessionId?, cwd? }; a session result alone is read as `session`.
export function initEvent(info, extra = {}) {
  const i = isObj(info) ? info : {};
  const bare = !isObj(i.session) && !isObj(i.init) && (i.sessionId !== undefined || i.configOptions !== undefined || i.models !== undefined || i.modes !== undefined);
  const session = bare ? i : isObj(i.session) ? i.session : {};
  const init = isObj(i.init) ? i.init : {};
  const s = settingsOf(session);
  const agent = isObj(init.agentInfo) ? init.agentInfo : {};
  return {
    kind: 'init', sessionId: (typeof session.sessionId === 'string' ? session.sessionId : null) ?? (typeof i.sessionId === 'string' ? i.sessionId : null),
    model: s.model, cwd: typeof i.cwd === 'string' ? i.cwd : null,
    permissionMode: null, version: typeof agent.version === 'string' ? agent.version : null,
    apiKeySource: null, mcp: [], plugins: [], slash: [], skills: [], tools: [],
    fastState: null, fastReason: null,
    agents: [], outputStyle: null, capabilities: capabilitiesOf(init), terminalCommands: [], pluginErrors: [], memoryPaths: null, userUuids: [],
    engine: ENGINE, effort: s.effort, mode: s.mode, models: s.models, efforts: s.efforts, modes: s.modes, settingIds: s.ids,
    agentName: typeof agent.name === 'string' ? agent.name : null,
    authMethods: list(init.authMethods).filter(isObj).map((m) => str(m.id)).filter(Boolean),
    name: null, createdAt: null,
    ...(isObj(extra) ? extra : {}),
  };
}
