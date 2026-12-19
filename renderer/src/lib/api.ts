// Typed access to the bridge exposed by src/preload.cjs. The UI talks to
// nothing else.
import type { Engine, Maker } from './engine-registry';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StorageProblem = { kind: 'unreadable' | 'damaged' | 'unsaved'; message: string; canStartFresh?: boolean };
export type CanopyEvent = { kind: string; [key: string]: any };

export type AgentStep = { id: string; text: string; at: number | null };
export type AgentStepDetail = { id: string; tool: string; input?: Record<string, unknown>; inputPreview?: string; result?: string; failed?: boolean };
export type AgentActivity = { steps: AgentStep[]; total: number; startedAt: number | null; lastAt: number | null; result: string | null; detail?: AgentStepDetail | null };

/** Which engine runs a chat: Claude Code, Codex for OpenAI's models, Antigravity for Google's (lib/engine-registry.ts).
 *  Fixed for the chat's life, never named in the UI. */
export type { Engine, Maker } from './engine-registry';
/** Per engine, as main sends it: only the engines main knows about have a key (no main sends Antigravity's yet). */
export type ByEngine<T> = Partial<Record<Engine, T>>;
/** `named` false: `title` is still the first message, not a name yet (missing from an older main, and on Codex rows: treat as named).
 *  `engine` is only on chats that run on an engine other than Claude Code; Claude's rows have none. */
export type SessionSummary = { id: string; title: string; updated: number; branch: string | null; cwd: string | null; preview?: string | null; named?: boolean; engine?: Exclude<Engine, 'claude'>;
  /** A chat from the Codex app that belongs to no project. It is listed under Chats (`cwd` is Canopy's own no-project folder); main runs it in its own folder. */
  loose?: boolean; imported?: boolean;
  /** Older provider sessions that belong to this row after a model switch. */
  previousIds?: string[] };
/** What an open can ask for. `engine` only counts for a new chat (a saved one keeps the engine it started on).
 *  `replaceEmpty` (the main screen) and `replace` (a pane: the sid it held) let go of that chat if it was never used.
 *  `move` (a new chat only): the chat carries on from the chat `from`, which ran on the other maker. The two model
 *  names are the ones on screen at that moment; they are kept for the "Canopy switched from … → …" line.
 *  `back` (a saved chat only): the chat being opened is gone back to from `from`, in the same thread, and is told
 *  what happened while it was away. */
export type OpenOpts = {
  engine?: Engine; replaceEmpty?: boolean; replace?: string; permissionMode?: string;
  move?: { from: string; fromModel: string; toModel: string; mode?: string };
  back?: { from: string; fromModel: string; toModel: string; mode?: string; /** The maker picked: main opens nothing of another. */ engine?: Engine };
};
/** A model picker row, as Claude Code lists them. `supportsFastMode` is true on the models that have Fast and unset on the rest. */
export type ClaudeModel = { value: string; displayName?: string; description?: string; resolvedModel?: string; supportsFastMode?: boolean };
/** A model picker row an engine other than Claude Code lists itself, read live from that tool. The id goes over the
 *  wire as it is, always with the engine. */
export type ListedModel = {
  value: string; displayName: string; description: string; engine: Exclude<Engine, 'claude'>; maker: Exclude<Maker, 'claude'>;
  supportsEffort: boolean; supportedEffortLevels: string[]; defaultEffort: string | null; supportsFastMode: boolean; isDefault: boolean;
};
/** A model picker row for an OpenAI model, read live from Codex. */
export type CodexModel = ListedModel & { engine: 'codex'; maker: 'openai' };
/** A model picker row Antigravity lists (`models:list` `google`): Gemini's, and the
 *  Claude and GPT models a Google plan offers through Antigravity, all run by Antigravity. Its effort levels are agy's
 *  thinking levels; it has no faster tier. `effortsKnown` false: agy has not said which levels the model has (it says
 *  only for a model a chat runs), so its levels are empty and the menu offers none until agy says. */
export type AgyModel = ListedModel & { engine: 'antigravity'; maker: 'google'; effortsKnown?: boolean };
/** What main knows about Codex itself: is it on this Mac, is it signed in (null: it has not said), and how
 *  (`method`: `apiKey`, `chatgpt`; null when signed out or not known). Settings > Models shows it as OpenAI's status line. */
export type CodexInfo = {
  installed: boolean; signedIn: boolean | null; version: string | null; method?: string | null;
  /** The model list file the user's Codex settings point to (model_catalog_json): Codex lists only its models. */
  fixedList?: string | null;
};
/** What main knows about Antigravity itself, as `CodexInfo` for Codex: on this Mac, signed in (null: it has not
 *  said), its version, and the plan it is signed in with ("Google AI Pro"; never an address). */
export type AgyInfo = { installed: boolean; signedIn: boolean | null; version: string | null; method?: string | null; plan?: string | null };
/** The picker's rows by maker. `openai` is empty when Codex is missing, signed out or not answering; `google` is
 *  missing or empty unless Antigravity is on this Mac and signed in. */
export type ModelGroups = { claude: ClaudeModel[]; openai: CodexModel[]; codex?: CodexInfo; google?: AgyModel[]; antigravity?: AgyInfo };
/** How an account is paid for and where it comes from: a plan, a Console sign-in, an API key, or whatever the environment supplies. */
export type AccountKind = 'plan' | 'console' | 'key' | 'external';
export type AccountState = 'ok' | 'checking' | 'unknown' | 'signed-out' | 'expired' | 'mismatch' | 'missing' | 'locked' | 'invalid-key' | 'blocked';
/** One login (src/core/accounts.mjs). `found`: Canopy found it by asking the tool, and did not add it. `via`: for an
 *  `external` account, what supplies the login (ANTHROPIC_API_KEY, apiKeyHelper, a cloud provider). No secret is ever here. */
export type Account = {
  id: string; engine: Engine; kind: AccountKind; label: string; email: string | null; org: string | null; plan: string | null;
  via: string | null; keyHint: string | null; state: AccountState; why: string | null; found: boolean;
  /** Antigravity signed in through a Google Cloud project (`via: 'cloud'`): which project. Billed pay as you go, so no plan and no limits. */
  project?: string | null;
};
/** What a change to the accounts answers: done (with the account's id, when one was added), or why not, in words
 *  a person can read. `error`: main could not handle the call at all. */
export type AccountReply = { ok?: boolean; id?: string; code?: string; message?: string; error?: string };
/** `active`: the account you chose per engine (null: as the tool finds it). `own`: the login the tool finds on its
 *  own, whatever is chosen (what a chat started with nothing chosen runs on). `inUse`: the one new chats really start
 *  on: `active`, else `own`. */
