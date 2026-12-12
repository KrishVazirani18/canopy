// AgySession: one Antigravity conversation, driven through `agy acp` (the Agent Client Protocol). The Antigravity twin
// of CodexSession (codex-session.mjs): the host and the UI use the three the same way and see the same event kinds.
//
// Contract with the host (main process) and the UI, as CodexSession's:
//  - Every public method is safe to call at any time and never throws. Results are { ok: true, ... } or
//    { ok: false, code, message }. Everything that happens is an event with a rising `seq`.
//  - Every send is tracked in an outbox until its turn is over. If the process dies, sends agy never had are
//    delivered again after a restart; a turn agy had (its prompt was written) is reported as lost, never run again.
//  - The process is owned here, one per chat: stop and dispose resolve only once it is gone.
//  - A new chat has no `sessionId` until its first prompt is written: agy keeps a conversation from then on, and the
//    host reads "has an id" as "is a saved chat". Until then the ACP session id is kept privately (`acpId`).
//  - The sign-in is agy's own (agy-host.mjs): nothing here reads, copies or passes it. A chat whose agy is signed out
//    says so and starts no sign-in.
//
// How ACP's calls stand in for Codex's:
//  - open: spawn `agy acp`, initialize, then `session/load` for a saved chat (it replays the conversation, which is
//    what history() reads) or `session/new`. Canopy's tools and Chrome go in `mcpServers`; Canopy's standing note goes
//    in `_meta.antigravity.systemPrompt.append` when agy says it takes one, else ahead of the first prompt.
//  - send: `session/prompt`. ACP has no "turn started" or "turn ended" line: the turn ends with the prompt's answer.
//    A send while a turn runs is a second `session/prompt`, which agy folds into the running turn: it answers the
//    first one `end_turn` at once (no usage), finishes the words it was writing, then answers the new message, and the
//    second prompt's answer is the one that ends the turn (agy-steer.jsonl). The running reply is not cut short.
//  - Stop: `session/cancel`, and the same stop watch as Codex's: no end in time, or a second press, ends the process.
//  - Mode, model, thinking level and speed: `session/set_config_option` (`session/set_mode` / `session/set_model`
//    where agy reports only the older lists), sent before each prompt when they differ from what agy runs with.
//    Canopy's five modes use agy's own where agy takes them; a mode agy refuses keeps agy on `default`, and this file
//    answers agy's cards the way that mode would (see MODE_IDS and policy()).
//  - Edit: ACP has no way to cut a conversation back in place. Where agy can (`session/fork` at a reply of the turn
//    before the edited message), the chat carries on in agy's copy of everything before that message, so the kept
//    messages stay what they were (and stay editable); otherwise a new agy session starts on the same process,
//    carrying a digest of what came before it (handoff.mjs). Either way the chat takes the new session's id
//    (`meta { sessionId, previousSessionId, supersedes, forked? }`). Files are never put back.
//  - A moved chat's handoff transcript, and any folder the host adds, go to agy as `additionalDirectories` (when agy
//    takes them) and are folders agy may have files read from.
//  - What agy cannot do here answers `unsupported` (UNSUPPORTED), as a Codex chat does.
import { EventEmitter } from 'node:events';
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import * as agyAdapter from './agy-adapter.mjs';
import { AGY_TIMEOUTS, AgyProcess, acpServer, agyCli, agyEnv, agyLimits, authRequired, cleanDirs, forkParams, modelsOf, parseUsage, useSignIn } from './agy-host.mjs';
import { ACP_CODES } from './acp-rpc.mjs';
import { TIMEOUTS, sleep, backoffMs, RestartBudget, Outbox } from './supervisor.mjs';
import { CANOPY_FACTS_NEUTRAL } from './facts.mjs';

// Canopy draws agy's agents as rows that work until they are done, inside the turn that started them. agy can end its
// turn while a swarm works on, and nothing it says reaches Canopy until your next message; so it is asked to wait.
export const AGY_AGENTS_NOTE = 'When you hand work to sub-agents (invoke_subagent) or run a /swarm, stay in this turn '
  + 'until they have finished: wait on them (swarm_wait, read_board), then give the user what they found before you end '
  + 'your turn. Do not end a turn with "I\'ll report back": nothing you say after it reaches the user until their next '
  + 'message. When a swarm\'s work is done, kill its workers and its monitor so nothing keeps running.';
import { buildDigest, forAntigravity } from './handoff.mjs';
import { NoteQueue, escapeNoteTag, noteForAntigravity } from './notes.mjs';
import { CANOPY_SERVER, shownName } from './tool-registry.mjs';
import { CHROME_SERVER } from './background-chrome.mjs';
import { TurnMemory, reusableMemory, canopyMemoryNote, claudeMemoryNote } from './memory.mjs';
import { cleanLimits } from './limits.mjs';

const soft = async (f) => { try { return await import(f); } catch (err) { return { __missing: String(err?.message ?? err) }; } };
const redactMod = await soft('./redact.mjs');
const planMod = await soft('./plan-ready.mjs');
const toolsMod = await soft('./canopy-tools.mjs');

export const AGY_SESSION_TIMEOUTS = Object.freeze({
  init: AGY_TIMEOUTS.init,           // initialize (a first start in a home unpacks agy's runtime)
  session: AGY_TIMEOUTS.session,     // session/new: the MCP servers start meanwhile
  load: AGY_TIMEOUTS.load,           // session/load: a long chat is replayed line by line
  prompt: 2 ** 31 - 1,               // a turn runs as long as it runs: Stop ends it, a timeout never does
  set: TIMEOUTS.set, meta: 5000, cli: AGY_TIMEOUTS.cli,
  stopWatch: TIMEOUTS.stopWatch,     // Stop with no end in time ends the process
  secondPress: 600,                  // a second Stop this soon after the first is a double click, not "it is stuck"
  turnOver: 4000,                    // how long past the stop watch an edit waits for the reply it stopped to be over
  slowStart: TIMEOUTS.slowStart,
  contextEvery: 1000,                // the ring is told about new token counts at most this often during a turn
  limitsEvery: 180000,               // without a `usage` reader, agy usage --json runs after a turn at most this often
  restart: null,                     // a fixed restart delay instead of backoffMs() (tests)
});

const ENGINE = 'antigravity';
const EXTENDED_FEATURES = ['tasks', 'tool-stream', 'send-state', 'hooks', 'info', 'elicitation', 'task-stop'];
const KIND_GATE = { tasks: 'tasks', 'tool-pending': 'tool-stream', 'tool-input-delta': 'tool-stream', 'send-state': 'send-state' };
const MODES = new Set(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']);
// Settings that only mean something to Claude Code: accepted and dropped without a word (as CodexSession does).
// (`additionalDirectories` is a constructor option here: agy takes folders when a session opens, not mid-chat.)
const CLAUDE_ONLY = new Set(['ultracode', 'codeMode', 'outputStyle', 'agent', 'thinking', 'suggestions', 'fallbackModel', 'maxBudgetUsd', 'maxTurns', 'additionalDirectories']);
// Canopy's five modes as agy's mode ids, best first. agy 1.5.29 reports four: `default`, `accept-edits`, `auto` and
// `plan` (agy-init.jsonl), and refuses any other id with -32602 "Unknown mode" (agy-config.jsonl: `auto_edit`, `yolo`,
// which another ACP client had reported). It has no mode for Full Access, so that one always runs agy in `default`
// with every card answered yes here. Only ids agy itself reported are sent, and one it refuses is not sent again: the
// chat then runs agy in `default` and answers its cards as the mode would.
export const MODE_IDS = Object.freeze({
  default: Object.freeze(['default']),
  acceptEdits: Object.freeze(['accept-edits', 'accept_edits', 'acceptEdits', 'auto_edit']),
  plan: Object.freeze(['plan']),
  auto: Object.freeze(['auto']),
  bypassPermissions: Object.freeze(['yolo', 'bypass', 'bypassPermissions', 'dangerously-skip-permissions']),
});
// In Plan mode agy 1.5.29 writes its plan to a file of its own (`.../brain/<session>/implementation_plan.md`, no
// permission asked) and its reply only points at the file ("I have created the implementation plan in ... reply to
// approve"). The plan is what it wrote there, unless it was changed afterwards (an edit of the same file), when the
// reply is all there is.
const PLAN_FILE = /\/brain\/[^/]+\/implementation_plan\.md$/;
export function artifactPlan(events) {
  let plan = null;
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.kind !== 'tool-start' || ev.parent || !isPlain(ev.input) || typeof ev.input.file_path !== 'string' || !PLAN_FILE.test(ev.input.file_path)) continue;
    if (ev.name === 'Write' && typeof ev.input.content === 'string' && ev.input.content.trim()) plan = ev.input.content.trim().slice(0, 60000);
    else if (ev.name === 'Edit' || ev.name === 'MultiEdit') plan = null;
  }
  return plan;
}
// The rows a file change is drawn as (agy-adapter.mjs): what Accept Edits lets through and Plan holds back.
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_TEXT = 1024 * 1024;
const MAX_IMAGES = 20;
const MAX_IMAGE_B64 = 7_000_000;
const TURN_LOG_MAX = 2000;
const MAX_SEND_ATTEMPTS = 2;
const LOG_MAX = 50_000;           // session/update lines kept for history(); the oldest whole messages go first
const REPLAY_KINDS = new Set(['message-start', 'text-delta', 'thinking-delta', 'assistant-text', 'thinking', 'tool-start', 'tool-result',
  'tool-progress', 'tool-pending', 'code-call', 'command-output', 'context-note', 'notice', 'task', 'hook', 'status']);
const DELTA_KINDS = new Set(['text-delta', 'thinking-delta']);
// Updates about the chat, not a turn: they may come at any time.
const OUTSIDE = new Set(['available_commands_update', 'current_mode_update', 'config_option_update', 'session_info_update', 'usage_update']);
const LIVE_TAIL = 8000;
const LIVE_TAILS_MAX = 512;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const EFFORT_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const BYPASS_NOTICE = 'Full Access is off. Turn on bypass permissions in Claude Code settings first.';
const SLOW_START = 'Antigravity is taking a long time to start (MCP servers?).';
const CHAT_GONE = 'That chat is no longer saved in Antigravity, so Canopy started a new one.';
const API_KEY_BILLING = 'This conversation is billed to a Gemini API key, not your Google plan.';
const NOT_INSTALLED = 'Antigravity was not found. Install it, or check that `agy` is on your PATH.';
const SIGNED_OUT = 'Antigravity is not signed in. Run `agy` in Terminal to sign in, then send again.';
const OPEN_ELSEWHERE = 'This chat is open in another app. Close it there to continue here.';
const NOT_RESPONDING = 'Antigravity did not respond to Stop, so it was restarted.';
const NOT_SAVED = 'That message is not in the saved conversation.';
const UNSUPPORTED = Object.freeze({ ok: false, code: 'unsupported', message: 'Not available in this chat yet.' });
const { INSTRUCTIONS_OPEN, INSTRUCTIONS_CLOSE } = agyAdapter;

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const isUuid = (s) => typeof s === 'string' && UUID_RE.test(s);
const isAbs = (p) => typeof p === 'string' && p.length > 0 && p.length < 4096 && !p.includes('\0') && path.isAbsolute(p);
const errText = (err) => String(err?.message ?? err);
const str = (v) => (typeof v === 'string' && v ? v : null);
const coded = (code, message, extra) => Object.assign(new Error(message), { canopy: { code, message, ...extra } });
const briefly = (rows) => rows.map((e) => ({ id: e.id, text: e.text }));
const gone = (err) => err?.code === 'rpc' && (err.rpcCode === ACP_CODES.resourceNotFound || /not found|no such|unknown session|does not exist/i.test(errText(err)));
function dirExists(p) { try { return statSync(p).isDirectory(); } catch { return false; } }

// The files the rows in `events` changed (Edit, MultiEdit, Write and the like that did not fail), for the note an edit
// leaves. Null when a row did not say which file: then the note says nothing about files it cannot name.
function changedFiles(events) {
  const failed = new Set();
  for (const ev of Array.isArray(events) ? events : []) if (ev?.kind === 'tool-result' && (ev.isError || ev.declined) && str(ev.id)) failed.add(ev.id);
  const files = new Set();
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.kind !== 'tool-start' || !EDIT_TOOLS.has(ev.name) || failed.has(ev.id)) continue;
    const f = ev.input?.file_path ?? ev.input?.notebook_path;
    if (typeof f !== 'string' || !f) return null;
    files.add(f);
  }
  return [...files];
}

/** A message's text without the standing note a prompt carried ahead of it, when agy took no system prompt. */
export const stripInstructions = agyAdapter.stripInstructions;

/**
 * A saved chat's events from the `session/update` params agy replayed for it (AgyService.loadSession `updates`), the
 * way an open chat's history() gives them (agy-adapter.mjs savedHistory): Canopy's leads and standing note taken out,
 * and every message agy replayed without an id known by its place (`<idBase>#<n>`, the session's id by default),
 * which is what edit() finds it by. The host reads a closed chat through this, so its bubbles carry the ids an edit
 * of them needs. `A`: the adapter module (a test's).
 */
export function agyHistory(updates, sessionId, A = agyAdapter, opts = {}) {
  const save = typeof A?.savedHistory === 'function' ? A.savedHistory : agyAdapter.savedHistory;
  try { return save(Array.isArray(updates) ? updates : [], sessionId, opts); } catch { return []; }
}

let requestSeq = 2_000_000_000;  // permission ids are unique across sessions, and never one another engine counts to
let apiKeyNoticeShown = false;   // once per app process

/**
 * Canopy's tools in an Antigravity chat: the tools a Claude chat has (canopy-tools.mjs), through the relay's one MCP
 * server (tool-relay.mjs), as an ACP `mcpServers` entry named `canopy`. The asking is done here by each tool's own
 * rule, as in a Codex chat (codex-tools.mjs); agy's own "may I run this MCP tool?" for them is answered yes by the
 * session, so the user is asked once, by Canopy, or not at all.
 */
export function createAgyTools({ relay, chat, ask, free = () => false, tools, log } = {}) {
  const grants = new Set();
  let fixed = null;
  const ctx = () => ({ ...chat(), engine: ENGINE });
  const refused = (tool) => ({
    content: [{ type: 'text', text: `The user said no to this ${tool.name} call, so it did not run. Do not try it again unless they ask: carry on without it, or ask them how they would like to go on.` }],
    isError: true,
  });
  async function call(tool, args, meta) {
    const about = { ...ctx(), signal: meta.signal, callId: meta.callId ?? null };
    let unasked = true;
    if (tool.asks && await tool.asks(args, about)) {
      unasked = false;
      const scope = `${tool.name}:${tool.scope ? tool.scope(args) : ''}`;
      if (!free() && !grants.has(scope)) {
        const answer = await ask(tool, args, meta);
        if (answer === 'always') grants.add(scope);
        else if (answer !== 'allow') return refused(tool);
      }
    }
    if (meta.signal?.aborted) return refused(tool);
    return tool.run(args, { ...about, unasked });
  }
  return {
    /** { server, close }: the ACP entry for a process of this chat, and what to call when it is let go. Null without tools. */
    async link() {
      try {
        if (!toolsMod.toolsFor) return null;
        fixed ??= toolsMod.toolsFor(ctx(), tools ?? toolsMod.CANOPY_TOOLS);
        if (!fixed.length) return null;
        const link = await relay.connect({ tools: fixed, call });
        const server = link ? acpServer(CANOPY_SERVER, link.server) : null;
        if (!server) { try { link?.close?.(); } catch { /* nothing to let go */ } return null; }
        return { server, close: link.close };
      } catch (err) {
        try { log?.('warn', 'Canopy\'s tools could not be set up for this chat', { error: errText(err) }); } catch { /* logging never breaks a start */ }
        return null;
      }
    },
    names: () => (fixed ?? []).map((t) => t.name),
    grants,
  };
}

