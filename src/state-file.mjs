// Saved state: state.json in the app's data folder (the projects, the accounts' details, handoff links, the
// privacy switches, the window). main.mjs keeps one of these and reads everything through it.
//
//   StateFile   load / save / flush / settled, and problem / retry / startFresh when the file could not be read
//
// Read once and kept in memory, so two saves can never drop each other's changes. Writes go one at a time through a
// temp file and a rename: a crash mid-write leaves the previous file, never half of one.
//
// Only a missing file is a new install. A file that is there but cannot be read (no permission, a disk error) or
// understood is never written over: Canopy runs on defaults, every write is held back, and `problem` says so, so the
// window can offer Try Again. One that cannot be understood is first copied aside (state.json.bak), byte for byte,
// and can then be set aside on purpose (Start Fresh). A save that fails on the way to the disk is kept, said once
// (`onProblem`) and tried again, sooner then later, until it lands.
//
// No Electron here: it runs under plain node, so the tests use a real file in a throwaway folder.
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SAVE_MS = 150;                                  // saves within this long are written together
const RETRY_MS = [2_000, 10_000, 60_000, 300_000];   // a failed write is tried again after these, the last one repeating
const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

/** The answer a write gets while the file there could not be read. */
export class StateUnreadableError extends Error {
  constructor(message) { super(message); this.name = 'StateUnreadableError'; this.code = 'state-unreadable'; }
}

export class StateFile {
  /**
   * @param {{
   *   file: string | (() => string),
   *   log?: (msg: string) => void,
   *   onProblem?: (problem: object | null) => void,  told when `problem` changes (null: put right)
   *   onLoad?: (state: object, info: { fresh: boolean }) => object | null | void,
   *     once, right after the file was read (not when it could not be): a patch it returns is saved first of all
   *   saveMs?: number, retryMs?: number[],
   * }} deps
   */
  constructor({ file, log, onProblem, onLoad, saveMs = SAVE_MS, retryMs = RETRY_MS } = {}) {
    this.fileOf = typeof file === 'function' ? file : () => file;
    this.logFn = typeof log === 'function' ? log : () => {};
    this.onProblem = typeof onProblem === 'function' ? onProblem : () => {};
    this.onLoad = onLoad;
    this.saveMs = saveMs;
    this.retryMs = retryMs;
    this.cache = null;
    this.onDisk = null;        // the JSON last read or written, so an unchanged save costs nothing
    this.writes = Promise.resolve();
    this.dirty = false;
    this.timer = null;
    this.pending = null;       // { promise, resolve, reject } for the batch the timer will write
    this.held = null;          // why writes are held back: { kind: 'unreadable' | 'damaged', reason, backup }
    this.failed = null;        // the last write that did not land: { reason, tries }
    this.retryTimer = null;
  }

  log(msg) { try { this.logFn(msg); } catch { /* logging never breaks a save */ } }

  /** Did this launch start with no file at all (a new install)? Read the state first. */
  get fresh() { this.load(); return this.isFresh === true; }

  /**
   * Why what is in memory may not be what is on disk, or null. `unreadable`: the file is there but could not be
   * read. `damaged`: it was read but is not Canopy's state (`backup` is its copy, null when none could be made).
   * Both hold every write back. `unsaved`: a write failed (`reason`), and is being tried again.
   * @returns {{kind: 'unreadable' | 'damaged' | 'unsaved', reason: string, backup?: string | null} | null}
   */
  get problem() {
    if (this.held) return { ...this.held };
    if (this.failed) return { kind: 'unsaved', reason: this.failed.reason };
    return null;
  }

  /** The state, read on first use. Never throws. */
  load() {
    if (this.cache) return this.cache;
    this.cache = {};
    const file = this.fileOf();
    let raw = null;
    try { raw = readFileSync(file, 'utf8'); } catch (err) {
      if (err?.code !== 'ENOENT') { this.#hold('unreadable', err); return this.cache; }
    }
    if (raw === null) { this.isFresh = true; this.#loaded(); return this.cache; }
    let s = null;
    try { s = JSON.parse(raw); } catch { /* checked below */ }
    if (!isPlain(s)) { this.#hold('damaged', null, this.#copyAside(file, raw)); return this.cache; }
    this.cache = s;
    this.onDisk = raw;
    this.isFresh = false;
    this.#loaded();
    return this.cache;
  }

  #loaded() {
    let patch = null;
    try { patch = this.onLoad?.(this.cache, { fresh: this.isFresh }); } catch (err) { this.log(`state: on load: ${err?.message ?? err}`); }
    if (isPlain(patch) && Object.keys(patch).length) this.save(patch);
  }

  #hold(kind, err, backup = null) {
    const reason = err ? (err.code ?? err.message ?? String(err)) : 'not Canopy’s saved state';
    this.held = { kind, reason, ...(kind === 'damaged' && { backup }) };
    this.log(`state.json ${kind === 'damaged' ? 'could not be understood' : 'could not be read'} (${reason}): left as it is${backup ? `, copied to ${path.basename(backup)}` : ''}; nothing is saved until it reads`);
    this.#tell();
  }

  // The file's bytes beside it (state.json.bak, or state.json.<time>.bak next to an older copy), checked once copied.
  #copyAside(file, raw) {
    try {
      let to = `${file}.bak`;
      if (existsSync(to) && readFileSync(to, 'utf8') !== raw) to = `${file}.${Date.now()}.bak`;
      copyFileSync(file, to);
      return readFileSync(to, 'utf8') === raw ? to : null;
    } catch { return null; }
  }

