// Antigravity accounts: what Canopy asks agy about its sign-in, what it remembers of the answers, and how agy is
// launched for each kind of account.
//
// agy has one Google sign-in for this Mac, and it is agy's: the one the user's terminal `agy` uses. Canopy never reads
// it (not agy's token file, not its Keychain entry, not "just the email" from either) and never changes where agy
// keeps it. Whether someone is signed in, and who, comes only from what agy itself prints for its documented commands:
// `agy login --status` (exit 0 signed in, 1 not; an address in what it prints, when it names one) and the plan named
// in `agy usage --json`, when it names one. This file runs none of them: the host hands in their answers.
//
// Beside that sign-in, a Gemini API key pasted into Canopy is an account of its own (kind `key`). Its agy process is
// told, through ACP, to use the `gemini-api-key` sign-in method, and the key is set in that process's environment
// (GEMINI_API_KEY) and nowhere else: not in agy's settings, not in a file. agy's own sign-in stays as it was.
//
// A second Google account is not offered. agy keeps its sign-in in one Keychain entry for the whole Mac (one Windows
// Credential Manager entry on Windows) whatever `--gemini-dir` says, and moves it to a file only when told to by an
// internal switch or a faked remote session. So two Google sign-ins cannot be kept apart without faking
// something, and a folder login is refused here rather than launched on the one sign-in agy has.
//
//   DEFAULT_ID, KEY_METHOD, KEY_VAR   the sign-in agy holds, the ACP method a key account uses, the variable it reads
//   readStatus(result)       what `agy login --status` said (agyCli's result), as { state, email?, via?, project? }
//   planOf(usageData)        the plan `agy usage --json` names, if it names one
//   labelFor(account)        what to call an account the user has not named
//   launchEnv / launchConfig the recipe: what agy gets for an account, in its environment and as its sign-in method
//   launchOf(launch)         accounts.launchFor's answer as what AgySession and AgyService take ({ env, geminiDir, method })
//   agrees(account, reported)   does what a chat's process reported fit the account?
//   agyStatus(row, known)    is agy signed in, and how: for Settings and the model menu
//   agyAccounts(deps)        the engine object the registry works with (see accounts.mjs)
//
// Contract: nothing here throws except launchEnv, which throws `refuse(...)` on purpose. Async methods resolve.
import { keyLockedText, refuse } from './accounts.mjs';

