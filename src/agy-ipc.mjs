// Antigravity on this Mac, host side: finding agy, signing in and out, its accounts, its usage limits and keeping it
// current. Builds each piece from what main has and gives the window its calls. Main keeps one block for it.
//
// Nothing about Antigravity runs on a Mac without agy: no process, no network. The environment check only looks for
// the file (findAgy); the accounts, the usage reader, the sign-in and the upkeep each stop at "agy is not there".
//
// ---------------------------------------------------------------------------------------------------------------------
// What the window gets. Every reply is plain data; none holds a key, Google's sign-in
// page, a pasted code, or anything agy printed beyond one short line.
//
//   envInfo / publicEnv()                    (api.recheck, api.env)
//     agyPath: string | null                 where agy is, null when it is not on this Mac
//     agyVersion: string | null              '1.5.29'
//     agySignedIn: boolean | null            `agy login --status`: true, false, or null (no agy, or it did not answer)
//     agyVia: 'google' | 'cloud' | null      how agy is signed in: a Google account, or a Google Cloud project (pay as you go)
//     agyProject: string | null              the Cloud project, when it is one
//
//   setup.install('antigravity')             'setup:install' → { ok: true, env } | { error, manual? }
//                                            Google's installer. Only ever from a person's click.
//   setup.apps()                             'setup:apps' → { claude, chatgpt, antigravity }: the desktop apps on this Mac
//
//   api.agyLogin                             the sign-in sheet (src/agy-signin.mjs)
//     state()                                'agy:login-state'          → AgyLogin
//     start(mode?: 'browser' | 'code')       'agy:login-start'          → AgyLogin & { ok, code? }
//                                            Also switches a sign-in under way to the other mode ("Use a Code Instead").
//     code(text: string)                     'agy:login-code'           → AgyLogin & { ok, code? }   the code Google showed
//     reopen()                               'agy:login-reopen'         → AgyLogin & { ok }          Google's page again
//     cancel()                               'agy:login-cancel'         → AgyLogin & { ok }
//     dismiss()                              'agy:login-dismiss'        → AgyLogin & { ok }
//     signOut(confirmed: true)               'agy:login-signout'        → { ok } | { ok: false, code, message }
//                                            Signs the terminal's agy out too: confirm first. Anything but `true` signs
//                                            nobody out.
//     onState(fn)                            'agy:login' (pushed)       → AgyLogin
//
//     AgyLogin = {
//       rev: number,                         goes up with every change: an answer older than the last push is stale
//       phase: 'idle' | 'starting' | 'waiting' | 'checking' | 'done' | 'failed',
//       mode: 'browser' | 'code' | null,     browser: agy opened Google's page itself; code: a code is pasted
//       needsCode: boolean,                  agy is asking for the code now: show the field
//       canReopen: boolean,                  "Open the Page Again" works
//       message: string | null,              how it failed, or why a code was not taken, in Canopy's words
//       detail: string | null,               agy's own line for a failure, when it is fit to show
//       installed: boolean, signedIn: boolean | null, canSignIn: boolean, signingOut: boolean,
//       plan: string | null,                 when done: the plan agy named ("Google AI Pro"), once it has (null on Cloud)
//       via: 'google' | 'cloud' | null,      how agy is signed in (null signed out, or not said)
//       project: string | null,              the Google Cloud project, when via is 'cloud'
//     }
//     `code` values: not-installed, busy, no-answer, signed-in (start found someone signed in: phase done),
//     launch-failed, invalid-input, not-asked, cancelled, not-confirmed, failed.
//
//   api.agyCloud                             signing in with a Google Cloud project (src/agy-cloud-signin.mjs): agy's
//                                            own interactive screen, in a terminal in the sheet
//     state()                                'agy:cloud-state'          → AgyCloud
//     begin()                                'agy:cloud-begin'          → AgyCloud & { ok, code? }
//     replace()                              'agy:cloud-replace'        → AgyCloud & { ok, code? }
//                                            The sheet's "Continue" over a sign-in agy has now: runs `agy logout`.
//                                            Only from phase 'confirm'; anything else signs nobody out.
//     attach(id, cols, rows)                 'agy:cloud-attach'         → { ok, code? }   the terminal is up: agy starts
//     input(id, data) / resize(id, cols, rows)   'agy:cloud-input' / 'agy:cloud-resize' (sent, no answer)
//     cancel()                               'agy:cloud-cancel'         → AgyCloud & { ok }
//     dismiss()                              'agy:cloud-dismiss'        → AgyCloud & { ok }
//     onState(fn)                            'agy:cloud' (pushed)       → AgyCloud
//     onData(fn)                             'agy:cloud-data' (pushed)  → (id, data): what agy draws, for the terminal
//
//     AgyCloud = {
//       rev: number,                         as AgyLogin's
//       id: string | null,                   the sign-in the terminal belongs to
//       phase: 'idle' | 'starting' | 'confirm' | 'leaving' | 'ready' | 'running' | 'checking' | 'done' | 'failed',
//       message: string | null,              how it failed, in Canopy's words
//       current: { via, plan, project } | null,   while 'confirm': how agy is signed in now (never an address)
//       via, project, plan,                  once 'done': how agy is signed in now
//     }
//     `code` values: busy (a sign-in or sign-out is under way), not-installed, unavailable, no-answer, not-asked,
//     logout-failed, launch-failed, cancelled, closed, not-ready.
//
//   Accounts ('accounts:list', 'accounts:changed'): AccountsState covers `antigravity` in active / inUse / own, and
//     its rows in `list`: agy's own sign-in { id: 'antigravity-default', kind: 'plan', label: the plan or 'Google
//     account', plan, email (only if agy printed one), via, state, found: true }; signed in through a Google Cloud
//     project it is { kind: 'external', via: 'cloud', project, label: 'Google Cloud', plan: null } (pay as you go)
//     and pasted keys { id: 'antigravity-key-…',
//     kind: 'key', label: 'API key ••••abcd', keyHint, state, found: false }.
//     A key is added, replaced, renamed, removed and chosen with the same calls as the other makers' (engine
//     'antigravity'): 'accounts:add-key' checks it with Google first (account-keys.mjs).
//
//   Usage ('usage:get', 'usage:refresh', 'usage:changed'): a section { engine: 'antigravity', … } for the account in
//     use. agy's own sign-in: shape 'plan', `windows` [{ key: 'gemini_5h' | 'gemini_weekly' | 'other_5h' |
//     'other_weekly', label: 'Gemini 5-hour limit', percent, resetsAt, group: 'Gemini models' | 'Claude and GPT
//     models' }], `plan`. A pasted key, or a Google Cloud sign-in (no limits: `agy usage` says "no quota summary", which
//     is 'no-limits', never an error): shape 'spend', counted from Canopy's ledger at list prices.
//
//   Upkeep ('upkeep:status', pushed 'upkeep:status'): the payload gains `antigravity` (the same shape as `codex`:
//     { autoUpdate, blockedBy, version, engineVersion, behind, doing, lastCheck, lastUpdate, drift, note? }), null
//     without agy. 'upkeep:check' and 'upkeep:auto' take which = 'antigravity'.
// ---------------------------------------------------------------------------------------------------------------------
//
//   checkAgy(env)            the environment check's part: { agyPath, agyVersion, agySignedIn, agyAuth }
//   agyEngine(deps)          the accounts engine object, made before the registry (accounts-ipc.mjs takes it)
//   registerAgy(handle, deps)   the rest, and the window's calls
import { AGY_TOO_OLD, agyTooOld, agyUpkeep } from './core/agy-upkeep.mjs';
import { agyCli, agyEnv, agyVersion, findAgy, parseUsage } from './core/agy-host.mjs';
import { AgyQuota, readAgyUsage } from './core/agy-quota.mjs';
import { DEFAULT_ID, agyAccounts, launchOf, readStatus } from './core/accounts-agy.mjs';
import { AgySignIn } from './agy-signin.mjs';
import { AgyCloudSignIn } from './agy-cloud-signin.mjs';

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
// Where agy is looked for: the shell's environment, with Canopy's own override (CANOPY_AGY_PATH, which the shell's
// environment has scrubbed out) put back in. Only for finding it: agy itself never sees the override.
const lookIn = (env) => ({ ...(isPlain(env) ? env : {}), ...(process.env.CANOPY_AGY_PATH && { CANOPY_AGY_PATH: process.env.CANOPY_AGY_PATH }) });
const call = (fn, fallback = null) => { try { return typeof fn === 'function' ? fn() : fallback; } catch { return fallback; } };