  #tell() { try { this.onProblem(this.problem); } catch { /* a listener never breaks a save */ } }

  /**
   * Change some keys and save. In memory at once. On disk within `saveMs`, together with whatever else changed, or
   * now with `wait`.
   * @returns {Promise<boolean>} without `wait`: whether it reached the disk, never rejecting (a failure is reported
   *   through `problem` and tried again). With `wait`: resolves once it is on disk, rejects when it is not.
   */
  save(patch, { wait = false } = {}) {
    Object.assign(this.load(), patch);
    this.dirty = true;
    if (wait) return this.flush();
    if (!this.pending) {
      let resolve, reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      promise.catch(() => {});
      this.pending = { promise, resolve, reject };
    }
    if (!this.timer) {
      this.timer = setTimeout(() => { this.timer = null; void this.flush().catch(() => {}); }, this.saveMs);
      this.timer.unref?.();
    }
    return this.pending.promise.then(() => true, () => false);
  }

  /**
   * A privacy switch: `key` set to `value`, waited for on disk. When the write fails, a value on the private side
   * (`priv`: memory off, sharing off) stays in memory, so this run goes by it at once, and is tried again until it
   * lands; any other value is put back, so nothing is shared that the next launch would not share.
   * @returns {Promise<{saved: boolean, kept: boolean}>} `kept`: the new value is what this run goes by
   */
  async choose(key, value, priv) {
    const had = Object.hasOwn(this.load(), key);
    const was = this.cache[key];
    try { await this.save({ [key]: value }, { wait: true }); return { saved: true, kept: true }; } catch (err) {
      this.log(`${key} not saved yet: ${err?.message ?? err}`);
      if (value === priv) return { saved: false, kept: true };
      if (had) this.cache[key] = was; else delete this.cache[key];
      return { saved: false, kept: false };
    }
  }

  /** Write what has changed now. Resolves once it is on disk; rejects when it is not (it is tried again later). */
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const pending = this.pending;
    this.pending = null;
    if (!this.dirty && !pending) return this.writes;
    this.dirty = false;
    const write = this.writes.then(async () => {
      if (this.held) throw new StateUnreadableError(`Canopy couldn’t read its saved settings (${this.held.reason}), so it didn’t save over them.`);
      const json = JSON.stringify(this.cache);
      if (json === this.onDisk) return;
      const file = this.fileOf();
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, json);
      await rename(`${file}.tmp`, file);
      this.onDisk = json;
    });
    this.writes = write.then(() => this.#landed(), (err) => this.#missed(err));
    if (pending) write.then(pending.resolve, pending.reject);
    return write;
  }

  #landed() {
    if (!this.failed) return;
    this.log(`state saved after ${this.failed.tries} failed ${this.failed.tries === 1 ? 'try' : 'tries'}`);
    this.failed = null;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.#tell();
  }

  #missed(err) {
    // Held back on purpose: what changed stays in memory for a write once the file reads.
    this.dirty = true;
    if (err instanceof StateUnreadableError) return;
    const reason = err?.code ?? err?.message ?? String(err);
    const first = !this.failed;
    this.failed = { reason, tries: (this.failed?.tries ?? 0) + 1 };
    this.log(`state save failed (${reason}); trying again`);
    if (first) this.#tell();
    if (!this.retryTimer) {
      const wait = this.retryMs[Math.min(this.failed.tries - 1, this.retryMs.length - 1)];
      this.retryTimer = setTimeout(() => { this.retryTimer = null; if (this.dirty) void this.flush().catch(() => {}); }, wait);
      this.retryTimer.unref?.();
    }
  }

  /** Every write queued so far has landed or failed. Never rejects. */
  settled() {
    if (this.dirty || this.pending) void this.flush().catch(() => {});
    return this.writes;
  }

  /**
   * Read a file that could not be read again. `{ ok: true }` when it reads now: its contents are the state from here
   * on (what changed meanwhile, on defaults, is dropped), and writes go on. Otherwise `{ ok: false, problem }`.
   */
  retry() {
    if (!this.held) return { ok: true };
    const was = { cache: this.cache, dirty: this.dirty, held: this.held };
    this.cache = null;
    this.held = null;
    this.dirty = false;
    this.load();
    if (this.held) {
      // Still not: this run carries on as it was, on what it had in memory.
      if (this.held.kind === 'damaged' && !this.held.backup) this.held.backup = was.held.backup ?? null;
      this.cache = was.cache;
      this.dirty = was.dirty;
      return { ok: false, problem: this.problem };
    }
    this.log('state.json reads again');
    this.#tell();
    return { ok: true };
  }

  /**
   * Set a file that cannot be understood aside for good: only once a copy of it is safe beside it. What is in memory
   * (the defaults, and what changed since) is saved over it.
   * @returns {Promise<{ok: boolean}>}
   */
  async startFresh() {
    if (this.held?.kind !== 'damaged' || !this.held.backup) return { ok: false };
    this.log(`state.json set aside (kept as ${path.basename(this.held.backup)})`);
    this.held = null;
    this.dirty = true;
    this.#tell();
    try { await this.flush(); return { ok: true }; } catch { return { ok: false }; }
  }
}
