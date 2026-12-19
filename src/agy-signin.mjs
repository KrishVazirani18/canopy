// Signing in to Antigravity from Canopy, and out again when the user asks.
//
// The sign-in is agy's own: Canopy runs `agy login` and waits. agy opens Google's page in the browser itself, takes
// the answer on a local port, and keeps the login where it always does (the Mac's Keychain; on Windows, Windows Credential Manager). Canopy never sees the
// login, never reads where agy keeps it, and never changes where it is kept. When the browser cannot hand the answer
// back (another device, a blocked page), "Use a Code Instead" runs `agy login --no-browser`: agy prints Google's page,
// Canopy opens it in the browser, and the code Google shows is typed into agy, through the window, as the user pastes
// it. That code is written to agy and nowhere else: not kept, not logged, not sent back.
//
//   AgySignIn          the sheet's state (`view`) and what a user can ask for: start, code, cancel, reopen, dismiss,
//                      signOut
//   googleSignInPage   the address agy printed for its sign-in, if it is Google's own page (the only one opened)
//   LOGIN_ARGS         the only two ways `agy login` is run
//
// The rules, each with a test (agy-signin.test.mjs):
//  - A sign-in is started only when `agy login --status`, asked right before, says nobody is signed in.
//  - Nobody is signed out except by `signOut`, which the window reaches only through its own confirmation.
//  - What agy prints is read for three things and kept for none: Google's page (kept in memory to open it again,
//    never sent to the window or logged), the prompt for a code, and how it ended. A failure is said in Canopy's own
//    words; agy's own line is passed on only when it is one short line with no address in it.
//  - Every `agy login` Canopy starts is ended by Canopy: on cancel, on a change of mode, after ten minutes, on quit.
//
// Contract: nothing here throws, and every async method resolves.
import { spawn } from 'node:child_process';
import { agyEnv, scratchDir } from './core/agy-host.mjs';
import { DEFAULT_ID, agyStatus, readStatus } from './core/accounts-agy.mjs';
import { machineWord } from './core/machine.mjs';

/** idle: no sheet. starting, waiting, checking: a sign-in is under way. done, failed: it ended, and the sheet says how. */
export const PHASES = Object.freeze(['idle', 'starting', 'waiting', 'checking', 'done', 'failed']);
const UNDER_WAY = new Set(['starting', 'waiting', 'checking']);
/** The only ways `agy login` is run: agy's browser sign-in, and the one that prints the page and asks for a code. */
export const LOGIN_ARGS = Object.freeze({ browser: Object.freeze(['login']), code: Object.freeze(['login', '--no-browser']) });

const TIMINGS = Object.freeze({
  limit: 10 * 60_000,                 // a sign-in nobody finished is stopped
  verifyTries: 3, verifyEvery: 400,   // asking agy whether someone is signed in, once its sign-in ended well
  settle: 4000,                       // how long the sheet waits for the list of accounts to catch up
  kill: 2000,                         // SIGTERM, then SIGKILL this much later
});

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const KEEP = 4096; // how much of what agy printed is held, to find the page and the prompt in it