/**
 * An optional cap on how many chats keep an `agy acp` process at once (each holds 130 to 170 MB while idle, measured
 * on 1.5.29). Off unless `max` is a positive number. When a chat starts one past the cap, the chat idle the longest
 * (nothing running, nothing waiting on the user) lets its process go: `stopped { reason: 'idle' }`, and its next send
 * opens it again with `session/load`. Hand the same cap to every AgySession (`liveCap`).
 */
export function createLiveCap({ max } = {}) {
  const n = Number.isInteger(max) && max > 0 ? max : 0;
  const live = new Map(); // session -> when it was last used
  return {
    max: n,
    touch(s) {
      if (!n || !s) return;
      live.delete(s);
      live.set(s, Date.now());
      if (live.size <= n) return;
      // Only chats rest() will stop: one opening, editing or working keeps its process (and its place in the count).
      const rest = [...live].filter(([x]) => x !== s && !x.closed && !x.working && !x.opening && !x.editing).sort((a, b) => a[1] - b[1]);
      for (const [x] of rest) {
        if (live.size <= n) break;
        live.delete(x);
        try { x.fire?.(x.rest()); } catch { /* the chat says why */ }
      }
    },
    leave(s) { live.delete(s); },
    size: () => live.size,
  };
}

function buildBlocks(text, images) {
  const out = [];
  if (text.trim()) out.push({ type: 'text', text: escapeNoteTag(text) });
  for (const im of images) out.push({ type: 'image', mimeType: im.mediaType, data: im.data });
  return out;
}

export class AgySession extends EventEmitter {
  /**
   * @param {object} opts  the options CodexSession takes, read the same way, with these differences:
   *   agyPath           a path, or a getter read at each start (in place of codexPath)
   *   resume            an agy session id: this chat is saved in agy
   *   launch(base, account)   what agy is started with for that account: { env, geminiDir?, method? } (accounts.mjs
   *                     `launchFor`). `geminiDir` is a second Google account's folder (`--gemini-dir`); `method` is the
   *                     ACP sign-in method agy is told to use (`gemini-api-key` for a key account). Throws when the
   *                     account cannot be launched. Without it, agy runs as it finds itself.
   *   usage(account)    optional: how this chat's account's limits are read ({ ok, usage, limits }, AgyService.usage).
   *                     Without it, `agy usage --json` is run with this chat's environment.
   *   chrome            the Chrome tools' stdio server ({ command, args, env }), or a getter for it
   *   liveCap           createLiveCap(): an optional cap on live agy processes, shared by every chat
   *   execFn            the test seam for agy's own commands
   *   config, codexPath, canopyPlugin, canopyKit, onAccountUpdated   taken and unused: agy reads its own settings,
   *                     Canopy's skills are not handed to agy, and agy says nothing about its login changing
   */
  constructor({
    cwd, agyPath, env, resume = null, model, permissionMode, effort, fast,
    allowBypass = false, extended = false, debug = false, autoRestart = true, appVersion = '0.0.1', title,
    flags, spawnFn = spawn, execFn = execFile, timeouts, log, onDrift, onRateLimits, adapter, handoff, tools, look, shots, otherChats, widgetReport, memory, memoryBridge = false,
    account = null, launch, accountNotice, heldElsewhere, chrome, usage, liveCap, additionalDirectories,
  } = {}) {
    super();
    this.engine = ENGINE;
    this.cwd = cwd;
    // Folders besides the chat's own (a moved chat's handoff transcript: handoffs.mjs sessionOpts), given to agy when a
    // session opens and the only other places it may have files read from.
    this.dirs = cleanDirs(additionalDirectories).filter((d) => d !== cwd);
    this.chrome = chrome;
    this.agyPath = agyPath;
    this.env = env;
    this.accountId = typeof account === 'string' && account ? account : null;
    this.launchFn = typeof launch === 'function' ? launch : null;
    this.accountNotice = typeof accountNotice === 'function' ? accountNotice : null;
    this.heldFn = typeof heldElsewhere === 'function' ? heldElsewhere : null;
    this.usageFn = typeof usage === 'function' ? usage : null;
    this.cap = liveCap && typeof liveCap.touch === 'function' ? liveCap : null;
    this.launched = null;        // { env, geminiDir, method } this chat's process was started with
    this.restartWhenIdle = null;
    this.sessionId = typeof resume === 'string' && SESSION_ID_RE.test(resume) ? resume : null;
    this.acpId = this.sessionId; // the agy session this process works on; kept private until a prompt is written
    this.allowBypass = allowBypass === true;
    this.settings = {
      model: typeof model === 'string' && model ? model : undefined,
      effort: typeof effort === 'string' && effort ? effort : undefined,
      fast: typeof fast === 'boolean' ? fast : undefined,
      permissionMode: this.modeAllowed(permissionMode) ? permissionMode : undefined,
    };
    this.title = typeof title === 'string' ? title : undefined;
    this.handoff = (!this.sessionId || handoff?.back === true) && isPlain(handoff) && typeof handoff.text === 'string' && handoff.text ? { text: handoff.text, session: null, back: handoff.back === true } : null;
    this.ext = new Set(extended === true ? EXTENDED_FEATURES : Array.isArray(extended) ? extended : []);
    this.debug = !!debug;
    this.autoRestart = autoRestart !== false;
    this.appVersion = String(appVersion);
    this.flags = Array.isArray(flags) ? flags.filter((f) => typeof f === 'string') : [];
    this.spawnFn = spawnFn;
    this.execFn = execFn;
    this.t = { ...AGY_SESSION_TIMEOUTS, ...(isPlain(timeouts) ? timeouts : {}) };
    this.logFn = typeof log === 'function' ? log : null;
    this.onDrift = typeof onDrift === 'function' ? onDrift : null;
    this.onRateLimits = typeof onRateLimits === 'function' ? onRateLimits : null;
    this.A = adapter && typeof adapter.createAdapter === 'function' ? adapter : agyAdapter;

    this.mode = this.settings.permissionMode ?? 'default';
    this.model = this.settings.model ?? null;
    this.adapter = this.A.createAdapter({
      model: () => this.model,
      unknown: (label, keys) => { try { this.onDrift?.(label, keys); } catch { /* an observer never breaks the chat */ } },
      debug: this.debug,
      toolOutput: true,
      mcpServers: [CANOPY_SERVER, CHROME_SERVER],
    });

    this.lookBackend = look && typeof look === 'object' ? look : null;
    this.shots = typeof shots?.forChat === 'function' ? shots.forChat(() => this.sessionId) : null;
    this.otherChats = isPlain(otherChats) ? otherChats : null;
    this.widgetReport = typeof widgetReport === 'function' ? widgetReport : null;
    this.memoryStore = memory && typeof memory.save === 'function' ? memory : null;
    this.memoryBridge = memoryBridge === true;
    this.turnMemory = new TurnMemory(this.memoryStore, this.cwd);
    this.memo = undefined;
    this.ownTools = typeof tools?.connect === 'function' && toolsMod.toolsFor ? createAgyTools({
      relay: tools,
      chat: () => ({ cwd: this.cwd, sessionId: this.sessionId, look: this.lookBackend, shots: this.shots, chats: this.otherChats, widgetReport: this.widgetReport, memory: this.memoryStore, said: () => this.turnMemory.heard, startedAt: this.turnMemory.startedAt }),
      ask: (tool, args, meta) => this.askTool(tool, args, meta),
      free: () => this.mode === 'bypassPermissions',
      log: (level, msg, data) => this.log(level, msg, data),
    }) : null;

    this.proc = null;
    this.loaded = false;       // the agy session is open in that process
    this.opening = null;
    this.reaps = new Set();
    this.active = null;        // the turn in flight (see startTurn)
    this.deferred = new Set();
    this.sendTurns = new Map(); // send id -> { turnId, first, text, images }
    this.notes = new NoteQueue({ cwd });
    this.editing = false;
    this.startResult = null;   // what session/new or session/load answered, for `init`
    this.initPending = false;
    this.lostSessionId = null;
    this.supersedes = null;    // the session an edit started this one in place of
    this.forked = false;       // and this one is agy's copy of it (session/fork), holding the kept conversation
    // What agy says the session runs with, and offers: its modes, models, thinking levels and speed option.
    this.agy = { model: null, effort: null, mode: null, tier: null, modes: [], efforts: [], tiers: [], ids: { model: null, effort: null, mode: null, tier: null } };
    this.base = {};            // what the session opened with where Canopy chose nothing: the way back from an unset choice
    this.sent = { model: false, effort: false, tier: false };
    this.refused = new Set();  // agy mode ids agy refused: not asked again
    this.models = null;        // picker rows (agy-host.mjs modelsOf) of what the session offers
    this.version = null;
    this.startupMs = null;
    this.limitRows = [];
    this.limitsAt = 0;
    this.limitsOff = false;
    this.ctxSaidAt = 0;
    this.updates = [];         // the conversation as session/update params, oldest first: what history() adapts
    this.updatesCut = false;   // the oldest of it was let go (LOG_MAX)
    this.uuidBase = null;      // what a replayed message without an id is known by (`<uuidBase>#<n>`): the session it was
                               // first shown from, kept when an edit carries the chat on in agy's copy of it
    this.shownIds = null;      // the ids the window knows your messages by, in order, kept through a reload of the same
                               // chat (agy replays them under ids of its own, or none): so they can still be edited
    this.loadingId = null;     // a session/load in flight: its replay goes to `replay`
    this.replay = null;
    this.strayCancelled = false;

    this.seq = 0;
    this.busy = false;
    this.state = 'idle';
    this.lifecycle = 'new';
    this.closed = false;
    this.hostStopped = false;
    this.restarts = 0;
    this.spawned = 0;
    this.lastError = null;
    this.lastMeta = null;
    this.pending = new Map();
    this.outbox = new Outbox({ onChange: (e, state) => { this.event({ kind: 'send-state', id: e.id, state }); this.notes.settle(e.id, state); this.turnMemory.delivery(e, state); } });
    this.budget = new RestartBudget({ max: 3, windowMs: 60000 });
    this.turn = [];
    this.tails = new Map();
    this.timers = {};
    this.setChain = Promise.resolve();
    this.cancelBatch = [];
    this.delta = null;
    this.delivering = false;
    this.again = false;
    this.stopping = null;
    this.noticed = new Set();
  }

  get pid() { return this.proc?.alive ? this.proc.pid : null; }
  get q() { return this.proc?.alive ? this.proc : null; }
  get backgroundCount() { return 0; }
  get working() { return this.busy || this.pending.size > 0; }
  get startedWith() { return this.sessionId ? { memory: !!this.memoryStore } : null; }
  reportedBusy() { return this.busy; }

  // ---- public API ----

  send(text, images = [], opts = {}) {
    images = images ?? []; opts = opts ?? {};
    const bad = this.checkSend(text, images, opts);
    if (bad) return this.fail(bad.code, bad.message);
    if (this.closed) return this.fail('closed', 'This session was closed.');
    const id = opts.id ?? randomUUID();
    if (this.outbox.has(id)) return this.fail('invalid-input', 'That message was already sent.');
    this.hostStopped = false;
    this.budget.reset();
    this.clearTimer('restart');
    this.outbox.add(id, buildBlocks(text, images), text, images.length);
    this.setBusy(true, this.busy ? this.state : 'starting');
    this.withdraw(null, 'kept');
    this.cap?.touch(this);
    this.fire(this.deliver());
    return { ok: true, id };
  }

  /** As CodexSession's: a chat nobody has used yet moves to the account chosen for new chats. */
  moveAccount(account) {
    const next = typeof account === 'string' && account ? account : null;
    if (next === this.accountId || this.closed) return false;
    if (this.sessionId || this.lostSessionId || this.busy || this.outbox.size > 0) return false;
    this.accountId = next;
    this.limitRows = []; this.limitsOff = false; this.limitsAt = 0;
    this.publishMeta({ accountId: next });
    if (this.proc || this.opening) this.fire(this.recycle('account'));
    return true;
  }

  /** As CodexSession's: start the process again (never mid-turn), so what it is launched with is what holds now. */
  async recycle(why) {
    if (this.closed) return false;
    if (!this.proc && !this.opening) return false;
    if (this.working) { this.restartWhenIdle = why ?? 'restart'; return false; }
    const starting = this.opening;
    const proc = this.detach();
    this.clearTimer('warm');
    try {
      this.lifecycle = 'stopped';
      this.event({ kind: 'stopped', sessionId: this.sessionId, reason: 'restart', willRestart: true, why });
      await this.reap(proc, 3000);
      await starting?.catch(() => {});
    } catch (err) { this.log('error', 'recycle failed', { error: errText(err) }); }
    if (this.closed || this.hostStopped) return true;
    this.fire(this.outbox.pending().length ? this.deliver() : this.warm());
    return true;
  }

  /** The live cap let this chat's process go: it opens again with its next send. False when it is busy. */
  async rest() {
    if (this.closed || this.working || this.opening || this.editing || !this.proc) return false;
    const proc = this.detach();
    this.lifecycle = 'stopped';
    this.event({ kind: 'stopped', sessionId: this.sessionId, reason: 'idle', willRestart: false });
    await this.reap(proc, 2000);
    return true;
  }

  note(note) {
    if (this.closed) return { ok: false, code: 'closed', message: 'This session was closed.' };
    return this.notes.add(note) ? { ok: true } : { ok: false, code: 'invalid-input', message: 'That note says nothing.' };
  }

  /** The chat was gone back to from the other maker: `text` (a digest, handoff.mjs) goes with its next prompt. */
  handBack(text) {
    if (this.closed || typeof text !== 'string' || !text) return false;
    this.handoff = { text, session: null, back: true };
    return true;
  }

