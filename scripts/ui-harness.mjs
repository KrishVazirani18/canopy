// The window, without the app: serves the built UI (dist-ui) to a plain browser with a stand-in for the preload
// bridge (`window.canopy`), so the model menu and Settings can be looked at and clicked headlessly. Electron is never
// started, no Claude Code or Codex process runs, and nothing outside this repo is read or written.
//
//   npm run build:ui                              build first: this serves dist-ui as it is
//   node scripts/ui-harness.mjs [--port 5199]     then open http://127.0.0.1:5199/ in a headless browser
//
// To look at a build without replacing dist-ui (while `npm start` is using it, say), build into another folder and
// serve that:
//   npx vite build --outDir /tmp/canopy-ui-mine --emptyOutDir
//   node scripts/ui-harness.mjs --port 5321 --dist /tmp/canopy-ui-mine
//
// What the window sees is chosen in the address, so one server shows every state:
//
//   ?chat=claude|codex|antigravity   which maker the chat on screen runs on (default claude)
//   &started=1               the chat has a conversation in it (the other maker's rows then open a new chat)
//   &codex=ok|missing|signedout|silent    is Codex there (default ok). ok lists the OpenAI models recorded from a
//                            real Codex (src/core/test/fixtures/codex-meta.jsonl); the others list none
//   &method=apiKey|chatgpt   how Codex is signed in (default apiKey)
//   &claude=none|signedout|never|missing   none: Claude Code has not listed its models yet. signedout: nobody is signed in to it.
//                            never: no Claude login ever worked on this Mac (a ChatGPT-only user); missing: no Claude Code at all
//                            (Settings → Claude Code then has no account to list, and offers the sign-in)
//   &held=the Codex app      (with chat=codex&started=1) another app has the chat on screen open: its row says so and
//                            is faded beside an ordinary one, and one line stands in place of the message box. The row
//                            also carries a failed start, as a refused one would leave it: it must show no dot
//   &stats=new|on|off|empty|blocked   usage stats (Settings > Privacy): new shows the first-launch notice, off starts
//                            with the switch off, empty has nothing in "See what's sent", blocked is a copy that can't
//                            send (the notice is owed and must not show). Left out: this main has no usage stats
//   &reply=…                (with started=1) the reply's Markdown, to look at how a reply renders
//   &switched=1              (with started=1) the chat switched maker after its first turn and went on there
//   &settings=models         open Settings at that section once the window is up
//   &memory=5                Canopy Memory holds that many notes (Settings > You > Memory lists them; &settings=memory
//                            opens there), and with &started=1 the chat on screen saved two of them (one new, one
//                            that replaced an older note) and removed a third. &memory=0 is an empty memory. Left
//                            out: this main has none. &bridge=1: sharing Claude Code's and Codex's own memory was
//                            turned on (it starts off)
//   &cu=on|off|missing       Computer Use as Settings → Codex shows it (default on)
//   &chromeSetup=ok|failed   Show the built-in Chrome row and simulate opening Chrome Settings.
//   &up=current|updated|behind|updating|failed|manual    what Canopy's upkeep says about Codex's version on that
//                            page (default current); &drift=1 adds two rows to its "Not shown yet" list
//                            (The page's accounts follow &codex and &method: Codex's own login, or none.)
//   &claudeUp=…              the same six, for Claude Code's version on Settings → Claude Code (default current);
//                            &claudeDrift=1 adds the two "Not shown yet" rows there, and &fixups=1 one model that
//                            Canopy offers newer than Claude Code's own menu does
//   &appUpdate=current|ready|offered|downloading|elsewhere|failed|required|requiredDownloading|requiredFailed|requiredElsewhere
//                            Canopy's own updates (src/core/app-update.mjs), as the released app shows them: the row
//                            in Settings > Advanced, the sidebar card, and the "Update required" screen. Left out: this
//                            copy never updates itself (a run from source), and none of that is shown
//   &dev=0                   the window as the released app has it: no Playground, no ?mock=
//   &usage=perUse|unpriced   what the right panel's Usage tab is told (left out: nothing). perUse: a Console sign-in
//                            and an OpenAI API key, both billed per use and both in dollars, on the day counting
//                            began. unpriced: the same some days on, with a Codex model Canopy has no price for.
//                            plan: a Claude Max plan, 34% into its week (Home's Today line then says that, not dollars).
//                            mixed: that plan beside an OpenAI API key billed per use
//   &agy=signedin|signedout|missing|update|old   Antigravity (agy) on this Mac (left out: not there, and nothing of it
//                            shows but onboarding's offer and Settings' Install). signedin lists sample Antigravity models
//                            (Gemini's, and Claude's through a Google plan); signedout lists none and its login says so;
//                            missing is the same as leaving it out; update and old are signedin with Canopy updating agy,
//                            or agy older than Canopy needs. &agyLogin=waiting|code|failed|done opens its sign-in sheet in
//                            that state; a sign-in started from the window waits 2.4 s in the browser, then is done
//                            (&agyLogin=hold: it waits until __harness.agyLogin({ phase: 'done' })); in the code sign-in
//                            a code of "bad" is refused, any other taken. &agyCloud=confirm|cloud|done|plan|failed opens the
//                            Google Cloud sign-in's sheet in that state (cloud: agy's own screen, a stand-in drawn in the
//                            terminal: arrow keys and Return pick, and the last Return signs in; done: through a project;
//                            plan: a Google plan was picked inside agy instead). A Cloud sign-in started from the window
//                            asks first when agy is signed in (&agy=signedin), then shows that screen. &agyInstall=fail:
//                            Settings' or onboarding's Install stops partway, as a lost connection would
//                            &agy=cloud: agy signed in through a Google Cloud project (pay as you go: "Google Cloud", project
//                            sample-antigravity, no plan, no limits), with the nine Gemini models that project lists
//                            (&usage=cloud shows the Usage tab with that account beside a Claude plan)
//   &usage=agy|agyout        the Usage popover with a plan for each of the three makers (agyout: Antigravity signed out)
//   &sideDelay=1600          (with started=1) how long a side question (/btw) takes to answer, in ms. A question with
//                            "fail" in it ends in an error instead
//   &queue=3                 the chat on screen is working, with that many messages waiting behind its turn (drag
//                            one by its arrow to change the order)
//   &theme=paper|paper-dark|light|dark|system   (default: Paper)
//   &playground=document-preview   open a Playground mock
//   &packaged=1              the window as a packaged Canopy has it: no Playground (⌘⇧P, the palette), and ?mock= is ignored
//   &peers=1|failed          (with started=1) a message_chat exchange with a Codex chat; failed: the last send did not arrive
//   &preview=1               (with started=1) a chat that made a case study PDF, kept in two versions: its card opens
//                            the document preview beside the chat (src/preview.mjs stands in; the PDFs are made here)
//   &multiCheck=1&turns=60   mode-switch diagnostics with a longer conversation
//   &chats=9                 that many more saved chats in the list (made-up titles, in this project and another), so an
//                            empty Multi mode pane has chats to search and put in it
//   &choices={…}  &models={…}    JSON put in localStorage as `canopy.choices` / `canopy.models` before the window
//                            starts (saved picks, and the menu's four rows as arranged). Left out: both start empty.
//
// In the page, `window.__harness` is there to check what the window did and to push things at it:
//   __harness.calls            every bridge call so far: [{ name, args }]  (`set` calls are the settings a chat was sent)
//   __harness.emit(event)      a chat event, as main would send it
//   __harness.setModels(g)     replace what `models:list` answers ({ claude, openai, codex }) and announce the change
//   __harness.status(list)     the open chats' live status, as main sends it (the sidebar's dots and second lines)
//   __harness.updateReady()    an engine file changed (a run from source): "Update ready" joins the sidebar's cards
//   __harness.appUpdate(patch) change what Canopy's own updater says, as main would (with &appUpdate=…)
//   __harness.fire(ch, …)      any message from main by its stand-in channel ('signin.onState', …)
//   __harness.setHeld(app)     the chat on screen is open in that app now (null: it was closed there), as main says it
//   __harness.data             the rows and the Codex info in use
//   __harness.agyLogin(patch)  agy's sign-in moves on, as main would say it ({ phase: 'done', plan: 'Google AI Pro' })
//   __harness.agyCloud(patch)  the Google Cloud sign-in moves on, as main would say it ({ phase: 'done', via: 'cloud', … })
//
// Example, with any browser or browser-automation tool:
//   open 'http://127.0.0.1:5199/?chat=codex&started=1&theme=dark', click the model chip, and take a screenshot
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexModelInfo } from '../src/core/codex-host.mjs';
import { heldLine, heldText } from '../src/codex-held.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1] ?? null; };
const PORT = Number(option('--port')) || 5199;
const DIST = path.resolve(option('--dist') ?? path.join(ROOT, 'dist-ui'));

// Claude Code's picker as Canopy offers it today (the Fable row already swapped to the name that follows the family).
// Claude Code marks the models that have Fast; Sonnet and Haiku do not.
const CLAUDE = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: 'Use the default model (currently Opus 5.5) · $5/$25 per Mtok', supportsFastMode: true },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus', description: 'Opus 5.5 · Best for everyday, complex tasks', supportsFastMode: true },
  { value: 'fable[1m]', resolvedModel: 'claude-fable-5-2', displayName: 'Fable', description: 'Fable 5.2 · Most capable for your hardest and longest-running tasks · $10/$50 per Mtok', supportsFastMode: true },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet', description: 'Sonnet 5.5 · Efficient for routine tasks' },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest for quick answers' },
];

