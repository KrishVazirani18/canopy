# Antigravity fixtures

Real `agy acp` traffic (the Agent Client Protocol, JSON-RPC 2.0 over stdio), recorded by
`src/core/test/agy-record.mjs` with **agy 1.5.29**, signed in (Google account, individual tier). Where these recordings
and the design notes disagree, the recordings win.

**State: complete.** 27 recordings plus one extra CLI recording (`agy-cli-signed-out.jsonl`, below), 20 live turns, one
model (`gemini-4-hydrogen`). Canopy is tested against them in `src/core/test/unit/agy-real.test.mjs`
(`src/core/test/agy-replay.mjs` plays a recording's lines back through the session) and the scripted stand-in
`src/core/test/fake-agy.mjs` has a `real: true` mode that answers the way these recordings do.

## File format

One JSON object per line, in the order the lines crossed the pipe.

- Line 1 is a note: `{"dir":"note","scenario","about","agy","signedIn","recorded","flags","client","answers","model",
  "effort","memory":[{label, mb, processes, t}],"exited","stderrTail"}`. `memory` is the resident memory of the `agy acp`
  process and everything under it, read with `ps` at the points named.
- `{"t":40,"dir":"out","msg":{…}}` is a line the client wrote; `{"t":41,"dir":"in","msg":{…}}` a line agy wrote;
  `{"t":41,"dir":"in-text","text":"…"}` a stdout line that was not JSON. `t` is milliseconds since agy was spawned.
- `agy-cli.jsonl` is different: one `{"dir":"cli","args","exit","signal","ms","stdout","stderr"}` line per command.

Scrubbed: the home folder is `/Users/test`, the user name `test`; emails, account and project ids, and anything shaped
like a Google or other token are replaced; `thoughtSignature`-style opaque values are cut to 16 characters. The recorder
refuses to write a file that still holds the home folder, an email or a token-shaped string. It never reads agy's
sign-in or its files under `~/.gemini`, takes `GEMINI_API_KEY` / `GOOGLE_API_KEY` out of agy's environment, and never
calls ACP's `authenticate` while signed out.

## Re-recording

```
node src/core/test/agy-record.mjs --list            # the scenarios, which need sign-in, and their turns
node src/core/test/agy-record.mjs                   # everything that can run now (signed-in ones skipped when signed out)
node src/core/test/agy-record.mjs text load         # only these
node src/core/test/agy-record.mjs --print edit      # show the traffic, write nothing
node src/core/test/agy-record.mjs tidy              # delete the test conversations (agy conversations clean <id>, one id at a time)
```

Options: `--model <id>` (default: the cheapest model agy lists, a Flash Lite or Flash), `--effort <level>` (default: the
lowest thinking level), `--max-turns <n>` (default 25; a full run needs 21). Each scenario runs in
`/tmp/agy-rec-<scenario>` (a fresh git folder with `notes.txt` = `hello` and `todo.md`) in its own `agy acp`, whose
whole process group is killed at the end. `/tmp/agy-rec-state.json` remembers which session each scenario made, for
`list`, `resume`, `fork` and `load`, so record those after the live ones (the default order does).

Permission requests are answered by each scenario's policy (`allow`, `deny`): the first `allow_once` (or `reject_once`)
option. A question (a permission request whose tool call id starts `interaction_`, or an `elicitation/create` form)
always gets its first choice. `fs/read_text_file` is answered inside the scenario's folder only.

## The fixtures

| File | Turns | What it shows |
|---|---|---|
| `agy-cli.jsonl` | 0 | Signed in: `--version`, `--help`, `acp --help`, `login --status` (exit 0, `Signed in as <email> (Google OAuth).`), `models` (TSV, four ids with the level in each), `usage --json` (one group, `Gemini Models`, one bucket `gemini-weekly`, window `weekly`, `remaining_fraction`, `reset_time`), `usage`. The recorder overwrites this file. |
| `agy-cli-signed-out.jsonl` | 0 | The same commands signed out (kept from the first recording; the recorder does not touch it): exit 1, error text on stderr, no JSON. |
| `agy-signed-out.jsonl` | 0 | Signed out: `initialize`, then `session/new`, `session/list`, `session/load` each refused with `-32000 "Authentication required"`. |
| `agy-init.jsonl` | 0 | `initialize`, `session/new` (the `model` option with one value, `thought_level` low/medium/high/xhigh default **high**, `mode`; the older `models` list with the level in every id), `session/list`. |
| `agy-text.jsonl` | 1 | "Reply with exactly: OK": chunks with `messageId` `step-N`, `usage_update` (`used` 10808, `size` 1048576), `session_info_update` title ~1 s into the turn, the answer's `usage`. |
| `agy-title.jsonl` | 1 | The same with a clearer subject: the title arrives before the first chunk. |
| `agy-thinking.jsonl` | 1 | A puzzle at the lowest level: `thoughtTokens` 228 in `usage`, **no** `agent_thought_chunk`. |
| `agy-read.jsonl` | 1 | `read_file {Path}`: `tool_call` in_progress, `tool_call_update` pending, in_progress, completed; no permission, no `fs/read_text_file`. |
| `agy-search.jsonl` | 1 | This account has no grep/find tools: agy says so in words. No tool call. |
| `agy-command-allow.jsonl` | 1 | `run_command`: a permission request whose title is the command, options `allow` / `deny`; result text `Command exited with code 0.\n\nCommand output:\n...`, `rawOutput {output, exit_code}`. |
| `agy-command-deny.jsonl` | 1 | Denied: the call ends `failed` with a string `rawOutput`, and agy then says nothing (empty turn text). |
| `agy-edit.jsonl` | 1 | `edit_file {Path, Target, Replacement}`; the diff (`content:[{type:'diff', path, oldText, newText}]`) is only in the permission request and the completed update. |
| `agy-write.jsonl` | 1 | `write_file {Path, Content}`, asked about. |
| `agy-interrupt.jsonl` | 1 | `session/cancel` mid-count: one `usage_update`, then `{stopReason:'cancelled', usage}`. |
| `agy-steer.jsonl` | 2 | A second `session/prompt` mid-turn: the first is answered `end_turn` at once (no usage), agy **finishes** the first reply (to 400), then answers the second; only the second answer has usage, cumulative. |
| `agy-question.jsonl` | 1 | `ask_question`: the call stays `pending`, the question is plain `agent_message_chunk` text (`- [1] world`), the turn ends. No request, no elicitation. A load replays the call as `failed`. |
| `agy-plan.jsonl` | 1 | `set_config_option mode plan`: no `plan` update; agy writes `.../brain/<session>/implementation_plan.md` with `write_file` (no permission) and says it did and to reply to approve. Thoughts are sent here. |
| `agy-mcp.jsonl` | 1 | An stdio MCP server with `env: []`: agy first reads the tool's descriptor file, then `call_mcp_tool {ServerName, ToolName, Arguments}` titled `MCP Tool echo`, asked about. |
| `agy-image.jsonl` | 1 | A 4x4 red PNG as an ACP `image` block: answered "Red". |
| `agy-commands.jsonl` | 2 | `available_commands_update` (`goal`, `compact`, `plan`, ...); `/compact` as plain prompt text ends with no words; a title can arrive after the turn. |
| `agy-subagent.jsonl` | 1 | `invoke_subagent {Prompt, Role, TypeName}` completes at once; agy's reply comes later in the same turn. |
| `agy-system-prompt.jsonl` | 1 | `_meta.antigravity.systemPrompt.append` is honoured (the model answered the code word). |
| `agy-bad-model.jsonl` | 0 | `no-such-model` through `set_config_option` and `set_model`: both `-32602 "Unknown model ID: no-such-model"`. |
| `agy-config.jsonl` | 0 | Every level and mode set (both ways), and what agy refuses (see below). |
| `agy-per-session.jsonl` | 0 | `--process-per-session`, two sessions: 3 processes, 374 MB. |
| `agy-list.jsonl` | 0 | `session/list`: 18 sessions whatever `cwd` is asked (agy ignores it); fields `sessionId`, `cwd`, `title`, `updatedAt`; no `nextCursor`. |
| `agy-resume.jsonl` | 0 | `session/resume` answers like `session/new` plus a title, no replay; a missing id is `-32603 "Failed to read session <id>; retry, or load it with session/load"`. |
| `agy-fork.jsonl` | 0 | `session/fork` of the steer chat with no fork point: **the whole history is kept** (the load of the fork replays both messages). Missing id: `-32002 "Session not found"`. |
| `agy-load.jsonl` | 0 | `session/load` of every live chat: user chunks (no ids), then agent chunks (`step-N`) and tool calls in their final status, thoughts included; the answer comes after the replay; commands, usage and title follow ~6 ms later as separate writes. A missing id: `-32002 "Session not found: <id>"`. |

## Answers to the open questions

**Memory per process.** One `agy acp`: **~133 MB** after `initialize`, **~160-185 MB** after `session/new`, **~180-210 MB**
after a turn. An MCP server adds a child process (about +45 MB). `--process-per-session` with two sessions: **374 MB,
3 processes**. `initialize` answers in about 70-90 ms.

**Is a `session/load` replay complete enough to show a saved chat?** Yes. Every live scenario's chat replays with the
user's words (no ids, so Canopy numbers them `<session>#n`), agent text with `step-N` ids, thinking, and each tool call
with its result. A message can arrive as several user chunks (`/plan`, then ` I want...`): one message.

**How errors show over ACP.** Bad arguments are JSON-RPC `-32602` with the reason in `message`
(`Unknown model ID: x`, `Unknown mode: x`, `Unknown config option: x`,
`Thinking level "x" is not offered for model "Gemini 4 Hydrogen"`). A missing session is `-32002 "Session not found"`
for load and fork, but `-32603 "Failed to read session...; retry, or load it with session/load"` for resume. Signed out
is `-32000 "Authentication required"`. A real 429 or 5xx was not provoked.

**Is the system-prompt append advertised and honoured?** Both. `initialize` says `systemPrompt.append: true`; the
model answered the code word given in the append.

**Mode ids.** `default`, `accept-edits`, `auto`, `plan`. Set with `set_config_option mode <id>` or `set_mode`; both
work. `auto_edit` and `yolo` are refused (`Unknown mode`). **There is no bypass mode**, so Canopy's Full Access sends no
mode and answers every request itself.

**Which models ACP lists.** One: `gemini-4-hydrogen` "Gemini 4 Hydrogen" (no Claude or GPT model on this account). As a
config option its value is the base id and the thinking level is the separate `thought_level` option (`low`, `medium`,
`high`, `xhigh` named "Extra"; default `high`; `session/load` resets it to `high`). The older `models.availableModels`
list and `agy models` use ids with the level in them: `gemini-4-hydrogen-high|-xhigh|-medium|-low`.

**Titles.** `session_info_update {title}` once, 0.6-1.5 s into the first turn (before the first chunk), sometimes only
after the turn ends; again after a load or resume. Not sent by `session/new`.

**How edits, commands, MCP tools, questions and sub-agents look.** See the table above. Every `tool_call` carries
`name`, `args`, `kind` and `title`; the title is not a question. Names: `read_file`, `run_command`, `edit_file`,
`write_file`, `call_mcp_tool`, `invoke_subagent`, `ask_question`.

**Permissions.** Options are only `allow` (`allow_once`) and `deny` (`reject_once`); the request `id` is a string. No
`allow_always`, no `_meta["agy.security.warning"]`. Reads and plan files ask nothing. `fs/read_text_file` and
`elicitation/create` were never called.

**Usage.** `inputTokens` excludes `cachedReadTokens`; `outputTokens` includes `thoughtTokens`;
`totalTokens = input + output + cachedRead`. `usage_update.used` is the context size (window 1048576); the first one,
right after `session/new`, has `used: 0`.

## What the recordings did not answer

Whether `session/fork` honours `_meta.jetbrains.air.fork.messageId` (`step-N`); whether `set_model` or the model option
takes the level-suffixed ids; any way to answer `ask_question` other than the next prompt; the shape of a non-zero
`run_command` exit; `allow_always`; a real 429 or 5xx; `update_steps` or `plan` updates; sign-in lines on stdout;
whether agy carries on an interrupted turn after a load; why thoughts show in only some turns (none at low and medium,
though `thoughtTokens` is above 0); the `/goal` and `/plan` commands; how a plan is approved (in words).

## What `initialize` says (agy 1.5.29)

```json
{"protocolVersion":1,
 "agentCapabilities":{"loadSession":true,"load_session":true,
   "promptCapabilities":{"image":true,"audio":true,"embeddedContext":true},
   "sessionCapabilities":{"resume":{},"close":{},"load":{},"list":{},"additionalDirectories":{},"fork":{}},
   "mcpCapabilities":{"http":true},"auth":{"logout":{}},
   "_meta":{"antigravity":{"tier":true,"systemPrompt":{"append":true},"autoReview":true}}},
 "agentInfo":{"name":"Antigravity ACP Server","version":"1.5.29"},
 "authMethods":[{"id":"oauth-personal","name":"Continue with Google"},{"id":"gemini-api-key","name":"Gemini API key"},
   {"id":"agent-platform","name":"Gemini Enterprise Agent Platform"}]}
```

(Every capability object is also sent a second time in snake_case: `load_session`, `session_capabilities`,
`mcp_capabilities`. Read the camelCase ones.)

## agy's own commands (signed out; see `agy-cli-signed-out.jsonl`)

| Command | Exit | Output |
|---|---|---|
| `agy --version` | 0 | `1.5.29` on stdout |
| `agy --help`, `agy acp --help` | 0 | the usage, on **stderr** |
| `agy login --status` | **1** | stderr `Error: not signed in; run 'agy login' to sign in` |
| `agy models` | **1** | stderr `Fetching available models...` then `Error: Please sign in to view available models. Launch the CLI without arguments to sign in.` |
| `agy usage --json`, `agy usage` | **1** | stderr `Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.` (no JSON) |

`agy acp --help` lists, beyond the research doc: `--cli_dir_name`, `--cli_log_file`, `--cloud_code_endpoint` (default
`https://daily-cloudcode-pa.googleapis.com`), `--ide-mcp-port`, `--include-default-customizations` (default true),
`--is_google3_workspace`, `--override_user_agent_name`, `--use_stubby_auth`, `--stdio`, `--worker` (internal), and
underscore spellings of several flags. `agy conversations clean [--dry-run] [--yes] [id...]` deletes saved
conversations; with no id and no filter it would match all of them.

## What contradicts the research doc

- `agy usage --json` signed out exits **1**, not 0, and prints nothing on stdout (the error is on stderr). `agy models`
  is the same. A reader must look at the exit code and stderr, not parse stdout.
- `authMethods` has three ids, not four: there is no `oauth-business` in 1.5.29.
- `sessionCapabilities` lists **`fork`**, `close` and `additionalDirectories` besides `list` and `resume`, and the
  binary has the error "fork point message %q is not a message of this agent". The plan's "ACP has no fork or
  rollback" (section 1, Forks) may be wrong for agy: `agy-fork.jsonl` will say what `session/fork` keeps. If it can fork
  at a message, forks and edit-and-resend need no digest.
- `mcpCapabilities` is `{http: true}`: HTTP MCP servers are accepted, SSE is not advertised.
- `_meta.antigravity` also carries `tier: true` and `autoReview: true`, which the research doc does not mention.
- `agy --help` goes to stderr, so a version or help probe must read both streams.
- (Signed in) `agy usage --json` has one group, `Gemini Models`; there is no `Claude and GPT models` group, no `gemini-5h`
  bucket, and `gemini-weekly` is the only bucket seen.
- The modes are `default`, `accept-edits`, `auto`, `plan`, not `auto_edit`/`yolo`; the permission options are `allow` and
  `deny` only; there is no `interaction_` question request: see the answers above.
- The steer is a queue: agy finishes the running reply, it does not cut it.