  // Edit and resend. The reply in flight is stopped and the conversation is cut back to just before the edited message,
  // as far as ACP allows: agy cannot cut a session in place, so the chat carries on in a new one, either
  //  - agy's copy of everything before that message (`session/fork` after the turn before it, at an id agy gave one of
  //    that turn's replies: agy-adapter.mjs forkPoint). The kept messages stay as they were, with their ids, so they
  //    can be edited again, and the model is told that its replies to the old message are gone (notes.mjs); or
  //  - when agy cannot copy it there (no fork, a point it refuses, a turn before with no id, or a message that was
  //    folded into a running reply), a new session whose first prompt carries a digest of everything before the
  //    edited message (handoff.mjs). An edit of the first message starts a new session with nothing before it.
  // The chat takes the new session's id once its first prompt is written (`meta { sessionId, previousSessionId,
  // supersedes, forked? }`). What agy changed on disk stays. A message still waiting to be sent is simply replaced.
  // Resolves once the new message is on its way: { ok, id, fresh, first } (and `replaced` when known). `fresh`: none of
  // the conversation was kept as it was (a digest at most). After a failure nothing was cut.
  async edit(opts) {
    const { messageId, text, images, id = randomUUID() } = opts ?? {};
    const bad = (code, message) => ({ ok: false, code, message });
    if (this.closed) return bad('closed', 'This session was closed.');
    if (typeof messageId !== 'string' || !messageId || messageId.length > 200) return bad('invalid-input', 'That message cannot be edited.');
    const keep = images == null;
    const wrong = this.checkSend(keep && typeof text === 'string' && !text.trim() ? '.' : text, keep ? [] : images, { id });
    if (wrong) return bad(wrong.code, wrong.message);
    if (this.outbox.has(id)) return bad('invalid-input', 'That message was already sent.');
    if (this.editing) return bad('busy', 'This chat is already being edited.');
    this.editing = true;
    try {
      this.hostStopped = false;
      this.budget.reset();
      const waiting = this.outbox.get(messageId);
      const unsent = waiting?.state === 'pending';
      let kept = keep && unsent && Array.isArray(waiting.msg) ? waiting.msg.filter((b) => b.type === 'image') : [];
      let replaced = unsent ? waiting.text : null;
      if (unsent) { this.outbox.mark(messageId, 'cancelled'); this.deferred.delete(messageId); }
      const running = this.active;
      if (running) {
        if (!running.stopAsked) await this.interrupt();
        if (!(await this.turnOver(running))) return bad(this.closed ? 'closed' : 'busy', this.closed ? 'This session was closed.' : 'The reply could not be stopped. Try again.');
      } else if (this.busy || this.pending.size) await this.interrupt();
      if (this.closed) return bad('closed', 'This session was closed.');

      let first = !this.sessionId;
      let fresh = true;
      if (!unsent) {
        if (!this.sessionId) return bad('not-found', NOT_SAVED);
        await this.open();
        if (this.closed) return bad('closed', 'This session was closed.');
        const events = this.savedEvents();
        const at = events.findIndex((e) => e.kind === 'user-text' && e.uuid === messageId);
        if (at < 0) return bad('not-found', NOT_SAVED);
        const before = events.slice(0, at);
        replaced = events[at].text ?? null;
        if (keep && Array.isArray(events[at].imageData)) kept = events[at].imageData.map((im) => ({ type: 'image', mimeType: im.mediaType, data: im.data }));
        if (!text.trim() && !(keep ? kept : images).length) return bad('invalid-input', 'There is nothing to send.');
        first = !before.some((e) => e.kind === 'user-text');
        const digest = first ? null : this.digestOf(before);
        const steered = this.sendTurns.get(messageId)?.first === false || events[at].steered === true;
        if (!first && !steered && (await this.forkBefore(events, at, { id, digest }))) fresh = false;
        else await this.freshSession(digest);
        if (this.closed) return bad('closed', 'This session was closed.');
      } else if (!text.trim() && !(keep ? kept : images).length) return bad('invalid-input', 'There is nothing to send.');

      this.event({ kind: 'edit', id, messageId, fresh, text });
      const blocks = [...buildBlocks(text, keep ? [] : images), ...kept];
      const late = this.outbox.pending();
      for (const e of late) this.outbox.map.delete(e.id);
      this.outbox.add(id, blocks, text, blocks.filter((b) => b.type === 'image').length);
      for (const e of late) this.outbox.map.set(e.id, e);
      this.clearTimer('restart');
      this.setBusy(true, this.busy ? this.state : 'starting');
      return { ok: true, id, fresh, first, ...(typeof replaced === 'string' && { replaced }) };
    } catch (err) {
      if (this.closed) return bad('closed', 'This session was closed.');
      const c = err?.canopy;
      if (c?.code === 'aborted') return bad('stopped', 'Antigravity was stopped.');
      if (c) return bad(c.code, c.message);
      this.log('error', 'edit failed', { error: this.redact(errText(err)) });
      return bad('edit', this.redact(errText(err)));
    } finally {
      this.editing = false;
      if (!this.closed) {
        if (this.outbox.pending().length) this.fire(this.deliver());
        else this.settle();
      }
    }
  }

  // The digest of what was said before an edited message, as the new session's first prompt carries it.
  digestOf(events) {
    try {
      const d = buildDigest(events, { cwd: this.cwd, mode: this.mode, fromModel: this.model ?? undefined }, { redact: (s) => this.redact(s) });
      return typeof d?.text === 'string' && d.text ? d.text : null;
    } catch (err) { this.log('warn', 'the digest of the kept conversation could not be made', { error: errText(err) }); return null; }
  }

  // A new agy session in place of the current one, on the same process: the edit's way of cutting back when agy
  // cannot copy the chat.
  async freshSession(digest) {
    const proc = await this.open();
    const old = this.sessionId;
    const oldAcp = this.acpId;
    const result = await this.newSession(proc);
    if (this.closed || this.proc !== proc) throw coded('aborted', 'Antigravity was stopped.');
    if (oldAcp && proc.can('close')) this.fire(proc.request('session/close', { sessionId: oldAcp }, { timeoutMs: this.t.set }).catch(() => {}));
    this.sessionId = null;
    this.lostSessionId = old;
    this.supersedes = old;
    this.forked = false;
    if (this.lastMeta) this.lastMeta.sessionId = null;
    try { this.adapter.reset?.(); } catch { /* optional */ }
    this.updates = []; this.updatesCut = false;
    this.uuidBase = null; this.shownIds = null;
    this.notes.clear();
    this.sendTurns.clear();
    this.handoff = digest ? { text: digest, session: null, back: false } : null;
    this.readSession(result);
    this.initPending = true;
    await this.syncSettings(proc);
  }

  // The edit's way of cutting back when agy can: the chat carries on in agy's copy of everything before the message
  // `events[at]` (`session/fork` after the turn before it). False when agy cannot make that copy, so the caller starts
  // a new session instead; throws when the process went away meanwhile (nothing was cut).
  //   id      the new message's send id: the note that the old replies are gone goes with it alone
  //   digest  what was said before the message, kept for the case the copy is lost before its first prompt
  async forkBefore(events, at, { id, digest }) {
    const proc = await this.open();
    if (!proc.can('fork')) return false;
    let point = null;
    try { point = (typeof this.A.forkPoint === 'function' ? this.A.forkPoint : agyAdapter.forkPoint)(this.updates, events, at); } catch { point = null; }
    if (!point) return false;
    const old = this.sessionId;
    const oldAcp = this.acpId;
    const servers = await this.mcpServers(proc);
    let result;
    try {
      result = await this.authed(proc, () => proc.request('session/fork', forkParams({
        sessionId: oldAcp, cwd: this.cwd, mcpServers: servers, additionalDirectories: proc.dirsParam(this.dirs).additionalDirectories,
        messageId: point.messageId, meta: this.sessionMeta(proc)._meta,
      }), { timeoutMs: this.t.load }));
    } catch (err) {
      if (this.closed || this.proc !== proc) throw coded('aborted', 'Antigravity was stopped.');
      if (err?.code !== 'rpc') throw err;
      this.log('warn', 'agy did not copy the chat for an edit: it starts again with a digest', { error: this.redact(errText(err)) });
      return false;
    }
    if (this.closed || this.proc !== proc) throw coded('aborted', 'Antigravity was stopped.');
    const forkId = str(result?.sessionId);
    if (!forkId || forkId === oldAcp) return false;
    if (oldAcp && proc.can('close')) this.fire(proc.request('session/close', { sessionId: oldAcp }, { timeoutMs: this.t.set }).catch(() => {}));
    const gone = events.slice(at);
    // What is kept is the copy's own from here: the same updates (so the same messages, under the same ids), as
    // agy would replay them for the copy.
    this.updates = this.updates.slice(0, point.cut).map((p) => (isPlain(p) ? { ...p, sessionId: forkId } : p));
    this.uuidBase = this.uuidBase ?? oldAcp;
    this.acpId = forkId;
    this.sessionId = null;
    this.lostSessionId = old;
    this.supersedes = old;
    this.forked = true;
    this.instructed = true; // the kept conversation began with Canopy's note, or agy took it with the copy's _meta
    if (this.lastMeta) this.lastMeta.sessionId = null;
    try { this.adapter.reset?.(); } catch { /* optional */ }
    // The model is told its replies to the old message are gone, and what it was told with a message the cut drops is
    // told again.
    for (const ev of gone) if (ev?.kind === 'user-text' && str(ev.uuid)) { this.notes.again(ev.uuid); this.sendTurns.delete(ev.uuid); }
    this.notes.add({ kind: 'edit', files: changedFiles(gone), undone: false }, { only: id });
    // A digest rides along unsent: should the copy be lost before its first prompt, the new session it is replaced by
    // gets it (leadsFor sends it to any session but this one). A hand-back still waiting goes first.
    if (!(this.handoff?.back && !this.handoff.session)) this.handoff = digest ? { text: digest, session: forkId, back: false } : null;
    this.readSession(result);
    this.initPending = true;
    await this.syncSettings(proc);
    return true;
  }

  async turnOver(active) {
    const end = Date.now() + this.t.stopWatch + this.t.turnOver;
    while (this.active === active && !this.closed && Date.now() < end) await sleep(10);
    return this.active !== active && !this.closed;
  }

  async warm(opts) {
    const { delayMs = 0 } = opts ?? {};
    if (this.closed) return { ok: false, code: 'closed', message: 'This session was closed.' };
    if (Number.isFinite(delayMs) && delayMs > 0 && !this.q) {
      this.setTimer('warm', delayMs, () => this.fire(this.warm()));
      return { ok: true, scheduled: true };
    }
    this.hostStopped = false;
    this.budget.reset();
    try { await this.open(); }
    catch (err) { return this.openFailed(err, { warm: true }); }
    return { ok: true, startupMs: this.startupMs };
  }

  async interrupt(opts) {
    try {
      const { hard = false } = opts ?? {};
      const proc = this.q;
      const active = this.active;
      if (this.closed || !proc || (!active && !this.pending.size)) {
        this.clearTimer('restart');
        this.cancelUnstarted();
        const cancelled = this.announceCancelled();
        if (this.busy && !this.active) this.setBusy(false);
        return { ok: true, idle: true, cancelled, stillQueued: [] };
      }
      if (!active) {
        this.resolvePending({ answer: true });
        return { ok: true, idle: true, cancelled: [], stillQueued: [] };
      }
      if (hard) return await this.forceStop('Stopped.');
      if (active.stopAsked) {
        if (Date.now() - active.stopAsked < this.t.secondPress) return { ok: true, cancelled: [], stillQueued: [] };
        return await this.forceStop('Stopped.');
      }
      active.stopAsked = Date.now();
      active.userStopped = true;
      this.resolvePending({ answer: true });
      this.cancelUnstarted();
      const cancelled = this.announceCancelled();
      this.setTimer('stop', this.t.stopWatch, () => {
        if (this.active === active && !this.closed) this.fire(this.forceStop(NOT_RESPONDING));
      });
      if (active.written) this.sendCancel(proc, active);
      return { ok: true, cancelled, stillQueued: [] };
    } catch (err) {
      this.log('error', 'interrupt failed', { error: errText(err) });
      return { ok: false, code: 'internal', message: errText(err) };
    }
  }

  set(key, value) {
    const run = () => this.applySet(key, value).catch((err) => ({ ok: false, code: 'internal', message: errText(err) }));
    const p = this.setChain.then(run, run);
    this.setChain = p;
    return p;
  }

  async configure(patch) {
    const failed = [];
    if (!isPlain(patch)) return { ok: false, code: 'invalid-input', message: 'configure() needs an object.', failed };
    for (const key of Object.keys(patch)) {
      const r = await this.set(key, patch[key]);
      if (!r?.ok) failed.push(key);
    }
    return { ok: failed.length === 0, failed };
  }

  respond(id, answer) {
    const p = this.pending.get(id);
    if (p?.passive) return this.answerPassive(p, answer);
    if (!p) {
      this.event({ kind: 'permission-resolved', id, stale: true });
      return { ok: false, code: 'stale', message: 'That request is no longer waiting for an answer.' };
    }
    if (isPlain(answer)) this.turnMemory.hear(answer.message, ...(isPlain(answer.answers) ? Object.values(answer.answers).flat() : []));
    this.pending.delete(id);
    if (p.own) {
      // One of Canopy's own tools asked (see askTool): the answer goes to the tool, not to agy.
      const action = isPlain(answer) ? answer.action : null;
      p.own(action === 'always' ? 'always' : action === 'allow' ? 'allow' : 'deny');
    } else {
      let reply;
      try { reply = this.A.replyTo(p.req, isPlain(answer) ? answer : {}); }
      catch (err) { this.log('error', 'respond failed', { error: errText(err) }); reply = null; }
      const result = isPlain(reply?.result) ? reply.result : p.req.fallback;
      if (p.proc?.alive) p.proc.respond(p.req.rpcId, result);
      // That answer also ends the turn: agy is told to stop, and the turn-end that follows is the user's doing.
      if (reply?.stops && this.active) {
        this.active.userStopped = true;
        if (p.proc?.alive && this.active.written) this.sendCancel(p.proc, this.active);
      }
    }
    this.event({ kind: 'permission-resolved', id });
    this.afterPrompt();
    return { ok: true };
  }

  // ---- cards Canopy raises itself (the plan card, a question asked in passing): as CodexSession's ----

  raise(type, toolName, input, turnId) {
    const id = ++requestSeq;
    const ev = { kind: 'permission', id, type, toolName, input, toolUseId: null, engine: ENGINE, passive: true, turnId: turnId ?? null, sessionId: this.sessionId };
    this.pending.set(id, { id, ev, passive: true, req: null, proc: null });
    this.event(ev);
    return id;
  }

  withdraw(only = null, outcome) {
    for (const p of [...this.pending.values()]) {
      if (!p.passive || (only && p.ev.type !== only)) continue;
      this.pending.delete(p.id);
      const why = p.ev.type === 'plan' ? outcome : undefined;
      this.event({ kind: 'permission-resolved', id: p.id, ...(why && { outcome: why }) });
    }
  }