/** The Google sign-in agy itself holds: the one the user's terminal uses. */
export const DEFAULT_ID = 'antigravity-default';
/** The ACP sign-in method a pasted Gemini key's chats are told to use. */
export const KEY_METHOD = 'gemini-api-key';
/** The variable agy reads a Gemini API key from. Set on a key account's own process, and on no other. */
export const KEY_VAR = 'GEMINI_API_KEY';
// What makes agy bill a key or a Google Cloud project instead of the Google account it signed in with (as agy-host.mjs).
// On Windows a variable's name has no case (Gemini_Api_Key is GEMINI_API_KEY), so there every spelling is one.
const KEY_VARS = /^(GEMINI_API_KEY|GOOGLE_.+)$/;
const keyVar = (k, platform) => KEY_VARS.test(platform === 'win32' ? k.toUpperCase() : k);

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const EMAIL = /[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+/;
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

// How agy says it is signed in, in the parentheses after the address (agy 1.5.29):
//   Signed in as <email> (Google OAuth).                                      a Google account: `via: 'google'`
//   Signed in as <email> (Google Cloud / Enterprise, project: <project>).     a Cloud project, billed pay as you go: `via: 'cloud'`
// Read loosely: the words, not the exact line, and a project id only in the shape a project id has.
const PROJECT = /\bproject\s*[:=]\s*([a-z][a-z0-9:.-]{0,99}[a-z0-9])/i;

/** `via` ('google' | 'cloud' | null) and `project` (cloud only, when named) from what `agy login --status` printed. */
export function howSignedIn(text) {
  const t = String(text ?? '');
  const line = t.split('\n').find((l) => /signed in/i.test(l)) ?? '';
  const project = line.match(PROJECT)?.[1] ?? null;
  if (/google\s*cloud|enterprise|agent\s*platform|vertex|\bproject\s*[:=]/i.test(line)) return { via: 'cloud', ...(project && { project }) };
  if (/google\s*(oauth|account)|oauth/i.test(line)) return { via: 'google' };
  return { via: null };
}

/**
 * What `agy login --status` said, from agy-host.mjs agyCli's result ({ ok, exit, stdout, stderr }):
 *   { state: 'ok', email, via, project }   exit 0: signed in. `email` only when agy printed one, else null. `via`:
 *                              'google' (a Google account), 'cloud' (a Google Cloud project, billed pay as you go;
 *                              `project` names it) or null when it did not say
 *   { state: 'signed-out' }    exit 1
 *   { state: 'unknown' }       it could not be asked, or ended some other way: never the same as signed out
 * Nothing else of what it printed is kept.
 */
export function readStatus(r) {
  if (!isPlain(r) || r.ok !== true || r.timedOut === true) return { state: 'unknown' };
  if (r.exit === 1) return { state: 'signed-out' };
  if (r.exit !== 0) return { state: 'unknown' };
  const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  return { state: 'ok', email: text.match(EMAIL)?.[0] ?? null, ...howSignedIn(text) };
}

// The fields a plan's name may be under in `agy usage --json` (agy's own JSON has `plan_tier` and `tierDisplayName`
// among its field names). A display name is taken before an id.
const PLAN_FIELDS = ['tierDisplayName', 'tier_display_name', 'planDisplayName', 'plan_display_name', 'plan_tier', 'planTier', 'plan', 'tier'];

/** The plan `agy usage --json` names (its command's `data`, or the whole answer), or null when it names none. */
export function planOf(usage) {
  try {
    const d = isPlain(usage?.command?.data) ? usage.command.data : isPlain(usage?.data) ? usage.data : isPlain(usage) ? usage : null;
    if (!d) return null;
    for (const k of PLAN_FIELDS) {
      const v = d[k];
      const s = str(isPlain(v) ? v.displayName ?? v.display_name ?? v.name : v, 40);
      if (s && /^[\w .+()-]+$/.test(s)) return s;
    }
  } catch { /* nothing named */ }
  return null;
}

const PLAN_WORDS = { free: 'Free', standard: 'Standard', pro: 'Google AI Pro', ultra: 'Google AI Ultra', 'google-ai-pro': 'Google AI Pro', 'google-ai-ultra': 'Google AI Ultra' };
const planLabel = (p) => PLAN_WORDS[p.toLowerCase().replace(/[_\s]+/g, '-')] ?? (/\s/.test(p) ? p : p.charAt(0).toUpperCase() + p.slice(1));

/** What to call an account the user has not named. */
export function labelFor(a) {
  if (a?.kind === 'key') return a.keyHint ? `API key ••••${a.keyHint}` : 'API key';
  if (a?.via === 'cloud') return 'Google Cloud';
  if (a?.kind === 'plan') return a.plan ? planLabel(a.plan) : 'Google account';
  return 'Antigravity login';
}

// ---------- how agy is launched for an account ----------

/** A Gemini key pasted into Canopy. */
export const isPastedKey = (a) => isPlain(a) && a.kind === 'key' && a.id !== DEFAULT_ID;

/**
 * The environment agy is launched with for an account:
 *
 *   nothing chosen (account null)   the base, unchanged: agy as it finds itself
 *   the sign-in agy holds           the base, unchanged
 *   a pasted Gemini key             the base without the Gemini and Google Cloud variables, plus the key in KEY_VAR
 *
 * `base` is the environment an agy process would get anyway (agy-host.mjs `agyEnv`, which drops Canopy's own
 * variables and a stray GEMINI_API_KEY from the shell). Always a new object. Throws `refuse(...)` instead of ever
 * handing back another login's environment: a second Google account in a folder of its own is not something agy can
 * keep apart (see the top of this file), so it is refused rather than launched on agy's own sign-in.
 * @param {object | null} account a registry entry, or null
 * @param {Record<string, string>} base
 * @param {{ key?: string | null, name?: string, platform?: string }} [opts] `key`: a pasted key's secret, never kept in
 *   the registry; `platform` is for the tests
 */
export function launchEnv(account, base, { key, name = 'This account', platform = process.platform } = {}) {
  if (!isPlain(base)) throw refuse('no-env', 'Canopy has not finished checking your setup yet.', { recoverable: true });
  if (!account || account.id === DEFAULT_ID) return { ...base };
  if (!isPastedKey(account)) throw refuse('account-unsupported', `${name} is not an account Antigravity can be started on.`);
  if (typeof key !== 'string' || !key) throw refuse('account-locked', keyLockedText(name));
  const env = {};
  for (const [k, v] of Object.entries(base)) if (!keyVar(k, platform)) env[k] = v;
  // Like a key exported in a terminal, the commands agy runs in that chat can read it.
  env[KEY_VAR] = key;
  return env;
}

/**
 * What agy is told about an account beside its environment: the ACP sign-in method, for a pasted key. Never a secret.
 * @returns {{ authMethod?: string }}
 */
export function launchConfig(account) {
  return isPastedKey(account) ? { authMethod: KEY_METHOD } : {};
}

/**
 * accounts.launchFor('antigravity', …)'s answer as what an agy process is started with (AgySession's and
 * AgyService's `launch`): { env, geminiDir, method }. `method` null: agy uses the Google sign-in it holds, once
 * `agy login --status` says there is one (agy-host.mjs useSignIn).
 */
export function launchOf(l) {
  return {
    env: isPlain(l?.env) ? l.env : {},
    geminiDir: typeof l?.home === 'string' && l.home ? l.home : null,
    method: str(l?.config?.authMethod, 40),
  };
}

/**
 * Does what a chat's process reported fit this account? `reported`: { method } as AgySession tells its
 * accountNotice (the ACP sign-in method it was started with). True, false, or null when it cannot be told: agy
 * names nobody, so a Google sign-in is never told apart from another.
 */
export function agrees(account, reported) {
  if (!isPlain(account) || !isPlain(reported)) return null;
  const method = str(reported.method, 40);
  if (account.kind === 'key') return method ? method === KEY_METHOD : null;
  return method === KEY_METHOD ? false : null;
}

const fine = (state) => state === 'ok';
const undecided = (state) => state === 'unknown' || state === 'checking';

/**
 * Is agy signed in, and how: { signedIn: true | false | null, method: 'google' | null, via?, project? } (`via`:
 * 'google' or 'cloud' as `agy login --status` said, `project` for a Cloud one). For Settings and the
 * model menu. `row` is the registry's row for agy's own sign-in (or null), `known` what agy last said in this run
 * (`agyAccounts().known()`). Null until agy has said something in this run.
 */
export function agyStatus(row, known) {
  if (!isPlain(known)) return { signedIn: null, method: null };
  const yes = (src) => ({ signedIn: true, method: 'google', via: str(src.via, 20), ...(str(src.project, 100) && { project: str(src.project, 100) }) });
  if (isPlain(row) && !undecided(row.state)) return fine(row.state) ? yes(row) : { signedIn: false, method: null };
  return fine(known.state) ? yes(known) : { signedIn: false, method: null };
}

/**
 * The engine object for Antigravity (see accounts.mjs), plus what the sign-in flow needs of it.
 * @param {{
 *   installed: () => boolean,                  is agy on this Mac? Nothing is asked when it is not
 *   env: () => object | null,                  the environment agy is launched with (agyEnv of the shell's)
 *   status: () => Promise<object>,             `agy login --status`, as agyCli answers it (see readStatus)
 *   checkKey?: (account: object) => Promise<{ state: string, why?: string }>,   how a pasted key is checked (the host,
 *                                              which alone can read it: src/account-actions.mjs verifyKey)
 * }} deps
 */
export function agyAccounts({ installed, env, status, checkKey } = {}) {
  // What agy last said in this run, and what it cannot say itself: the user signed it out here, on purpose (`left`),
  // and the plan its usage named for this sign-in (`plan`, with the address it was read for, when agy gave one).
  const mem = { found: null, left: false, plan: null };

  async function ask(hint) {
    if (isPlain(hint) && typeof hint.state === 'string') return hint.state === 'ok' || hint.state === 'signed-out' ? hint : { state: 'unknown' };
    try { return readStatus(await status?.()); } catch { return { state: 'unknown' }; }
  }

  return {
    ids: [DEFAULT_ID],
    base: () => { try { const e = env?.(); return isPlain(e) ? e : null; } catch { return null; } },
    label: labelFor,
    agrees,
    asFound: (list) => list.find((a) => a.id === DEFAULT_ID)?.id ?? null,
    launchEnv,
    launchConfig,
    provider: () => null,
    // agy's own sign-in is "as agy finds itself": choosing it is choosing nothing.
    choice: (id) => (id === DEFAULT_ID ? null : id),

    /** Ask about one account Canopy added: a pasted key is checked with Google by the host that keeps it. */
    async verify(chosen) {
      if (isPastedKey(chosen)) return typeof checkKey === 'function' ? checkKey({ ...chosen }) : { state: 'unknown' };
      return { state: 'unknown' };
    },

    /**
     * Ask agy who is signed in (`agy login --status`). With no agy on this Mac nothing is asked and nothing is listed.
     * @param {{ auth?: { state: string, email?: string | null } }} [hint] the environment check's own answer, if it has one
     */
    async detect({ auth } = {}) {
      let there = false;
      try { there = installed?.() === true; } catch { there = false; }
      if (!there) { mem.found = null; return { known: true, accounts: [] }; }
      const found = await ask(auth);
      if (found.state === 'unknown') return { known: false };
      mem.found = found;
      if (found.state === 'signed-out') {
        mem.plan = null;
        // Signed out here, on purpose: the account goes from the list rather than staying on it as a problem.
        return { known: true, accounts: mem.left ? [] : [{ id: DEFAULT_ID, state: 'signed-out' }] };
      }
      mem.left = false;
      const email = str(found.email);
      // A plan read for another address is not this sign-in's.
      if (mem.plan && email && mem.plan.email && !sameText(mem.plan.email, email)) mem.plan = null;
      // A Google Cloud project is billed pay as you go, per use: no plan and no limits, so it is not a `plan` account.
      const cloud = found.via === 'cloud';
      return { known: true, accounts: [{
        id: DEFAULT_ID, state: 'ok', kind: cloud ? 'external' : 'plan', via: str(found.via, 20), email,
        plan: cloud ? null : mem.plan?.value ?? null, ...(cloud && str(found.project, 100) && { project: str(found.project, 100) }),
      }] };
    },

    // ---- for the sign-in flow and the usage reader (src/agy-ipc.mjs) ----

    /** What agy last said in this run, without asking again: { state } or null before it has said. */
    known() { return mem.found ? { state: mem.found.state, via: mem.found.via ?? null, ...(mem.found.project && { project: mem.found.project }) } : null; },
    /**
     * The plan agy's usage named for the sign-in in use. True when that changed what is known (the list is worth
     * asking again for).
     */
    notePlan(plan) {
      const value = str(plan, 40);
      // A Cloud project has no plan to name.
      if (!value || mem.found?.state !== 'ok' || mem.found.via === 'cloud' || mem.plan?.value === value) return false;
      mem.plan = { value, email: str(mem.found.email) };
      return true;
    },
    /** Someone signed in or out here: what was known of the last sign-in's plan is not this one's. */
    forget() { mem.plan = null; },
    /** The user signed agy out here. Forgotten as soon as agy says someone is signed in again. */
    left() { mem.left = true; mem.plan = null; },
  };
}
