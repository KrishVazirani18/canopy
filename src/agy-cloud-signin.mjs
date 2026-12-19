// Signing in to Antigravity with a Google Cloud project (pay as you go, billed to the project and its credits).
//
// `agy login` has no way to name a Google Cloud project: only agy's own interactive screen does. Signed out, plain
// `agy` opens with its sign-in menu, where the user picks Google, then "Use a Google Cloud project", Pay As You Go,
// the project and a location. So Canopy runs plain `agy` in a real terminal in the sheet (node-pty, as Claude Code's
// sign-in runs: src/core/signin.mjs), and the user picks there with the arrow keys and Return. What agy draws and what
// the user types pass straight between the window's terminal and agy: nothing here reads, keeps or logs either one.
//
// Whether it worked is never read off the screen. While agy runs, Canopy asks `agy login --status` every two seconds
// (accounts-agy.mjs readStatus), as the browser sign-in does once it ends. Signed in through a Google Cloud project:
// agy is stopped at once, the list of accounts catches up, and the sheet says which project. Signed in with a Google
// account's plan instead (the user picked that inside agy): the same, once that answer has held for a while, or agy
// has ended, so a status read halfway through agy's menu (Google answered, the project not picked yet) does not cut
// the menu short.
//
//   AgyCloudSignIn    the sheet's state (`view`) and what a user can ask for: begin, replace, attach, write, resize,
//                     cancel, dismiss
//   CLOUD_ARGS        how agy is run for it: no arguments, agy's own interactive screen
//
// The rules, each with a test (agy-cloud-signin.test.mjs):
//  - agy is asked who is signed in before anything starts. Someone is: the sheet says this replaces that sign-in, and
//    `agy logout` runs only on the user's click (`replace`). Never for any other reason.
//  - agy starts only once the window's terminal is there (`attach`), so none of what it draws is ever held.
//  - It runs with agy's own environment (agyEnv: no key, nothing of Canopy's) in Canopy's scratch folder.
//  - Every agy Canopy starts is ended by Canopy: once signed in, on cancel, after ten minutes, on quit. SIGTERM, then
//    SIGKILL if it has not gone.
//  - One at a time, and not while the browser sign-in or a sign-out is under way (`busy`).
//
// Contract: nothing here throws, and every async method resolves.
import { randomUUID } from 'node:crypto';
import { agyEnv, scratchDir } from './core/agy-host.mjs';
import { DEFAULT_ID, readStatus } from './core/accounts-agy.mjs';
import { machineWord } from './core/machine.mjs';

/**
 * idle: no sheet. starting: agy is being asked who is signed in. confirm: someone is, and the sheet asks before
 * replacing that sign-in. leaving: `agy logout`, as the user asked. ready: waiting for the window's terminal.
 * running: agy's screen is in the sheet. checking: agy said it is signed in, the list catches up. done, failed: it
 * ended, and the sheet says how.
 */
export const PHASES = Object.freeze(['idle', 'starting', 'confirm', 'leaving', 'ready', 'running', 'checking', 'done', 'failed']);
const UNDER_WAY = new Set(['starting', 'confirm', 'leaving', 'ready', 'running', 'checking']);
/** agy's own interactive screen: no sign-in arguments (there are none for a Cloud project). */
export const CLOUD_ARGS = Object.freeze([]);

const TIMINGS = Object.freeze({
  limit: 10 * 60_000,   // a sign-in nobody finished is stopped
  every: 2000,          // how often `agy login --status` is asked while agy runs
  planHold: 60_000,     // signed in with a plan (not a project): agy is stopped once that has held this long, or it ends
  attach: 20_000,       // nobody showed the terminal: the sheet goes, nothing was started
  settle: 4000,         // how long the sheet waits for the list of accounts to catch up
  kill: 2000,           // SIGTERM, then SIGKILL this much later
});
const MAX_INPUT = 64 * 1024; // one write from the window's terminal: a paste, never megabytes

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const size = (n, fallback) => (Number.isInteger(n) && n >= 2 && n <= 1000 ? n : fallback);