  answerPassive(p, answer) {
    try {
      const a = isPlain(answer) ? answer : {};
      this.pending.delete(p.id);
      let outcome;
      if (p.ev.type === 'plan' && a.action === 'plan-approve') {
        outcome = 'approved';
        const mode = a.mode !== 'plan' && this.modeAllowed(a.mode) ? a.mode : 'default';
        this.fire(this.applySet('permissionMode', mode));
        this.send(String(planMod.BUILD_WORDS ?? 'Implement the plan.'));
      } else if (p.ev.type === 'plan' && a.action === 'plan-reject') {
        outcome = 'kept';
        if (typeof a.message === 'string' && a.message.trim()) this.say(a.message.trim());
      } else if (p.ev.type === 'question' && a.action === 'answers') {
        const text = planMod.answerWords?.(p.ev.input?.questions, a.answers) ?? '';
        if (text) this.say(text);
      }
      this.event({ kind: 'permission-resolved', id: p.id, ...(outcome && { outcome }) });
      return { ok: true };
    } catch (err) {
      this.log('error', 'answering a card failed', { error: errText(err) });
      return { ok: false, code: 'internal', message: errText(err) };
    }
  }

  say(text) {
    const r = this.send(text);
    if (r.ok) this.event({ kind: 'user-text', text, images: 0, documents: 0, uuid: r.id, at: Date.now() });
    return r;
  }

  planWaits(end) {
    this.planFound = null;
    if (end.interrupted || end.isError) this.withdraw('question');
    if (this.closed || this.mode !== 'plan' || this.outbox.pending().length) return false;
    try { this.planFound = artifactPlan(this.turn) ?? planMod.planOf?.([...this.turn, end]) ?? null; } catch { this.planFound = null; }
    return !!this.planFound;
  }

  offerPlan(turnId) {
    const plan = this.planFound;
    this.planFound = null;
    if (!plan || this.closed) return;
    this.withdraw('plan');
    this.raise('plan', 'ExitPlanMode', { plan }, turnId);
  }

  askInPassing(ev) {
    if (ev.aborted || ev.parent || this.closed || this.active?.stopAsked) return false;
    const input = planMod.questionsFor?.(ev) ?? null;
    if (!input) return false;
    this.raise('question', 'AskUserQuestion', input, ev.turnId);
    return true;
  }

  // ---- what the chat reports ----

  contextUsage() { return Promise.resolve(this.contextNow()); }

  contextNow() {
    let u = null;
    try { u = this.adapter.usage?.() ?? null; } catch { u = null; }
    const total = u?.contextTokens;
    const max = u?.contextWindow;
    if (typeof total !== 'number' || typeof max !== 'number' || max <= 0) return null;
    return {
      totalTokens: total, maxTokens: max, percentage: Math.min(100, Math.round((total / max) * 100)), rawMaxTokens: max,
      model: this.model ?? null, autoCompact: false, autoCompactThreshold: null, categories: [],
      limits: this.limits(),
    };
  }

  /** The plan's usage limits as last read (limits.mjs rows): [] when none were read, or the account has none. */
  limits() { try { return cleanLimits(this.limitRows); } catch { return []; } }

  // The conversation as this process knows it (the replay of session/load, then what was said since), as events.
  // Your messages keep the ids they were shown by before a reload (`shownIds`), place by place.
  savedEvents(upTo = this.updates.length) {
    try {
      const events = agyHistory(this.updates.slice(0, upTo), this.acpId, this.A, { idBase: this.uuidBase ?? this.acpId });
      const ids = this.shownIds;
      if (!ids) return events;
      let n = 0;
      return events.map((e) => {
        if (e?.kind !== 'user-text') return e;
        const id = ids[n++];
        return typeof id === 'string' && id && e.uuid !== id ? { ...e, uuid: id } : e;
      });
    } catch (err) { this.log('error', 'the agy adapter threw on history', { error: errText(err) }); return []; }
  }

  /**
   * This chat's transcript so far, as events: { ok: true, events, truncated }. Read from what agy replayed when the
   * chat was opened (session/load) and what was said since. Never read from agy's files. A chat that is not open
   * answers `not-running` (the host reads a closed chat through AgyService.loadSession).
   */
  async history(opts) {
    try {
      const { before = null } = opts ?? {};
      if (before != null) return { ok: true, events: [], truncated: false };
      if (!this.proc?.alive || !this.loaded) return { ok: false, code: 'not-running', message: 'This chat is not running.' };
      const active = this.active;
      const events = this.savedEvents(active ? active.logAt : this.updates.length);
      if (active) {
        for (const id of active.ids) {
          const e = this.outbox.get(id) ?? this.sendTurns.get(id);
          if (e) events.push({ kind: 'user-text', text: e.text || (e.images === 1 ? '[image]' : `[${e.images} images]`), images: e.images ?? 0, documents: 0, uuid: id, at: e.at ?? null, ...(id !== active.opener && { steered: true }) });
        }
        this.flushDelta();
        events.push(...this.turn.map((ev) => ({ ...ev })));
      }
      events.push(...this.liveTails());
      return { ok: true, events, truncated: this.updatesCut };
    } catch (err) {
      return { ok: false, code: 'internal', message: this.redact(errText(err)) };
    }
  }

  // agy runs no agents of its own that ACP reports (T3: sub-agents have no child sessions), so there is nothing to inspect.
  async agentSteps() { return null; }
  async mcpStatus() { return []; }
  // ACP has no call to name a session: agy names it itself (session_info_update), and the host keeps its own name.
  async rename() { return false; }

  /**
   * How much of the plan's limits is used: { ok: true, usage, limits } (agy's `agy usage --json` data, and limits.mjs
   * rows), or { ok: false, code } ('not-running' after close, 'rejected' when signed out, 'unsupported' for an
   * account agy's own commands cannot name, 'failed'). It only reads.
   */
  async rateLimits() {
    if (this.closed) return { ok: false, code: 'not-running' };
    const r = await this.readUsage();
    if (!r?.ok) return { ok: false, code: r?.code === 'signed-out' ? 'rejected' : r?.code ?? 'failed', ...(r?.message && { message: r.message }) };
    return { ok: true, usage: r.usage, limits: r.limits };
  }

  async readUsage() {
    try {
      if (this.usageFn) {
        const r = await this.usageFn(this.accountId);
        if (r?.ok) this.tookLimits(r);
        return r ?? { ok: false, code: 'failed' };
      }
      if (this.launched?.method === 'gemini-api-key') return { ok: false, code: 'unsupported', message: 'An API key has no plan limits.' };
      if (this.launched?.geminiDir) return { ok: false, code: 'unsupported', message: 'agy cannot be asked that about an account in a folder of its own.' };
      const agyPath = this.resolve(this.agyPath);
      const env = this.launched?.env ?? this.launchOf(agyEnv(this.resolve(this.env))).env;
      const c = await agyCli(agyPath, ['usage', '--json'], { env, cwd: dirExists(this.cwd) ? this.cwd : undefined, timeoutMs: this.t.cli, execFn: this.execFn });
      if (!c.ok) return { ok: false, code: c.code ?? 'failed', message: c.message };
      const u = parseUsage(c.stdout, c.stderr);
      if (!u.ok) return u;
      const r = { ok: true, usage: u.data, limits: agyLimits(u.data) };
      this.tookLimits(r);
      return r;
    } catch (err) {
      return { ok: false, code: err?.canopy?.code ?? 'failed', message: this.redact(errText(err)) };
    }
  }

  tookLimits(r) {
    let rows = Array.isArray(r.limits) ? r.limits : null;
    if (!rows) { try { rows = isPlain(r.usage) ? agyLimits(r.usage) : []; } catch { rows = []; } }
    this.limitRows = rows;
    this.limitsAt = Date.now();
    if (this.onRateLimits && isPlain(r.usage)) { try { this.onRateLimits({ ...r.usage }); } catch (err) { this.log('warn', 'observer failed', { error: errText(err) }); } }
  }

  // After a turn, the limits are asked for again, never for an account that has none. With the host's reader (`usage`)
  // it decides whether that runs anything (agy-quota.mjs: one reader for the app, with its own floor); without one,
  // `agy usage --json` runs here at most every `limitsEvery`.
  refreshLimits() {
    if (this.limitsOff || this.closed) return;
    if (!this.usageFn && Date.now() - this.limitsAt < this.t.limitsEvery) return;
    if (!this.usageFn) this.limitsAt = Date.now();
    this.fire(this.readUsage().then((r) => { if (r?.code === 'unsupported' || r?.code === 'no-limits') this.limitsOff = true; }));
  }

  async generateTitle() { return null; }
  async usage() { return null; }
  async stopTask() { return { ok: false, code: 'not-found', message: 'That agent is no longer running.' }; }
  async background() { return { ...UNSUPPORTED }; }
  async mcp() { return { ...UNSUPPORTED }; }
  async reload() { return { ...UNSUPPORTED }; }
  async branch() { return { ...UNSUPPORTED }; }
  async rewindFiles() { return { canRewind: false, error: UNSUPPORTED.message }; }
  trust() { return { ok: true }; }
  unpark() { /* an Antigravity chat is never parked: it has no terminal view */ }

  stop(opts) {
    const { graceMs = TIMEOUTS.stopGrace } = opts ?? {};
    if (this.closed) return Promise.allSettled([...this.reaps]).then(() => ({ ok: true, exited: true }));
    this.hostStopped = true;
    this.clearTimer('restart'); this.clearTimer('warm');
    if (!this.stopping) {
      this.stopping = this.doStop(graceMs)
        .catch((err) => { this.log('error', 'stop failed', { error: errText(err) }); return { ok: true, exited: !this.q }; })
        .finally(() => { this.stopping = null; });
    }
    return this.stopping;
  }

  close() {
    if (this.closed) return;
    const { proc, turn } = this.shut();
    if (proc) this.fire(this.reap(proc, 3000, () => this.sayStop(proc, turn)));
  }

  async dispose(opts) {
    const { graceMs = 2500 } = opts ?? {};
    try {
      if (!this.closed) {
        const { proc, turn } = this.shut();
        if (proc) await this.reap(proc, graceMs, () => this.sayStop(proc, turn));
      }
      await Promise.allSettled([...this.reaps]);
    } catch (err) { this.log('error', 'dispose failed', { error: errText(err) }); }
  }

  snapshot() {
    this.flushDelta();
    const s = this.settings;
    return {
      sessionId: this.sessionId, busy: this.busy, accountId: this.accountId,
      settings: { model: s.model, effort: s.effort, fast: s.fast, permissionMode: this.mode },
      pending: [...this.pending.values()].map((p) => p.ev),
      meta: this.lastMeta ?? null,
      state: this.busy ? this.state : 'idle', lifecycle: this.lifecycle, seq: this.seq,
      turn: [...this.turn, ...this.liveTails()], outbox: this.outbox.snapshot(),
      tasks: [], backgroundTasks: [],
      lastError: this.lastError, restarts: this.restarts, pid: this.pid,
      restricted: false, risky: null, degraded: [],
      model: this.model ?? null, mode: this.mode, engine: ENGINE,
    };
  }

  // ---- events (as CodexSession's) ----

  event(ev) {
    if (!ev || this.closed) return;
    if (this.restartWhenIdle && (ev.kind === 'busy' || ev.kind === 'permission-resolved') && !this.working) {
      queueMicrotask(() => { if (this.restartWhenIdle && !this.working) this.fire(this.recycle(this.restartWhenIdle)); });
    }
    if (ev.kind === 'turn-end') this.keepMemo();
    if (ev.kind === 'notice' && ev.code === 'compacted') this.turnMemory.compact();
    const gate = KIND_GATE[ev.kind];
    if (gate && !this.ext.has(gate)) return;
    if (ev.kind === 'raw' && !this.debug && ev.label !== 'adapter-error') return;
    if (DELTA_KINDS.has(ev.kind)) return this.bufferDelta(ev);
    this.flushDelta();
    this.emitNow(ev);
  }

  bufferDelta(ev) {
    const d = this.delta;
    if (d && d.kind === ev.kind && d.parent === ev.parent && d.index === ev.index && d.messageId === ev.messageId && typeof ev.text === 'string') {
      d.text += ev.text;
      return;
    }
    this.flushDelta();
    this.delta = { ...ev };
    if (!this.timers.delta) this.timers.delta = setImmediate(() => { this.timers.delta = null; this.flushDelta(); });
  }

  flushDelta() {
    const d = this.delta;
    if (!d) return;
    this.delta = null;
    if (!this.closed) this.emitNow(d);
  }

  emitNow(ev) {
    ev.seq = ++this.seq;
    this.record(ev);
    if (ev.kind === 'error') this.lastError = { code: ev.code ?? null, message: ev.message, at: Date.now() };
    try { this.emit('event', ev); } catch (err) { this.log('error', 'event listener threw', { error: errText(err) }); }
    if (ev.kind === 'error' && this.busy) this.emitBusy();
  }

  noteOutput(ev) {
    if (ev.kind === 'turn-end') { this.tails.clear(); return; }
    if (!this.busy || typeof ev.id !== 'string') return;
    if (ev.kind === 'tool-result') this.tails.set(ev.id, null);
    else if (ev.kind === 'tool-output' && typeof ev.text === 'string' && this.tails.get(ev.id) !== null) {
      this.tails.set(ev.id, { text: ((this.tails.get(ev.id)?.text ?? '') + ev.text).slice(-LIVE_TAIL), seq: ev.seq });
    } else return;
    if (this.tails.size > LIVE_TAILS_MAX) this.tails.delete(this.tails.keys().next().value);
  }

  liveTails() {
    const out = [];
    for (const [id, tail] of this.tails) if (tail) out.push({ kind: 'tool-output', id, text: tail.text, replace: true, seq: tail.seq });
    return out;
  }

  record(ev) {
    this.noteOutput(ev);
    if (ev.kind === 'turn-end') { this.turn = []; return; }
    if (!this.busy || !REPLAY_KINDS.has(ev.kind)) return;
    const last = this.turn[this.turn.length - 1];
    if (DELTA_KINDS.has(ev.kind)) {
      if (last?.kind === ev.kind && last.parent === ev.parent && last.index === ev.index && last.messageId === ev.messageId) { last.text += ev.text; last.seq = ev.seq; return; }
      this.turn.push({ ...ev });
    } else this.turn.push(ev);
    if (this.turn.length > TURN_LOG_MAX) this.turn.splice(0, this.turn.length - TURN_LOG_MAX);
  }

  fail(code, message, extra = {}) {
    this.event({ kind: 'error', code, message, recoverable: extra.recoverable ?? true, ...extra });
    return { ok: false, code, message };
  }

  fire(p) { Promise.resolve(p).catch((err) => this.log('error', 'background work failed', { error: errText(err) })); }
  guard(fn) { try { fn(); } catch (err) { this.log('error', 'handling a line from agy failed', { error: String(err?.stack ?? err).slice(0, 800) }); } }
  log(level, msg, data) { try { this.logFn?.(level, msg, data); } catch { /* logging never breaks the session */ } }

  redact(text) {
    if (typeof text !== 'string' || !text) return text ?? '';
    try {
      this.redactor ??= redactMod.makeRedactor?.(this.lastEnv ?? process.env) ?? null;
      return this.redactor ? this.redactor(text) : text;
    } catch { return text; }
  }

  resolve(v) { try { return typeof v === 'function' ? v() : v; } catch { return null; } }