export type AccountsState = { active: ByEngine<string | null>; inUse: ByEngine<string | null>; own: ByEngine<string | null>; checking: boolean; list: Account[] };
/** One window of a plan's limits: how full it is (0 to 100) and when it starts over (ms; null when not known).
 *  `group`: which of the account's models the window counts, when it counts only some (Antigravity's "Gemini models",
 *  "Claude and GPT models"). Windows of the same group are drawn together under its name. */
export type UsageWindow = { key: string; label: string; percent: number; resetsAt: number | null; group?: string | null };
/** Canopy's own count for an account billed per use, in dollars for either maker. `since`: when counting began (ms),
 *  while that is later than the first of this month. `chat`: the chat on screen, when it runs on this account.
 *  `unpriced`: tokens excluded from the cost because their models have no known price. `models` names them when
 *  available. Absent when every token has a price. */
export type UsageCount = {
  unit: 'usd'; today: number; month: number; since: number | null; chat: number | null;
  unpriced?: { today: number; month: number; chat: number; models: string[] } | null;
};
/** What the Usage tab shows for one maker's account in use (src/core/usage.mjs). `shape`: a plan's limits, dollars
 *  spent, or `attention` (the account needs you first, so nothing is read for it). `at`: when the
 *  numbers were read, null when there are none yet. `error`: the last read did not work; what there was is kept. */
export type UsageSection = {
  engine: Engine; account: Account; shape: 'plan' | 'spend' | 'attention';
  /** False: not the account new chats use, but one an open chat runs on (a chat keeps the account it started on). */
  primary?: boolean;
  at: number | null; loading: boolean; error: 'unavailable' | 'unsupported' | 'no-limits' | null;
  plan?: string | null; windows?: UsageWindow[];
  /** Extra usage on a Claude plan. Amounts are in `currency`'s own unit (dollars, not cents), null when not known. */
  extra?: { enabled: boolean; percent: number | null; used: number | null; limit: number | null; currency: string } | null;
  credits?: { unlimited: boolean; balance: string | null } | null;
  /** The window at 90% or more. What may be offered instead is account-rules.ts `limitOffer` (never another plan). */
  near?: { key: string; label: string; percent: number } | null;
  count?: UsageCount | null;
};
/** One section per maker that has an account in use, Claude first. `checking`: the tools are still being asked who is signed in. */
export type UsageView = { sections: UsageSection[]; checking: boolean };
export type UsageHistoryRow = { day: string; engine: Engine; model: string; canopy: boolean; cost: number; tokens: number; input: number; cached: number; unpriced: number };
export type UsageHistory = { rows: UsageHistoryRow[]; asOf: number; days: number };
/** A sign-in that is open (src/core/signin.mjs): Claude Code's own, in a terminal in the window.
 *  `ready`: waiting for that terminal. `terminal`: handed to the Terminal app. `checking`: Claude Code is being asked
 *  who signed in. `account`: the one being signed in to again (null: a login that is not listed yet).
 *  `canSwitch`: it may still choose between a Claude plan and the Console. `code`: why it did not count
 *  (`unverified`: Claude Code could not be asked, so asking again is enough). Never any terminal text. */
export type SignInState = {
  id: string; engine: Engine; phase: 'ready' | 'running' | 'checking' | 'done' | 'failed' | 'terminal' | 'closed';
  account: string | null; label: string | null; console: boolean; canSwitch: boolean; code: string | null; message: string | null;
  who: { label: string; email: string | null } | null;
};
/** Signing in to Antigravity: agy's own sign-in (`agy login`), as main runs it (src/agy-signin.mjs). `phase` is the
 *  sheet, as Codex's: idle is no sheet; starting, waiting and checking are a sign-in under way; done and failed say how
 *  it ended (`message`, and agy's own line in `detail` when it is fit to show). `mode`: how the one under way runs,
 *  'browser' (agy opened Google's page) or 'code' (`agy login --no-browser`: the code Google shows is pasted into agy
 *  through the sheet); `needsCode`: agy is asking for it now, and `message` then says why a code was not taken.
 *  `canReopen`: main can open Google's page again (it keeps the page; the window never gets it). `plan`: the plan agy
 *  is signed in with, once it is done. Never an address, never a token. */
export type AgyLogin = {
  phase: 'idle' | 'starting' | 'waiting' | 'checking' | 'done' | 'failed'; mode: 'browser' | 'code' | null; needsCode: boolean;
  canReopen: boolean; message: string | null; detail: string | null;
  installed: boolean; signedIn: boolean | null; canSignIn: boolean; signingOut: boolean; plan: string | null;
  /** How agy is signed in: a Google account, or a Google Cloud project (`project`; pay as you go, no plan). */
  via?: 'google' | 'cloud' | null; project?: string | null;
};
export type AgyLoginReply = Partial<AgyLogin> & { rev?: number; ok?: boolean; code?: string; error?: string };
/** Signing in to Antigravity with a Google Cloud project, as main says it stands (src/agy-cloud-signin.mjs): agy's own
 *  interactive screen runs in a terminal in the sheet. `phase`: idle is no sheet; starting (agy is asked who is signed
 *  in), confirm (someone is: the sheet asks before replacing that sign-in), leaving (`agy logout`, as asked), ready
 *  (the terminal can start agy: `attach`), running (agy's screen is up), checking (agy said signed in) are under way;
 *  done and failed say how it ended. `current`: how agy is signed in, while confirm. `via`/`project`/`plan`: how it
 *  is signed in once done (a Google account's plan, if that was picked in agy instead). Never an address. */
export type AgyCloud = {
  id: string | null;
  phase: 'idle' | 'starting' | 'confirm' | 'leaving' | 'ready' | 'running' | 'checking' | 'done' | 'failed';
  message: string | null;
  current: { via: 'google' | 'cloud' | null; plan: string | null; project: string | null } | null;
  via: 'google' | 'cloud' | null; project: string | null; plan: string | null;
};
export type AgyCloudReply = Partial<AgyCloud> & { rev?: number; ok?: boolean; code?: string; error?: string };
/** Signing in to Codex, as main says it stands (src/core/accounts-codex-login.mjs). `phase` is the sheet: idle is no
 *  sheet; starting, waiting and checking are a sign-in under way; done and failed say how it ended (`message`, and
 *  Codex's own words in `detail`). `signedIn` null: Codex has not said. `canSignIn`: Codex is here and has no login
 *  that works, so a sign-in may be offered. Who is signed in is not here: the list of accounts has that. */
export type CodexLogin = {
  phase: 'idle' | 'starting' | 'waiting' | 'checking' | 'done' | 'failed'; message: string | null; detail: string | null;
  installed: boolean; signedIn: boolean | null; canSignIn: boolean; signingOut: boolean;
};
/** What main says about the sign-in, in a line of its own or as the answer to a call: how things stand, whether the
 *  call did what it was for, and `rev`, main's count of changes (an answer with a lower count than one already seen
 *  was overtaken on the way). */