export class AgyCloudSignIn {
  /**
   * @param {{
   *   agyPath: () => string | null,   where agy is (main's envInfo.agyPath): no agy, no sign-in
   *   env: () => object | null,       the shell's environment (agy is run with agyEnv of it: no key)
   *   status: () => Promise<object>,  `agy login --status`, as agyCli answers it
   *   logout: () => Promise<object>,  `agy logout`, as agyCli answers it. Only ever from `replace`.
   *   spawn: (file: string, args: string[], opts: object) => object,   node-pty's `spawn` (a fake in tests)
   *   engine: object,                 the registry's Antigravity half (agyAccounts): left, forget
   *   registry: object,               the registry (Accounts): refresh, view
   *   busy?: () => boolean,           the browser sign-in or a sign-out is under way: this one waits for it
   *   onState?: (view: object) => void,              what the sheet shows changed
   *   onData?: (id: string, data: string) => void,   what agy draws, for the window's terminal only
   *   onLogin?: () => void,           agy was signed in or out here: what was read with the old login is stale
   *   log?: (msg: string) => void, timings?: Partial<typeof TIMINGS>,
   * }} deps
   */
  constructor({ agyPath, env, status, logout, spawn, engine, registry, busy, onState, onData, onLogin, log, timings } = {}) {
    this.agyPathFn = typeof agyPath === 'function' ? agyPath : () => null;
    this.envFn = typeof env === 'function' ? env : () => null;
    this.statusFn = typeof status === 'function' ? status : async () => null;
    this.logoutFn = typeof logout === 'function' ? logout : async () => null;
    this.spawnFn = typeof spawn === 'function' ? spawn : null;
    this.engine = engine ?? null;
    this.registry = registry ?? null;
    this.busyFn = typeof busy === 'function' ? busy : () => false;
    this.onState = typeof onState === 'function' ? onState : () => {};
    this.onData = typeof onData === 'function' ? onData : () => {};
    this.onLogin = typeof onLogin === 'function' ? onLogin : () => {};
    this.logFn = typeof log === 'function' ? log : () => {};
    this.t = { ...TIMINGS, ...(isPlain(timings) ? timings : {}) };

    this.phase = 'idle';
    this.id = null;          // this sign-in's id: the window's terminal names it in attach, write and resize
    this.run = 0;            // goes up whenever a sign-in is called off or replaced
    this.pty = null;         // the agy Canopy started
    this.exited = new WeakSet(); // agy processes that have ended: only one still running is killed harder
    this.current = null;     // who agy says is signed in, while the sheet asks before replacing it: { via, project }
    this.found = null;       // agy's answer once signed in: { via, project }
    this.message = null;     // one plain sentence, when it failed
    this.timer = null;       // the ten minutes, or the wait for the window's terminal
    this.poll = null;
    this.planSince = 0;      // when agy first said a plan (not a project) is signed in, in this run
    this.lastView = null;
  }

  log(msg) { try { this.logFn(String(msg)); } catch { /* logging never breaks the flow */ } }

  /** A sign-in of this kind is under way (the browser sign-in waits for it). */
  get underWay() { return UNDER_WAY.has(this.phase); }

  /**
   * The sheet. Nothing in it names who is signed in beyond how (a plan's name, or the project): no address.
   *   id         this sign-in, for the terminal (attach, input, resize); null when there is none
   *   phase      see PHASES
   *   current    while `confirm`: how agy is signed in now, { via: 'google' | 'cloud' | null, plan, project }
   *   via, project, plan   once done: how agy is signed in now
   *   message    how it failed, in Canopy's words
   */
  view() {
    const row = this.#row();
    const plan = (f) => (f?.via === 'cloud' ? null : row?.plan ?? null);
    return {
      id: this.id, phase: this.phase, message: this.message,
      current: this.phase === 'confirm' && this.current ? { via: this.current.via ?? null, project: this.current.project ?? null, plan: plan(this.current) } : null,
      via: this.phase === 'done' ? this.found?.via ?? null : null,
      project: this.phase === 'done' && this.found?.via === 'cloud' ? this.found.project ?? null : null,
      plan: this.phase === 'done' ? plan(this.found) : null,
    };
  }