  // ---- busy ----

  setBusy(busy, state) {
    state = busy ? state ?? (this.state !== 'idle' ? this.state : 'running') : 'idle';
    if (this.busy === busy && this.state === state) return;
    this.busy = busy; this.state = state;
    this.emitBusy();
  }

  emitBusy() {
    this.event({ kind: 'busy', busy: this.busy, state: this.busy ? this.state : 'idle', queued: this.outbox.unstarted().length, background: 0 });
  }

  dropBusy() {
    if (!this.busy) return false;
    this.busy = false; this.state = 'idle';
    return true;
  }

  announceIdle(changed) { if (changed) this.emitBusy(); }

  afterPrompt() {
    if (this.busy && !this.pending.size && this.state === 'requires_action') this.setBusy(true, this.active?.written ? 'running' : 'starting');
  }

  // ---- sending ----

  checkSend(text, images, opts) {
    const bad = (message) => ({ code: 'invalid-input', message });
    if (typeof text !== 'string') return bad('The message must be text.');
    if (text.length > MAX_TEXT) return bad('That message is too long to send.');
    if (!Array.isArray(images)) return bad('Attachments must be a list of images.');
    if (images.length > MAX_IMAGES) return bad(`You can attach at most ${MAX_IMAGES} images.`);
    if (!text.trim() && !images.length) return bad('There is nothing to send.');
    for (const im of images) {
      if (!isPlain(im) || !IMAGE_TYPES.has(im.mediaType)) return bad('Only PNG, JPEG, GIF and WebP images can be attached.');
      if (typeof im.data !== 'string' || !im.data || !BASE64_RE.test(im.data)) return bad('An attached image could not be read.');
      if (im.data.length > MAX_IMAGE_B64) return bad('An attached image is larger than 5 MB.');
    }
    if (!isPlain(opts)) return bad('Send options must be an object.');
    if (opts.id !== undefined && !isUuid(opts.id)) return bad('The message id must be a UUID.');
    return null;
  }

  // Hand the waiting sends to agy, one at a time and in order, starting the process and the session if needed. The
  // first starts a turn; the rest are written into it as further prompts once its own prompt is out (a steer).
  async deliver() {
    if (this.delivering) { this.again = true; return; }
    this.delivering = true;
    try {
      for (;;) {
        this.again = false;
        if (this.closed || this.hostStopped || this.timers.restart) return;
        if (this.editing) return;
        if (!this.outbox.pending().some((e) => !this.deferred.has(e.id))) return;
        let proc;
        try { proc = await this.open(); }
        catch (err) { this.openFailed(err); return; }
        if (this.closed) return;
        if (this.proc !== proc) continue;
        const active = this.active;
        if (active && !active.written) return; // its prompt going out delivers the rest
        if (active?.stopAsked) return;         // nothing is folded into a turn being stopped: it starts the next one
        const next = this.outbox.pending().find((e) => !this.deferred.has(e.id));
        if (!next) return;
        if (active) await this.steer(proc, active, next);
        else await this.startTurn(proc, next);
      }
    } catch (err) {
      this.log('error', 'delivery failed', { error: errText(err) });
    } finally {
      this.delivering = false;
      if (this.again && !this.closed) this.fire(this.deliver());
    }
  }

  async startTurn(proc, entry) {
    const active = this.active = {
      id: randomUUID(), written: false, started: false, ids: [entry.id], opener: entry.id, at: Date.now(), stopAsked: 0, userStopped: false,
      inFlight: 0, logAt: this.updates.length, cancelSent: false,
    };
    await this.syncSettings(proc);
    // Stopped, closed or lost while the settings went out: the message never reached agy.
    if (this.active !== active || this.proc !== proc || this.closed || !this.outbox.get(entry.id) || active.stopAsked) {
      if (this.active === active) { this.active = null; this.clearTimer('stop'); }
      if (this.outbox.get(entry.id)?.state === 'pending' && active.stopAsked) { this.outbox.mark(entry.id, 'cancelled'); }
      if (!this.closed) this.settle();
      return;
    }
    const blocks = this.leadsFor(entry, true);
    this.writePrompt(proc, active, entry, blocks);
  }

  // Sending while a turn runs: a further prompt, which agy folds into the running turn.
  async steer(proc, active, entry) {
    const blocks = this.leadsFor(entry, false);
    active.ids.push(entry.id);
    this.writePrompt(proc, active, entry, blocks);
  }

  // What a prompt carries ahead of the user's words, in one text block: a moved chat's digest (once per session), what
  // the user did in the app that the model has not been told (notes.mjs), and Canopy's standing note when agy takes
  // no system prompt (the first prompt of a session). The window's bubble and history() show only the user's words
  // (the adapter strips the first two, stripInstructions() the third).
  leadsFor(entry, opening) {
    const msg = Array.isArray(entry.msg) ? entry.msg : [];
    const leads = [];
    const h = this.handoff;
    if (opening && h && h.session !== this.acpId) leads.push(forAntigravity(h.text));
    const note = this.takeNote(entry.id);
    if (note) leads.push(note);
    if (opening && !this.instructed) {
      const text = this.instructions();
      if (text) leads.push(`${INSTRUCTIONS_OPEN}\n${text}\n${INSTRUCTIONS_CLOSE}`);
    }
    if (!leads.length) return msg;
    const words = msg.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const rest = msg.filter((b) => b.type !== 'text');
    return [{ type: 'text', text: [...leads, words].filter(Boolean).join('\n\n') }, ...rest];
  }

  takeNote(id) {
    const block = this.turnMemory.attach(this.notes.take(id), this.outbox.get(id)?.text, this, id);
    if (!block) return null;
    this.log('info', 'the model is told what the user did', { id, lines: block.split('\n').length - 2 });
    return noteForAntigravity(block);
  }

  writePrompt(proc, active, entry, blocks) {
    const sessionId = this.acpId;
    active.inFlight += 1;
    active.written = true;
    this.outbox.mark(entry.id, 'written');
    if (blocks[0]?.type === 'text' && this.handoff && blocks[0].text.includes(this.handoff.text)) this.handoff.session = sessionId;
    this.instructed = true; // the first prompt of the session carried them, or agy took them as its system prompt
    this.logUser(entry);
    this.linkSends(active);
    this.adoptSession();
    this.sayAccount();
    this.setBusy(true, this.pending.size ? 'requires_action' : 'running');
    proc.request('session/prompt', { sessionId, prompt: blocks }, { timeoutMs: this.t.prompt }).then(
      (result) => this.guard(() => this.promptDone(proc, active, entry, result, null)),
      (err) => this.guard(() => this.promptDone(proc, active, entry, null, err)),
    );
    if (active.stopAsked) this.sendCancel(proc, active);
    this.fire(this.deliver()); // sends that waited for this prompt are written into the turn now
  }

  // The answer to one prompt. The last one in flight ends the turn; an earlier one was folded into a later prompt
  // (agy answers it `end_turn` when the next arrives) and says nothing of its own.
  promptDone(proc, active, entry, result, err) {
    if (this.proc !== proc || this.active !== active || this.closed) return;
    active.inFlight = Math.max(0, active.inFlight - 1);
    if (err?.code === 'closed') return; // the process went away: its exit owns the clean-up
    if (err && active.inFlight > 0) {
      // A further prompt agy would not take into the running turn: it starts the next turn instead.
      active.ids = active.ids.filter((id) => id !== entry.id);
      this.sendTurns.delete(entry.id);
      if (this.outbox.reopen(entry.id)) this.deferred.add(entry.id);
      else this.failSends([entry]);
      return;
    }
    if (!err) this.markStarted(active);
    if (active.inFlight > 0) return;
    if (err && !active.started) {
      // Refused before it ever ran: the message is handed back, and nothing of a turn is drawn.
      this.active = null;
      this.clearTimer('stop');
      this.deferred.clear();
      const signedOut = authRequired(err);
      const text = this.redact(errText(err));
      for (const id of active.ids) this.outbox.mark(id, 'failed');
      this.event({ kind: 'error', code: signedOut ? 'signed-out' : 'send-failed', recoverable: true, message: signedOut ? SIGNED_OUT : `Antigravity could not start on that message: ${text}`, prompt: { id: entry.id, text: entry.text } });
      this.resolvePending({ answer: false });
      this.afterTurn();
      return;
    }
    this.closeTurn(err ? { error: { message: err.message, code: err.rpcCode ?? null, data: err.data ?? null } } : result);
    this.afterTurn();
  }

  afterTurn() {
    if (this.closed) return;
    this.refreshLimits();
    if (this.outbox.pending().length) { this.setBusy(true, 'starting'); this.fire(this.deliver()); }
    else this.settle();
  }

  markStarted(active) {
    if (active.started && active.ids.every((id) => this.outbox.get(id)?.state !== 'written')) return;
    active.started = true;
    for (const id of active.ids) if (this.outbox.get(id)?.state === 'written') this.outbox.mark(id, 'started');
    this.outbox.dropPayloads();
  }

  settle() {
    if (!this.busy || this.active || this.outbox.size) return;
    this.setBusy(false);
  }

  linkSends(active) {
    for (const id of active.ids) {
      if (this.sendTurns.has(id)) continue;
      const e = this.outbox.get(id);
      this.sendTurns.set(id, { turnId: active.id, first: id === active.opener, text: String(e?.text ?? '').slice(0, 400), images: e?.images ?? 0, at: e?.at ?? Date.now() });
    }
    while (this.sendTurns.size > 2000) this.sendTurns.delete(this.sendTurns.keys().next().value);
  }

  // The user's message as part of the conversation history() reads: what agy itself would replay for it.
  logUser(entry) {
    const content = [];
    if (entry.text?.trim()) content.push({ type: 'text', text: entry.text });
    for (const b of Array.isArray(entry.msg) ? entry.msg : []) if (b?.type === 'image') content.push(b);
    if (!content.length) content.push({ type: 'text', text: '' });
    for (const c of content) this.keepUpdate({ sessionId: this.acpId, update: { sessionUpdate: 'user_message_chunk', content: c, messageId: entry.id } });
  }

  keepUpdate(params) {
    this.updates.push(params);
    if (this.updates.length <= LOG_MAX) return;
    // The oldest whole messages go: from the start up to the next message of the user's.
    let cut = this.updates.length - LOG_MAX;
    while (cut < this.updates.length && this.updates[cut]?.update?.sessionUpdate !== 'user_message_chunk') cut += 1;
    this.updates.splice(0, cut);
    if (this.active) this.active.logAt = Math.max(0, this.active.logAt - cut);
    this.updatesCut = true;
  }

  cancelUnstarted() {
    for (const e of this.outbox.pending()) {
      this.outbox.mark(e.id, 'cancelled');
      this.deferred.delete(e.id);
      this.cancelBatch.push({ id: e.id, text: e.text });
    }
  }

  announceCancelled() {
    const cancelled = this.cancelBatch.splice(0);
    if (cancelled.length) {
      this.event({ kind: 'notice', code: 'send-cancelled', cancelled, text: `Stopped. ${cancelled.length} queued message${cancelled.length > 1 ? 's were' : ' was'} not sent.` });
    }
    return cancelled;
  }

  failSends(entries) {
    for (const e of entries) {
      this.outbox.mark(e.id, 'failed');
      this.deferred.delete(e.id);
      this.event({ kind: 'error', code: 'send-failed', message: 'A message could not be delivered to Antigravity. Send it again.', recoverable: true, prompt: { id: e.id, text: e.text } });
    }
  }

  failUnanswered() {
    const lost = this.outbox.unacked();
    if (lost.length) this.failSends(lost);
  }

  // ---- settings ----

  modeAllowed(v) { return MODES.has(v) && (v !== 'bypassPermissions' || this.allowBypass === true); }

  rowOf(id) { return (this.models ?? []).find((m) => m.value === id) ?? null; }

  // The thinking levels the model in use offers, as agy reported them (it reports them for the model in use only).
  effortsNow() { return this.agy.efforts; }
  /** The turn in flight, for a chat's totals while it runs: when it began, what it has used so far (null until agy
   *  says), and its model. Null between turns. */
  liveTurn() {
    const a = this.active;
    if (!a) return null;
    let usage = null;
    try { usage = this.adapter?.turnSoFar?.() ?? null; } catch { /* not known yet */ }
    return { since: a.at, usage, model: this.model ?? null };
  }

  effortNow() { return this.settings.effort ?? this.agy.effort ?? null; }
  fastState() { return this.settings.fast === true && this.agy.ids.tier ? 'on' : 'off'; }

  syncModel() {
    this.model = this.settings.model ?? this.agy.model ?? null;
    if (this.lastMeta) Object.assign(this.lastMeta, { model: this.model, effort: this.effortNow(), fastState: this.fastState() });
  }

  settingFailed(key, value, text, code, message) {
    this.event({ kind: 'notice', level: 'warn', text });
    this.event({ kind: 'setting-failed', key, value });
    return { ok: false, code, message: message ?? text };
  }

  // agy's mode id for Canopy's mode, when agy reported one and has not refused it. Null: Canopy keeps agy on
  // `default` and answers its cards the way the mode would (policy()).
  wireMode(mode = this.mode) {
    return (MODE_IDS[mode] ?? []).find((id) => this.agy.modes.includes(id) && !this.refused.has(id)) ?? null;
  }

  /** The mode Canopy enforces itself on top of agy's `default` (null when agy runs the mode itself, or for Ask). */
  policy() {
    if (this.mode === 'default') return null;
    return this.wireMode() ? null : this.mode;
  }

  async applySet(key, value) {
    if (this.closed) return { ok: false, code: 'closed', message: 'This session was closed.' };
    if (typeof key === 'string' && CLAUDE_ONLY.has(key)) return { ok: true, applied: 'ignored' };
    const s = this.settings;
    const unset = value == null || value === '';
    const done = { ok: true, applied: 'next-turn' };
    switch (key) {
      case 'permissionMode': {
        if (!MODES.has(value)) return this.settingFailed(key, this.mode, 'Could not change permissionMode: unknown permission mode', 'invalid-input');
        if (!this.modeAllowed(value)) return this.settingFailed(key, this.mode, BYPASS_NOTICE, 'not-allowed');
        s.permissionMode = value;
        this.mode = value;
        if (value !== 'plan') this.withdraw('plan');
        if (this.lastMeta) this.lastMeta.mode = value;
        this.event({ kind: 'setting', key, value });
        this.pushSettings();
        return done;
      }
      case 'model': {
        if (!unset && (typeof value !== 'string' || value.length > 200)) return this.settingFailed(key, s.model, 'Could not change model: it must be a name', 'invalid-input');
        if (!unset && this.models && !this.rowOf(value)) return this.settingFailed(key, s.model, `Could not change model: Antigravity does not offer "${value}".`, 'invalid-input');
        s.model = unset ? undefined : value;
        this.syncModel();
        this.event({ kind: 'setting', key, value });
        this.pushSettings();
        return done;
      }
      case 'effort': {
        if (!unset && (typeof value !== 'string' || !EFFORT_RE.test(value))) return this.settingFailed(key, s.effort, 'Could not change effort: unknown effort level', 'invalid-input');
        // Known only for the model in use: a choice for another model is checked once that model runs.
        const known = !s.model || s.model === this.agy.model;
        if (!unset && known && this.agy.ids.effort && !this.agy.efforts.includes(value)) return this.settingFailed(key, s.effort, `Could not change effort: this model does not offer "${value}".`, 'invalid-input');
        if (!unset && known && this.loaded && !this.agy.ids.effort) return this.settingFailed(key, s.effort, 'Could not change effort: this model has no thinking levels to choose from.', 'invalid-input');
        s.effort = unset ? undefined : value;
        this.syncModel();
        this.event({ kind: 'setting', key, value });
        this.pushSettings();
        return done;
      }
      case 'fast': {
        if (!unset && typeof value !== 'boolean') return this.settingFailed(key, s.fast, 'Could not change fast: it must be on or off', 'invalid-input');
        if (value === true && this.loaded && !this.agy.ids.tier) return this.settingFailed(key, s.fast, 'Could not change fast: this model has no faster tier.', 'invalid-input');
        s.fast = unset ? undefined : value;
        this.syncModel();
        this.event({ kind: 'setting', key, value });
        this.pushSettings();
        return done;
      }
      default:
        return this.settingFailed(String(key), undefined, `Could not change ${String(key)}: unknown setting`, 'invalid-input');
    }
  }