/**
 * Is agy on this Mac, which, and is it signed in? `agy --version` and `agy login --status` (about a fifth of a second
 * each) run side by side, and only when agy was found: without it nothing is run.
 * `agyAuth` is `agy login --status` as the accounts take it (accounts-agy.mjs readStatus), so they do not ask again.
 * @returns {Promise<{ agyPath: string | null, agyVersion: string | null, agySignedIn: boolean | null, agyAuth: object | null }>}
 */
export async function checkAgy(env, { find = findAgy, version = agyVersion, cli = agyCli, execFn } = {}) {
  try {
    const agyPath = await find(lookIn(env));
    if (!agyPath) return { agyPath: null, agyVersion: null, agySignedIn: null, agyAuth: null };
    const [v, st] = await Promise.all([
      Promise.resolve(version(agyPath, env, execFn ? { execFn } : {})).catch(() => null),
      Promise.resolve(cli(agyPath, ['login', '--status'], { env: agyEnv(env), ...(execFn && { execFn }) })).catch(() => null),
    ]);
    const agyAuth = readStatus(st);
    return { agyPath, agyVersion: v ?? null, agySignedIn: agyAuth.state === 'ok' ? true : agyAuth.state === 'signed-out' ? false : null, agyAuth };
  } catch { return { agyPath: null, agyVersion: null, agySignedIn: null, agyAuth: null }; }
}

