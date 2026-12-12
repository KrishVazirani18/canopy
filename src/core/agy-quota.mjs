// Antigravity's usage limits, read for the whole app by one reader.
//
// agy says how much of the plan's limits is used only through `agy usage --json`: a process of its own, whoever asks
// (the Usage tab, or a chat after a turn). So it is asked here, and only here, and only:
//   - for agy's own sign-in (a pasted Gemini key has no plan limits: 'unsupported'; a Google Cloud project, billed pay
//     as you go, says "no quota summary": 'no-limits', which is not an error and is not asked again for NO_LIMITS_MS),
//   - while that sign-in is the Antigravity account in use (nothing is asked about an account that is not),
//   - when something wants the numbers: a chat's read runs a process only while the window wants them (`wanted`);
//     otherwise the chat gets what was read last, or nothing,
//   - at most every QUOTA_EVERY_MS (a click: QUOTA_CLICK_MS), one run at a time: a second ask while one runs shares it.
// When the account in use changes, or someone signs in or out, `forget()` lets what was read go.
//
//   AgyQuota          the reader
//   readAgyUsage      the one run: `agy usage --json` with the plan sign-in's environment, as { ok, usage } (the host
//                     hands it in, so no test starts agy)
//
// Nothing here touches Electron. Nothing exported throws, and async methods resolve.
import { DEFAULT_ID, planOf } from './accounts-agy.mjs';

export const QUOTA_EVERY_MS = 3 * 60_000;   // the floor between two runs of `agy usage --json`
export const QUOTA_CLICK_MS = 30_000;       // the floor when someone clicked for it
export const NO_LIMITS_MS = 60 * 60_000;    // an account with no limits to read is not asked again for this long (a click asks)

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const CODES = new Set(['signed-out', 'not-installed', 'timeout', 'unreadable', 'unsupported', 'no-limits', 'failed']);

/**
 * One run of `agy usage --json`, as the reader takes it. `cli(args)` is agy-host.mjs's `agyCli` bound to agy's path
 * and the plan sign-in's environment (`agyEnv(base)`: no key, whatever the shell exports); `parse` is its `parseUsage`.
 * @returns {Promise<{ ok: true, usage: object } | { ok: false, code: string }>}
 */
export async function readAgyUsage({ cli, parse }) {
  try {
    const r = await cli(['usage', '--json']);
    if (!isPlain(r) || r.ok !== true) return { ok: false, code: CODES.has(r?.code) ? r.code : 'failed' };
    const u = parse(r.stdout, r.stderr);
    if (u?.ok === true && isPlain(u.data)) return { ok: true, usage: u.data };
    return { ok: false, code: CODES.has(u?.code) ? u.code : 'unreadable' };
  } catch { return { ok: false, code: 'failed' }; }
}

export class AgyQuota {
  /**
   * @param {{
   *   read: () => Promise<{ ok: boolean, usage?: object, code?: string }>,   one run (readAgyUsage)
   *   inUse: () => string | null,       the Antigravity account in use (accounts.view().inUse.antigravity)
   *   wanted?: () => boolean,           does the window want the numbers now (the Usage tab is on screen)?
   *   onRead?: (answer: object) => void,   a run ended: { ok, usage, plan, at } or { ok: false, code, at }
   *   now?: () => number, log?: (msg: string) => void,
   * }} deps
   */
  constructor({ read, inUse, wanted, onRead, now, log } = {}) {
    this.readFn = typeof read === 'function' ? read : async () => ({ ok: false, code: 'failed' });
    this.inUse = typeof inUse === 'function' ? inUse : () => null;
    this.wanted = typeof wanted === 'function' ? wanted : () => false;
    this.onRead = typeof onRead === 'function' ? onRead : () => {};
    this.now = typeof now === 'function' ? now : Date.now;
    this.logFn = typeof log === 'function' ? log : () => {};
    this.kept = null;     // the last answer: { ok, usage?, plan?, code?, at }
    this.flying = null;   // the run in flight
    this.gen = 0;         // bumped by forget(): a run that started before it is nobody's
    this.runs = 0;
  }

  log(msg) { try { this.logFn(msg); } catch { /* logging never breaks a read */ } }

  // Is agy's own sign-in the account in use? A key ('unsupported'), or nothing found yet ('skipped'), is not.
  #mine() {
    let id = null;
    try { id = this.inUse(); } catch { id = null; }
    if (id === DEFAULT_ID) return null;
    return { ok: false, code: typeof id === 'string' && id ? 'unsupported' : 'skipped' };
  }

  /** What was read last, if it was read for the account in use: a copy, or null. Starts nothing. */
  last() {
    if (this.#mine() || !this.kept) return null;
    return this.kept.ok ? { ...this.kept } : null;
  }

  /**
   * The numbers for the account in use: what was read in the last few minutes, or a run of `agy usage --json`.
   * `click`: someone asked just now, so what is more than QUOTA_CLICK_MS old is read again.
   * @returns {Promise<{ ok: true, usage: object, plan: string | null, at: number } | { ok: false, code: string }>}
   */
  get({ click = false } = {}) {
    const not = this.#mine();
    if (not) return Promise.resolve(not);
    if (this.flying) return this.flying;
    const floor = click === true ? QUOTA_CLICK_MS : this.kept?.code === 'no-limits' ? NO_LIMITS_MS : QUOTA_EVERY_MS;
    if (this.kept && this.now() - this.kept.at < floor) return Promise.resolve({ ...this.kept });
    return this.#run();
  }

  /**
   * What a chat on `accountId` asks after a turn (AgySession's `usage` option). A chat on a key has none to read,
   * ever ('unsupported': the chat stops asking). Otherwise a process is run only while the window wants the numbers;
   * when it does not, the chat gets what was read last, if anything.
   */
  forChat(accountId) {
    if (typeof accountId === 'string' && accountId && accountId !== DEFAULT_ID) return Promise.resolve({ ok: false, code: 'unsupported' });
    const not = this.#mine();
    if (not) return Promise.resolve({ ok: false, code: 'skipped' });
    let want = false;
    try { want = this.wanted() === true; } catch { want = false; }
    if (want) return this.get();
    const kept = this.last();
    return Promise.resolve(kept ?? { ok: false, code: 'skipped' });
  }

  /** Another account is in use, or someone signed in or out: what was read is let go, and a run in flight is ignored. */
  forget() {
    this.gen += 1;
    this.kept = null;
    this.flying = null;
  }

  #run() {
    const gen = this.gen;
    this.runs += 1;
    const run = (async () => {
      let r;
      try { r = await this.readFn(); } catch { r = null; }
      const at = this.now();
      const answer = isPlain(r) && r.ok === true && isPlain(r.usage)
        ? { ok: true, usage: r.usage, plan: planOf(r.usage), at }
        : { ok: false, code: CODES.has(r?.code) ? r.code : 'failed', at };
      if (gen !== this.gen) return { ok: false, code: 'skipped' };
      this.flying = null;
      this.kept = answer;
      if (!answer.ok && answer.code !== 'no-limits') this.log(`antigravity: usage could not be read (${answer.code})`);
      try { this.onRead({ ...answer }); } catch { /* an observer never breaks a read */ }
      return { ...answer };
    })();
    this.flying = run;
    return run;
  }
}