  // The model list is known: a choice it does not hold is dropped before agy is asked to run with it.
  checkChoices() {
    if (!this.models) return;
    const s = this.settings;
    if (s.model && !this.rowOf(s.model)) {
      const bad = s.model;
      s.model = undefined;
      this.syncModel();
      this.settingFailed('model', '', `Could not change model: Antigravity does not offer "${bad}".`, 'invalid-input');
    }
  }

  // The chosen thinking level is not one the model in use offers: back to unset, and say so.
  dropEffortTheModelLacks() {
    const e = this.settings.effort;
    if (!e || (this.agy.ids.effort && this.agy.efforts.includes(e))) return;
    this.settings.effort = undefined;
    this.syncModel();
    this.event({ kind: 'setting', key: 'effort', value: '' });
  }

  // Between turns a changed setting is told to agy at once, best effort; every prompt is preceded by the same check.
  pushSettings() {
    const proc = this.q;
    if (!proc || !this.loaded || !this.acpId || this.active || this.opening) return;
    this.fire(this.syncSettings(proc));
  }

  // Make agy run with what the chat chose: the mode, then the model (thinking levels depend on it), then the thinking
  // level and the speed. Only what differs from what agy says it runs with is sent. A choice that was sent and then
  // unset goes back to what the session opened with. Never throws.
  async syncSettings(proc) {
    const run = async () => {
      if (!this.loaded || this.proc !== proc || !this.acpId) return;
      const s = this.settings;
      // The mode: agy's own where it takes it, else `default` with Canopy answering for the mode.
      for (let tries = 0; tries < 3; tries++) {
        const target = this.wireMode() ?? (this.agy.modes.includes('default') ? 'default' : null);
        if (!target || target === this.agy.mode) break;
        if (await this.setOption('mode', target, proc)) break;
        if (this.proc !== proc) return;
        this.refused.add(target);
        this.log('info', 'agy refused a mode; Canopy answers its cards for it instead', { mode: target });
      }
      const model = s.model ?? (this.sent.model ? this.base.model : null);
      if (model && model !== this.agy.model) {
        if (await this.setOption('model', model, proc)) this.sent.model = !!s.model;
        else if (this.proc === proc && s.model === model) {
          s.model = undefined;
          this.syncModel();
          this.settingFailed('model', '', `Could not change model: Antigravity did not take "${model}".`, 'invalid-input');
        }
      }
      if (this.proc !== proc) return;
      this.dropEffortTheModelLacks();
      const effort = s.effort ?? (this.sent.effort ? this.base.effort : null);
      if (effort && effort !== this.agy.effort && this.agy.efforts.includes(effort)) {
        if (await this.setOption('effort', effort, proc)) this.sent.effort = !!s.effort;
      }
      if (this.proc !== proc || !this.agy.ids.tier) return;
      const tier = s.fast === true ? this.tierValue(true) : (s.fast === false || this.sent.tier) ? this.tierValue(false) : null;
      if (tier && tier !== this.agy.tier && (await this.setOption('tier', tier, proc))) this.sent.tier = s.fast !== undefined;
    };
    const p = (this.syncing ?? Promise.resolve()).then(run, run).catch((err) => this.log('warn', 'settings could not be sent to agy', { error: this.redact(errText(err)) }));
    this.syncing = p;
    await p;
    if (this.proc === proc && this.lastMeta) {
      const before = JSON.stringify([this.lastMeta.model ?? null, this.lastMeta.effort ?? null, this.lastMeta.fastState ?? null]);
      this.syncModel();
      if (before !== JSON.stringify([this.lastMeta.model ?? null, this.lastMeta.effort ?? null, this.lastMeta.fastState ?? null])) this.event({ kind: 'meta', engine: ENGINE, model: this.model, effort: this.effortNow(), fastState: this.fastState() });
    }
  }

  tierValue(fast) {
    const values = this.agy.tiers;
    return (fast ? values.find((v) => /fast|priority|turbo/i.test(v)) : values.find((v) => /standard|default|normal/i.test(v)) ?? values.find((v) => !/fast|priority|turbo/i.test(v))) ?? null;
  }

  // One setting to agy: `session/set_config_option` on its option, else the older call. Resolves to whether agy took it.
  async setOption(which, value, proc) {
    const configId = this.agy.ids[which];
    try {
      if (configId) {
        const r = await proc.request('session/set_config_option', { sessionId: this.acpId, configId, value }, { timeoutMs: this.t.set });
        if (Array.isArray(r?.configOptions)) this.readConfig(r.configOptions);
        else this.agy[which] = value;
      } else if (which === 'mode') {
        await proc.request('session/set_mode', { sessionId: this.acpId, modeId: value }, { timeoutMs: this.t.set });
        this.agy.mode = value;
      } else if (which === 'model') {
        await proc.request('session/set_model', { sessionId: this.acpId, modelId: value }, { timeoutMs: this.t.set });
        this.agy.model = value;
      } else return false;
      return true;
    } catch (err) {
      if (err?.code !== 'closed') this.log('warn', 'agy did not take a setting', { which, value, error: this.redact(errText(err)) });
      return false;
    }
  }

  // What a session answer or a config_option_update says agy runs with and offers.
  readConfig(configOptions) {
    const s = (this.A.settingsOf ?? agyAdapter.settingsOf)({ configOptions }) ?? null;
    if (!s) return;
    const tierOpt = (Array.isArray(configOptions) ? configOptions : []).find((o) => isPlain(o) && /tier|speed|fast/i.test(`${o.category ?? ''} ${o.id ?? ''}`) && o.category !== 'model');
    if (s.ids.model) { this.agy.ids.model = s.ids.model; this.agy.model = s.model; }
    if (s.ids.mode) { this.agy.ids.mode = s.ids.mode; this.agy.mode = s.mode; if (s.modes.length) this.agy.modes = s.modes.map((m) => m.id); }
    // Thinking levels are reported for the model in use only: an option that is gone means this model has none.
    if (s.ids.model || s.ids.effort) {
      this.agy.ids.effort = s.ids.effort;
      this.agy.effort = s.effort;
      this.agy.efforts = s.efforts.map((e) => e.id);
    }
    if (tierOpt) {
      this.agy.ids.tier = tierOpt.id;
      this.agy.tier = typeof tierOpt.currentValue === 'string' ? tierOpt.currentValue : null;
      this.agy.tiers = (Array.isArray(tierOpt.options) ? tierOpt.options : []).flatMap((o) => (Array.isArray(o?.options) ? o.options : [o])).map((o) => o?.value).filter((v) => typeof v === 'string');
    }
  }

  // A session/new or session/load answer: what the chat runs with, and the models it can choose from.
  readSession(result) {
    const r = isPlain(result) ? result : {};
    const s = (this.A.settingsOf ?? agyAdapter.settingsOf)(r) ?? { model: null, effort: null, mode: null, models: [], efforts: [], modes: [], ids: {} };
    this.agy = { model: s.model, effort: s.effort, mode: s.mode, tier: null, modes: s.modes.map((m) => m.id), efforts: s.efforts.map((e) => e.id), tiers: [], ids: { model: s.ids?.model ?? null, effort: s.ids?.effort ?? null, mode: s.ids?.mode ?? null, tier: null } };
    if (Array.isArray(r.configOptions)) this.readConfig(r.configOptions);
    const rows = modelsOf(r);
    if (rows.length) this.models = rows;
    // What the session opened with where Canopy chose nothing: a restarted chat keeps the base its first start found.
    const had = this.base ?? {};
    this.base = {
      model: this.settings.model && had.model !== undefined ? had.model : this.agy.model ?? undefined,
      effort: this.settings.effort && had.effort !== undefined ? had.effort : this.agy.effort ?? undefined,
      tier: this.settings.fast !== undefined && had.tier !== undefined ? had.tier : this.agy.tier ?? undefined,
    };
    this.sent = { model: false, effort: false, tier: false };
    this.startResult = r;
    this.syncModel();
  }

  // ---- Canopy's standing note ----

  // The facts about Canopy (facts.mjs), then what is remembered (memory.mjs), read once and kept so a chat says the
  // same thing every time it is opened. agy takes it as an addition to its own system prompt when it says it can
  // (`_meta.antigravity.systemPrompt.append`); otherwise it goes ahead of the first prompt of a new session.
  instructions() {
    if (this.memo === undefined && !this.memoryStore) this.memo = null;
    if (this.memo === undefined) {
      const opening = canopyMemoryNote({ store: this.memoryStore, cwd: this.cwd, recallName: `mcp_${CANOPY_SERVER}_recall`, forgetName: `mcp_${CANOPY_SERVER}_forget` });
      const kept = reusableMemory(this, opening);
      const env = kept === undefined && this.memoryBridge ? this.resolve(this.env) : null;
      // agy names an MCP tool `mcp_<server>_<tool>` (its own titles say so: "Run mcp_canopy_recall").
      this.memo = kept !== undefined ? kept || null : [
        opening,
        this.memoryBridge && claudeMemoryNote(this.cwd, { home: env?.HOME || undefined, configDir: env?.CLAUDE_CONFIG_DIR || undefined }),
      ].filter(Boolean).join('\n\n') || null;
      this.keepMemo();
    }
    return [CANOPY_FACTS_NEUTRAL, AGY_AGENTS_NOTE, this.memo].filter(Boolean).join('\n\n');
  }

  keepMemo() {
    this.turnMemory.keep(this.sessionId, this.memo);
  }

  // ---- requests from agy ----

  onRequest(proc, id, method, params, msg) {
    if (this.proc !== proc || this.closed) { proc.respondError(id, ACP_CODES.internal, 'This chat is closing.'); return; }
    this.raiseRequest(proc, id, method, params, msg);
  }

  raiseRequest(proc, id, method, params, msg) {
    let req = null;
    try { req = this.adapter.request(msg ?? { id, method, params }, { sessionId: this.acpId ?? undefined }); } catch { req = null; }
    if (!isPlain(req)) { proc.respondError(id, ACP_CODES.methodNotFound, `Canopy does not answer ${method}.`); return; }
    req.rpcId ??= id;
    for (const ev of Array.isArray(req.events) ? req.events : []) if (isPlain(ev)) this.event(ev);
    const stopping = !!this.active?.stopAsked;
    if (stopping || (req.type === 'elicitation' && !this.ext.has('elicitation'))) { proc.respond(req.rpcId, req.fallback); return; }
    const auto = this.autoAnswer(req);
    if (auto) {
      let reply = null;
      try { reply = this.A.replyTo(req, { action: auto }); } catch { reply = null; }
      if (isPlain(reply?.result)) { proc.respond(req.rpcId, reply.result); return; }
    }
    const pid = ++requestSeq;
    const ev = { kind: 'permission', id: pid, ...(isPlain(req.base) ? req.base : {}), sessionId: this.sessionId };
    this.pending.set(pid, { id: pid, req, ev, proc });
    this.event(ev);
    if (this.busy) this.setBusy(true, 'requires_action');
  }

  // What this chat answers for the user without a card: agy's "may I run this MCP tool?" for Canopy's own tools (Canopy
  // asks about those itself, see askTool), and what the mode says where agy does not run the mode itself (policy()):
  // Full Access says yes to every approval, Accept Edits to file changes, Plan no to them. Never a question or a form.
  autoAnswer(req) {
    if (req.method !== 'session/request_permission' || req.type !== 'tool') return null;
    if (req.base?.mcpServer === CANOPY_SERVER && this.ownTool(req.name)) return 'allow';
    const p = this.policy();
    if (p === 'bypassPermissions') return 'allow';
    if (p === 'acceptEdits' && EDIT_TOOLS.has(req.name)) return 'allow';
    if (p === 'plan' && EDIT_TOOLS.has(req.name)) return 'deny';
    return null;
  }

  // Is this row name one of Canopy's own tools in this chat? (agy can name a Chrome tool `mcp_canopy_chrome_…`, which
  // reads as the `canopy` server's: only the tools Canopy handed this chat count.)
  ownTool(name) {
    if (!this.ownTools || typeof name !== 'string') return false;
    return this.ownTools.names().some((n) => name === (shownName(CANOPY_SERVER, n) ?? `mcp__${CANOPY_SERVER}__${n}`) || name === `mcp__${CANOPY_SERVER}__${n}`);
  }

  resolvePending({ answer = false } = {}) {
    const open = [...this.pending.values()].filter((p) => !p.passive);
    if (!open.length) return;
    for (const p of open) {
      this.pending.delete(p.id);
      if (p.own) p.own('deny');
      else if (answer && p.proc?.alive) p.proc.respond(p.req.rpcId, p.req.fallback);
      this.event({ kind: 'permission-resolved', id: p.id });
    }
    this.afterPrompt();
  }

  // One of Canopy's tools needs the user's yes (see createAgyTools): put on the same card as a tool of agy's own,
  // answered the same way, and taken down with the turn. Resolves to 'allow', 'always' (for this chat) or 'deny'.
  askTool(tool, args, meta = {}) {
    return new Promise((resolve) => {
      const signal = meta.signal;
      if (this.closed || !this.q || signal?.aborted) return resolve('deny');
      let said = false;
      const done = (a) => { if (said) return; said = true; resolve(a); };
      const pid = ++requestSeq;
      const name = shownName(CANOPY_SERVER, tool.name) ?? `mcp__${CANOPY_SERVER}__${tool.name}`;
      const ev = {
        kind: 'permission', id: pid, type: 'tool', toolName: name, input: isPlain(args) ? args : {}, toolUseId: meta.callId ?? null, agentId: null,
        hasSuggestions: true, suggestions: [], reason: null, blockedPath: null, title: typeof tool.annotations?.title === 'string' ? tool.annotations.title : null,
        displayName: null, description: null, defaultToNo: false, requiresInteraction: false, mcpServer: CANOPY_SERVER, matchedAskRule: null,
        engine: ENGINE, sessionId: this.sessionId,
      };
      this.pending.set(pid, { id: pid, ev, own: done, req: null, proc: null });
      signal?.addEventListener('abort', () => this.guard(() => {
        if (this.pending.delete(pid)) { this.event({ kind: 'permission-resolved', id: pid }); this.afterPrompt(); }
        done('deny');
      }), { once: true });
      this.event(ev);
      if (this.busy) this.setBusy(true, 'requires_action');
    });
  }