// What agy prints, as far as Canopy reads it (agy 1.5.29).
const URL_IN = /https:\/\/[^\s"'<>]+/g;
const ASKS_CODE = /paste the authorization code/i;
// agy could not open the browser itself: Canopy opens the page, and agy's own listener still takes the answer.
const NO_BROWSER = /could not open a browser/i;
// agy could not take the answer on a local port: only a code can finish this sign-in.
const NO_LISTENER = /couldn.t start the local sign-in listener/i;
const TIMED_OUT = /timed out/i;

/**
 * Google's sign-in page as Canopy will open it, or null. Only https://accounts.google.com is ever opened: whatever
 * else agy prints (another site, a file, another app's scheme) never reaches the system.
 */
export function googleSignInPage(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 8192) return null;
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'accounts.google.com' && !u.port && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

/** A pasted code as it may be typed into agy: one line of printable text, or null. */
function codeLine(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!t || t.length > 4096 || /[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
}

export class AgySignIn {
  /**
   * @param {{
   *   agyPath: () => string | null,   where agy is (main's envInfo.agyPath): no agy, no sign-in
   *   env: () => object | null,       the shell's environment (agy is run with agyEnv of it: no key)
   *   status: () => Promise<object>,  `agy login --status`, as agyCli answers it
   *   logout: () => Promise<object>,  `agy logout`, as agyCli answers it
   *   open: (url: string) => unknown, open an address in the user's browser (may reject, or answer false)
   *   engine: object,                 the registry's Antigravity half (agyAccounts): known, left, forget
   *   registry: object,               the registry (Accounts): refresh, view
   *   onChange?: (view: object) => void,   what the sheet shows changed
   *   onLogin?: () => void,           agy was signed in or out here: what was read with the old login is stale
   *   spawnFn?: typeof spawn, log?: (msg: string) => void, timings?: Partial<typeof TIMINGS>,
   * }} deps
   */
  constructor({ agyPath, env, status, logout, open, engine, registry, onChange, onLogin, spawnFn = spawn, log, timings } = {}) {
    this.agyPathFn = typeof agyPath === 'function' ? agyPath : () => null;
    this.envFn = typeof env === 'function' ? env : () => null;
    this.statusFn = typeof status === 'function' ? status : async () => null;
    this.logoutFn = typeof logout === 'function' ? logout : async () => null;
    this.openFn = typeof open === 'function' ? open : null;
    this.engine = engine ?? null;
    this.registry = registry ?? null;
    this.onChange = typeof onChange === 'function' ? onChange : () => {};
    this.onLogin = typeof onLogin === 'function' ? onLogin : () => {};
    this.spawnFn = spawnFn;
    this.logFn = typeof log === 'function' ? log : () => {};
    this.t = { ...TIMINGS, ...(isPlain(timings) ? timings : {}) };

    this.phase = 'idle';
    this.mode = null;        // 'browser' | 'code': how the sign-in under way runs
    this.needsCode = false;  // agy is asking for the code Google showed
    this.message = null;     // one plain sentence, when a sign-in failed or a code was not taken
    this.detail = null;      // agy's own line for a failure, when it is fit to show
    this.run = 0;            // goes up whenever the sheet's sign-in is called off or replaced
    this.child = null;       // the `agy login` Canopy started
    this.out = '';           // the end of what it printed, to find the page and the prompt. Never sent, never logged.
    this.scan = '';          // what it printed since it last asked for a code
    this.url = null;         // Google's page, kept only to open it again. Never sent to the window, never logged.
    this.codeSent = false;
    this.opened = false;     // Canopy opened Google's page for this sign-in
    this.timer = null;
    this.leaving = false;    // a sign-out is in flight
    this.lastView = null;
  }

  log(msg) { try { this.logFn(String(msg)); } catch { /* logging never breaks the flow */ } }

  // ---- what the window shows ----

  /** What is known about agy's sign-in right now, without asking: { installed, signedIn: true | false | null, method }. */
  status() {
    const installed = this.#path() !== null;
    if (!installed) return { installed, signedIn: null, method: null };
    try { return { installed, ...agyStatus(this.#row(), this.engine?.known?.() ?? null) }; } catch { return { installed, signedIn: null, method: null }; }
  }

  /**
   * The sheet. Nothing in it names who is signed in beyond the plan agy named, and Google's page is not in it.
   *   phase      idle | starting | waiting | checking | done | failed
   *   mode       'browser' (agy opened Google's page) | 'code' (a code is pasted) | null
   *   needsCode  agy is asking for the code: the window shows a field (`code(text)`)
   *   canReopen  Google's page can be opened again (`reopen`)
   *   message, detail   how it failed, or why a code was not taken
   *   installed, signedIn, canSignIn, signingOut   as Codex's sheet has them
   *   plan       the plan of the account signed in, once agy has named it (shown when it is done)
   *   via, project   how agy is signed in, as `agy login --status` said: 'google' (a Google account) or 'cloud' (a Google
   *              Cloud project, billed pay as you go: `project` names it, and there is no plan); null when not known
   */
  view() {
    const s = this.status();
    const quiet = !UNDER_WAY.has(this.phase) && !this.leaving;
    const cloud = s.via === 'cloud';
    return {
      phase: this.phase, mode: this.mode, needsCode: this.needsCode, canReopen: UNDER_WAY.has(this.phase) && !!this.url,
      message: this.message, detail: this.detail,
      installed: s.installed, signedIn: s.signedIn, canSignIn: s.installed && s.signedIn === false && quiet, signingOut: this.leaving,
      plan: this.phase === 'done' && !cloud ? this.#row()?.plan ?? null : null,
      via: s.signedIn === true ? s.via ?? null : null, project: s.signedIn === true && cloud ? s.project ?? null : null,
    };
  }

  /** Tell the window again if what it shows changed (the plan arrived, the list changed). */
  touch() { this.#emit(); }

  // ---- signing in ----

  /**
   * Start a sign-in, or change how the one under way runs. `mode`: 'browser' (default) or 'code'.
   * Resolves once agy has been started (or it is clear it will not be): { ok, code?, ...view }. How it ends arrives
   * through `onChange`.
   */
  async start(mode = 'browser') {
    try {
      const want = mode === 'code' ? 'code' : 'browser';
      if (UNDER_WAY.has(this.phase)) {
        // Still asking agy who is signed in: the sign-in starts the way asked for last.
        if (this.phase === 'starting' && !this.child) { this.mode = want; this.#emit(); return { ok: true, ...this.view() }; }
        if (this.phase === 'checking' || want === this.mode || !this.child) return { ok: true, ...this.view() };
        this.log(`sign-in: ${want === 'code' ? 'using a code instead' : 'using the browser instead'}`);
        this.#launch(want, ++this.run);
        return { ok: true, ...this.view() };
      }
      if (this.leaving) return { ok: false, code: 'busy', ...this.view() };
      if (!this.#path()) return { ok: false, code: 'not-installed', ...this.view() };
      const run = ++this.run;
      this.#forget();
      this.mode = want;
      this.#set('starting');

      // Who is signed in right now? agy's word, asked this moment: not what the list said a minute ago.
      const found = await this.#ask();
      if (run !== this.run) return this.#off();
      if (found.state === 'unknown') return this.#fail('no-answer', 'Antigravity did not answer. Try again in a moment.');
      if (found.state === 'ok') {
        this.log('sign-in: not started, Antigravity is already signed in');
        await this.#settle(found);
        if (run !== this.run) return this.#off();
        this.#set('done');
        return { ok: true, code: 'signed-in', ...this.view() };
      }
      if (!this.#launch(this.mode ?? want, run)) return { ok: false, code: 'launch-failed', ...this.view() };
      return { ok: true, ...this.view() };
    } catch (err) {
      this.log(`sign-in: ${err?.message ?? err}`);
      return this.#fail('internal', 'The sign-in could not be started.');
    }
  }

  /**
   * The code Google showed, pasted in the window: typed into agy, followed by Return. Only while agy asks for one.
   * The code is not kept, logged or sent back.
   */
  code(text) {
    try {
      const line = codeLine(text);
      if (!line) return { ok: false, code: 'invalid-input', ...this.view() };
      if (!this.needsCode || !this.child?.stdin || this.child.stdin.destroyed) return { ok: false, code: 'not-asked', ...this.view() };
      this.child.stdin.write(`${line}\n`);
      this.needsCode = false;
      this.codeSent = true;
      this.message = null;
      this.log('sign-in: a code was passed to Antigravity');
      this.#set('checking');
      return { ok: true, ...this.view() };
    } catch (err) {
      this.log(`sign-in: ${err?.message ?? err}`);
      return { ok: false, code: 'internal', ...this.view() };
    }
  }

  /** Call the sign-in off: agy is stopped and the sheet goes at once. */
  async cancel() {
    try {
      if (!UNDER_WAY.has(this.phase)) return { ok: true, ...this.view() };
      this.run += 1;
      this.#stopChild();
      this.#forget();
      this.#set('idle');
      this.log('sign-in: cancelled');
    } catch (err) { this.log(`sign-in: ${err?.message ?? err}`); }
    return { ok: true, ...this.view() };
  }

  /** Open Google's page again (the tab was closed). Only while a sign-in is under way and agy printed the page. */
  async reopen() {
    let opened = false;
    try { opened = UNDER_WAY.has(this.phase) && !!this.url && !!this.openFn && (await this.openFn(this.url)) !== false; } catch { opened = false; }
    return { ok: opened, ...this.view() };
  }

  /** The user has read how it ended: the sheet goes. */
  dismiss() {
    if (this.phase === 'done' || this.phase === 'failed') { this.#forget(); this.mode = null; this.#set('idle'); }
    return { ok: true, ...this.view() };
  }

  /** Canopy is quitting: a sign-in under way is stopped. */
  close() {
    this.run += 1;
    this.#stopChild();
  }

  // ---- signing out ----

  /**
   * Sign agy out on this Mac, because the user asked for exactly that (the window's own confirmation). agy is one
   * sign-in for the terminal and Canopy, so the terminal's `agy` is signed out too. Never called for any other reason.
   * Afterwards the account leaves the list: signed out on purpose is not a problem to fix.
   */
  async signOut() {
    if (UNDER_WAY.has(this.phase) || this.leaving) return { ok: false, code: 'busy', message: 'Finish or cancel the sign-in first.' };
    if (!this.#path()) return { ok: false, code: 'not-installed', message: `Antigravity is not on this ${machineWord()}.` };
    this.leaving = true;
    this.#emit();
    try {
      const r = await this.logoutFn();
      if (!isPlain(r) || r.ok !== true || r.exit !== 0) {
        this.log(`sign-out: Antigravity did not sign out (${r?.code ?? (r?.exit ?? 'no answer')})`);
        return { ok: false, code: r?.code ?? 'failed', message: 'Antigravity could not be signed out. Try again in a moment.' };
      }
      this.log('sign-out: signed out, as asked');
      this.engine?.left?.();
      await this.#settle();
      this.#loginChanged();
      return { ok: true };
    } catch (err) {
      this.log(`sign-out: ${err?.message ?? err}`);
      return { ok: false, code: 'internal', message: 'Antigravity could not be signed out. Try again in a moment.' };
    } finally { this.leaving = false; this.#emit(); }
  }

  // ---- the `agy login` process ----

  // Start `agy login` the given way, replacing any Canopy started before. False when it could not be started.
  #launch(mode, run) {
    this.#stopChild();
    const agyPath = this.#path();
    this.mode = mode;
    this.out = '';
    this.scan = '';
    this.url = null;
    this.needsCode = false;
    this.codeSent = false;
    this.opened = false;
    this.message = null;
    this.detail = null;
    if (!agyPath) { this.#fail('not-installed', `Antigravity is not on this ${machineWord()}.`); return false; }
    let child;
    try {
      child = this.spawnFn(agyPath, [...LOGIN_ARGS[mode]], { cwd: scratchDir(), env: agyEnv(this.envFn() ?? undefined), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      this.log(`sign-in: agy could not be started (${err?.code ?? 'error'})`);
      this.#fail('launch-failed', 'Antigravity’s sign-in could not be started.');
      return false;
    }
    this.child = child;
    const mine = () => run === this.run && this.child === child;
    const heard = (chunk) => { if (mine()) this.#heard(String(chunk ?? ''), run); };
    child.stdout?.on('data', heard);
    child.stderr?.on('data', heard);
    child.stdin?.on('error', () => {});
    child.on?.('error', (err) => {
      if (!mine()) return;
      this.child = null;
      this.log(`sign-in: agy could not be started (${err?.code ?? 'error'})`);
      this.#fail('launch-failed', 'Antigravity’s sign-in could not be started.');
    });
    child.on?.('close', (code, signal) => { if (mine()) this.#ended(code, signal, run); });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!mine() || !UNDER_WAY.has(this.phase)) return;
      this.run += 1;
      this.#stopChild();
      this.log('sign-in: left open too long, stopped');
      this.#fail('timed-out', 'The sign-in was open for a long time, so Canopy stopped waiting.');
    }, this.t.limit);
    this.timer.unref?.();
    this.log(`sign-in: started (${mode === 'code' ? 'with a code' : 'in the browser'})`);
    this.#set('waiting');
    return true;
  }

  // What agy printed: Google's page, and whether it asks for a code. Nothing else is read.
  #heard(text, run) {
    this.out = (this.out + text).slice(-KEEP);
    this.scan = (this.scan + text).slice(-KEEP);
    if (this.mode === 'browser' && NO_LISTENER.test(this.out)) {
      // agy cannot take the answer itself: the same sign-in, with a code.
      this.log('sign-in: the browser sign-in could not be used, using a code instead');
      this.#launch('code', ++this.run);
      return;
    }
    const asks = ASKS_CODE.test(this.scan);
    if (!this.url) {
      for (const m of this.out.matchAll(URL_IN)) {
        const page = googleSignInPage(m[0]);
        if (!page) continue;
        this.url = page;
        // agy opens the page itself in the browser sign-in, unless it says it could not, or asks for a code instead.
        if (this.mode === 'code' || NO_BROWSER.test(this.out) || asks) this.#open(run);
        break;
      }
    } else if (this.mode === 'browser' && !this.opened && (NO_BROWSER.test(this.scan) || asks)) this.#open(run);
    if (asks) {
      this.scan = '';
      if (this.codeSent) this.message = 'Google didn’t take that code. Copy it again and paste it here.';
      this.needsCode = true;
      this.codeSent = false;
      this.#set('waiting');
    }
    this.#emit();
  }

  #open(run) {
    const url = this.url;
    if (!url || !this.openFn) return;
    this.opened = true;
    Promise.resolve().then(() => this.openFn(url)).then((ok) => {
      if (ok === false && run === this.run) this.log('sign-in: the browser could not be opened');
    }, () => { if (run === this.run) this.log('sign-in: the browser could not be opened'); });
  }

  // agy's sign-in ended on its own.
  #ended(code, signal, run) {
    this.child = null;
    clearTimeout(this.timer);
    this.timer = null;
    const said = this.out;
    if (code === 0) { this.#verify(run); return; }
    if (this.mode === 'browser' && NO_LISTENER.test(said)) {
      this.log('sign-in: the browser sign-in could not be used, using a code instead');
      this.#launch('code', ++this.run);
      return;
    }
    this.log(`sign-in: did not finish (${signal ?? `exit ${code}`})`);
    const detail = this.#words(said);
    if (TIMED_OUT.test(said)) this.#fail('timed-out', 'The sign-in was open for a long time, so Antigravity stopped waiting.', detail);
    else this.#fail('refused', 'The sign-in was not finished.', detail);
  }

  // agy says its sign-in ended well. It counts once `agy login --status` says so too.
  async #verify(run) {
    try {
      this.#set('checking');
      let found = { state: 'unknown' };
      for (let i = 0; i < this.t.verifyTries && run === this.run; i++) {
        if (i) await sleep(this.t.verifyEvery);
        found = await this.#ask();
        if (found.state === 'ok') break;
      }
      if (run !== this.run) return;
      if (found.state !== 'ok') {
        this.log(`sign-in: agy said it worked, but then said ${found.state}`);
        this.#fail('not-signed-in', 'Antigravity did not finish signing in. Try again.');
        return;
      }
      this.engine?.forget?.();
      await this.#settle(found);
      if (run !== this.run) return;
      this.log('sign-in: signed in');
      this.#forget();
      this.#set('done');
      this.#loginChanged();
    } catch (err) {
      this.log(`sign-in: ${err?.message ?? err}`);
      if (run === this.run) this.#fail('internal', 'Canopy could not check the sign-in.');
    }
  }

  // ---- internals ----

  #path() { try { const p = this.agyPathFn(); return typeof p === 'string' && p ? p : null; } catch { return null; } }

  #row() {
    try { return this.registry?.view?.().list.find((a) => a.engine === 'antigravity' && a.id === DEFAULT_ID) ?? null; } catch { return null; }
  }

  async #ask() { try { return readStatus(await this.statusFn()); } catch { return { state: 'unknown' }; } }

  // The list of accounts catches up (with agy's answer, when there is one), but the sheet never hangs on it.
  #settle(found) {
    const auth = found ? { antigravity: found } : undefined;
    const fold = Promise.resolve().then(() => this.registry?.refresh?.(auth ? { auth } : {})).catch((err) => this.log(`recheck: ${err?.message ?? err}`));
    return Promise.race([fold, sleep(this.t.settle)]);
  }

  // agy's own line for a failure, when it is fit to show: its last line, one line, no address in it, not too long.
  #words(text) {
    const line = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
    if (!line || /https?:|\/\/|@/.test(line) || line.length > 200) return null;
    return line;
  }

  #stopChild() {
    clearTimeout(this.timer);
    this.timer = null;
    const child = this.child;
    this.child = null;
    if (!child) return;
    try { child.stdin?.end(); } catch { /* gone */ }
    try { child.kill('SIGTERM'); } catch { /* gone */ }
    const hard = setTimeout(() => { try { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); } catch { /* gone */ } }, this.t.kill);
    hard.unref?.();
  }

  #forget() {
    this.out = '';
    this.scan = '';
    this.opened = false;
    this.url = null;
    this.needsCode = false;
    this.codeSent = false;
    this.message = null;
    this.detail = null;
  }

  #off() { return { ok: this.phase !== 'idle' && this.phase !== 'failed', ...(this.phase === 'idle' && { code: 'cancelled' }), ...this.view() }; }

  #fail(code, message, detail = null) {
    this.#stopChild();
    this.#forget();
    this.message = message;
    this.detail = detail;
    this.#set('failed');
    return { ok: false, code, ...this.view() };
  }

  #set(phase) {
    this.phase = phase;
    this.#emit();
  }

  #loginChanged() { try { this.onLogin(); } catch { /* an observer never breaks the flow */ } }

  // The window hears about a change once, not about every step that changed nothing it shows.
  #emit() {
    try {
      const view = this.view();
      const json = JSON.stringify(view);
      if (json === this.lastView) return;
      this.lastView = json;
      this.onChange(view);
    } catch { /* an observer never breaks the flow */ }
  }
}