export type CodexLoginReply = Partial<CodexLogin> & { rev?: number; ok?: boolean; code?: string; error?: string };
export type EnvInfo = {
  claudePath: string | null;
  version: string | null;
  /** `loggedIn` null: Claude Code did not answer in time. That is "not known yet", never "signed out". */
  auth?: { loggedIn: boolean | null; method: string | null; org: string | null };
  accounts?: AccountsState;
  /** Has any login ever worked on this Mac? Signed out is only a full-screen stop when none has. */
  everSignedIn?: boolean;
  lastFolder?: string | null;
  userName?: string;
  chatsDir?: string;
  defaultPermissionMode?: string;
  error?: string;
  /** Codex, when it is installed: where, and the version it reported (null until it has answered). */
  codexPath?: string | null;
  codexVersion?: string | null;
  /** Antigravity (`agy`), the same way: where it is, its version, and whether it is
   *  signed in (null: it has not said). Missing or empty: Antigravity is not on this Mac (lib/engine-registry.ts
   *  `presentEngines`), and nothing of it shows but onboarding's offer and Settings' Install. */
  agyPath?: string | null;
  agyVersion?: string | null;
  agySignedIn?: boolean | null;
  agyVia?: 'google' | 'cloud' | null;
  agyProject?: string | null;
  /** The folder Antigravity keeps its setup in (`~/.gemini`), when main says. */
  agyDir?: string;
  /** Settings: Canopy's version and log file, and the folders Claude Code and Codex keep their setup in. */
  appVersion?: string;
  logFile?: string;
  /** True when Canopy runs from source. */
  dev?: boolean;
  claudeDir?: string;
  codexDir?: string;
};
/** Today in quarter hours, for Home's strip (src/day-activity.mjs). busy is ms Claude was working (two chats at once count once). */
export type HomeDay = { since: number; slot: number; busy: number; cost: number; chats: number; slots: { busy: number; cost: number; chats: number }[] };
export type ImageAttachment = { mediaType: string; data: string; name?: string };
/** What main holds for a chat's message queue (src/chats.mjs), as of `v`. */
export type QueueState = { queue: { id: number; text: string; images: ImageAttachment[] }[]; v: number };
export type QueueReply = Partial<QueueState> & { ok?: boolean; removed?: boolean; moved?: boolean; error?: string };
/** A message that went back to the message box instead of being sent (queued behind a reply that was stopped, or
 *  kept from a queue Canopy quit with): its words and images, as they were typed. */
export type ReturnedMessage = { text: string; images: ImageAttachment[] };
/** Stop: the reply ended, and what was queued behind it came back (`returned`, oldest first) instead of going out. */
export type StopReply = Partial<QueueState> & { ok?: boolean; message?: string; error?: string; returned?: ReturnedMessage[] };
/** A send: `reported` when the engine turned the message down and already said why in the chat. */
export type SendReply = { ok?: boolean; error?: string; code?: string; reported?: boolean };
export type ChatPicks = { model?: string; effort?: string; fast?: boolean; ultracode?: boolean };
export type LiveSession = {
  /** The chat's id in main, and the engine's event count when this snapshot was taken (events up to it are in the snapshot). */
  sid?: string; seq?: number;
  cwd: string; sessionId: string | null; busy: boolean; engine?: Engine;
  /** The account the chat is on: an account's id, or null for the login its tool finds on its own. */
  accountId?: string | null;
  settings: ChatPicks & { permissionMode?: string; codeMode?: boolean };
  pending: CanopyEvent[]; history: CanopyEvent[]; meta?: CanopyEvent | null;
  /** Live events through seq, including text Codex has not saved to history yet. */
  turn?: CanopyEvent[];
  /** The messages waiting behind the chat's turn, and the version of that queue. */
  queue?: QueueState['queue']; queueV?: number;
};
/** Edit and resend. `id` is the new message's uuid; leaving `images` out sends the message's own again. */
export type EditRequest = { messageId: string; text: string; id: string; restoreFiles?: boolean; images?: ImageAttachment[] };
export type EditReply = { ok?: boolean; id?: string; fresh?: boolean; first?: boolean; code?: string; message?: string; error?: string };
/** A page of a very long chat's earlier turns, as events. While there are older ones still, it starts with
 *  `{ kind: 'earlier', cursor }`: where the next page begins. A chat that is read whole answers no events. */
export type EarlierReply = { events?: CanopyEvent[]; error?: string } | null;
/** The files Claude changed since a message (what "also undo" would put back). */
/** `system`: whose default the other types keep ('Windows'; left out on a Mac, where it is macOS). */
export type FileAppsResult = { apps: Record<string, string>; canceled?: boolean; system?: string } | { error: string };
export type EditPreview = { files: string[]; insertions: number; deletions: number } | null;
export type Answer =
  | { action: 'allow' | 'always' | 'deny'; message?: string }
  | { action: 'answers'; answers: Record<string, string> }
  /** What a connected tool asked (a form, a sign-in link, a yes/no): yes with the form's values, no, or walked away. */
  | { action: 'elicit-accept'; content?: Record<string, unknown> }
  | { action: 'elicit-decline' | 'elicit-cancel' }
  | { action: 'plan-approve'; mode: string }
  | { action: 'plan-reject'; message?: string };

export type ComputerUsePane = 'accessibility' | 'screen' | 'automation';
/** Computer Use as Codex has it set up. `on`: null when Codex did not say. `apps`: which apps Codex's config lets it use. */
export type ComputerUseStatus = {
  installed: boolean; version: string | null; on: boolean | null; state: 'on' | 'off' | 'missing' | 'unknown'; line: string;
  apps: { any: boolean; listed: { id: string; access: 'allow' | 'deny' }[] } | null;
  permissions: { key: ComputerUsePane; label: string; detail: string; needed: boolean }[];
};

type Unsub = () => void;