  // ---- starting ----

  open() {
    if (this.closed) return Promise.reject(coded('aborted', 'This session was closed.'));
    if (this.proc && !this.proc.alive && !this.opening) this.onExit(this.proc);
    if (this.proc?.alive && this.loaded && !this.opening) return Promise.resolve(this.proc);
    if (!this.opening) {
      const p = this.doOpen().finally(() => { if (this.opening === p) this.opening = null; });
      p.catch(() => {});
      this.opening = p;
    }
    return this.opening;
  }

  async doOpen() {
    await Promise.allSettled([...this.reaps]);
    const startedAt = Date.now();
    let proc = null;
    this.setTimer('slow', this.t.slowStart, () => {
      if (!this.closed && this.lifecycle === 'starting') this.event({ kind: 'notice', level: 'warn', code: 'slow-start', text: SLOW_START, stderr: this.shownStderr(proc) });
    });
    try {
      const agyPath = this.resolve(this.agyPath);
      if (!isAbs(agyPath)) throw coded('not-installed', NOT_INSTALLED);
      if (!dirExists(this.cwd)) throw coded('cwd-missing', `This folder no longer exists${this.cwd ? `: ${this.cwd}` : '.'}`);
      const held = this.heldText();
      if (held) throw coded('held-elsewhere', held);
      const launch = this.launchOf(agyEnv(this.resolve(this.env)));
      this.launched = launch;
      this.lastEnv = launch.env; this.redactor = null;
      for (let attempt = 0; ; attempt++) {
        if (this.closed || this.hostStopped) throw coded('aborted', 'Antigravity was stopped.');
        this.lifecycle = 'starting';
        proc = this.spawnProc(agyPath, launch);
        try { await proc.ready; break; }
        catch (err) {
          if (err?.code !== 'timeout' || attempt > 0 || this.proc !== proc) throw err;
          this.log('warn', 'agy did not answer initialize; trying once more');
          this.detach();
          await this.reap(proc, 0);
        }
      }
      const live = () => { if (this.closed || this.proc !== proc) throw coded('aborted', 'Antigravity was stopped.'); };
      live();
      this.version = proc.version;
      if (launch.method) await this.signIn(proc, true);
      live();
      await this.openSession(proc);
      live();
      this.checkChoices();
      await this.syncSettings(proc);
      live();
      this.lifecycle = 'ready';
      this.startupMs = Date.now() - startedAt;
      this.publishMeta({
        engine: ENGINE, commands: this.lastMeta?.commands ?? [], mode: this.mode, sessionId: this.sessionId, model: this.model,
        effort: this.effortNow(), fastState: this.fastState(), fastReason: null,
        version: this.version, account: { type: launch.method === 'gemini-api-key' ? 'apiKey' : 'google' }, startupMs: this.startupMs, restricted: false, codeBlocked: null,
      });
      if (!apiKeyNoticeShown && launch.method === 'gemini-api-key') {
        apiKeyNoticeShown = true;
        this.noticed.add('api-key-billing');
        this.event({ kind: 'notice', code: 'api-key-billing', text: API_KEY_BILLING });
      }
      this.cap?.touch(this);
      if (!this.limitsAt) this.refreshLimits();
      return proc;
    } catch (err) {
      const aborted = this.closed || (proc !== null && this.proc !== proc);
      if (proc && this.proc === proc) { this.detach(); this.fire(this.reap(proc, 0)); }
      if (aborted || err?.canopy?.code === 'aborted') throw coded('aborted', 'Antigravity was stopped.');
      throw this.startError(err, proc);
    } finally {
      this.clearTimer('slow');
    }
  }

  // agy wants to be told which sign-in to use (agy-host.mjs useSignIn): at once for an account that names its method
  // (a key), else only when it refuses a call for want of one, and then only once `agy login --status` said agy is
  // signed in. Signed out, the chat says so and starts no sign-in.
  async signIn(proc, upfront = false) {
    if (proc.authedOnce) return;
    try {
      await useSignIn(proc, { method: this.launched?.method, signedIn: () => this.cliSignedIn(), timeoutMs: this.t.set * 4 });
      proc.authedOnce = true;
    } catch (err) {
      if (authRequired(err) || err?.code === 'timeout') throw coded('signed-out', SIGNED_OUT);
      if (upfront && err?.code === 'rpc') throw coded('signed-out', `${SIGNED_OUT} (${this.redact(errText(err))})`);
      throw err;
    }
  }

  async cliSignedIn() {
    if (this.launched?.geminiDir) return null; // agy's own commands cannot name that account's folder
    const r = await agyCli(this.resolve(this.agyPath), ['login', '--status'], { env: this.launched?.env, cwd: this.cwd, timeoutMs: this.t.cli, execFn: this.execFn });
    return r.ok && r.exit === 0 ? true : r.ok && r.exit === 1 ? false : null;
  }

  // One call that needs a session, signed in first if agy asks for that.
  async authed(proc, fn) {
    try { return await fn(); }
    catch (err) {
      if (!authRequired(err) || proc.authedOnce || this.proc !== proc) throw err;
      await this.signIn(proc);
      return fn();
    }
  }

  async mcpServers(proc) {
    const out = [];
    if (this.ownTools) {
      const link = await this.ownTools.link();
      if (link?.server) { out.push(link.server); proc.exited.then(() => { try { link.close?.(); } catch { /* gone already */ } }); }
    }
    const chrome = acpServer(CHROME_SERVER, this.resolve(this.chrome));
    if (chrome) out.push(chrome);
    return out;
  }

  sessionMeta(proc) {
    if (!proc.appendsSystemPrompt) return {};
    const text = this.instructions();
    return text ? { _meta: { antigravity: { systemPrompt: { append: text } } } } : {};
  }

  async newSession(proc) {
    const servers = await this.mcpServers(proc);
    const meta = this.sessionMeta(proc);
    const result = await this.authed(proc, () => proc.request('session/new', { cwd: this.cwd, mcpServers: servers, ...proc.dirsParam(this.dirs), ...meta }, { timeoutMs: this.t.session }));
    if (!str(result?.sessionId)) throw coded('launch-failed', 'Antigravity could not start: it did not open the conversation.');
    this.acpId = result.sessionId;
    this.instructed = !!meta._meta;
    return result;
  }

  // Open the session in this process: load a saved chat (agy replays it, which is what history() reads), start a new
  // one otherwise.
  async openSession(proc) {
    let result = null;
    let loaded = false;
    if (this.acpId && proc.canLoad) {
      const servers = await this.mcpServers(proc);
      const meta = this.sessionMeta(proc);
      const id = this.acpId;
      this.loadingId = id;
      this.replay = [];
      try {
        result = await this.authed(proc, () => { this.replay = []; return proc.request('session/load', { sessionId: id, cwd: this.cwd, mcpServers: servers, ...proc.dirsParam(this.dirs), ...meta }, { timeoutMs: this.t.load }); });
        loaded = true;
        this.instructed = true; // a saved chat had its note when it began
        // The process was started again on a chat it had open (a rest, a crash, a recycle): your messages keep the ids
        // they were shown by. Only when both logs hold the whole chat, so the places line up.
        const shown = this.updates.length && !this.updatesCut ? this.savedEvents().filter((e) => e?.kind === 'user-text').map((e) => e.uuid) : null;
        this.updates = this.replay.slice(-LOG_MAX);
        this.updatesCut = this.replay.length > LOG_MAX;
        this.uuidBase = id;
        this.shownIds = shown?.length && !this.updatesCut ? shown : null;
        this.strayCancelled = false;
        this.justLoaded = true;
      } catch (err) {
        if (!gone(err) || this.closed || this.proc !== proc) throw err;
        const previous = this.sessionId;
        this.lostSessionId = previous;
        this.sessionId = null;
        this.acpId = null;
        this.supersedes = null;
        if (this.lastMeta) this.lastMeta.sessionId = null;
        try { this.adapter.reset?.(); } catch { /* optional */ }
        this.notes.clear();
        this.updates = []; this.updatesCut = false;
        this.uuidBase = null; this.shownIds = null;
        this.event({ kind: 'notice', level: 'warn', code: 'resume-missing', text: CHAT_GONE });
        this.event({ kind: 'meta', sessionId: null, previousSessionId: previous });
      } finally {
        this.loadingId = null;
        this.replay = null;
      }
    } else if (this.acpId) {
      throw coded('unsupported', 'This version of Antigravity cannot open a saved chat. Update agy and try again.');
    }
    if (!result) result = await this.newSession(proc);
    if (this.closed || this.proc !== proc) return;
    this.loaded = true;
    this.readSession(result);
    if (loaded) { this.initPending = false; this.event(this.initOf()); }
    else this.initPending = true;
  }

  heldText(refused = false) {
    let said = null;
    try { said = this.sessionId && this.heldFn ? this.heldFn(this.sessionId, refused) : null; } catch { said = null; }
    return typeof said === 'string' && said ? said : refused ? OPEN_ELSEWHERE : null;
  }

  shownStderr(proc) { return this.redact(String(proc?.stderr ?? '').trim().slice(-1500)); }

  launchOf(base) {
    if (!this.launchFn) return { env: base, geminiDir: null, method: null };
    const l = this.launchFn(base, this.accountId);
    if (!isPlain(l) || !isPlain(l.env)) throw coded('launch-failed', 'Antigravity could not start: this chat’s account could not be set up.');
    return { env: l.env, geminiDir: isAbs(l.geminiDir) ? l.geminiDir : null, method: str(l.method) };
  }

  spawnProc(agyPath, launch) {
    const proc = new AgyProcess({
      agyPath, env: launch.env, cwd: this.cwd, geminiDir: launch.geminiDir, flags: this.flags, appVersion: this.appVersion,
      spawnFn: this.spawnFn, initTimeoutMs: this.t.init, requestTimeoutMs: this.t.set,
      roots: () => [this.cwd, ...this.dirs].filter(isAbs),
      onNotification: (method, params) => this.guard(() => this.onLine(proc, method, params)),
      onRequest: (id, method, params, msg) => this.guard(() => this.onRequest(proc, id, method, params, msg)),
      onText: () => { if (proc.signInAsked && !this.noticed.has('sign-in-asked')) { this.noticed.add('sign-in-asked'); this.log('warn', 'agy asked for a sign-in'); } },
      onGarbage: (text, why) => this.log('warn', 'agy wrote a line that is not a message', { why, length: text.length }),
    });
    this.proc = proc;
    this.loaded = false;
    if (this.spawned++ > 0) this.restarts += 1;
    proc.start();
    proc.exited.then(() => this.guard(() => this.onExit(proc)));
    return proc;
  }

  startError(err, proc) {
    if (err?.canopy) return err;
    const exit = proc?.exit ?? null;
    const cause = exit?.error ?? err?.cause ?? null;
    const detail = this.redact(errText(cause ?? err));
    const stderr = this.shownStderr(proc);
    if (authRequired(err)) return coded('signed-out', SIGNED_OUT);
    if (exit?.failed || err?.code === 'spawn') {
      if (cause?.code === 'ENOENT') return coded('not-installed', NOT_INSTALLED);
      return coded('launch-failed', `Antigravity could not start: ${detail}`);
    }
    if (err?.code === 'timeout') return coded('timeout', 'Antigravity could not start: it did not answer in time.', { stderr });
    if (err?.code === 'closed') {
      const how = exit?.signal ? `signal ${exit.signal}` : exit?.code != null ? `exit code ${exit.code}` : null;
      return coded('crashed', `Antigravity could not start: it stopped while starting${how ? ` (${how})` : ''}.`, { retry: true, stderr });
    }
    return coded('launch-failed', `Antigravity could not start: ${detail}`, { stderr });
  }

  openFailed(err, { warm = false } = {}) {
    const c = err?.canopy ?? { code: 'launch-failed', message: `Antigravity could not start: ${this.redact(errText(err))}` };
    if (c.code === 'aborted' || this.closed) return { ok: false, code: this.closed ? 'closed' : 'stopped', message: this.closed ? 'This session was closed.' : 'Antigravity was stopped.' };
    const result = { ok: false, code: c.code, message: c.message };
    if (c.reported) return result;
    c.reported = true;
    this.log('warn', 'agy could not start', { code: c.code, stderr: c.stderr ?? null });
    const waiting = this.outbox.pending().length > 0;
    if (c.retry && waiting && !this.hostStopped) {
      if (!this.budget.allow()) { this.crashLoop(c.stderr ?? ''); return result; }
      this.lifecycle = 'stopped';
      this.event({ kind: 'stopped', sessionId: this.sessionId, reason: 'exit', willRestart: true });
      this.restartSoon();
      return result;
    }
    this.lifecycle = 'failed';
    const prompts = briefly(this.outbox.closeAll('failed'));
    this.deferred.clear();
    const changed = this.dropBusy();
    if (warm && !prompts.length) { if (c.code !== 'held-elsewhere') this.event({ kind: 'notice', level: 'warn', code: c.code, text: c.message }); }
    else this.event({ kind: 'error', code: c.code, message: c.message, recoverable: c.code === 'signed-out', prompts, ...(c.stderr && { stderr: c.stderr }) });
    this.announceIdle(changed);
    return result;
  }

  restartSoon() {
    const delayMs = Number.isFinite(this.t.restart) ? this.t.restart : backoffMs(this.budget.attempt);
    this.setTimer('restart', delayMs, () => this.fire(this.deliver()));
    return delayMs;
  }

  initOf() {
    let ev = null;
    try {
      const now = { permissionMode: this.mode };
      if (this.model) now.model = this.model;
      const effort = this.effortNow();
      if (effort) now.effort = effort;
      now.fastState = this.fastState();
      ev = this.A.initEvent({ init: this.proc?.info ?? {}, session: this.startResult ?? {}, sessionId: this.sessionId, cwd: this.cwd }, now);
    } catch { ev = null; }
    if (!isPlain(ev)) return { kind: 'init', sessionId: this.sessionId, engine: ENGINE, permissionMode: this.mode };
    ev.sessionId = this.sessionId;
    return ev;
  }

  publishMeta(patch) {
    this.lastMeta = { ...(this.lastMeta ?? {}), ...patch, kind: 'meta' };
    this.event({ kind: 'meta', ...patch });
  }