  /** Tell the window again if what it shows changed (the plan arrived). */
  touch() { this.#emit(); }

  /**
   * Open the sheet: agy is asked who is signed in. Nobody: the window's terminal can start agy (`ready`). Someone:
   * the sheet asks first (`confirm`). Resolves to { ok, code?, ...view }.
   */
  async begin() {
    try {
      if (UNDER_WAY.has(this.phase)) return { ok: true, ...this.view() };
      if (this.#busy()) return { ok: false, code: 'busy', ...this.view() };
      if (!this.#path()) return { ok: false, code: 'not-installed', ...this.view() };
      if (!this.spawnFn) return { ok: false, code: 'unavailable', ...this.view() };
      const run = ++this.run;
      this.#forget();
      this.id = randomUUID();
      this.#set('starting');
      const found = await this.#ask();
      if (run !== this.run) return this.#off();
      if (found.state === 'unknown') return this.#fail('no-answer', 'Antigravity did not answer. Try again in a moment.');
      if (found.state === 'ok') {
        this.current = { via: found.via ?? null, project: found.project ?? null };
        this.log('cloud sign-in: Antigravity is signed in, asking before replacing it');
        this.#set('confirm');
        return { ok: true, ...this.view() };
      }
      this.#ready(run);
      return { ok: true, ...this.view() };
    } catch (err) {
      this.log(`cloud sign-in: ${err?.message ?? err}`);
      return this.#fail('internal', 'The sign-in could not be started.');
    }
  }

  /**
   * The user clicked to replace the sign-in agy has now: `agy logout`, then the terminal can start agy. Only from
   * `confirm`, which is only reached when agy said someone is signed in. Resolves to { ok, code?, ...view }.
   */
  async replace() {
    if (this.phase !== 'confirm') return { ok: false, code: 'not-asked', ...this.view() };
    const run = this.run;
    this.#set('leaving');
    try {
      const r = await this.logoutFn();
      if (run !== this.run) return this.#off();
      if (!isPlain(r) || r.ok !== true || r.exit !== 0) {
        this.log(`cloud sign-in: Antigravity did not sign out (${r?.code ?? r?.exit ?? 'no answer'})`);
        return this.#fail('logout-failed', 'Antigravity could not be signed out, so nothing was changed. Try again in a moment.');
      }
      this.log('cloud sign-in: signed out, as asked, to sign in again');
      this.engine?.left?.();
      this.current = null;
      await this.#settle();
      if (run !== this.run) return this.#off();
      this.#loginChanged();
      this.#ready(run);
      return { ok: true, ...this.view() };
    } catch (err) {
      this.log(`cloud sign-in: ${err?.message ?? err}`);
      if (run !== this.run) return this.#off();
      return this.#fail('internal', 'Antigravity could not be signed out. Try again in a moment.');
    }
  }

  /**
   * The window's terminal is on screen: start agy's own screen in it. Only once per sign-in.
   * @returns {{ ok: boolean, code?: string }}
   */
  attach(id, cols, rows) {
    try {
      if (!this.#mine(id)) return { ok: false, code: 'closed' };
      if (this.phase === 'running') return { ok: true };
      if (this.phase !== 'ready') return { ok: false, code: 'not-ready' };
      const agyPath = this.#path();
      if (!agyPath) { this.#fail('not-installed', `Antigravity is not on this ${machineWord()}.`); return { ok: false, code: 'not-installed' }; }
      const run = this.run;
      clearTimeout(this.timer);
      let pty;
      try {
        pty = this.spawnFn(agyPath, [...CLOUD_ARGS], {
          name: 'xterm-256color', cols: size(cols, 80), rows: size(rows, 24), cwd: scratchDir(),
          env: { ...agyEnv(this.envFn() ?? undefined), TERM: 'xterm-256color', COLORTERM: 'truecolor' },
        });
      } catch (err) {
        this.log(`cloud sign-in: agy could not be started (${err?.code ?? err?.name ?? 'error'})`);
        this.#fail('launch-failed', 'Antigravity’s sign-in could not be started.');
        return { ok: false, code: 'launch-failed' };
      }
      this.pty = pty;
      const mine = () => run === this.run && this.pty === pty;
      // Straight through to the window's terminal. Nothing is kept, counted or looked at.
      try { pty.onData((data) => { if (mine()) { try { this.onData(this.id, data); } catch { /* the window is gone */ } } }); } catch { /* no output to show */ }
      try { pty.onExit(() => { this.exited.add(pty); if (mine()) { this.pty = null; this.#ended(run); } }); } catch { /* cancel ends it */ }
      this.timer = setTimeout(() => {
        if (run !== this.run || !UNDER_WAY.has(this.phase)) return;
        this.log('cloud sign-in: left open too long, stopped');
        this.#fail('timed-out', 'The sign-in was open for a long time, so Canopy stopped waiting.');
      }, this.t.limit);
      this.timer.unref?.();
      this.planSince = 0;
      this.#watch(run);
      this.log('cloud sign-in: agy started');
      this.#set('running');
      return { ok: true };
    } catch (err) {
      this.log(`cloud sign-in: ${err?.message ?? err}`);
      this.#fail('internal', 'Antigravity’s sign-in could not be started.');
      return { ok: false, code: 'internal' };
    }
  }

  /** What the user typed, to agy. Never read here. */
  write(id, data) {
    if (!this.#mine(id) || !this.pty || this.phase !== 'running' || typeof data !== 'string' || !data || data.length > MAX_INPUT) return;
    try { this.pty.write(data); } catch { /* it is ending */ }
  }

  resize(id, cols, rows) {
    if (!this.#mine(id) || !this.pty || !size(cols) || !size(rows)) return;
    try { this.pty.resize(cols, rows); } catch { /* it is ending */ }
  }

  /** Call the sign-in off: agy is stopped and the sheet goes at once. A sign-out already made stays made. */
  async cancel() {
    try {
      if (!UNDER_WAY.has(this.phase)) return { ok: true, ...this.view() };
      this.run += 1;
      this.#stop();
      this.#forget();
      this.#set('idle');
      this.log('cloud sign-in: cancelled');
    } catch (err) { this.log(`cloud sign-in: ${err?.message ?? err}`); }
    return { ok: true, ...this.view() };
  }

  /** The user has read how it ended: the sheet goes. */
  dismiss() {
    if (this.phase === 'done' || this.phase === 'failed') { this.#forget(); this.#set('idle'); }
    return { ok: true, ...this.view() };
  }

  /** Canopy is quitting: agy is stopped. */
  close() {
    this.run += 1;
    this.#stop();
  }

  // ---- while agy runs ----

  #ready(run) {
    if (run !== this.run) return;
    clearTimeout(this.timer);
    // Nobody is there to show it (no window, or it never drew the terminal): nothing was started, so nothing to stop.
    this.timer = setTimeout(() => {
      if (run === this.run && this.phase === 'ready') {
        this.log('cloud sign-in: the terminal was never shown');
        this.#fail('no-window', 'The sign-in couldn’t be shown.');
      }
    }, this.t.attach);
    this.timer.unref?.();
    this.#set('ready');
  }

  // Ask agy who is signed in, every so often, until it says so or the run is over. One question at a time.
  #watch(run) {
    const tick = async () => {
      if (run !== this.run || this.phase !== 'running') return;
      const found = await this.#ask();
      if (run !== this.run || this.phase !== 'running') return;
      if (this.#signedIn(found)) { this.#finish(found, run); return; }
      this.poll = setTimeout(tick, this.t.every);
      this.poll.unref?.();
    };
    this.poll = setTimeout(tick, this.t.every);
    this.poll.unref?.();
  }

  // Is agy done? Through a Cloud project: yes. With a plan: once that has held (agy's menu may still be asking for the
  // project), or agy has ended.
  #signedIn(found, ended = false) {
    if (found.state !== 'ok') { this.planSince = 0; return false; }
    if (found.via === 'cloud' || ended) return true;
    const now = Date.now();
    if (!this.planSince) this.planSince = now;
    return now - this.planSince >= this.t.planHold;
  }

  // agy ended on its own: one last question decides.
  async #ended(run) {
    try {
      if (run !== this.run || this.phase !== 'running') return;
      clearTimeout(this.poll);
      this.log('cloud sign-in: agy ended');
      const found = await this.#ask();
      if (run !== this.run || this.phase !== 'running') return;
      if (this.#signedIn(found, true)) { this.#finish(found, run); return; }
      this.#fail('not-signed-in', 'The sign-in was not finished.');
    } catch (err) {
      this.log(`cloud sign-in: ${err?.message ?? err}`);
      if (run === this.run) this.#fail('internal', 'Canopy could not check the sign-in.');
    }
  }

  // agy says it is signed in: it is stopped, the list catches up, and the sheet says how.
  async #finish(found, run) {
    try {
      this.found = { via: found.via ?? null, project: found.project ?? null };
      this.#stop();
      this.#set('checking');
      this.engine?.forget?.();
      await this.#settle(found);
      if (run !== this.run) return;
      this.log(`cloud sign-in: signed in (${found.via === 'cloud' ? 'Google Cloud' : 'Google account'})`);
      this.#set('done');
      this.#loginChanged();
    } catch (err) {
      this.log(`cloud sign-in: ${err?.message ?? err}`);
      if (run === this.run) this.#fail('internal', 'Canopy could not check the sign-in.');
    }
  }

  // ---- internals ----

  #mine(id) { return typeof id === 'string' && !!this.id && id === this.id; }

  #path() { try { const p = this.agyPathFn(); return typeof p === 'string' && p ? p : null; } catch { return null; } }

  #busy() { try { return this.busyFn() === true; } catch { return false; } }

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

  // Stop agy without waiting for it: what it draws from here on is nobody's. SIGKILL if it has not gone.
  #stop() {
    clearTimeout(this.timer);
    clearTimeout(this.poll);
    this.timer = null;
    this.poll = null;
    const pty = this.pty;
    this.pty = null;
    if (!pty) return;
    try { pty.kill('SIGTERM'); } catch { /* gone */ }
    const hard = setTimeout(() => { if (!this.exited.has(pty)) { try { pty.kill('SIGKILL'); } catch { /* gone */ } } }, this.t.kill);
    hard.unref?.();
  }

  #forget() {
    this.current = null;
    this.found = null;
    this.message = null;
    this.planSince = 0;
  }

  #off() { return { ok: false, code: 'cancelled', ...this.view() }; }

  #fail(code, message) {
    this.run += 1;
    this.#stop();
    this.#forget();
    this.message = message;
    this.#set('failed');
    return { ok: false, code, ...this.view() };
  }

  #set(phase) {
    this.phase = phase;
    if (phase === 'idle') this.id = null;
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
      this.onState(view);
    } catch { /* an observer never breaks the flow */ }
  }
}