/** The OpenAI rows main would hand the window, from the model list recorded off a real Codex. */
function recordedOpenai() {
  const lines = fs.readFileSync(path.join(ROOT, 'src/core/test/fixtures/codex-meta.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const asked = lines.find((l) => l.dir === 'out' && l.msg.method === 'model/list');
  const answer = lines.find((l) => l.dir === 'in' && !l.msg.method && l.msg.id === asked.msg.id);
  return answer.msg.result.data.filter((m) => !m.hidden).map(codexModelInfo).map((m) => ({
    value: m.value, displayName: m.displayName, description: m.description, engine: 'codex', maker: 'openai', supportsEffort: m.supportsEffort,
    supportedEffortLevels: m.supportedEffortLevels, defaultEffort: m.defaultEffort, supportsFastMode: m.supportsFastMode, isDefault: m.isDefault,
  }));
}

// Antigravity's picker as main would hand it out (models:list `google`): Gemini's own, and the Claude models a Google
// plan runs through Antigravity. Made up for the window (no list was recorded off a signed-in agy); agy's thinking
// levels are its effort.
const AGY = [
  ['gemini-4-neon', 'Gemini 4 Neon', 'Google’s most capable model for agentic coding', ['low', 'high'], 'high', true],
  ['gemini-4-carbon', 'Gemini 4 Carbon', 'Fast and capable for everyday work', ['low', 'high'], 'high', false],
  ['gemini-3.8-flash', 'Gemini 3.8 Flash', 'Fastest for quick answers', ['low', 'high'], 'low', false],
  ['claude-opus-5-5', 'Claude Opus 5.5', 'Anthropic’s model, on your Google plan', ['low', 'medium', 'high'], 'high', false],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5', 'Anthropic’s model, on your Google plan', ['low', 'medium', 'high'], 'medium', false],
].map(([value, displayName, description, levels, defaultEffort, isDefault]) => ({
  value, displayName, description, engine: 'antigravity', maker: 'google', supportsEffort: true, supportedEffortLevels: levels, effortsKnown: true, defaultEffort, supportsFastMode: false, isDefault,
}));

// What `agy models` lists on a Google Cloud project (agy 1.5.29): the level is a separate option on the base id, and
// Orchestrator has none. No Claude or GPT model is offered. Names and blurbs are made up for the window.
const AGY_CLOUD = [
  ['gemini-4-neon', 'Gemini 4 Neon', 'Google’s most capable model for agentic coding', ['low', 'medium', 'high', 'xhigh'], 'high', true],
  ['gemini-4-carbon', 'Gemini 4 Carbon', 'Fast and capable for everyday work', ['low', 'medium', 'high'], 'high', false],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'Quick and light', ['low', 'medium', 'high'], 'high', false],
  ['gemini-4-argon', 'Gemini 4 Argon', 'Balanced for long tasks', ['low', 'medium', 'high'], 'high', false],
  ['gemini-3.8-flash', 'Gemini 3.8 Flash', 'Fastest for quick answers', ['low', 'medium', 'high'], 'low', false],
  ['gemini-3.7-flash', 'Gemini 3.7 Flash', 'Fast, an earlier Flash', ['low', 'medium', 'high'], 'low', false],
  ['gemini-3.6-flash', 'Gemini 3.6 Flash', 'Fast, an earlier Flash', ['low', 'medium', 'high'], 'low', false],
  ['gemini-3.1-pro', 'Gemini 3.1 Pro', 'Deeper reasoning, a little slower', ['low', 'high'], 'high', false],
  ['gemini-pro-orchestrator', 'Orchestrator', 'Plans the work and hands it to other models', [], null, false],
].map(([value, displayName, description, levels, defaultEffort, isDefault]) => ({
  value, displayName, description, engine: 'antigravity', maker: 'google', supportsEffort: levels.length > 0, supportedEffortLevels: levels, effortsKnown: true, defaultEffort, supportsFastMode: false, isDefault,
}));

// Runs in the page, before the window's own code. Everything it needs comes in as `data`.
function bridge(data) {
  const q = new URLSearchParams(location.search);
  const paperWorkspace = ['themes', 'paper-dark'].includes(q.get('mock'));
  const put = (key, param) => { const v = q.get(param); if (v) { try { JSON.parse(v); localStorage.setItem(key, v); } catch { /* not JSON: leave it */ } } else localStorage.removeItem(key); };
  put('canopy.choices', 'choices');
  put('canopy.models', 'models');
  if (q.get('theme')) localStorage.setItem('canopy.theme', q.get('theme')); else localStorage.removeItem('canopy.theme');
  localStorage.removeItem('canopy.ui');
  if (q.has('playground')) {
    localStorage.setItem('canopy.ui', JSON.stringify({ view: 'playground', sidebar: false }));
    localStorage.setItem('canopy.playground', q.get('playground'));
  }

  const codexState = q.get('codex') || 'ok';
  const groups = {
    claude: q.get('claude') === 'none' ? [] : data.claude,
    openai: codexState === 'ok' ? data.openai : [],
    codex: codexState === 'missing' ? { installed: false, signedIn: null, version: null, method: null }
      : codexState === 'signedout' ? { installed: true, signedIn: false, version: '0.153.4', method: null }
      : codexState === 'silent' ? { installed: true, signedIn: null, version: '0.153.4', method: null }
      : { installed: true, signedIn: true, version: '0.153.4', method: q.get('method') || 'apiKey' },
  };
  // Antigravity, as &agy says (left out: not on this Mac).
  let agyState = ['signedin', 'signedout', 'update', 'old', 'cloud'].includes(q.get('agy')) ? q.get('agy') : null;
  const agyIn = () => !!agyState && agyState !== 'signedout';
  const agyInfo = () => (agyState ? { installed: true, signedIn: agyIn(), version: agyState === 'old' ? '1.5.12' : '1.5.29', method: agyIn() ? 'oauth-personal' : null, plan: agyIn() ? (agyState === 'cloud' ? 'Google Cloud' : 'Google AI Pro') : null } : { installed: false, signedIn: null, version: null, method: null, plan: null });
  groups.google = agyIn() ? (agyState === 'cloud' ? data.googleCloud : data.google) : [];
  groups.antigravity = agyInfo();
  const wantCodex = q.get('chat') === 'codex' && groups.openai.length > 0;
  const wantAgy = q.get('chat') === 'antigravity' && groups.google.length > 0;
  const started = q.get('started') === '1';
  if (wantCodex && !q.get('choices')) localStorage.setItem('canopy.choices', JSON.stringify({ engine: 'codex' }));
  if (wantAgy && !q.get('choices')) localStorage.setItem('canopy.choices', JSON.stringify({ engine: 'antigravity' }));

  const listeners = {};
  const on = (channel) => (cb) => { (listeners[channel] ??= new Set()).add(cb); return () => listeners[channel].delete(cb); };
  const fire = (channel, ...args) => { for (const cb of listeners[channel] ?? []) cb(...args); };
  const runs = new Map(); // the stand-in runs going: id -> their timers
  const calls = [];
  const sid = 'harness-chat';
  const sessionId = started ? '11111111-2222-4333-8444-555555555555' : null;
  const cwd = '/tmp/harness-project';
  let engine = wantCodex ? 'codex' : wantAgy ? 'antigravity' : 'claude';
  // Open in another app, in main's own words (src/codex-held.mjs): { [chat id]: { app, line, text } }.
  const heldBy = (app) => (app && sessionId ? { [sessionId]: { app, line: data.held.line.replace('{app}', app), text: data.held.text.replace('{app}', app) } } : {});
  let held = wantCodex ? heldBy(q.get('held')) : {};
  const other = { id: '99999999-2222-4333-8444-555555555555', title: 'Fix the flaky upload test', updated: Date.now() - 3600000, branch: 'main', cwd, named: true, engine: 'codex', preview: 'The test waits for the upload to finish now.' };

  // Usage stats, as main would answer (src/telemetry): a status that follows the switch and the name, and the events
  // recorded to be sent, with what the window itself counts added on top as it happens.
  const statsMode = q.get('stats');
  const cantSend = statsMode === 'blocked';
  const stats = {
    enabled: statsMode !== 'off', name: 'Sam Rivera', installId: '5b0c8f4e-7a1d-4c2b-9e3f-1d2a3b4c5d6e', endpoint: true,
    queued: cantSend ? 0 : 3, lastSentAt: cantSend ? null : Date.now() - 120000, noticeShown: statsMode !== 'new' && !cantSend,
    blocked: cantSend ? 'automated' : null, sending: statsMode !== 'off' && !cantSend,
  };
  const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
  const sent = statsMode === 'empty' ? [] : [
    { event: 'reply_finished', ts: minutesAgo(4), props: { engine: 'claude', model: 'claude-opus-5-5', secs: 42.5, tools_n: 6, tools_bash: 2, tools_edit: 3, tools_read: 1, outcome: 'done', background: false } },
    { event: 'widget', ts: minutesAgo(4), props: { kind: 'table', action: 'shown' } },
    { event: 'permission_answered', ts: minutesAgo(5), props: { engine: 'claude', tool_kind: 'bash', answer: 'allow' } },
    { event: 'message_sent', ts: minutesAgo(5), props: { engine: 'claude', model: 'claude-opus-5-5', length: 'medium', images_n: 1, files_n: 0, queued: false } },
    { event: 'chat_started', ts: minutesAgo(7), props: { engine: 'claude', model: 'claude-opus-5-5', mode: 'acceptEdits', effort: 'high', has_folder: true, kind: 'new' } },
    { event: 'extension_added', ts: minutesAgo(40), props: { type: 'connector', name: 'custom' } },
    { event: 'error', ts: minutesAgo(70), props: { where: 'ui', fingerprint: '9f2c41d07ab35e18', type: 'TypeError', message: 'Cannot read properties of undefined (reading <q>)', count: 2 } },
    { event: 'day_summary', ts: minutesAgo(540), props: { date: '2026-11-15', baseline: false, msgs_claude_canopy: 41, chats_claude_canopy: 6, msgs_claude_terminal: 12, chats_claude_terminal: 3, msgs_codex_canopy: 8, chats_codex_canopy: 2, canopy_active_min: 134, canopy_stops: 3, canopy_images: 4, canopy_long_waits: 1, projects_n: 3 } },
    { event: 'app_opened', ts: minutesAgo(542), props: { os_version: '26.1', arch: 'arm64', cc_version: '2.5.0', codex_version: '0.153.4', claude_found: true, claude_signed_in: true, codex_found: true, codex_signed_in: true, first_run: false } },
    { event: 'milestone', ts: minutesAgo(4320), props: { step: 'first_reply' } },
  ];
  const told = (name, args) => calls.push({ name: `telemetry.${name}`, args });
  const statsChanged = (patch) => { Object.assign(stats, patch); fire('telemetry:status', { ...stats }); return { ...stats }; };
  const telemetry = !statsMode ? undefined : {
    track: async (event, props) => { told('track', [event, props]); if (stats.enabled && statsMode !== 'empty') sent.unshift({ event, ts: new Date().toISOString(), props: props ?? {} }); },
    status: async () => ({ ...stats }),
    set: async (patch) => { told('set', [patch]); return statsChanged({ ...(typeof patch?.enabled === 'boolean' && { enabled: patch.enabled, sending: patch.enabled && !cantSend }), ...(typeof patch?.name === 'string' && { name: patch.name.replace(/[^\p{L}\p{M} .'-]/gu, '').trim() }) }); },
    recent: async () => sent.slice(0, 200),
    noticeShown: async () => { told('noticeShown', []); statsChanged({ noticeShown: true }); },
    noticeUp: async () => { told('noticeUp', []); },
    onStatus: on('telemetry:status'),
  };

  const moreTitles = ['Fix the flaky upload test', 'Telemetry events', 'Ship the release notes', 'Find team call files', 'Usage pricing for Codex', 'Onboarding mock', 'Memory notes', 'Sidebar row sizes', 'Steering keeps the turn'];
  const moreChats = Array.from({ length: Math.max(0, Math.min(40, Number(q.get('chats')) || 0)) }, (_, i) => ({
    id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`, title: moreTitles[i % moreTitles.length] + (i >= moreTitles.length ? ` ${Math.floor(i / moreTitles.length) + 1}` : ''),
    updated: Date.now() - (i + 1) * 600000, branch: 'main', cwd: i % 3 === 2 ? '/tmp/harness-other' : cwd, named: true,
  }));
  const history = started ? [
    { kind: 'user-text', text: 'Rename the helper and update its two callers.', at: Date.now() - 60000, history: true },
    { kind: 'assistant-text', text: q.get('reply') ?? 'Done. The helper is now `readRows`, and both callers use the new name.', at: Date.now() - 50000, history: true },
  ] : [];
  if (started && q.has('turns')) {
    const count = Math.max(1, Math.min(200, Number(q.get('turns')) || 1));
    history.splice(0, history.length, ...Array.from({ length: count }, (_, i) => [
      { kind: 'user-text', text: `Review helper ${i + 1} and its callers.`, at: Date.now() - (count - i) * 60000, history: true },
      { kind: 'assistant-text', text: `### Helper ${i + 1}\n\nThe callers now use \`readRows\`.\n\n- Preserves the existing return type.\n- Handles missing entries.\n\n\`\`\`ts\nexport const readRows = (rows: string[]) => rows.filter(Boolean);\n\`\`\``, at: Date.now() - (count - i) * 60000 + 1000, history: true },
    ]).flat());
  }
  // &peers=1 (with &started=1): this chat messaged a Codex chat and it answered (message_chat, src/core/message-chat.mjs),
  // long enough that the exchange folds and one message is cut to two lines; &peers=failed: the last send did not arrive.
  if (started && q.has('peers')) {
    const t = Date.now() - 600000;
    const codex = { origin: 'peer', from: 'Audit Canopy for release readiness', fromChat: '22222222-3333-4444-8555-666666666666', fromEngine: 'codex', images: 0, documents: 0 };
    const send = (id, at, message, result, isError = false) => [
      { kind: 'tool-start', id, name: 'mcp__canopy_chats__message_chat', input: { chat: codex.fromChat, message }, at, history: true },
      { kind: 'tool-result', id, content: result, isError, at: at + 500, history: true },
    ];
    const ok = 'Delivered to "Audit Canopy for release readiness" [id 22222222-3333-4444-8555-666666666666].';
    history.splice(0, history.length,
      { kind: 'user-text', text: 'Tell the audit chat what we just fixed so it does not redo it.', at: t, history: true },
      { kind: 'assistant-text', text: 'I\'ll message the Codex chat that\'s running the release audit.', at: t + 2000, history: true },
      ...send('pm-1', t + 3000, 'Before you audit: main is at b551c76 and still on 0.1.5. I just fixed the update check, so skip src/core/upkeep.mjs.', ok),
      ...send('pm-2', t + 4000, 'Tell me anything that blocks a 0.1.6 build.', ok),
      ...send('pm-2b', t + 5000, 'And skip the Windows files under src/win/, they are mid-port.', ok),
      ...send('pm-2c', t + 6000, 'Ping me here when you have the list.', ok),
      ...send('pm-2d', t + 7000, 'One more: whats-new.json is yours to edit.', ok),
      { kind: 'assistant-text', text: 'Sent. I\'ll pick up its list when it answers.', at: t + 8000, history: true },
      { kind: 'user-text', text: 'Got it, skipping upkeep.', at: t + 90000, history: true, ...codex },
      { kind: 'assistant-text', text: 'Codex is on it.', at: t + 95000, history: true },
      { kind: 'user-text', text: 'Full audit so far:\n1. Codex install check fails without ~/.codex/config.toml.\n2. The Antigravity release card title overflows below 420px.\n3. The DMG background is still the 0.1.4 artwork.\n4. whats-new.json lists a feature that was pulled.\n5. The notarization step logs the Apple ID in plain text. Want me to fix them or just list them?', at: t + 120000, history: true, ...codex },
      ...send('pm-3', t + 130000, 'Fix 1, 2 and 5. Leave the artwork to me.', q.get('peers') === 'failed'
        ? 'Not delivered to "Audit Canopy for release readiness": it is open in the terminal view right now. Ask the user to pass it on themselves.' : ok, q.get('peers') === 'failed'),
      { kind: 'assistant-text', text: 'Codex has the three fixes. I\'ll keep going on the port.', at: t + 140000, history: true },
    );
  }
  // &preview=1 (with &started=1): two turns that wrote and then reworked case-study.pdf (renderer/src/lib/preview.ts).
  if (started && q.has('preview')) {
    const t = Date.now() - 300000;
    history.splice(0, history.length,
      { kind: 'user-text', text: 'Turn my notes into a one-page case write-up, as a PDF.', at: t, history: true },
      { kind: 'assistant-text', text: 'Done: `case-study.pdf` has the situation, the sizing, three options and a recommendation.', at: t + 40000, history: true },
      { kind: 'user-text', text: 'Make the recommendation punchier. Lead with the answer.', at: t + 120000, history: true },
      { kind: 'assistant-text', text: 'The recommendation in `case-study.pdf` now leads with the answer and gives the three reasons in one sentence.', at: t + 160000, history: true });
  }
  const previewStub = !q.has('preview') ? null : (() => {
    const base = Date.now() - 300000;
    const versions = [1, 2].map((n) => ({ mtime: base + n * 100000, file: `/Users/test/Documents/case-study-v${n}.pdf`, url: `${location.origin}/__sample/case-v${n}.pdf`, frame: `${location.origin}/__sample/case-v${n}.pdf` }));
    return {
      files: async (list) => list.filter((x) => /case-study\.pdf$/.test(x.path)).map(() => ({ path: '/Users/test/Documents/case-study.pdf', name: 'case-study.pdf', kind: 'pdf', mtime: versions[1].mtime, size: 20000, fresh: true, made: false })),
      versions: async () => versions,
      office: async () => null, text: async () => null, watch: async () => true,
      onChanged: on('preview.onChanged'),
    };
  })();
  // &switched=1 (with &started=1): the chat switched maker after its first turn, and went on there (src/handoffs.mjs).
  if (started && q.has('switched')) {
    const at = Date.now() - 40000;
    const to = engine === 'codex' ? { engine: 'codex', model: 'GPT-6.1 Sol' } : engine === 'antigravity' ? { engine: 'antigravity', model: 'Gemini 4 Neon' } : { engine: 'claude', model: 'Opus 5.5' };
    const from = engine === 'claude' && q.get('switched') === 'antigravity' ? { engine: 'antigravity', model: 'Gemini 4 Neon' } : engine === 'codex' || engine === 'antigravity' ? { engine: 'claude', model: 'Opus 5.5' } : { engine: 'codex', model: 'GPT-6.1 Sol' };
    history.push(
      { kind: 'handoff', dir: 'switch', at, from: { id: 'harness-before', ...from }, to: { id: sessionId, ...to } },
      { kind: 'user-text', text: 'Add a test for the new name too.', at: at + 1000, uuid: 'u-after', history: true },
      { kind: 'assistant-text', text: 'Added one: `readRows` drops the empty rows and keeps the order.', at: at + 5000, history: true },
    );
  }
  // Canopy Memory (src/core/memory-store.mjs), as main would answer: &memory=N notes, kept here for the page to
  // edit, delete and bring back. The chat on screen saved the first (new) and the second (it replaced a note).
  const memoryNotes = !q.has('memory') ? null : [
    ['me', null, 'Short answers', 'Keep final answers to 3 lines or fewer unless asked for more detail.', 'user-said'],
    ['project', cwd, 'Package manager', 'Uses pnpm, not npm. Run pnpm install and pnpm test:unit.', 'user-said'],
    ['project', cwd, 'Test command', 'Do not run pnpm test here: it includes the e2e suite, which hits staging. Use pnpm test:unit.', 'model-noticed'],
    ['me', null, 'Email sign-off', 'Sign emails as "Sam R." on its own line. No exclamation marks, no opening pleasantries.', 'user-said'],
    ['project', '/tmp/harness-other', 'Releases', 'Releases are cut from main with make ship, which tags and builds. Never by hand.', 'user-said'],
    ['me', null, 'Code comments', 'Do not add explanatory comments or docstrings to code. Keep a comment only when it explains a non-obvious why.', 'user-said'],
  ].slice(0, Math.max(0, Number(q.get('memory')) || 0)).map(([scope, project, title, text, source], i) => ({ id: `note0${i}`, title, text, scope, project, source, engine: i % 2 ? 'codex' : 'claude', created: Date.now() - (i + 1) * 86400000, updated: Date.now() - (i + 1) * 3600000, replaced: i === 1 ? 'Uses npm. Run npm install and npm test.' : null }));
  // A note the chat on screen removed (its forget row offers Undo): in memory's trash, as main keeps it.
  const forgotten = { id: 'note09', title: 'TypeScript first', text: 'Prefers TypeScript over JavaScript for any new file, in any project.', scope: 'me', project: null, source: 'user-said', engine: 'claude', created: Date.now() - 9 * 86400000, updated: Date.now() - 9 * 3600000, replaced: null };
  const memoryTrash = new Map(memoryNotes?.length >= 2 && started ? [[forgotten.id, forgotten]] : []);
  let memoryOn = true;
  let memoryBridge = q.get('bridge') === '1'; // native provider memory is opt-in
  const memory = memoryNotes && {
    get: async () => ({ on: memoryOn, bridge: memoryBridge }), set: async (on) => { memoryOn = !!on; return { on: memoryOn, bridge: memoryBridge }; },
    bridge: async (on) => { memoryBridge = !!on; return { on: memoryOn, bridge: memoryBridge }; },
    list: async () => ({ notes: [...memoryNotes], folder: '/Users/sam/Library/Application Support/Canopy/memory' }),
    state: async (id) => ({ note: memoryNotes.find((n) => n.id === id) ?? null, removed: memoryTrash.has(id), previous: id === 'note01' }),
    edit: async (id, patch) => { const n = memoryNotes.find((x) => x.id === id); if (!n) return { error: 'That note is gone.' }; Object.assign(n, { title: patch.title || n.title, text: patch.text || n.text, source: 'user-said', updated: Date.now() }); return { note: { ...n } }; },
    remove: async (id) => { const i = memoryNotes.findIndex((n) => n.id === id); if (i < 0) return { ok: false }; memoryTrash.set(id, memoryNotes.splice(i, 1)[0]); return { ok: true }; },
    restore: async (id) => { const n = memoryTrash.get(id); if (!n) return { note: null }; memoryTrash.delete(id); memoryNotes.unshift(n); return { note: n }; },
    revert: async (id) => ({ note: memoryNotes.find((n) => n.id === id) ?? null }),
  };
  if (memoryNotes?.length >= 2 && started) {
    const at = Date.now() - 40000;
    history.push(
      { kind: 'user-text', text: 'One thing before we go on: in this repo we use pnpm, not npm. And keep your final answers to 3 lines.', at, history: true },
      { kind: 'tool-start', id: 'toolu_mem1', name: 'mcp__canopy_memory__remember', input: { title: 'Short answers', note: memoryNotes[0].text, scope: 'me', source: 'user-said' }, at: at + 1000, history: true },
      { kind: 'tool-result', id: 'toolu_mem1', content: `Saved to memory [id ${memoryNotes[0].id}]: "Short answers", about the user.`, isError: false, at: at + 1100, history: true },
      { kind: 'tool-start', id: 'toolu_mem2', name: 'mcp__canopy_memory__remember', input: { title: 'Package manager', note: memoryNotes[1].text, scope: 'project', source: 'user-said' }, at: at + 1200, history: true },
      { kind: 'tool-result', id: 'toolu_mem2', content: `Updated in memory [id ${memoryNotes[1].id}]: "Package manager", about this project (harness). It replaced: "${memoryNotes[1].replaced}". It is kept here for every later chat, so do not also write it to a memory file.`, isError: false, at: at + 1300, history: true },
      { kind: 'tool-start', id: 'toolu_mem3', name: 'mcp__canopy_memory__recall', input: { query: 'test command' }, at: at + 1400, history: true },
      { kind: 'tool-result', id: 'toolu_mem3', content: '## Test command [id note02]\nthis project · an earlier chat confirmed it · 2026-11-19\nDo not run pnpm test here.', isError: false, at: at + 1500, history: true },
      { kind: 'assistant-text', text: 'Got it: pnpm from here on, and short answers.', at: at + 2000, history: true },
      { kind: 'turn-end', subtype: 'success', isError: false, at: at + 2100, history: true },
      { kind: 'user-text', text: 'That note about me preferring TypeScript is wrong, I never said that. Get rid of it.', at: at + 3000, history: true },
      { kind: 'tool-start', id: 'toolu_mem4', name: 'mcp__canopy_memory__forget', input: { note: 'TypeScript first' }, at: at + 4000, history: true },
      { kind: 'tool-result', id: 'toolu_mem4', content: `Removed from memory [id ${forgotten.id}]: "${forgotten.title}". It said: "${forgotten.text}". Later chats no longer start with it.`, isError: false, at: at + 4100, history: true },
      { kind: 'assistant-text', text: 'Removed. Later chats will not start with it.', at: at + 5000, history: true },
      { kind: 'turn-end', subtype: 'success', isError: false, at: at + 5100, history: true },
    );
  }
  /** What a chat says about itself once it is open: Claude lists its models, an OpenAI chat names its model and effort. */
  const hello = (permissionMode = 'default') => {
    if (engine === 'codex' || engine === 'antigravity') {
      const list = engine === 'codex' ? groups.openai : groups.google;
      const row = list.find((m) => m.isDefault) ?? list[0];
      // agy reports its own commands (available_commands_update); Codex's are Canopy's own.
      const commands = engine === 'antigravity' ? [{ name: 'compress', description: 'Summarize the conversation so far', argumentHint: '' }, { name: 'memory', description: 'Show or add to what Antigravity remembers', argumentHint: '' }] : [];
      fire('session:event', { kind: 'init', sid, engine, sessionId, model: row?.value ?? null, effort: row?.defaultEffort ?? null, permissionMode });
      fire('session:event', { kind: 'meta', sid, engine, sessionId, model: row?.value ?? null, effort: row?.defaultEffort ?? null, commands });
    } else {
      fire('session:event', { kind: 'init', sid, sessionId, model: 'claude-opus-5-5', permissionMode: 'default' });
      fire('session:event', { kind: 'meta', sid, sessionId, models: groups.claude, commands: [] });
    }
  };

  // Nobody signed in to Claude Code now, though a login worked here once: the window opens, as it does in the app.
  const neverClaude = ['never', 'missing'].includes(q.get('claude'));
  const signedOut = q.get('claude') === 'signedout' || neverClaude;
  // &queue=N: messages waiting behind a working chat's turn, in the order they go out.
  const queued = Array.from({ length: Number(q.get('queue')) || 0 }, (_, i) => ({ id: i + 1, text: ['also check the restart card', 'then fix the model chip', 'and write the tests', 'ship it'][i % 4], images: [] }));
  let queueV = 1;
  // A screenshot `look` took, for widgets that show one (<canopy-shot>, <canopy-review>): ref "look-demo" is a landing
  // page drawn here on a canvas, with the element map look records; any other ref has no shot, as main would say.
  const demoShot = () => {
    const W = 1280, H = 800;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const elements = [];
    const el = (x, y, w, h, tag, text, role = null, selector = null) => elements.push({ x, y, w, h, tag, role, text, selector });
    g.fillStyle = '#0f1a14'; g.fillRect(0, 0, W, H);
    el(0, 0, W, H, 'body', '');
    g.font = '600 17px -apple-system, system-ui, sans-serif'; g.fillStyle = '#eef5f0'; g.fillText('Canopy', 110, 58); el(110, 40, 70, 24, 'a', 'Canopy', 'link', 'header > a.logo');
    g.font = '17px -apple-system, system-ui, sans-serif'; g.fillStyle = '#a9c4b3';
    [['Features', 930], ['Pricing', 1020], ['Docs', 1100]].forEach(([t, x]) => { g.fillText(t, x, 58); el(x, 40, 70, 24, 'a', t, 'link', `nav a[href="/${t.toLowerCase()}"]`); });
    g.font = '600 76px -apple-system, system-ui, sans-serif'; g.fillStyle = '#eef5f0';
    g.fillText('Calm software for people', 110, 230); g.fillText('who build with AI, every day.', 110, 312);
    el(110, 168, 980, 164, 'h1', 'Calm software for people who build with AI, every day.', null, 'main h1');
    g.font = '24px -apple-system, system-ui, sans-serif'; g.fillStyle = '#a9c4b3'; g.fillText('Every Claude Code and Codex chat in one window.', 110, 380);
    el(110, 356, 560, 32, 'p', 'Every Claude Code and Codex chat in one window.', null, 'main p.lede');
    const pill = (x, w, fill, stroke, text, color) => { g.beginPath(); g.roundRect(x, 420, w, 56, 28); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.stroke(); } g.font = '500 19px -apple-system, system-ui, sans-serif'; g.fillStyle = color; g.fillText(text, x + 28, 455); };
    pill(110, 230, '#eef5f0', null, 'Download for Mac', '#0f1a14'); el(110, 420, 230, 56, 'a', 'Download for Mac', 'button', 'a.download');
    pill(356, 200, null, '#3d5a49', 'Watch the tour', '#eef5f0'); el(356, 420, 200, 56, 'button', 'Watch the tour', null, 'button.tour');
    el(100, 410, 470, 76, 'div', 'Download for Mac Watch the tour', null, 'main .actions');
    ['Triage, not tabs', 'Every account', 'Nothing to learn'].forEach((t, i) => { const x = 110 + i * 360; g.fillStyle = '#16261d'; g.beginPath(); g.roundRect(x, 600, 340, 140, 18); g.fill(); g.font = '20px -apple-system, system-ui, sans-serif'; g.fillStyle = '#eef5f0'; g.fillText(t, x + 26, 646); el(x, 600, 340, 140, 'article', t, null, `.features article:nth-child(${i + 1})`); });
    return { data: c.toDataURL('image/jpeg', 0.9), width: W, height: H, url: 'http://localhost:3000/', elements };
  };
  // Side questions (/btw), as src/core/side-questions.mjs answers them: pending, then an answer (or an error).
  const sideChats = new Map();
  const sideAnswer = (question) => /\blong\b/i.test(question)
    ? ['It depends on where you sign in.', '', '1. **Claude subscription.** Pro or Max, through the browser. Usage counts against the plan.',
      '2. **Console API key.** Billed per use, with a spend limit you set.', '3. **Codex.** A ChatGPT sign-in, or an OpenAI API key.', '',
      'Each chat keeps the account it started with, so two chats can run on different accounts side by side.', '',
      'Switching an account in Settings changes new chats only. A chat that is running keeps going on the account it had.'].join('\n')
    : 'Both work. A Claude account signs in through the browser, and an API key from the Console is billed per use. Codex takes a ChatGPT sign-in or an OpenAI key.';
  const sideQuestion = async ({ engine: e, sessionId: s, action, question }) => {
    const key = `${e}:${s}`;
    const entry = sideChats.get(key) ?? { view: { version: 0, history: [], pending: null, error: null }, timer: 0 };
    sideChats.set(key, entry);
    const publish = (patch) => {
      entry.view = { ...entry.view, ...patch, version: entry.view.version + 1 };
      fire('onSideQuestion', { engine: e, sessionId: s, view: entry.view });
      return entry.view;
    };
    if (action === 'read') return entry.view;
    if (action === 'cancel' || action === 'clear') { clearTimeout(entry.timer); return publish({ pending: null, error: null, ...(action === 'clear' && { history: [] }) }); }
    if (entry.view.pending) return { error: 'A side question is already running.' };
    entry.timer = setTimeout(() => publish(/fail/i.test(question)
      ? { pending: null, error: { question, message: 'The side question timed out.' } }
      : { pending: null, history: [...entry.view.history, { question, response: sideAnswer(question) }].slice(-20) }), Number(q.get('sideDelay')) || 1600);
    return publish({ pending: question, error: null });
  };
  const known = {
    dev: q.get('dev') !== '0',
    sideQuestion, // the Playground and ?mock= exist only in a run from source
    // Settings → Chats → Import past chats: a few of each tool's chats (Antigravity's while agy is here, as main counts them).
    previewChatImport: async (day, archived) => { calls.push({ name: 'previewChatImport', args: [day, archived] }); return { token: 'harness-import', counts: { claude: 12, codex: 4, ...(agyState && { antigravity: 3 }), existing: 2 }, issues: [] }; },
    importChats: async (token) => { calls.push({ name: 'importChats', args: [token] }); return { added: agyState ? 19 : 16 }; },
    widgetShot: async (sessionId, ref) => { calls.push({ name: 'widgetShot', args: [sessionId, ref] }); await new Promise((r) => setTimeout(r, 500)); return ref === 'look-demo' ? demoShot() : null; },
    init: async () => ({ claudePath: q.get('claude') === 'missing' ? null : '/usr/local/bin/claude', version: '2.5.0 (Claude Code)', auth: { loggedIn: !signedOut, method: signedOut ? null : 'claude.ai', org: null }, everSignedIn: !neverClaude, accounts: accountsNow, // as main sends them with app:init
      lastFolder: cwd, userName: 'Sam', chatsDir: '/tmp/harness-chats', home: '/tmp',
      appVersion: '0.0.1', claudeDir: '/Users/sam/.claude', codexDir: '/Users/sam/.codex', codexPath: codexState === 'missing' ? null : '/opt/homebrew/bin/codex', codexVersion: groups.codex.version,
      ...(agyState && { agyPath: '/Users/sam/.local/bin/agy', agyVersion: groups.antigravity.version, agySignedIn: agyIn(), agyDir: '/Users/sam/.gemini', ...(agyState === 'cloud' && { agyVia: 'cloud', agyProject: 'sample-antigravity' }) }) }),
    recheck: async () => known.init(),
    attach: async () => q.has('playground') || paperWorkspace || queued.length ? { sid, cwd, engine, sessionId, busy: queued.length > 0, settings: {}, history: paperWorkspace ? history : [], pending: [], queue: queued, queueV: 1 } : null,
    listSessions: async () => (sessionId ? [{ id: sessionId, title: 'Rename the helper', updated: Date.now(), branch: 'main', cwd, named: true, ...(engine !== 'claude' && { engine }) }, ...(q.get('held') ? [other] : []), ...moreChats] : []),
    listProjects: async () => [cwd],
    listFiles: async () => [],
    gitInfo: async () => ({ branch: 'main' }),
    mcpStatus: async () => [],
    // A start Codex refused leaves the chat marked as gone wrong: a row that is held must not show that.
    chatsList: async () => (q.get('held') && sessionId ? [{ sid, sessionId, cwd, state: 'idle', unread: false, helpers: 0, active: true, failed: true, line: 'Codex could not start: thread already has an active writer', engine: 'codex' }] : []),
    heldChats: async () => held,
    onHeldChats: on('codex:held'),
    homeList: async () => [],
    // Home's Today strip: a made-up day, busy now and then from 9 o'clock until now.
    homeDay: async () => {
      const since = new Date().setHours(0, 0, 0, 0), slot = 15 * 60_000;
      const slots = Array.from({ length: 96 }, (_, k) => {
        const at = since + k * slot, on = at < Date.now() && k >= 36 && k % 3 !== 0;
        return on ? { busy: (4 + (k * 7) % 11) * 60_000, cost: 2 + (k % 5) * 1.75, chats: 1 + (k % 3) } : { busy: 0, cost: 0, chats: 0 };
      });
      return { since, slot, busy: slots.reduce((n, x) => n + x.busy, 0), cost: slots.reduce((n, x) => n + x.cost, 0), chats: 11, slots };
    },
    context: async () => null,
    models: async () => groups,
    onModelsChanged: on('models:changed'),
    onEngineUpdated: on('engine:updated'),
    onEvent: on('session:event'),
    // Run in the chat: nothing runs. A run prints what a sign-in would, a line at a time, then ends (exit 0), or
    // exits 1 when the command has "fail" in it. Typing is echoed; Stop ends it at once.
    run: {
      start: async (id, opts) => {
        const lines = ['\x1b[2m$ ' + opts.code + '\x1b[0m', 'Opening your browser to sign in…', 'Waiting for you to authorize…', '\x1b[32m✓\x1b[0m Signed in.'];
        const timers = lines.map((l, i) => setTimeout(() => fire('run:data', { id, data: l + '\r\n' }), 300 + i * 500));
        timers.push(setTimeout(() => { runs.delete(id); fire('run:exit', { id, exitCode: /fail/.test(opts.code) ? 1 : 0, signal: null }); }, 300 + lines.length * 500));
        runs.set(id, timers);
        return { ok: true };
      },
      input: (id, data) => fire('run:data', { id, data: data === '\r' ? '\r\n' : data }),
      resize: () => {},
      stop: async (id) => { (runs.get(id) ?? []).forEach(clearTimeout); runs.delete(id); fire('run:exit', { id, exitCode: 129, signal: 1 }); return { ok: true }; },
      onData: on('run:data'),
      onExit: on('run:exit'),
    },
    open: async (dir, resume, opts) => {
      // A new chat follows the maker asked for, as main does; with no Codex to run it, it is a Claude chat.
      if (!resume && opts && typeof opts === 'object' && 'engine' in opts) engine = opts.engine === 'codex' && groups.openai.length ? 'codex' : opts.engine === 'antigravity' && groups.google.length ? 'antigravity' : 'claude';
      else if (!resume && calls.filter((c) => c.name === 'open').length > 1) engine = 'claude';
      const mode = engine !== 'claude' ? opts?.permissionMode ?? 'default' : 'default';
      setTimeout(() => hello(mode), 30);
      return { ok: true, sid, engine, history, defaults: { mode }, held: (resume && held[resume]) || null };
    },
    set: async () => ({ ok: true }),
    send: async () => ({ ok: true }),
    queue: async () => ({ ok: true, queue: [], v: 1 }),
    unqueue: async () => ({ ok: true, queue: [], v: 2, removed: true }),
    requeue: async (id, to) => { const i = queued.findIndex((m) => m.id === id); if (i >= 0) { const [m] = queued.splice(i, 1); queued.splice(to, 0, m); } return { ok: true, moved: i >= 0, queue: queued.slice(), v: ++queueV }; },
    setTheme: async () => null,
  };
  // Settings → Codex → Computer use (src/computer-use.mjs), as main would answer: &cu=on|off|missing (default on).
  const cu = q.get('cu') || 'on';
  const cuStatus = () => ({
    installed: cu !== 'missing', version: cu === 'missing' ? null : '26.1111.1001923', on: cu !== 'off', state: cu,
    line: cu === 'on' ? 'On' : cu === 'off' ? 'Turned off in Codex' : 'Not set up yet. Codex installs it the first time you use it in the Codex app.',
    apps: { any: true, listed: [] },
    permissions: [
      { key: 'accessibility', label: 'Accessibility', detail: 'So it can click and type in your apps', needed: true },
      { key: 'screen', label: 'Screen & System Audio Recording', detail: 'So it can see the app it is working in', needed: true },
      { key: 'automation', label: 'Automation', detail: 'Only to send messages you approve', needed: false },
    ],
  });
  const computerUse = { status: async () => cuStatus(), openPane: async () => ({ ok: true }), turnOn: async () => ({ ok: true, status: { ...cuStatus(), on: true, state: 'on', line: 'On' } }), openCodexApp: async () => ({ ok: true }) };
  // Canopy's upkeep (src/core/upkeep.mjs), as main would answer: Codex as &up says, Claude Code as &claudeUp says.
  const upMode = q.get('up') || 'current';
  const checked = Date.now() - 5 * 60000;
  const upkeepOf = (version, mode, { drift = q.get('drift'), needs = '0.160.0', before = '0.152.0' } = {}) => ({
    autoUpdate: mode !== 'manual', blockedBy: null, version, engineVersion: mode === 'behind' ? needs : version, behind: mode === 'behind',
    doing: mode === 'updating' ? 'updating' : null,
    lastCheck: { at: checked, result: mode === 'failed' ? 'failed' : mode === 'updated' ? 'updated' : 'current', version, detail: mode === 'failed' ? 'the download did not finish' : null, reason: 'schedule' },
    lastUpdate: mode === 'updated' ? { at: checked, from: before, to: version } : null,
    fixups: [],
    drift: drift ? [
      { label: 'item/reasoningSummary', keys: ['summary'], version, at: Date.now() - 3 * 3600000, count: 4 },
      { label: 'thread/compacted', keys: [], version, at: Date.now() - 26 * 3600000, count: 1 },
    ] : [],
  });
  // A row Claude Code pins to an older release, and the one Canopy offers instead (src/core/upkeep.mjs `fixups`).
  const fixups = q.get('fixups') ? [{ from: 'claude-fable-5-1', was: '5.1', is: '5.2', to: { value: 'fable[1m]', displayName: 'Fable', resolvedModel: 'claude-fable-5-2' } }] : [];
  const agyUpkeep = () => (!agyState ? null : agyState === 'old' ? { ...upkeepOf('1.5.12', 'behind', { drift: null, needs: '1.5.22' }), lastCheck: { at: Date.now() - 2 * 60000, result: 'current', version: '1.5.12', detail: null, reason: 'launch' } }
    : upkeepOf('1.5.29', agyState === 'update' ? 'updating' : q.get('agyUp') || 'current', { drift: null }));
  let upkeepNow = { ...upkeepOf('2.5.0', q.get('claudeUp') || 'current', { drift: q.get('claudeDrift'), needs: '2.6.0', before: '2.4.0' }), fixups, codex: codexState === 'missing' ? null : upkeepOf('0.153.4', upMode), antigravity: agyUpkeep() };
  const quiet = { upkeep: {
    status: async () => upkeepNow, check: async () => upkeepNow, clearDrift: async () => upkeepNow, onStatus: on('upkeep:status'),
    setAuto: async (v, which) => { upkeepNow = which === 'codex' || which === 'antigravity' ? { ...upkeepNow, [which]: upkeepNow[which] && { ...upkeepNow[which], autoUpdate: !!v } } : { ...upkeepNow, autoUpdate: !!v }; fire('upkeep:status', upkeepNow); return upkeepNow; },
  } };
  // Canopy's own updates (src/core/app-update.mjs). Pressing a button moves the state on the way main would.
  const mustUpdate = { version: '0.1.2', message: 'This update fixes sign-in. Restart to continue.' };
  const UPDATES = {
    current: {}, ready: { available: '0.1.1', ready: '0.1.1' }, offered: { auto: false, available: '0.1.1' },
    downloading: { available: '0.1.1', state: 'downloading', progress: 0.42 }, elsewhere: { available: '0.1.1', canInstall: false },
    failed: { available: '0.1.1', failed: '0.1.1' },
    required: { available: '0.1.2', ready: '0.1.2', required: mustUpdate },
    requiredDownloading: { available: '0.1.2', state: 'downloading', progress: 0.42, required: mustUpdate },
    requiredFailed: { available: '0.1.2', error: 'OFFLINE', required: mustUpdate },
    requiredElsewhere: { available: '0.1.2', canInstall: false, required: mustUpdate },
  };
  let updateNow = q.get('appUpdate') in UPDATES ? {
    supported: true, off: null, current: '0.1.0', auto: true, state: 'idle', progress: null, available: null, ready: null, required: null, error: null, failed: null,
    canInstall: true, lastCheck: { at: Date.now() - 12 * 60000, result: 'current' }, downloadUrl: 'https://github.com/KrishVazirani18/canopy/releases/latest/download/Canopy.dmg', notesUrl: 'https://github.com/KrishVazirani18/canopy/releases/tag/v0.2.0', note: null,
    ...UPDATES[q.get('appUpdate')],
  } : null;
  const setUpdate = (patch) => { updateNow = { ...updateNow, ...patch }; fire('app-update:status', updateNow); return updateNow; };
  if (updateNow) quiet.appUpdate = {
    status: async () => updateNow, onStatus: on('app-update:status'),
    check: async () => { calls.push({ name: 'appUpdate.check', args: [] }); await new Promise((r) => setTimeout(r, 600)); return setUpdate({ lastCheck: { at: Date.now(), result: updateNow.available ? 'available' : 'current' } }); },
    download: async () => { calls.push({ name: 'appUpdate.download', args: [] }); setUpdate({ state: 'downloading', progress: 0.1 }); await new Promise((r) => setTimeout(r, 900)); return setUpdate({ state: 'idle', progress: null, ready: updateNow.available }); },
    setAuto: async (v) => { calls.push({ name: 'appUpdate.setAuto', args: [v] }); return setUpdate({ auto: !!v }); },
    installRequired: async () => { calls.push({ name: 'appUpdate.installRequired', args: [] }); return updateNow.ready ? setUpdate({ state: 'installing' }) : updateNow; },
    cancelRequired: async () => { calls.push({ name: 'appUpdate.cancelRequired', args: [] }); return updateNow; },
  };
  // The accounts (src/core/accounts.mjs): Claude Code's own login, and Codex's own as &codex and &method say.
  const account = (engine, more) => ({ id: `${engine}:default`, engine, kind: 'plan', label: '', email: null, org: null, plan: null, via: null, keyHint: null, state: 'ok', why: null, found: true, ...more });
  const codexOwn = codexState !== 'ok' ? null
    : groups.codex.method === 'chatgpt' ? account('codex', { label: 'ChatGPT Pro', email: 'sam@example.com', plan: 'pro' })
    : account('codex', { kind: 'key', label: 'API key' });
  // agy's own login (src/core/accounts-agy.mjs): named by its plan, with no address unless agy prints one. Listed signed
  // out while agy says nobody is signed in, until it is signed out of here (then not listed at all).
  let agyLeft = false;
  const agyOwn = () => (agyState === 'cloud' ? account('antigravity', { id: 'antigravity-default', kind: 'external', label: 'Google Cloud', email: 'sam@example.com', via: 'cloud', project: 'sample-antigravity' })
    : agyIn() ? account('antigravity', { id: 'antigravity-default', label: 'Google AI Pro', plan: 'Google AI Pro' })
    : agyState && !agyLeft ? account('antigravity', { id: 'antigravity-default', label: 'Google account', state: 'signed-out' }) : null);
  const accountsNow = {
    active: { claude: null, codex: null, antigravity: null }, own: { claude: 'claude:default', codex: codexOwn?.id ?? null, antigravity: agyOwn()?.id ?? null }, inUse: { claude: 'claude:default', codex: codexOwn?.id ?? null, antigravity: agyOwn()?.id ?? null }, checking: false,
    list: [account('claude', { label: 'Claude Max', email: 'sam@example.com', plan: 'max' }), ...(codexOwn ? [codexOwn] : []), ...(agyOwn() ? [agyOwn()] : [])],
  };
  if (signedOut) Object.assign(accountsNow, { list: accountsNow.list.filter((a) => a.engine !== 'claude'), own: { ...accountsNow.own, claude: null }, inUse: { ...accountsNow.inUse, claude: null } });
  const accounts = { list: async () => accountsNow, refresh: async () => accountsNow, onChanged: on('accounts:changed') };
  const codexLogin = {
    state: async () => ({ phase: 'idle', message: null, detail: null, installed: codexState !== 'missing', signedIn: groups.codex.signedIn, canSignIn: codexState === 'signedout', signingOut: false, rev: 1 }),
    onChanged: on('accounts:codex'),
  };
  // The Usage tab (src/core/usage.mjs), as main would answer for two logins billed per use: &usage=perUse|unpriced.
  const usageMode = q.get('usage');
  const midnight = new Date().setHours(0, 0, 0, 0);
  const perUse = (maker, more, count) => ({ engine: maker, account: account(maker, more), shape: 'spend', at: Date.now(), loading: false, error: null, count: { unit: 'usd', ...count } });
  const loose = usageMode === 'unpriced';
  const plan = { engine: 'claude', account: account('claude', { kind: 'plan', label: 'Max', plan: 'max' }), shape: 'plan', at: Date.now(), loading: false, error: null, plan: 'max',
    windows: [{ key: 'five_hour', label: 'Current session', percent: 61, resetsAt: Date.now() + 2 * 3_600_000 }, { key: 'seven_day', label: 'This week', percent: 34, resetsAt: Date.now() + 3 * 86_400_000 }] };
  // Antigravity through a Google Cloud project: no limits, so it is counted in dollars from Canopy's own ledger.
  const agyCloud = { engine: 'antigravity', account: agyOwn(), shape: 'spend', at: Date.now(), loading: false, error: null, count: { unit: 'usd', today: 1.42, month: 6.8, since: midnight - 3 * 86_400_000, chat: engine === 'antigravity' ? 0.37 : null } };
  const usageNow = !usageMode ? null : usageMode === 'cloud' ? { checking: false, sections: [plan, agyCloud] } : usageMode === 'plan' || usageMode === 'mixed' ? { checking: false, sections: [plan,
    ...(usageMode === 'mixed' ? [perUse('codex', { kind: 'key', label: 'API key' }, { today: 4.1, month: 4.1, since: null, chat: null })] : [])] } : { checking: false, sections: [
    perUse('claude', { kind: 'console', label: 'Console', email: 'sam@example.com' }, { today: 491.42, month: loose ? 2140.5 : 491.42, since: midnight - (loose ? 5 * 86_400_000 : 0), chat: engine === 'claude' ? 675.13 : null }),
    perUse('codex', { kind: 'key', label: 'API key' }, {
      today: 21.37, month: loose ? 84.1 : 21.37, since: midnight - (loose ? 5 * 86_400_000 : 0), chat: engine === 'codex' ? 9.84 : null,
      ...(loose && { unpriced: { today: 1_240_000, month: 3_400_000, chat: engine === 'codex' ? 310_000 : 0, models: ['gpt-7-nova'] } }),
    }),
  ] };
  // &usage=agy|agyout: a plan for each of the three makers. Antigravity's limits come in two groups of models.
  const hour = 3_600_000;
  const agyPlan = usageMode === 'agyout'
    ? { engine: 'antigravity', account: account('antigravity', { id: 'antigravity-default', label: 'Google account', state: 'signed-out' }), shape: 'attention', at: null, loading: false, error: null }
    : { engine: 'antigravity', account: account('antigravity', { id: 'antigravity-default', label: 'Google AI Pro', plan: 'Google AI Pro' }), shape: 'plan', at: Date.now() - 2 * 60000, loading: false, error: null,
      windows: [
        { key: 'gemini_5h', label: 'Gemini 5-hour limit', percent: 34, resetsAt: Date.now() + 2.5 * hour, group: 'Gemini models' },
        { key: 'gemini_weekly', label: 'Gemini weekly limit', percent: 18, resetsAt: Date.now() + 98 * hour, group: 'Gemini models' },
        { key: 'other_5h', label: 'Claude and GPT 5-hour limit', percent: 12, resetsAt: Date.now() + 4 * hour, group: 'Claude and GPT models' },
        { key: 'other_weekly', label: 'Claude and GPT weekly limit', percent: 40, resetsAt: Date.now() + 98 * hour, group: 'Claude and GPT models' },
      ] };
  const threePlans = usageMode === 'agy' || usageMode === 'agyout' ? { checking: false, sections: [
    { ...plan, at: Date.now() - 2 * 60000, windows: [{ key: 'five_hour', label: 'Current session', percent: 34, resetsAt: Date.now() + 1.5 * hour }, { key: 'seven_day', label: 'This week', percent: 58, resetsAt: Date.now() + 72 * hour }] },
    { engine: 'codex', account: account('codex', { label: 'ChatGPT Plus', email: 'sam@example.com', plan: 'plus' }), shape: 'plan', at: Date.now() - 2 * 60000, loading: false, error: null,
      windows: [{ key: 'primary', label: '5-hour limit', percent: 21, resetsAt: Date.now() + 3 * hour }, { key: 'secondary', label: 'Weekly limit', percent: 46, resetsAt: Date.now() + 96 * hour }] },
    agyState === 'cloud' ? agyCloud : agyPlan,
  ] } : null;
  const usageView = threePlans ?? usageNow;
  const usage = { get: async () => usageView, refresh: async () => usageView, watch: async () => ({ ok: true }), onChanged: on('usage:changed') };
  // agy's own sign-in (`agy login`), as main runs it (src/agy-signin.mjs): &agyLogin opens the sheet in a state; a
  // sign-in started here waits in the browser, then is done (&agyLogin=hold: until __harness.agyLogin moves it on).
  // The code sign-in asks for the code after a moment; a code of "bad" is not taken, any other is.
  let agyRev = 1;
  let agyLoginNow = { phase: 'idle', mode: null, needsCode: false, canReopen: false, message: null, detail: null, plan: null };
  const agyLoginState = () => ({ ...agyLoginNow, installed: !!agyState, signedIn: agyState ? agyIn() : null, ...(agyState === 'cloud' && { via: 'cloud', project: 'sample-antigravity' }), canSignIn: !!agyState && !agyIn() && ['idle', 'done', 'failed'].includes(agyLoginNow.phase), signingOut: false, rev: agyRev });
  const agyLoginSet = (patch) => {
    agyLoginNow = { ...agyLoginNow, ...patch };
    if (patch.phase === 'done') {
      agyState = agyState === 'cloud' ? 'cloud' : 'signedin'; agyLeft = false;
      Object.assign(groups, { google: agyState === 'cloud' ? data.googleCloud : data.google, antigravity: agyInfo() });
      Object.assign(accountsNow, { list: [...accountsNow.list.filter((a) => a.engine !== 'antigravity'), agyOwn()], own: { ...accountsNow.own, antigravity: 'antigravity-default' }, inUse: { ...accountsNow.inUse, antigravity: 'antigravity-default' } });
      upkeepNow = { ...upkeepNow, antigravity: agyUpkeep() };
      Object.assign(agyLoginNow, { plan: agyState === 'cloud' ? null : 'Google AI Pro', needsCode: false, canReopen: false, message: null });
      fire('models:changed'); fire('accounts:changed', accountsNow); fire('upkeep:status', upkeepNow);
    }
    agyRev++;
    fire('agyLogin.onState', agyLoginState());
    return agyLoginState();
  };
  let agyTimer = null;
  const agyLogin = {
    state: async () => agyLoginState(),
    start: async (mode = 'browser') => {
      clearTimeout(agyTimer);
      if (!agyState) return { ...agyLoginState(), ok: false, code: 'not-installed' };
      if (mode === 'code') {
        const r = agyLoginSet({ phase: 'starting', mode: 'code', needsCode: false, canReopen: false, message: null, detail: null });
        agyTimer = setTimeout(() => agyLoginSet({ phase: 'waiting', needsCode: true, canReopen: true }), 500);
        return { ...r, ok: true };
      }
      const r = agyLoginSet({ phase: 'waiting', mode: 'browser', needsCode: false, canReopen: true, message: null, detail: null });
      if (q.get('agyLogin') !== 'hold') agyTimer = setTimeout(() => agyLoginSet({ phase: 'done' }), 2400);
      return { ...r, ok: true };
    },
    code: (text) => {
      if (!agyLoginNow.needsCode) return { ...agyLoginState(), ok: false, code: 'not-asked' };
      const r = agyLoginSet({ phase: 'checking', needsCode: false, message: null });
      agyTimer = setTimeout(() => (String(text).trim() === 'bad'
        ? agyLoginSet({ phase: 'waiting', needsCode: true, message: 'Google didn’t take that code. Copy it again and paste it here.' })
        : agyLoginSet({ phase: 'done' })), 700);
      return { ...r, ok: true };
    },
    reopen: async () => ({ ...agyLoginState(), ok: agyLoginNow.canReopen }),
    cancel: async () => { clearTimeout(agyTimer); return agyLoginSet({ phase: 'idle', mode: null, needsCode: false, canReopen: false }); },
    dismiss: () => agyLoginSet({ phase: 'idle', mode: null, needsCode: false, canReopen: false, message: null, detail: null }),
    signOut: async () => {
      agyState = 'signedout'; agyLeft = true;
      Object.assign(groups, { google: [], antigravity: agyInfo() });
      Object.assign(accountsNow, { list: accountsNow.list.filter((a) => a.engine !== 'antigravity'), own: { ...accountsNow.own, antigravity: null }, inUse: { ...accountsNow.inUse, antigravity: null } });
      fire('models:changed'); fire('accounts:changed', accountsNow); agyLoginSet({ plan: null });
      return { ok: true };
    },
    onState: on('agyLogin.onState'),
  };
  if (['waiting', 'code', 'failed', 'done'].includes(q.get('agyLogin'))) {
    const at = q.get('agyLogin');
    window.addEventListener('load', () => setTimeout(() => {
      if (at === 'code') void agyLogin.start('code');
      else if (at === 'waiting') { agyLoginSet({ phase: 'waiting', mode: 'browser', canReopen: true }); }
      else agyLoginSet(at === 'failed' ? { phase: 'failed', mode: 'browser', message: 'The sign-in was not finished.', detail: 'Google’s page was closed before it answered.' } : { phase: 'done' });
    }, 1600));
  }
  // Signing in with a Google Cloud project (src/agy-cloud-signin.mjs): agy's own screen in a terminal in the sheet. The
  // screen here is a stand-in with sample words (the real ones are agy's): arrow keys move, Return picks, and the last
  // Return signs in through the project.
  let cloudRev = 1;
  let cloudNow = { id: null, phase: 'idle', message: null, current: null, via: null, project: null, plan: null };
  const cloudState = () => ({ ...cloudNow, rev: cloudRev });
  const cloudSet = (patch) => {
    cloudNow = { ...cloudNow, ...patch };
    if (patch.phase === 'done') {
      const viaCloud = cloudNow.via === 'cloud';
      agyState = viaCloud ? 'cloud' : 'signedin'; agyLeft = false;
      Object.assign(groups, { google: viaCloud ? data.googleCloud : data.google, antigravity: agyInfo() });
      Object.assign(accountsNow, { list: [...accountsNow.list.filter((a) => a.engine !== 'antigravity'), agyOwn()], own: { ...accountsNow.own, antigravity: 'antigravity-default' }, inUse: { ...accountsNow.inUse, antigravity: 'antigravity-default' } });
      fire('models:changed'); fire('accounts:changed', accountsNow);
      agyLoginSet({});
    }
    cloudRev++;
    fire('agyCloud.onState', cloudState());
    return cloudState();
  };
  const screens = [
    { ask: 'Signed in with Google. How should Antigravity bill?', rows: ['Google AI plan (your plan’s limits)', 'Use a Google Cloud project'] },
    { ask: 'How should the project be billed?', rows: ['Pay As You Go', 'Provisioned throughput'] },
    { ask: 'Pick a project', rows: ['sample-antigravity', 'Another project…'] },
    { ask: 'Pick a location', rows: ['global', 'us-central1', 'europe-west4'] },
  ];
  let screenAt = 0, rowAt = 1;
  const drawScreen = () => {
    const sc = screens[screenAt];
    const lines = ['\x1b[2J\x1b[H' + sc.ask, '', ...sc.rows.map((r, i) => (i === rowAt ? `\x1b[1m› ${r}\x1b[0m` : `\x1b[2m  ${r}\x1b[0m`)), '', '\x1b[2m↑↓ to move · Return to pick · Esc to go back\x1b[0m'];
    fire('agyCloud.onData', cloudNow.id, lines.join('\r\n'));
  };
  const cloudLogin = {
    state: async () => cloudState(),
    begin: async () => {
      if (!agyState) return { ...cloudState(), ok: false, code: 'not-installed' };
      const id = `cloud-${Date.now()}`;
      if (agyIn()) return { ...cloudSet({ id, phase: 'confirm', message: null, via: null, project: null, plan: null, current: agyState === 'cloud' ? { via: 'cloud', project: 'sample-antigravity', plan: null } : { via: 'google', project: null, plan: 'Google AI Pro' } }), ok: true };
      return { ...cloudSet({ id, phase: 'ready', message: null, current: null, via: null, project: null, plan: null }), ok: true };
    },
    replace: async () => {
      if (cloudNow.phase !== 'confirm') return { ...cloudState(), ok: false, code: 'not-asked' };
      cloudSet({ phase: 'leaving' });
      await new Promise((r) => setTimeout(r, 700));
      agyState = 'signedout';
      Object.assign(groups, { google: [], antigravity: agyInfo() });
      fire('models:changed');
      return { ...cloudSet({ phase: 'ready', current: null }), ok: true };
    },
    attach: async (id) => {
      if (id !== cloudNow.id || !['ready', 'running'].includes(cloudNow.phase)) return { ok: false, code: 'not-ready' };
      screenAt = q.get('agyCloud') === 'cloud' ? 2 : 0; rowAt = screenAt === 2 ? 0 : 1;
      cloudSet({ phase: 'running' });
      setTimeout(drawScreen, 250);
      return { ok: true };
    },
    input: (id, d) => {
      if (id !== cloudNow.id || cloudNow.phase !== 'running') return;
      const n = screens[screenAt].rows.length;
      if (d === '\x1b[A') rowAt = (rowAt + n - 1) % n;
      else if (d === '\x1b[B') rowAt = (rowAt + 1) % n;
      else if (d === '\r') {
        if (screenAt === 0 && rowAt === 0) { setTimeout(() => cloudSet({ phase: 'checking' }), 300); setTimeout(() => cloudSet({ phase: 'done', via: 'google', plan: 'Google AI Pro' }), 900); return; }
        if (screenAt === screens.length - 1) { setTimeout(() => cloudSet({ phase: 'checking' }), 300); setTimeout(() => cloudSet({ phase: 'done', via: 'cloud', project: 'sample-antigravity', plan: null }), 900); return; }
        screenAt += 1; rowAt = 0;
      } else return;
      drawScreen();
    },
    resize: () => {},
    cancel: async () => ({ ...cloudSet({ id: null, phase: 'idle', current: null, message: null }), ok: true }),
    dismiss: async () => ({ ...(['done', 'failed'].includes(cloudNow.phase) ? cloudSet({ id: null, phase: 'idle', message: null, via: null, project: null, plan: null }) : cloudState()), ok: true }),
    onState: on('agyCloud.onState'),
    onData: on('agyCloud.onData'),
  };
  if (['confirm', 'cloud', 'done', 'plan', 'failed'].includes(q.get('agyCloud'))) {
    const at = q.get('agyCloud');
    window.addEventListener('load', () => setTimeout(() => {
      if (at === 'confirm' || at === 'cloud') void cloudLogin.begin();
      else if (at === 'failed') cloudSet({ id: 'cloud-failed', phase: 'failed', message: 'The sign-in was not finished.' });
      else cloudSet({ id: 'cloud-done', phase: 'done', ...(at === 'plan' ? { via: 'google', plan: 'Google AI Pro' } : { via: 'cloud', project: 'sample-antigravity' }) });
    }, 1600));
  }
  // Onboarding's Setting Things Up and Antigravity's Install (src/main.mjs `setup:install`): Antigravity downloads in
  // about three seconds, with progress, then is on this Mac and signed out (&agyInstall=fail: it stops partway).
  const setup = {
    install: async (which) => {
      if (which !== 'antigravity') return { ok: true, env: await known.init() };
      const total = 275_000_000;
      for (let k = 1; k <= 12; k++) {
        await new Promise((r) => setTimeout(r, 250));
        fire('setup.onProgress', { engine: 'antigravity', done: Math.round((total * k) / 12), total });
        if (q.get('agyInstall') === 'fail' && k === 7) return { error: 'The download did not finish.' };
      }
      await new Promise((r) => setTimeout(r, 700));
      agyState = 'signedout';
      Object.assign(groups, { google: [], antigravity: agyInfo() });
      upkeepNow = { ...upkeepNow, antigravity: agyUpkeep() };
      fire('models:changed'); fire('upkeep:status', upkeepNow);
      return { ok: true, env: await known.init() };
    },
    apps: async () => ({ claude: true, chatgpt: false, antigravity: false }),
    onProgress: on('setup.onProgress'),
  };
  const grouped = { accounts, codexLogin, agyLogin, agyCloud: cloudLogin, setup, ...(usageView && { usage }), ...(memory && { memory }), ...(previewStub && { preview: previewStub }) };
  const pane = {
    keepAlive: q.get('keepAlive') !== '0',
    open: async (_dir, resume) => ({ sid, engine, reused: true, live: { sessionId: resume, engine, busy: false, history, settings: { permissionMode: 'default' }, pending: [], queue: [], queueV: 0 } }),
    shown: async () => ({ ok: true }),
    context: async () => null,
    onClosed: on('pane:closed'),
  };
  /** Any call the window makes: the known ones answer like main, a listener is kept, the rest answer nothing. */
  const GROUPS = ['accounts', 'usage', 'signin', 'codexLogin', 'agyLogin', 'agyCloud', 'setup', 'accountFolders', 'codexFolders', 'memory', 'storage', ...(previewStub ? ['preview'] : [])];
  const stand = (name, target) => new Proxy(target, {
    get(t, key) {
      if (typeof key !== 'string') return undefined;
      if (!name && GROUPS.includes(key)) return (stand[key] ??= stand(key, grouped[key] ?? {})); // main's calls that come in groups: the rest answer nothing
      if (key in quiet && !name) return quiet[key];
      const full = name ? `${name}.${key}` : key;
      if (!(key in t)) {
        if (!name && key === 'computerUse') return (stand[key] ??= stand(key, computerUse));
        if (!name && key === 'backgroundChrome' && q.has('chromeSetup')) return (stand[key] ??= stand(key, { openSettings: async () => q.get('chromeSetup') !== 'failed' }));
        if (!name && ['pane', 'term', 'customize'].includes(key)) return (stand[key] ??= stand(key, key === 'pane' ? pane : {})); // one stand-in each, kept: `window.canopy.pane.earlier = async () => …` replaces a call
        t[key] = key.startsWith('on') ? on(full) : async () => null;
      }
      const fn = t[key];
      if (typeof fn !== 'function') return fn;
      return key.startsWith('on') ? fn : (...args) => { calls.push({ name: full, args }); return fn(...args); };
    },
  });
  quiet.telemetry = telemetry;
  window.canopy = stand('', known);
  window.__harness = {
    calls, data: groups,
    emit: (ev) => fire('session:event', { sid, ...ev }),
    setModels: (g) => { Object.assign(groups, g); fire('models:changed'); },
    setHeld: (app) => { held = heldBy(app); fire('codex:held', held); },
    status: (list) => fire('onChatsStatus', list),
    updateReady: () => fire('engine:updated'),
    appUpdate: (patch) => setUpdate(patch),
    /** Any message from main, by the stand-in's channel name (e.g. 'signin.onState'), for showing a state. */
    fire: (channel, ...args) => fire(channel, ...args),
    agyLogin: (patch) => agyLoginSet(patch),
    agyCloud: (patch) => cloudSet(patch),
  };
  if (q.has('multiCheck')) window.addEventListener('load', () => {
    const status = document.createElement('output');
    status.style.cssText = 'position:fixed;bottom:0;left:0;z-index:99999;background:#15251c;color:#c6ffdc;padding:5px 12px;font:12px monospace;pointer-events:none';
    document.body.append(status);
    const first = new Map();
    const replacements = new Set();
    let changes = 0;
    let previousMode;
    let lastKeyAt = 0;
    let latency = 0;
    window.addEventListener('keydown', (e) => { if (e.metaKey && e.shiftKey && e.key.toLowerCase() === 'm') lastKeyAt = performance.now(); }, true);
    window.addEventListener('pointerdown', () => { lastKeyAt = performance.now(); }, true);
    const update = () => {
      for (const view of document.querySelectorAll('[data-chat-view]')) {
        const textarea = view.querySelector('textarea');
        if (!textarea) continue;
        const key = view.dataset.chatView;
        if (!first.has(key) || !changes) first.set(key, textarea);
        else if (first.get(key) !== textarea) replacements.add(key);
      }
      const mode = !!document.querySelector('[data-chat-view="multi"]:not(.hidden)');
      if (previousMode !== undefined && mode !== previousMode) {
        changes++;
        if (lastKeyAt) latency = Math.round(performance.now() - lastKeyAt);
        lastKeyAt = 0;
      }
      previousMode = mode;
      const text = `Toggles: ${changes} | pane opens: ${calls.filter((c) => c.name === 'pane.open').length} | main opens: ${calls.filter((c) => c.name === 'open').length} | replaced composers: ${[...replacements].join(', ') || 'none'} | toggle commit: ${latency}ms`;
      if (status.textContent !== text) status.textContent = text;
    };
    new MutationObserver(update).observe(document.getElementById('root'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    update();
  });
  const section = q.get('settings');
  if (section) window.addEventListener('load', () => setTimeout(() => window.dispatchEvent(new CustomEvent('canopy:settings', { detail: section })), 1500));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' };
const data = { claude: CLAUDE, openai: recordedOpenai(), google: AGY, googleCloud: AGY_CLOUD, held: { line: heldLine('{app}'), text: heldText('{app}') } };
// "<" is escaped so no row's text can close the script tag it is written into.
const inject = `<script>(${bridge.toString()})(${JSON.stringify(data).replace(/</g, '\\u003c')});</script>`;

/** A plain two-page PDF of the sample case write-up (&preview=1); version 2 has the punchier recommendation. */
function casePdf(version) {
  const rec = version === 1
    ? ['I would probably lean toward option A, though it depends on a number', 'of factors worth exploring further before deciding.']
    : ['Open the delivery kitchen. Demand already exists, the busy cafes turn', 'orders away at lunch, and Northline needs less share than it holds today.', 'Decide by March so the kitchen opens before the summer slowdown ends.'];
  const pages = [
    [['B', 20, 'Should Northline open a delivery-only kitchen?'], ['', 0, ''], ['B', 12, 'Situation'],
      ['', 10, 'Northline Coffee runs 14 cafes across Columbus. Delivery orders grew from 6% to'], ['', 10, '19% of revenue in two years, mostly from three downtown cafes at capacity.'],
      ['', 0, ''], ['B', 12, 'Market sizing'], ['', 10, '180,000 working adults x 33% weekly delivery users x $14 average order'], ['', 10, 'is about $840K a week. Northline needs 1.8% of that to break even.']],
    [['B', 12, 'Options'], ['', 10, 'A. Open the delivery kitchen. About $410,000 to fit out, break-even in 20 months.'], ['', 10, 'B. Extend hours at the three busy cafes. Cheap, but adds no lunch capacity.'], ['', 10, 'C. Cap delivery at peak times. Protects the cafes but gives share away.'],
      ['', 0, ''], ['B', 12, 'Recommendation'], ...rec.map((l) => ['', 10, l])],
  ];
  const esc = (t) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}]/Count ${pages.length}>>`];
  const fonts = 3 + pages.length * 2;
  pages.forEach((lines, i) => {
    let y = 720;
    const body = lines.map(([b, size, text]) => { const out = size ? `BT /${b ? 'F2' : 'F1'} ${size} Tf 72 ${y} Td (${esc(text)}) Tj ET` : ''; y -= size ? size * 1.9 : 12; return out; }).join('\n');
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${4 + i * 2} 0 R/Resources<</Font<</F1 ${fonts} 0 R/F2 ${fonts + 1} 0 R>>>>>>`);
    objs.push(`<</Length ${body.length}>>stream\n${body}\nendstream`);
  });
  objs.push('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>');
  let pdf = '%PDF-1.4\n';
  const offs = objs.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj${o}endobj\n`; return at; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    // A screenshot service captures after page load. Let the app's deliberate one-second startup beat finish in
    // design previews before declaring that load complete (no delay in the app or ordinary harness screens).
    if (url.pathname === '/__preview_ready.gif') {
      setTimeout(() => { res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' }); res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')); }, 1400);
      return;
    }
    // &preview=1: the two versions of the sample case study.
    const sample = /^\/__sample\/case-v([12])\.pdf$/.exec(url.pathname);
    if (sample) { res.writeHead(200, { 'content-type': 'application/pdf', 'cache-control': 'no-store' }); res.end(casePdf(Number(sample[1]))); return; }
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    if (rel === '/index.html') res.end(fs.readFileSync(file, 'utf8').replace('<head>', `<head>${inject}`)
      .replace('</body>', `${url.searchParams.has('playground') ? '<img hidden alt="" src="/__preview_ready.gif">' : ''}</body>`));
    else fs.createReadStream(file).pipe(res);
  } catch (err) { res.writeHead(500).end(String(err?.message ?? err)); }
});
if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error(`No built UI in ${DIST}: run \`npm run build:ui\` first`); process.exit(1); }
server.listen(PORT, '127.0.0.1', () => console.log(`Canopy UI harness: http://127.0.0.1:${PORT}/  (Ctrl+C to stop)`));