/**
 * The accounts engine object for Antigravity (accounts-agy.mjs), with what it needs from main.
 * @param {{ env: () => object | null, checkKey?: (account: object) => Promise<object>, cli?: typeof agyCli }} deps
 *   `env`: main's envInfo ({ agyPath, env }). `checkKey`: how a pasted key is checked (src/account-actions.mjs verifyKey).
 */
export function agyEngine({ env, checkKey, cli = agyCli } = {}) {
  const info = () => { const e = call(env); return isPlain(e) ? e : null; };
  return agyAccounts({
    installed: () => !!info()?.agyPath,
    env: () => (info()?.env ? agyEnv(info().env) : null),
    status: () => cli(info()?.agyPath, ['login', '--status'], { env: agyEnv(info()?.env ?? undefined) }),
    checkKey: (account) => (typeof checkKey === 'function' ? checkKey(account) : Promise.resolve({ state: 'unknown' })),
  });
}

/**
 * Wire Antigravity's sign-in, usage reader and upkeep, and the window's sign-in calls.
 * @param {(channel: string, fn: Function) => void} handle main's guarded `ipcMain.handle`
 * @param {{
 *   engine: object,                         agyEngine()'s object, the one the registry was given
 *   env: () => object | null,               main's envInfo: { agyPath, agyVersion, env, … }
 *   patchEnv?: (patch: object) => void,     update main's envInfo (after an update: agy's version)
 *   accounts: () => object,                 the registry (Accounts)
 *   usage?: () => object | null,            the Usage tab's state (Usage): is it on screen, and its fold of a reading
 *   sessions?: () => object[],              every open chat's session
 *   isBusy?: () => boolean,                 is a chat of any maker working (upkeep waits)
 *   open: (url: string) => unknown,         open an address in the user's browser
 *   send: (channel: string, ...payload: unknown[]) => void,
 *   on?: (channel: string, fn: Function) => void,   main's guarded `ipcMain.on` (the cloud sign-in's typing)
 *   ptySpawn?: (file: string, args: string[], opts: object) => object,   node-pty's `spawn` (the cloud sign-in)
 *   onUpkeep?: (status: object | null, note: object | null) => void,   agy's upkeep status changed
 *   loadUpkeep?: () => object | null, saveUpkeep?: (s: object) => unknown,   state.json's `agyUpkeep`
 *   schedule?: boolean,                     false: upkeep never updates on a timer (a throwaway copy)
 *   online?: () => boolean, sleeps?: () => number,   is the Mac online, and how often it has slept (upkeep waits for the network)
 *   log?: (msg: string) => void,
 *   cli?: typeof agyCli, spawnFn?: Function, runFn?: Function, find?: typeof findAgy, version?: typeof agyVersion,   test seams
 * }} host
 */