/** A picker row Claude Code pins to an older release, and the row Canopy offers instead (src/core/upkeep.mjs). */
export type ModelFixup = { from: string; was: string; is: string; to: { value: string; displayName?: string; description?: string; resolvedModel?: string } };
export type UpkeepStatus = {
  autoUpdate: boolean;
  /** Why automatic updates can't run (an environment variable), or null. */
  blockedBy: string | null;
  version: string | null;
  /** The Claude Code version Canopy's engine was built against; `behind` when the installed one is older. */
  engineVersion: string | null;
  behind: boolean;
  doing: 'updating' | 'checking-models' | null;
  lastCheck: { at: number; result: 'updated' | 'current' | 'failed'; version: string | null; detail: string | null; reason: string } | null;
  lastUpdate: { at: number; from: string; to: string } | null;
  fixups: ModelFixup[];
  drift: { label: string; keys: string[]; version: string | null; at: number; count: number }[];
  /** Pushed with a status when something just happened worth telling you about. */
  note?: { kind: 'updated' | 'repaired'; from: string; to: string } | { kind: 'fixed'; parts: string[] } | { kind: 'drift'; label: string } | null;
  /** The same status for the user's Codex, with its own `note` (`engineVersion` there is the oldest Codex Canopy
   *  works with). Null without Codex on this Mac. */
  codex?: Omit<UpkeepStatus, 'codex' | 'antigravity'> | null;
  /** The same for Antigravity (`agy update`; `engineVersion` is the oldest agy Canopy works with). Null or missing
   *  without Antigravity on this Mac. */
  antigravity?: Omit<UpkeepStatus, 'codex' | 'antigravity'> | null;
};
/** Which tool's upkeep a call is about, other than Claude Code's (left out). */
export type UpkeepWhich = 'codex' | 'antigravity';

/** Canopy's own updates, as main keeps them (src/core/app-update.mjs).
 *  `supported` false: this copy never updates itself (`off` says why: run from source, an automated run).
 *  `available`: a newer version exists. `ready`: it is downloaded and a restart installs it.
 *  `required`: this version may no longer be used; the window shows "Update required" with these words.
 *  `canInstall` false: this copy cannot replace itself where it is (opened from the disk image, or a folder it may
 *  not change); `downloadUrl` is where a person gets the new one instead.
 *  `failed`: a version that was installed, did not start, and was taken back out.
 *  `note`: pushed with a status when an update was just installed, or was undone because it did not start. */
/** What a restart would cut off right now, counted by main (src/restart-gate.mjs: pendingWork). `queued`: follow-ups
 *  not sent yet; a chat's `state` says what it takes: your answer (waiting), time (working), or sending (queued). */
export type PendingWork = {
  chats: { sid: string | null; sessionId: string | null; cwd: string | null; title: string; state: 'working' | 'waiting' | 'queued'; helpers: number; queued: number }[];
  working: number; waiting: number; queued: number; helpers: number; count: number;
};
export type AppUpdateStatus = {
  supported: boolean; off: 'source' | 'automated' | 'platform' | null; current: string; auto: boolean;
  state: 'idle' | 'checking' | 'downloading' | 'installing'; progress: number | null;
  available: string | null; ready: string | null;
  required: { version: string; message: string } | null;
  error: string | null; failed: string | null; canInstall: boolean;
  lastCheck: { at: number; result: 'current' | 'available' | 'failed' } | null;
  downloadUrl: string | null;
  /** Which computer this is ('darwin' or 'win32'): which words say what to do. Missing from an older main: the Mac. */
  platform?: 'darwin' | 'win32';
  /** The release notes of the version on offer ("What's new"); null when none is. */
  notesUrl?: string | null;
  note?: { kind: 'updated' | 'rolled-back'; version: string } | null;
};

/** Where usage stats stand, as main keeps them (src/telemetry). `endpoint`: there is somewhere to send them.
 *  `lastSentAt` is a time in ms, null before the first send. `noticeShown`: the first-launch notice has been seen.
 *  `blocked`: something outside Settings keeps this copy of Canopy from sending anything, whatever the switch says
 *  ('automated': a test run in a throwaway data folder; 'env': CANOPY_TELEMETRY=0). `sending`: events really leave
 *  this Mac right now (on, not blocked, and there is a server to send them to). */
export type TelemetryStatus = {
  enabled: boolean; name: string; installId: string; endpoint: boolean; queued: number; lastSentAt: number | null; noticeShown: boolean;
  blocked: string | null; sending: boolean;
};
/** One event as it was recorded to be sent: its name, when (ms), and exactly the props that go with it. */
export type TelemetryEvent = { event: string; ts: number | null; props: Record<string, string | number | boolean> };

/** One note of Canopy Memory (src/core/memory-store.mjs). `project` is its folder, for a note about one project;
 *  `replaced` is what the note said before a later save took its place. */
export type MemoryNote = {
  id: string; title: string; text: string; scope: 'me' | 'project'; project: string | null;
  basis?: 'standing' | 'explicit' | 'correction' | 'edited' | 'repeated'; trigger?: string;
  source: 'user-said' | 'model-noticed'; engine: Engine | null; created: number; updated: number; replaced?: string | null;
};

export type SideQuestionView = {
  version: number;
  history: { question: string; response: string }[];
  pending: string | null;
  error: { question: string; message: string } | null;
};
export type SideQuestionTarget = { sid: string | null; sessionId: string; engine: Engine };
export type SideQuestionAction = 'read' | 'ask' | 'clear' | 'cancel';

export type RemoteControlReply = { ok: boolean; on?: boolean; url?: string | null; code?: string; message?: string };