  // The chat's first prompt is written: agy keeps it from here on, so it gets the id the host may keep, and says `init`.
  adoptSession() {
    if (!this.sessionId && this.acpId) {
      const previous = this.lostSessionId;
      const supersedes = this.supersedes;
      this.sessionId = this.acpId;
      this.lostSessionId = null;
      this.supersedes = null;
      if (this.lastMeta) this.lastMeta.sessionId = this.sessionId;
      const forked = this.forked === true;
      this.forked = false;
      if (previous) this.event({ kind: 'meta', sessionId: this.sessionId, previousSessionId: previous, ...(supersedes && { supersedes }), ...(forked && { forked: true }) });
      this.keepMemo();
    }
    if (this.initPending && this.sessionId) {
      this.initPending = false;
      this.event(this.initOf());
    }
  }

  sayAccount() {
    if (!this.accountNotice || this.noticed.has('account')) return;
    this.noticed.add('account');
    let text = null;
    try { text = this.accountNotice({ method: this.launched?.method ?? null, geminiDir: this.launched?.geminiDir ?? null }, this.accountId); }
    catch (err) { this.log('warn', 'observer failed', { error: errText(err) }); }
    if (typeof text === 'string' && text && !this.noticed.has('api-key-billing')) this.event({ kind: 'notice', code: 'account', text });
  }

  // ---- lines from agy ----

  onLine(proc, method, params) {
    if (this.proc !== proc || this.closed || method !== 'session/update' || !isPlain(params)) return;
    if (this.loadingId && params.sessionId === this.loadingId) { this.replay?.push(params); return; }
    if (!this.acpId || params.sessionId !== this.acpId) return;
    const u = isPlain(params.update) ? params.update : {};
    const kind = typeof u.sessionUpdate === 'string' ? u.sessionUpdate : '';
    if (kind === 'current_mode_update' || kind === 'config_option_update') return this.onSetting(u);
    const active = this.active;
    if (!OUTSIDE.has(kind) && !(active?.written)) {
      // agy speaking with no prompt of Canopy's open: a turn it carried on by itself after the chat was opened (it is
      // stopped, once), or a command that outlived its turn. Neither is drawn.
      if (this.justLoaded && !this.strayCancelled && kind !== 'tool_call_update') {
        this.strayCancelled = true;
        proc.notify('session/cancel', { sessionId: this.acpId });
        this.log('info', 'agy carried on a turn by itself after the chat was opened; it was stopped');
      }
      return;
    }
    if (active && !OUTSIDE.has(kind)) this.markStarted(active);
    if (kind !== 'usage_update' && kind !== 'available_commands_update') this.keepUpdate(params);
    this.feed(params, active);
    if (kind === 'usage_update') this.sayContext();
  }

  // agy says it runs with another mode, model or thinking level (a setting of ours taking hold, or its own change).
  onSetting(u) {
    if (u.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions)) this.readConfig(u.configOptions);
    if (u.sessionUpdate === 'current_mode_update' && typeof u.currentModeId === 'string') this.agy.mode = u.currentModeId;
    // Canopy's mode stays the user's choice: a mode agy moved to by itself is set back before the next prompt.
    const before = JSON.stringify([this.lastMeta?.model ?? null, this.lastMeta?.effort ?? null, this.lastMeta?.fastState ?? null]);
    this.syncModel();
    if (this.lastMeta && before !== JSON.stringify([this.lastMeta.model ?? null, this.lastMeta.effort ?? null, this.lastMeta.fastState ?? null])) {
      this.event({ kind: 'meta', engine: ENGINE, model: this.model, effort: this.effortNow(), fastState: this.fastState() });
    }
  }

  sayContext() {
    const active = this.active;
    if (!active?.written) return;
    const now = Date.now();
    if (now - Math.max(this.ctxSaidAt, active.at) < this.t.contextEvery) return;
    const u = this.contextNow();
    if (!u) return;
    this.ctxSaidAt = now;
    this.event({ kind: 'context', totalTokens: u.totalTokens, maxTokens: u.maxTokens, percentage: u.percentage, limits: u.limits });
  }

  // One update through the adapter, and what it says out as events. The adapter's `setting` events are agy's own
  // words for its settings (its mode ids); the chat says its settings itself, so they are not passed on.
  feed(params, active, each) {
    let events;
    try { events = this.adapter.adapt(params, { sessionId: this.acpId ?? undefined, ...(active && { turnId: active.id }) }); }
    catch (err) { this.log('error', 'the agy adapter threw', { error: errText(err) }); events = []; }
    this.emitAll(events, each);
  }

  emitAll(events, each) {
    for (const ev of Array.isArray(events) ? events : []) {
      if (!isPlain(ev) || ev.kind === 'setting') continue;
      if (each && each(ev) === false) continue;
      if (ev.kind === 'meta' && typeof ev.title === 'string' && this.lastMeta) this.lastMeta.title = ev.title;
      if (ev.kind === 'meta' && Array.isArray(ev.commands) && this.lastMeta) this.lastMeta.commands = ev.commands;
      if (ev.kind === 'assistant-text' && ev.questions && this.askInPassing(ev)) continue;
      this.event(ev);
    }
  }

  // The turn is over, by agy's answer to its prompt or by one made up here (crash, forced stop): its rows are closed
  // through the adapter, its sends leave the outbox and no card is left waiting.
  closeTurn(end, { synthetic = false, mark = 'completed' } = {}) {
    const active = this.active;
    const ids = active ? active.ids.slice() : [];
    const stopped = !!active?.userStopped;
    let events;
    try { events = this.adapter.endTurn(end, { sessionId: this.acpId ?? undefined, ...(active && { turnId: active.id }) }); }
    catch (err) { this.log('error', 'the agy adapter threw', { error: errText(err) }); events = []; }
    if (!Array.isArray(events)) events = [];
    if (!events.some((ev) => ev?.kind === 'turn-end')) {
      const interrupted = stopped || end?.stopReason === 'cancelled';
      const failed = !interrupted && (!!end?.error || end?.stopReason === 'refusal');
      events.push({ kind: 'turn-end', subtype: interrupted ? 'interrupted' : failed ? 'error' : 'success', isError: failed, interrupted, errors: failed ? [String(end?.error?.message ?? 'Antigravity reported an error.')] : [], text: '', stopReason: end?.stopReason ?? null, turnId: active?.id ?? null, at: Date.now() });
    }
    this.emitAll(events, (ev) => {
      if (ev.kind === 'turn-end') {
        ev.sessionId = this.sessionId;
        ev.userUuids = ids;
        ev.userUuid = ids[0] ?? null;
        if (synthetic) ev.synthetic = true;
        if (ev.durationMs == null && active) ev.durationMs = Date.now() - active.at;
        if (stopped && ev.isError) Object.assign(ev, { subtype: 'interrupted', interrupted: true, isError: false, errors: [], errorCode: null });
        if (this.planWaits(ev)) ev.plan = true;
      } else if (stopped && ev.kind === 'notice' && ev.code === 'api-error') return false;
      return true;
    });
    this.clearTimer('stop');
    this.active = null;
    this.deferred.clear();
    for (const id of ids) {
      const e = this.outbox.get(id);
      if (!e) continue;
      // A crash: a prompt agy had is lost, never run again; one it never had goes back in line (see onExit).
      if (mark === 'lost' && e.state !== 'started' && e.state !== 'written') continue;
      this.outbox.mark(id, mark);
    }
    this.resolvePending({ answer: !synthetic });
    this.offerPlan(active?.id ?? null);
  }

  // ---- stopping ----

  sendCancel(proc, active) {
    if (!proc?.alive || active.cancelSent) return;
    active.cancelSent = true;
    proc.notify('session/cancel', { sessionId: this.acpId });
  }

  async forceStop(text) {
    const active = this.active;
    const proc = this.detach();
    this.clearTimer('stop');
    try {
      this.resolvePending({ answer: false });
      if (active) this.closeTurn({ stopReason: 'cancelled' }, { synthetic: true });
      this.failUnanswered();
      if (!active?.stopAsked) this.cancelUnstarted();
      const cancelled = this.announceCancelled();
      this.event({ kind: 'notice', code: 'force-stop', text });
      this.lifecycle = 'stopped';
      const waiting = !this.closed && !this.hostStopped && this.outbox.pending().length > 0;
      if (waiting) this.setBusy(true, 'starting'); else this.setBusy(false);
      this.event({ kind: 'stopped', sessionId: this.sessionId, reason: 'force-stop', willRestart: !this.closed && !this.hostStopped });
      const reaped = proc ? this.reap(proc, 0) : null;
      if (waiting) this.fire(this.deliver());
      await reaped;
      return { ok: true, forced: true, cancelled, stillQueued: [] };
    } catch (err) {
      this.log('error', 'force stop failed', { error: errText(err) });
      proc?.kill('SIGKILL');
      return { ok: true, forced: true, cancelled: [], stillQueued: [] };
    }
  }

  async doStop(graceMs) {
    const proc = this.proc;
    if (!proc) {
      this.lifecycle = this.lifecycle === 'new' ? 'new' : 'stopped';
      this.cancelUnstarted(); this.announceCancelled();
      if (this.busy) this.setBusy(false);
      return { ok: true, exited: true };
    }
    const active = this.active;
    if (active?.written && proc.alive && this.loaded) {
      active.userStopped = true;
      this.resolvePending({ answer: true });
      this.sendCancel(proc, active);
      for (let waited = 0; this.active === active && waited < 1500; waited += 20) await sleep(20);
    }
    if (this.proc === proc) this.detach();
    this.resolvePending({ answer: false });
    if (this.active) this.closeTurn({ stopReason: 'cancelled' }, { synthetic: true });
    this.failUnanswered();
    this.cancelUnstarted(); this.announceCancelled();
    this.lifecycle = 'stopped';
    this.setBusy(false);
    this.event({ kind: 'stopped', sessionId: this.sessionId, reason: 'stop', willRestart: false });
    const exited = await this.reap(proc, graceMs);
    return { ok: true, exited };
  }

  shut() {
    this.flushDelta();
    this.closed = true;
    this.lifecycle = 'closed';
    this.clearAllTimers();
    this.removeAllListeners();
    for (const p of this.pending.values()) {
      if (p.own) p.own('deny');
      else if (p.proc?.alive) p.proc.respond(p.req.rpcId, p.req.fallback);
    }
    this.pending.clear();
    this.outbox.closeAll('cancelled');
    this.notes.clear();
    this.deferred.clear();
    const turn = this.active?.written ? { sessionId: this.acpId } : null;
    this.active = null;
    this.busy = false; this.state = 'idle';
    return { proc: this.detach(), turn };
  }

  // A closing chat's running turn is cancelled first, so agy keeps it as stopped rather than cut off.
  async sayStop(proc, turn) {
    if (!turn || !proc?.alive) return;
    proc.notify('session/cancel', turn);
    await sleep(50);
  }

  detach() {
    const proc = this.proc;
    this.proc = null;
    this.loaded = false;
    this.restartWhenIdle = null;
    this.justLoaded = false;
    this.cap?.leave(this);
    // A chat that never had a prompt is not saved in agy: its session dies with the process.
    if (!this.sessionId) {
      this.acpId = null; this.startResult = null; this.initPending = false; this.instructed = false;
      // agy's copy for an edit that never got its prompt: the next session starts from the digest instead.
      if (this.forked) { this.forked = false; this.updates = []; this.updatesCut = false; this.uuidBase = null; this.shownIds = null; }
    }
    return proc;
  }

  reap(proc, graceMs = 3000, before) {
    if (!proc) return Promise.resolve(true);
    const grace = Number.isFinite(graceMs) && graceMs >= 0 ? graceMs : 3000;
    const p = Promise.resolve().then(() => before?.()).then(() => proc.shutdown(grace))
      .catch(() => { proc.kill('SIGKILL'); return proc.exited.then(() => true); })
      .finally(() => this.reaps.delete(p));
    this.reaps.add(p);
    return p;
  }

  // ---- the process ended on its own ----

  onExit(proc) {
    if (this.proc !== proc || this.opening) return;
    const exit = proc.exit ?? {};
    const active = this.active;
    this.detach();
    if (this.closed) return;
    this.clearTimer('stop');
    const how = exit.signal ? `signal ${exit.signal}` : exit.code != null ? `exit code ${exit.code}` : null;
    const message = `Antigravity stopped unexpectedly${how ? ` (${how})` : ''}.`;
    const stderr = this.shownStderr(proc);
    // agy had the prompt: the turn is lost, never run again.
    const turnLost = !!active && (active.written || active.ids.some((id) => ['started', 'written'].includes(this.outbox.get(id)?.state)));
    this.log(active || this.outbox.size ? 'warn' : 'info', 'agy process ended', { exitCode: exit.code ?? null, signal: exit.signal ?? null, turnLost, stderr: stderr.slice(-400) });
    if (Date.now() - proc.startedAt > 60000) this.budget.reset();
    this.resolvePending({ answer: false });
    if (turnLost) this.closeTurn({ error: { message } }, { synthetic: true, mark: 'lost' });
    else { this.active = null; this.deferred.clear(); }
    const exhausted = this.outbox.requeue(MAX_SEND_ATTEMPTS);
    const deliverable = this.outbox.pending().filter((e) => !exhausted.includes(e));
    const wanted = !this.hostStopped && this.autoRestart && deliverable.length > 0;
    const allowed = wanted && this.budget.allow();
    if (wanted && !allowed) { this.failSends(exhausted); this.crashLoop(stderr); return; }
    if (allowed && !turnLost) this.event({ kind: 'notice', code: 'restarting', text: 'Antigravity stopped unexpectedly and was restarted.' });
    this.failSends(exhausted);
    this.lifecycle = 'stopped';
    this.event({ kind: 'stopped', sessionId: this.sessionId, reason: turnLost ? 'crash' : 'exit', willRestart: !!allowed, exitCode: exit.code ?? null, signal: exit.signal ?? null });
    if (allowed) { this.setBusy(true, 'starting'); this.restartSoon(); }
    else this.setBusy(false);
  }

  crashLoop(stderr) {
    const prompts = briefly(this.outbox.closeAll('failed'));
    this.deferred.clear();
    this.lifecycle = 'failed';
    const changed = this.dropBusy();
    this.event({ kind: 'error', code: 'crashed', recoverable: true, message: 'Antigravity keeps stopping. Send a message to try again.', stderr, prompts });
    this.event({ kind: 'stopped', sessionId: this.sessionId, reason: 'failed', willRestart: false });
    this.announceIdle(changed);
  }

  // ---- timers ----

  setTimer(name, ms, fn) {
    this.clearTimer(name);
    const t = setTimeout(() => {
      if (this.timers[name] === t) this.timers[name] = null;
      try { fn(); } catch (err) { this.log('error', `timer ${name} failed`, { error: errText(err) }); }
    }, ms);
    t.unref?.();
    this.timers[name] = t;
  }

  clearTimer(name) {
    const t = this.timers[name];
    if (!t) return;
    if (name === 'delta') clearImmediate(t); else clearTimeout(t);
    this.timers[name] = null;
  }

  clearAllTimers() { for (const name of Object.keys(this.timers)) this.clearTimer(name); }
}