export function registerAgy(handle, { engine, env, patchEnv, accounts, usage, sessions, isBusy, open, send, on, ptySpawn, onModelsChanged, onUpkeep, loadUpkeep, saveUpkeep, schedule = true, online, sleeps, log, cli = agyCli, spawnFn, runFn, find = findAgy, version = agyVersion } = {}) {
  const say = (m) => { try { log?.(m); } catch { /* logging never breaks a call */ } };
  const info = () => { const e = call(env); return isPlain(e) ? e : null; };
  const agyPath = () => info()?.agyPath ?? null;
  // agy's own commands run with agy's own sign-in's environment: no key, whatever the shell or the account in use.
  const own = (args) => cli(agyPath(), args, { env: agyEnv(info()?.env ?? undefined) });
  const registry = () => call(accounts);
  let service = null; // the shared AgyService, once the chat host has made it (useService)

  // ---- usage ----
  const quota = new AgyQuota({
    read: () => readAgyUsage({ cli: own, parse: parseUsage }),
    inUse: () => (agyPath() ? registry()?.view().inUse?.antigravity ?? null : null),
    wanted: () => call(usage)?.watching === true,
    log: say,
    onRead: (a) => {
      if (a.ok) {
        // A plan agy named that the list did not have: the list asks again, and shows it.
        if (engine?.notePlan?.(a.plan)) registry()?.refresh();
        try { call(usage)?.limit('antigravity', DEFAULT_ID, a.usage); } catch { /* the tab reads it itself */ }
      } else if (a.code === 'signed-out') registry()?.refresh();
      signIn.touch();
      cloud.touch();
    },
  });

  // ---- signing in and out ----
  let rev = 0;
  const stamped = (reply) => ({ ...reply, rev });
  const signIn = new AgySignIn({
    agyPath, env: () => info()?.env ?? null,
    status: () => own(['login', '--status']),
    logout: () => own(['logout']),
    open, engine, registry: { view: () => registry()?.view() ?? { list: [] }, refresh: (o) => registry()?.refresh(o) },
    onChange: (view) => { rev += 1; send?.('agy:login', stamped(view)); },
    onLogin: loginChanged,
    log: (m) => say(`antigravity ${m}`),
    ...(spawnFn && { spawnFn }),
  });
  // Someone signed in or out here: what was read with the old sign-in goes, and the model list is read again.
  function loginChanged() {
    quota.forget();
    modelsChanged();
    // Signed in: the plan is read once now, so the sheet and the list can name it.
    if (signIn.status().signedIn === true) quota.get({ click: true }).then(() => { signIn.touch(); cloud.touch(); }, () => {});
  }
  const signingIn = () => { const v = signIn.view(); return ['starting', 'waiting', 'checking'].includes(v.phase) || v.signingOut === true; };
  handle('agy:login-state', async () => stamped(signIn.view()));
  handle('agy:login-start', async (mode) => (cloud.underWay
    ? stamped({ ok: false, code: 'busy', ...signIn.view() })
    : stamped(await signIn.start(mode === 'code' ? 'code' : 'browser'))));
  handle('agy:login-code', async (text) => stamped(signIn.code(text)));
  handle('agy:login-reopen', async () => stamped(await signIn.reopen()));
  handle('agy:login-cancel', async () => stamped(await signIn.cancel()));
  handle('agy:login-dismiss', async () => stamped(signIn.dismiss()));
  // Signing out is for a user who said so in the window's own confirmation, which is what sends `true`. It signs the
  // terminal's agy out too (agy has one sign-in for the Mac). Anything else that reaches this channel signs nobody out.
  handle('agy:login-signout', async (confirmed) => (confirmed === true
    ? (cloud.underWay ? { ok: false, code: 'busy', message: 'Finish or cancel the sign-in first.' } : signIn.signOut())
    : { ok: false, code: 'not-confirmed', message: 'Signing out of Antigravity has to be confirmed.' }));

  // ---- signing in with a Google Cloud project ----
  // agy's own interactive screen, in a terminal in the sheet: what agy draws and what is typed pass straight through.
  let cloudRev = 0;
  const cloudStamped = (reply) => ({ ...reply, rev: cloudRev });
  const cloud = new AgyCloudSignIn({
    agyPath, env: () => info()?.env ?? null,
    status: () => own(['login', '--status']),
    logout: () => own(['logout']),
    spawn: ptySpawn, engine, registry: { view: () => registry()?.view() ?? { list: [] }, refresh: (o) => registry()?.refresh(o) },
    busy: signingIn,
    onState: (view) => { cloudRev += 1; send?.('agy:cloud', cloudStamped(view)); },
    onData: (id, data) => send?.('agy:cloud-data', id, data),
    onLogin: () => { loginChanged(); signIn.touch(); },
    log: (m) => say(`antigravity ${m}`),
  });
  handle('agy:cloud-state', async () => cloudStamped(cloud.view()));
  handle('agy:cloud-begin', async () => cloudStamped(await cloud.begin()));
  // "Continue" in the sheet's own question, over a sign-in agy has now: the only way `agy logout` runs from here.
  handle('agy:cloud-replace', async () => cloudStamped(await cloud.replace()));
  handle('agy:cloud-attach', async (id, cols, rows) => cloud.attach(id, cols, rows));
  handle('agy:cloud-cancel', async () => cloudStamped(await cloud.cancel()));
  handle('agy:cloud-dismiss', async () => cloudStamped(cloud.dismiss()));
  on?.('agy:cloud-input', (id, data) => cloud.write(id, data));
  on?.('agy:cloud-resize', (id, cols, rows) => cloud.resize(id, cols, rows));

  // ---- models ----
  /** The account Antigravity's new chats use changed, or someone signed in or out: agy's model list is read again. */
  function modelsChanged() {
    try { service?.reset?.(); } catch { /* it goes a minute after its last call anyway */ }
    try { onModelsChanged?.(); } catch { /* the chat host's own list (agy-chats.mjs forgetModels) is read again later anyway */ }
    send?.('models:changed');
  }

  // ---- upkeep ----
  let upkeep = null;
  async function refreshVersion() {
    const e = info();
    // Looked up again as the environment check does.
    const found = e?.env ? await Promise.resolve(find(lookIn(e.env))).catch(() => null) : null;
    const p = found ?? e?.agyPath ?? null;
    const v = p ? await Promise.resolve(version(p, e?.env)).catch(() => null) : null;
    if (p) patchEnv?.({ agyPath: p, ...(v && { agyVersion: v }) });
    return v ?? info()?.agyVersion ?? null;
  }
  function startUpkeep() {
    if (upkeep || !agyPath()) return; // without agy there is nothing to look after
    upkeep = agyUpkeep({
      tool: () => ({ path: agyPath(), env: info()?.env ?? null, version: info()?.agyVersion ?? null }),
      refreshVersion, service: () => service, sessions,
      onUpdated: modelsChanged, isBusy: () => call(isBusy, false) === true,
      load: loadUpkeep, save: saveUpkeep, schedule, online, sleeps, ...(runFn && { runFn }),
      onChange: (status, note) => { try { onUpkeep?.(agyPath() ? { ...status, note } : null, note); } catch { /* the next change says it again */ } },
      log: (m) => say(`antigravity upkeep: ${m}`),
    });
    upkeep.start();
  }

  return {
    engine, quota, signIn, cloud,
    /** The upkeep instance, once started (null before, and on a Mac without agy). */
    get upkeep() { return upkeep; },
    startUpkeep,
    /** agy's half of the upkeep status: null without agy. */
    upkeepStatus: () => (agyPath() && upkeep ? upkeep.status() : null),
    /**
     * An Antigravity chat cannot open on an agy too old for Canopy: the reply says so, and agy is updated now (at most
     * once every 10 minutes). Null for any other engine, or an agy that is new enough (or whose version is unknown).
     */
    gate(engine) {
      if (engine !== 'antigravity' || !agyTooOld(info()?.agyVersion)) return null;
      startUpkeep();
      upkeep?.repair().catch(() => {});
      return { error: AGY_TOO_OLD };
    },
    /** The fields the window gets in publicEnv(), `agySignedIn` (and how) as the sign-in and the accounts know it now. */
    publicEnv() {
      const e = info();
      const st = e?.agyPath ? signIn.status() : null;
      if (!e?.agyPath) return { agyPath: null, agyVersion: null, agySignedIn: null, agyVia: null, agyProject: null };
      const signedIn = st?.signedIn ?? e.agySignedIn ?? null;
      // How it is signed in: what the sign-in knows now, else what the environment check read.
      const via = signedIn === true ? st?.via ?? e.agyAuth?.via ?? null : null;
      const project = via === 'cloud' ? st?.project ?? e.agyAuth?.project ?? null : null;
      return { agyPath: e.agyPath, agyVersion: e.agyVersion ?? null, agySignedIn: signedIn, agyVia: via, agyProject: project };
    },
    /** What the environment check found, as the accounts take it: no second `agy login --status`. */
    authHint: () => (info()?.agyPath ? info()?.agyAuth ?? undefined : undefined),
    /**
     * What an agy process is started with for an account (AgySession's `launch(base, account)`): { env, geminiDir,
     * method }. `account` null: agy as it finds itself; left out: the account new chats use now (AgyService's helper).
     * Throws the registry's `refuse(...)` when the account cannot be launched.
     */
    launch(base, account) {
      const opts = account === undefined ? { base } : { base, account };
      return launchOf(registry().launchFor('antigravity', opts));
    },
    /** How a chat on `account` reads its plan's limits (AgySession's `usage`): through the one reader. */
    usageFor: (account) => quota.forChat(account ?? null),
    /** The chat host's shared AgyService: let go of after an update, a switch, a sign-in or a sign-out. */
    useService(s) { service = s ?? null; },
    modelsChanged,
    /** Canopy is quitting: a sign-in under way is stopped, and upkeep stops. */
    close() { try { signIn.close(); } catch { /* quitting */ } try { cloud.close(); } catch { /* quitting */ } try { upkeep?.stop(); } catch { /* quitting */ } },
  };
}