export interface CanopyApi {
  sideQuestion?(input: SideQuestionTarget & { action: SideQuestionAction; question?: string }): Promise<SideQuestionView | { error: string }>;
  onSideQuestion?(listen: (event: { sessionId: string; engine: Engine; view: SideQuestionView }) => void): () => void;
  /** True only when Canopy runs from source: the Playground and ?mock= exist only then. */
  dev?: boolean;
  init(): Promise<EnvInfo>;
  recheck(): Promise<EnvInfo>;
  /** Turn on Canopy's notifications (src/main.mjs notifications:enable). Missing in the design harness. */
  enableNotifications?(): Promise<{ ok: true; pending?: boolean } | { error: string; settings?: boolean }>;
  pickFolder(): Promise<string | null>;
  previewChatImport(day: string, archived: string[]): Promise<{ token: string; counts: ByEngine<number> & { existing: number }; issues: Engine[] } | { error: string }>;
  importChats(token: string): Promise<{ added: number } | { error: string }>;
  listSessions(cwd?: string, pinned?: string[]): Promise<SessionSummary[] | { error: string }>;
  listFiles(cwd: string): Promise<string[] | { error: string }>;
  listProjects(): Promise<string[]>;
  pickFiles(cwd?: string): Promise<{ images: ImageAttachment[]; paths: string[] }>;
  /** Where a dropped or pasted file lives on disk (Electron's webUtils), or null when it has none. */
  pathForFile?(file: File): string | null;
  addProject(dir: string): Promise<string[]>;
  removeProject(dir: string): Promise<string[]>;
  reorderProjects?(dirs: string[]): Promise<string[]>;
  forkChat?(opts: { id: string; cwd: string | null; before?: string; segment?: string }): Promise<{ id: string; cwd: string; draft: { text: string; images: ImageAttachment[] } | null } | { error: string }>;
  rename(id: string, title: string, cwd?: string): Promise<unknown>;
  mcpStatus(): Promise<{ name: string; status: string }[] | { error: string }>;
  /** A connector's sign-in, started by the running Claude Code; main opens `authUrl` in the browser. */
  mcpSignIn?(name: string): Promise<{ ok: boolean; authUrl?: string | null; waiting?: boolean; code?: string; message?: string }>;
  gitInfo(cwd: string): Promise<{ branch: string | null; repo?: string | null; remote?: string | null }>;
  reveal(path: string): Promise<unknown>;
  stopTask?(taskId: string, sid?: string | null): Promise<{ ok: boolean; message?: string }>;
  /** /rc: Remote Control for this chat. `url` is the chat's page on claude.ai. */
  remoteControl?(on: boolean, name?: string, sid?: string | null): Promise<RemoteControlReply>;
  chatTotals?(cwd?: string | null, sessionId?: string | null): Promise<{ cost: number; agentCost?: number; workMs: number; linesAdded: number; linesRemoved: number } | null>;
  /** A background agent's steps in words, from its transcript (the agent's id is its task's id). */
  agentSteps?(cwd: string | null, sessionId: string | null, agentId: string, detailId?: string): Promise<AgentActivity | null>;
  workflowAgents?(cwd: string | null, sessionId: string, taskId: string): Promise<{ run: string; phases?: string[]; agents: { key: string; label: string; phase: string | null; done: boolean; agentId?: string; result?: string; steps?: number; tool?: string | null; detail?: string; startedAt?: number | null; lastAt?: number | null }[] } | null>;
  fileApps?: {
    list(): Promise<FileAppsResult>;
    set(extension: string, action: 'choose' | 'reset'): Promise<FileAppsResult>;
  };
  openPath(path: string, cwd?: string | null, reveal?: boolean): Promise<{ ok: boolean; missing?: string; error?: string; path?: string }>;
  /** A picture on disk that a step looked at (PNG, JPEG, GIF or WebP, by its bytes); `missing` when it is gone or is not one. */
  readImage?(path: string, cwd?: string | null): Promise<{ mediaType: string; data: string } | { missing: true } | { error: string }>;
  /** A file's Quick Look preview as a PNG data URL, or null when it has none (src/main.mjs). */
  fileThumb?(path: string, cwd?: string | null): Promise<string | null>;
  /** Document preview (src/preview.mjs): the files a chat made, shown beside it. */
  preview?: {
    files(list: { path: string; named?: boolean }[], cwd: string | null, since: number): Promise<PreviewFile[] | { error: string }>;
    versions(file: string): Promise<PreviewVersion[] | { error: string }>;
    office(file: string): Promise<string | null | { error: string }>;
    text(file: string): Promise<{ text: string; cut: boolean } | null | { error: string }>;
    watch(file: string | null): Promise<boolean | { error: string }>;
    onChanged(fn: (p: { path: string; mtime: number | null }) => void): () => void;
  };
  attach(permissionMode?: string): Promise<LiveSession | null | { error: string }>;
  /** The chat on screen as the engine has it now (like attach, but nothing is restarted or closed for it). */
  snapshot?(): Promise<LiveSession | null | { error: string }>;
  /** "Show earlier": the turns just older than the ones a very long chat opened with, from where `cursor` says. */
  earlier?(sessionId: string | null, cwd: string | null, cursor: string): Promise<EarlierReply>;
  /** Every reply says which `engine` the chat really runs on: trust it over what was asked for. */
  open(cwd: string, resume: string | null, opts?: OpenOpts): Promise<{ ok?: boolean; sid?: string; engine?: Engine; accountId?: string | null; reused?: boolean; live?: LiveSession; history?: CanopyEvent[]; defaults?: { mode: string; picks?: ChatPicks }; error?: string;
    /** A Codex chat that another app has open: it is shown, and not started here (lib/held). */
    held?: import('./held').Held | null;
    /** Messages queued in this chat that never surely went out (Canopy quit while they waited): back to its message box. */
    kept?: ReturnedMessage[] }>;
  /** The model picker's rows by maker; `onModelsChanged` says either list changed, so ask again. */
  models?(): Promise<ModelGroups>;
  onModelsChanged?(cb: () => void): Unsub;
  /** `id`: the uuid this message gets in the conversation, so its bubble can be edited later. */
  // The main screen's calls end with `sid`: the chat its screen was opened on. Main refuses one for a chat that is no
  // longer the one on screen (`code: 'stale'`) instead of handing it to whichever chat is.
  send(text: string, images: ImageAttachment[], id?: string, sid?: string | null): Promise<SendReply>;
  edit?(opts: EditRequest, sid?: string | null): Promise<EditReply>;
  editPreview?(messageId: string, sid?: string | null): Promise<EditPreview | { error: string }>;
  queue(text: string, images: ImageAttachment[], sid?: string | null): Promise<QueueReply>;
  unqueue(id: number, sid?: string | null): Promise<QueueReply>;
  requeue?(id: number, to: number, sid?: string | null): Promise<QueueReply>;
  interrupt(sid?: string | null): Promise<StopReply | undefined>;
  set(key: string, value: unknown, sid?: string | null): Promise<unknown>;
  respond(id: number, answer: Answer, sid?: string | null): Promise<unknown>;
  /** `limits`: the plan's usage limits, when the chat knows them (an API key has none). */
  context(sid?: string | null): Promise<{ totalTokens: number; maxTokens: number; percentage: number; limits?: import('./store').Limit[] } | null>;
  /** How drawing a widget went (did its scripts run), for the tool call that showed it: the engine tells Claude. */
  widgetReport?(toolUseId: string, report: { errors: string[] }): Promise<unknown>;
  /** A screenshot the look tool took in this chat, by its ref (look-3), for a widget to show; null when it is gone. */
  widgetShot?(sessionId: string | null, ref: string): Promise<{ data: string; width: number; height: number; url?: string | null; elements?: { x: number; y: number; w: number; h: number; tag: string; role?: string | null; text?: string | null; selector?: string | null }[] } | null>;
  onEvent(cb: (ev: CanopyEvent) => void): Unsub;
  onChatsStatus?(cb: (list: import('./chats').ChatStatus[]) => void): Unsub;
  onSessionsChanged?(cb: () => void): Unsub;
  onChatsFocus?(cb: (to: { sessionId: string | null; cwd: string | null }) => void): Unsub;
  onChatDone?(cb: (e: { sid?: string }) => void): Unsub;
  onNewChat?(cb: () => void): Unsub;
  onAppError(cb: (msg: string) => void): Unsub;
  /** The window shows a usable screen: main confirms this Canopy started (and an update that was just installed). */
  appMounted?(): void;
  /** Saved settings that could not be read (nothing is saved over them until they read), or a save that has not
   *  landed yet (tried again by itself). null: all is well. */
  storage?: {
    get(): Promise<StorageProblem | null | { error: string }>;
    retry(): Promise<{ ok: boolean; problem: StorageProblem | null } | { error: string }>;
    startFresh(): Promise<{ ok: boolean; problem: StorageProblem | null } | { error: string }>;
    onProblem(cb: (p: StorageProblem | null) => void): Unsub;
  };
  onDevToggleSidebar?(cb: () => void): Unsub;
  onEngineUpdated?(cb: () => void): Unsub;
  chatsList?(): Promise<unknown[]>;
  /** Codex chats another app has open right now, by chat id (lib/held). */
  heldChats?(): Promise<Record<string, import('./held').Held>>;
  onHeldChats?(cb: (held: Record<string, import('./held').Held>) => void): Unsub;
  /** The session a move of chat `from` to `engine` goes back to, by the saved links; null: a move starts a new one. */
  moveTarget?(from: string, engine: Engine): Promise<string | null>;
  searchChats?(query: string): Promise<{ sessionId: string; cwd: string; role: 'you' | 'canopy'; at: number; uuid: string | null; snippet: string; match: { from: number; length: number } }[]>;
  detachHome?(): Promise<{ ok?: boolean; error?: string }>;
  homeList?(): Promise<unknown[]>;
  homeDay?(): Promise<HomeDay>;
  onHomeStatus?(cb: (list: unknown[]) => void): Unsub;
  homeRespond?(sid: string, id: number, answer: { action: string }): Promise<unknown>;
  homeStop?(sid: string): Promise<StopReply>;
  homeStopTasks?(sid: string, ids: string[]): Promise<{ ok: boolean; message?: string }>;
  onRestartAsk?(cb: (q: { kind?: 'quit' | 'restart'; busy: number; names?: { title: string; helpers: number; state?: 'working' | 'waiting' }[] }) => void): Unsub;
  onQuitPending?(cb: () => void): Unsub;
  quitCancel?(): void;
  restartChoice?(choice: 'wait' | 'now' | 'cancel'): void;
  /** The Dock badge, as the sidebar counts it (chats waiting on you + unread ones). */
  setBadge?(n: number): void;
  restartApp?(): void;
  /** Main's word on the Update ready card: an update is ready, and a restart waits for chats to finish. */
  restartState?(): Promise<{ ready: boolean; waiting: boolean } | null>;
  restartCancel?(): void;
  /** What a restart would cut off, as main counts it (src/restart-gate.mjs): the window never counts for itself. */
  pendingWork?(): Promise<PendingWork | { error: string }>;
  onPendingWork?(cb: (p: PendingWork) => void): Unsub;
  /** Tells the window which appearance to use, so native vibrancy matches Canopy's theme, not the OS. */
  setTheme?(pref: 'system' | 'light' | 'dark'): Promise<unknown>;
  /** Windows: the colours for the window's own minimise, maximise and close buttons (lib/window-controls.ts), as #rrggbb. */
  setWindowControls?(colors: { color: string; symbol: string; background: string; rest: string }): void;
  /** Usage stats (src/telemetry): counts of what gets used, never content. Main checks every event against the one
   *  list of what may leave the Mac. What comes back is read through lib/telemetry-rules.ts, never trusted as typed. */
  telemetry?: {
    track(event: string, props?: Record<string, string | number | boolean>): Promise<unknown>;
    status(): Promise<unknown>;
    set(patch: { enabled?: boolean; name?: string }): Promise<unknown>;
    /** The last events recorded to be sent, newest first. */
    recent(): Promise<unknown>;
    /** The first-launch notice has been seen. */
    noticeShown(): Promise<unknown>;
    /** The first-launch notice is on screen now. Until it is answered, main sends nothing before it has been up for
     *  ten minutes. (Missing on a main from before this: that one does not wait.) */
    noticeUp?(): Promise<unknown>;
    onStatus(cb: (status: unknown) => void): Unsub;
  };
  /** A Claude sign-in Canopy keeps in a folder of its own. `add` shows Claude Code's own sign-in and answers when it ends. */
  accountFolders?: {
    add(kind?: 'plan' | 'console'): Promise<import('./account-rules').AccountChange>;
    remove(id: string): Promise<import('./account-rules').AccountChange>;
  };
  /** A second Codex login in a folder of its own: Codex's own browser sign-in into it, and removing one added here. */
  codexFolders?: {
    add(): Promise<import('./account-rules').AccountChange>;
    cancel(): Promise<{ ok: boolean }>;
    reopen(): Promise<{ ok: boolean }>;
    remove(id: string): Promise<import('./account-rules').AccountChange>;
    onChanged(cb: (v: { phase: string; message: string | null; busy: boolean }) => void): Unsub;
  };
  /** Canopy's own updates. `installRequired` downloads (if that has not happened), installs and restarts, once no
   *  chat is working; `cancelRequired` stops waiting for that. Restarting for an update that is ready is `restartApp`. */
  appUpdate?: {
    status(): Promise<AppUpdateStatus | { error: string }>;
    check(): Promise<AppUpdateStatus | { error: string }>;
    download(): Promise<AppUpdateStatus | { error: string }>;
    setAuto(on: boolean): Promise<AppUpdateStatus | { error: string }>;
    /** `retry`: a person pressed the button (a fresh attempt, even at a version that did not start before). */
    installRequired(opts?: { retry?: boolean }): Promise<AppUpdateStatus | { error: string }>;
    cancelRequired(): Promise<AppUpdateStatus | { error: string }>;
    onStatus(cb: (s: AppUpdateStatus) => void): Unsub;
  };
  upkeep?: {
    status(): Promise<UpkeepStatus | null>;
    /** `which`: 'codex' or 'antigravity' for that tool's "Check Now" and its switch; left out, Claude Code's. */
    check(which?: UpkeepWhich): Promise<UpkeepStatus | null>;
    setAuto(on: boolean, which?: UpkeepWhich): Promise<UpkeepStatus | null>;
    clearDrift(): Promise<UpkeepStatus | null>;
    onStatus(cb: (s: UpkeepStatus) => void): Unsub;
  };
  /** Open Chrome’s setup page for the shared background connector. */
  backgroundChrome?: {
    openSettings(): Promise<boolean>;
  };
  /** What Codex needs before it can use the Mac (src/computer-use.mjs). Missing in a main process from before it. */
  computerUse?: {
    status(): Promise<ComputerUseStatus | null>;
    openPane(key: ComputerUsePane): Promise<{ ok: boolean } | null>;
    /** Turns the feature on in the user's own Codex config, through Codex. Only ever from its button. */
    turnOn(): Promise<{ ok: boolean; status?: ComputerUseStatus | null } | null>;
    openCodexApp(): Promise<{ ok: boolean } | null>;
  };
  /** The logins Canopy found, and which one new chats use. `refresh` asks the tools again (`force`: even if just asked).
   *  `use` chooses the account an engine's new chats start on (null: the login the tool finds); open chats keep theirs.
   *  `addKey` / `replaceKey` hand main a pasted API key, which never comes back: only its last four characters do,
   *  in the list (`keyHint`). `remove` takes away an account added in Canopy, never a login the tool itself holds. */
  /** Your Canopy account: Canopy's own Google sign-in (not Claude Code's or Codex's). Never a token, only who you are. */
  canopyAccount?: {
    get(): Promise<CanopyAccountView | { error: string }>;
    /** Opens Google in the browser; resolves once you're signed in (or it was cancelled / failed). */
    signIn(): Promise<CanopyAccountView | { error: string }>;
    cancel(): Promise<{ ok: boolean }>;
    signOut(): Promise<CanopyAccountView | { error: string }>;
    /** Deletes the Canopy account for good (its row in Canopy's list too), then signs out here. */
    deleteAccount?(): Promise<CanopyAccountView | { error: string }>;
    onChanged(cb: (v: CanopyAccountView) => void): Unsub;
  };
  /** Onboarding's Setting Things Up: installs a missing tool with its maker's installer, then checks again.
   *  Antigravity is only ever installed from a person's click (onboarding's Choose Other Providers, Settings). */
  setup?: {
    install(engine: Engine): Promise<{ ok: true; env: EnvInfo } | { error: string }>;
    /** Whether the Claude / ChatGPT / Antigravity desktop apps are installed (never their logins). */
    apps?(): Promise<{ claude: boolean; chatgpt: boolean; antigravity?: boolean } | { error: string }>;
    /** How an install that is running is getting on, for the bar under its row: bytes so far and in all (null: not known). */
    onProgress?(cb: (p: { engine: Engine; done: number; total: number | null }) => void): Unsub;
  };
  /** Whether the first run (onboarding, then the tour) is behind you. */
  onboarding?: {
    get(): Promise<{ done: boolean; windowsWelcome?: boolean } | { error: string }>;
    windowsWelcomeDone?(): Promise<void>;
    done(): Promise<{ ok: boolean }>;
  };
  /** Canopy Kit's switch: guidance new chats get for work the user leaves open. */
  kit?: {
    get(): Promise<{ on: boolean } | { error: string }>;
    set(on: boolean): Promise<{ on: boolean } | { error: string }>;
  };
  /** Canopy Memory: short notes a chat saves for the chats after it, shared by Claude and Codex chats. */
  memory?: {
    /** `bridge`: a Claude chat is also shown Codex's own memory, and a Codex chat Claude Code's. Off until turned on. */
    get(): Promise<{ on: boolean; bridge?: boolean } | { error: string }>;
    /** `error` beside `on`: the switch could not be saved yet, and says what it means for this run and the next. */
    set(on: boolean): Promise<{ on: boolean; bridge?: boolean; error?: string } | { error: string }>;
    bridge?(on: boolean): Promise<{ on: boolean; bridge?: boolean; error?: string } | { error: string }>;
    list(): Promise<{ notes: MemoryNote[]; folder: string } | { error: string }>;
    /** Where one note stands: there, removed (and still restorable), or brought up to date from an earlier wording. */
    state(id: string): Promise<{ note: MemoryNote | null; removed: boolean; previous: boolean } | { error: string }>;
    edit(id: string, patch: { title?: string; text?: string }): Promise<{ note: MemoryNote | null } | { error: string }>;
    remove(id: string): Promise<{ ok: boolean } | { error: string }>;
    restore(id: string): Promise<{ note: MemoryNote | null } | { error: string }>;
    /** A note a save replaced goes back to its wording before (and forth again). */
    revert(id: string): Promise<{ note: MemoryNote | null } | { error: string }>;
  };
  accounts?: {
    list(): Promise<AccountsState | { error: string }>;
    refresh(force?: boolean): Promise<AccountsState | { error: string }>;
    onChanged(cb: (s: AccountsState) => void): Unsub;
    use?(engine: Engine, id: string | null): Promise<AccountReply>;
    addKey?(engine: Engine, key: string): Promise<AccountReply>;
    replaceKey?(engine: Engine, id: string, key: string): Promise<AccountReply>;
    rename?(engine: Engine, id: string, label: string): Promise<AccountReply>;
    remove?(engine: Engine, id: string): Promise<AccountReply>;
  };
  /** The Usage tab. `get` is asked while the tab is on screen (`open`: it has just come on screen) and answers with what is
   *  known now; anything stale is read again in the background and arrives through `onChanged`. `watch(false)`: the tab
   *  went away, so nothing more is read. */
  usage?: {
    get(opts?: { open?: boolean }): Promise<UsageView | { error: string }>;
    history?(refresh?: boolean, days?: number): Promise<UsageHistory | { error: string }>;
    refresh(engine?: Engine): Promise<UsageView | { error: string }>;
    watch(on: boolean): Promise<unknown>;
    onChanged(cb: (v: UsageView) => void): Unsub;
  };
  /** Signing in again, and the question the window asks once per launch (src/signin-ipc.mjs). */
  signin?: {
    /** Waits for the launch's own check. `first`: this launch has not been asked before (the prompt shows once). */
    startCheck(): Promise<{ first: boolean; accounts: AccountsState } | { error: string }>;
    /** Open a sign-in for a listed account, or (no `accountId`) for Claude Code's own login. `onState` says when it is open. */
    begin(opts: { engine: Engine; accountId?: string | null }): Promise<{ ok: boolean; id?: string; code?: string; message?: string; error?: string }>;
    /** The window's terminal is ready: Claude Code's sign-in starts in it. `how.console` switches a new sign-in to the Console or back. */
    attach(id: string, cols: number, rows: number, how?: { console: boolean }): Promise<{ ok: boolean; message?: string; error?: string }>;
    input(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    /** Open in Terminal instead. */
    terminal(id: string): Promise<{ ok: boolean; message?: string; error?: string }>;
    check(id: string): Promise<unknown>;
    cancel(id: string): Promise<unknown>;
    onData(cb: (id: string, data: string) => void): Unsub;
    onState(cb: (s: SignInState) => void): Unsub;
  };
  /** Signing in to Codex: Codex's own sign-in, opened in the browser by main. `signOut` needs `true`, which only the
   *  window's confirmation sends. */
  codexLogin?: {
    state(): Promise<CodexLoginReply>;
    start(): Promise<CodexLoginReply>;
    cancel(): Promise<CodexLoginReply>;
    reopen(): Promise<CodexLoginReply>;
    dismiss(): Promise<CodexLoginReply>;
    signOut(confirmed: true): Promise<{ ok?: boolean; code?: string; message?: string; error?: string }>;
    onChanged(cb: (s: CodexLoginReply) => void): Unsub;
  };
  /** Signing in to Antigravity: agy's own sign-in, run by main (`agy login`), shown in the sheet (agy-signin.tsx).
   *  `start('browser')` has agy open Google's page; `start('code')` runs the no-browser sign-in instead (either one
   *  switches a sign-in under way), and `code(text)` hands agy the code you pasted, written to agy and nowhere else.
   *  `signOut` is sent only by the window's confirmation. */
  agyLogin?: {
    state(): Promise<AgyLoginReply>;
    start(mode?: 'browser' | 'code'): Promise<AgyLoginReply>;
    code(text: string): Promise<AgyLoginReply> | AgyLoginReply;
    cancel(): Promise<AgyLoginReply>;
    reopen?(): Promise<AgyLoginReply>;
    dismiss?(): Promise<AgyLoginReply> | AgyLoginReply;
    signOut(confirmed?: true): Promise<{ ok?: boolean; code?: string; message?: string; error?: string }>;
    onState?(cb: (s: AgyLoginReply) => void): Unsub;
    onChanged?(cb: (s: AgyLoginReply) => void): Unsub;
  };
  /** Signing in to Antigravity with a Google Cloud project: agy's own interactive screen, run by main in a terminal in
   *  the sheet. `begin` opens it; `replace` is the sheet's "Continue" over a sign-in agy has now (it signs that one
   *  out); `attach` starts agy once the terminal is up, and `input`/`resize`/`onData` pass straight between the two. */
  agyCloud?: {
    state(): Promise<AgyCloudReply>;
    begin(): Promise<AgyCloudReply>;
    replace(): Promise<AgyCloudReply>;
    attach(id: string, cols: number, rows: number): Promise<{ ok: boolean; code?: string; error?: string }>;
    input(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    cancel(): Promise<AgyCloudReply>;
    dismiss(): Promise<AgyCloudReply>;
    onState(cb: (s: AgyCloudReply) => void): Unsub;
    onData(cb: (id: string, data: string) => void): Unsub;
  };
  /** Multi mode: chats in panes, each addressed by its own id (sid) rather than "the chat on screen". */
  pane?: {
    keepAlive?: boolean;
    open(cwd: string, resume: string | null, opts?: OpenOpts): Promise<{ ok?: boolean; sid?: string; engine?: Engine; accountId?: string | null; reused?: boolean; live?: LiveSession; history?: CanopyEvent[]; defaults?: { mode: string; picks?: ChatPicks }; error?: string;
    /** A Codex chat that another app has open: it is shown, and not started here (lib/held). */
    held?: import('./held').Held | null;
    /** Messages queued in this chat that never surely went out (Canopy quit while they waited): back to its message box. */
    kept?: ReturnedMessage[] }>;
    shown(sids: string[], cached?: string[]): Promise<unknown>;
    send(sid: string, text: string, images: ImageAttachment[], id?: string): Promise<SendReply>;
    edit?(sid: string, opts: EditRequest): Promise<EditReply>;
    editPreview?(sid: string, messageId: string): Promise<EditPreview | { error: string }>;
    earlier?(sid: string, sessionId: string | null, cwd: string | null, cursor: string): Promise<EarlierReply>;
    queue(sid: string, text: string, images: ImageAttachment[]): Promise<QueueReply>;
    unqueue(sid: string, id: number): Promise<QueueReply>;
    requeue?(sid: string, id: number, to: number): Promise<QueueReply>;
    interrupt(sid: string): Promise<StopReply | undefined>;
    set(sid: string, key: string, value: unknown): Promise<unknown>;
    respond(sid: string, id: number, answer: Answer): Promise<unknown>;
    context(sid: string): Promise<{ totalTokens: number; maxTokens: number; percentage: number; limits?: import('./store').Limit[] } | null>;
    stopTask(sid: string, taskId: string): Promise<{ ok: boolean; message?: string }>;
    remoteControl?(sid: string, on: boolean, name?: string): Promise<RemoteControlReply>;
    onClosed(cb: (x: { sid: string; sessionId: string | null }) => void): Unsub;
  };
  term: {
    open(cols: number, rows: number): Promise<{ ok?: boolean; sessionId?: string | null; error?: string }>;
    input(data: string): void;
    resize(cols: number, rows: number): void;
    close(): Promise<unknown>;
    onData(cb: (d: string) => void): Unsub;
    onExit(cb: (info: { exitCode: number; sessionId: string | null }) => void): Unsub;
  };
  projectTerminal?: {
    start(id: string, cwd: string, cols: number, rows: number): Promise<{ ok?: boolean; error?: string }>;
    input(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    close(id: string): Promise<unknown>;
    onData(cb: (event: { id: string; data: string }) => void): Unsub;
    onExit(cb: (event: { id: string; exitCode: number }) => void): Unsub;
  };
  /** Run in the chat: a shell block from a reply, in a terminal (src/run-ipc.mjs). Missing before a restart. */
  run?: {
    start(id: string, opts: { sid: string | null; cwd: string | null; code: string; cols: number; rows: number; lang?: string }): Promise<{ ok?: boolean; error?: string }>;
    input(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    stop(id: string): Promise<{ ok: boolean }>;
    onData(cb: (x: { id: string; data: string }) => void): Unsub;
    onExit(cb: (x: { id: string; exitCode: number | null; signal: number | string | null }) => void): Unsub;
  };
}

declare global {
  interface Window { canopy: CanopyApi }
}

/** `available` false: this copy of Canopy has no account of its own (a copy built from source). Missing from an older main: it has one. */
export type CanopyAccountView = { available?: boolean; signedIn: boolean; signingIn: boolean; id: string | null; name: string | null; email: string | null; avatar: string | null };
export const api = window.canopy;

export type PreviewKind = 'pdf' | 'image' | 'office' | 'html' | 'markdown' | 'table' | 'text' | 'video' | 'audio';
/** A showable file a turn made or changed (src/preview.mjs files()). `fresh`: changed since the turn began; `made`: new since then. */
export type PreviewFile = { path: string; name: string; kind: PreviewKind; mtime: number; size: number; fresh: boolean; made: boolean };
/** One kept version of a file, oldest first; the last is the file as it is now. `frame`: its canopy-preview:// address, for a page framed beside the chat. */
export type PreviewVersion = { mtime: number; file: string; url: string; frame: string };
