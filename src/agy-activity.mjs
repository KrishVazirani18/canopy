// Antigravity turns Canopy saw, for Home's day strip, a chat's Stats and the Usage tab's spend: when each finished
// turn began and ended, which chat and account it ran on, the model and thinking level, and its tokens by kind.
// Never the chat's text.
//
// This is a ledger of Canopy's own, kept in the user data folder (agy-activity.jsonl). It is not read from agy: agy's
// conversations, database, token and Keychain entry are never opened, so there is no rollout reader here like
// codex-activity.mjs has. Only a chat that ran in Canopy is counted, from the `turn-end` the adapter gave it. A chat
// run in a terminal (`agy` on its own), and any turn from before this ledger existed, is not counted.
//
// Kept as tokens and times, not dollars: prices are applied when the numbers are read (core/agy-prices.mjs), so a
// price that changes with a Canopy update, or a model that only then gets one, is right from then on.
//
// File: one JSON line per turn, appended as the turn ends (a crash loses at most the line being written, and nothing
// is ever rewritten per event). A first line says when counting began. When the file is read, turns older than
// KEEP_DAYS (and, past MAX_TURNS, the oldest) are dropped and the file is rewritten once, whole, to its tidy form.
// Nothing exported throws, and a ledger that cannot be read or written counts nothing and says so in the log.
import { readFileSync } from 'node:fs';
import { appendFile, mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { agyBillingOf, agyCost } from './core/agy-prices.mjs';

const KEEP_DAYS = 62;       // this month and the one before it, as account-spend.mjs keeps its day totals
const MAX_TURNS = 20_000;   // about 3 MB: a safety net, never reached by a person
const MAX_TURN_MS = 24 * 60 * 60_000; // a turn longer than a day is a clock or a crash, not work
const KINDS = 5;            // input, cache read, cache write, output, thinking (already inside the output)

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const short = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');
const stamp = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const daysBefore = (ms, n) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); };

/** A turn as it is kept: { chat, account, model, effort, from, to, turn, use: [input, cacheRead, cacheWrite, output, thinking] }, or null. */
function clean(r) {
  if (!isPlain(r)) return null;
  const chat = short(r.c, 80), to = stamp(r.t);
  if (!chat || !to) return null;
  const from = stamp(r.f);
  const u = Array.isArray(r.u) ? r.u : [];
  return {
    chat, account: short(r.a, 80), model: short(r.m, 80), effort: short(r.e, 24), to,
    from: from && from < to && to - from <= MAX_TURN_MS ? from : 0, turn: short(r.i, 80),
    ...((r.b === 'cloud' || r.b === 'api') && { billing: r.b }),
    use: Array.from({ length: KINDS }, (_, i) => amount(u[i])),
  };
}
const keyOf = (t) => `${t.chat}\u0000${t.turn || t.to}`;

export class AgyActivity {
  /** @param {{ file: () => string, now?: () => number, log?: (msg: string) => void }} deps  `file`: the ledger's path */
  constructor({ file, now, log } = {}) {
    this.fileFn = typeof file === 'function' ? file : () => null;
    this.now = typeof now === 'function' ? now : Date.now;
    this.logFn = typeof log === 'function' ? log : () => {};
    this.loaded = null;      // { began, list, keys }, read on first use
    this.writes = Promise.resolve();
    this.ready = false;      // the folder exists and the header is written
  }

  log(msg) { try { this.logFn(msg); } catch { /* logging never breaks a count */ } }

  get state() {
    if (this.loaded) return this.loaded;
    const s = { began: 0, list: [], keys: new Set() };
    this.loaded = s;
    let tidy = true, raw = null;
    const file = this.#file();
    if (file) { try { raw = readFileSync(file, 'utf8'); } catch (err) { if (err?.code !== 'ENOENT') this.log(`activity: could not read ${err?.message ?? err}`); } }
    for (const line of raw === null ? [] : raw.split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch { tidy = false; continue; }
      if (isPlain(r) && r.began !== undefined) { const b = stamp(r.began); if (b && (!s.began || b < s.began)) s.began = b; continue; }
      const t = clean(r);
      if (!t || s.keys.has(keyOf(t))) { tidy = false; continue; }
      s.list.push(t);
      s.keys.add(keyOf(t));
    }
    const oldest = daysBefore(this.now(), KEEP_DAYS);
    const kept = s.list.filter((t) => t.to >= oldest);
    if (kept.length !== s.list.length) tidy = false;
    s.list = kept.length > MAX_TURNS ? kept.slice(-MAX_TURNS) : kept;
    if (s.list.length !== kept.length) tidy = false;
    if (!s.began) s.began = s.list[0]?.to ?? this.now();
    s.keys = new Set(s.list.map(keyOf));
    if (raw !== null && !tidy) this.#queue(() => this.#rewrite());
    return s;
  }

  #file() { try { const f = this.fileFn(); return typeof f === 'string' && f ? f : null; } catch { return null; } }
  #queue(job) { this.writes = this.writes.then(job).catch((err) => this.log(`activity: write failed (${err?.message ?? err})`)); return this.writes; }

  async #rewrite() {
    const file = this.#file();
    if (!file) return;
    const { began, list } = this.state;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, [JSON.stringify({ began }), ...list.map(line)].join('\n') + '\n');
    await rename(`${file}.tmp`, file);
    this.ready = true;
  }

  async #append(t) {
    const file = this.#file();
    if (!file) return;
    if (!this.ready) {
      await mkdir(path.dirname(file), { recursive: true });
      try { await appendFile(file, `${JSON.stringify({ began: this.state.began })}\n`, { flag: 'ax' }); } catch (err) { if (err?.code !== 'EEXIST') throw err; }
      this.ready = true;
    }
    await appendFile(file, `${line(t)}\n`);
  }

  /**
   * A turn ended. `from` and `to` are its start and end (ms; `from` may be missing: the turn then has no working
   * time, only tokens), `usage` is the adapter's Claude-shaped `turnUsage` (inputTokens, outputTokens,
   * cacheReadInputTokens, cacheCreationInputTokens, thinkingTokens), `turn` the turn's id when there is one. A turn
   * that used nothing and has no span is not kept. Returns whether it was recorded.
   */
  record({ chat, account = null, model = null, effort = null, from = null, to = this.now(), usage = null, turn = null, billing = null } = {}) {
    try {
      const u = isPlain(usage) ? usage : {};
      const t = clean({
        c: chat, a: account ?? '', m: model ?? '', e: effort ?? '', t: to, f: from, i: turn ?? '', b: billing ?? '',
        u: [u.inputTokens, u.cacheReadInputTokens, u.cacheCreationInputTokens, u.outputTokens, u.thinkingTokens],
      });
      if (!t || (!t.from && !t.use.some(Boolean))) return false;
      const s = this.state;
      if (s.keys.has(keyOf(t))) return false;
      s.keys.add(keyOf(t));
      s.list.push(t);
      if (s.list.length > MAX_TURNS) { const dropped = s.list.splice(0, s.list.length - MAX_TURNS); for (const d of dropped) s.keys.delete(keyOf(d)); }
      this.#queue(() => this.#append(t));
      return true;
    } catch (err) { this.log(`activity: could not record a turn (${err?.message ?? err})`); return false; }
  }

  /** Every turn kept, oldest first. Do not change them. */
  turns() { try { return this.state.list; } catch { return []; } }

  /** When counting began (ms): turns before it are not here. */
  began() { try { return this.state.began; } catch { return null; } }

  /** Resolves when everything recorded so far is on disk (for quitting, and for tests). Never rejects. */
  flush() { return this.writes.catch(() => {}); }
}

function line(t) {
  return JSON.stringify({ c: t.chat, a: t.account, m: t.model, e: t.effort, f: t.from || undefined, t: t.to, i: t.turn || undefined, b: t.billing || undefined, u: t.use });
}

/**
 * The time spans and priced turns in a ledger, in the shape `codexActivity` answers: { runs: [{ chat, from, to }],
 * costs: [{ chat, at, usd }] }, for what ended since `since`, or for the one chat `thread`. `usd` is null when the
 * turn's model has no known price (Home counts it as nothing; its tokens are not shown in dollars).
 */
export function agyActivity(ledger, { since = 0, thread = null } = {}) {
  const runs = [], costs = [];
  try {
    for (const t of ledger?.turns?.() ?? []) {
      if (t.to < since || (thread && t.chat !== thread)) continue;
      if (t.from) runs.push({ chat: t.chat, from: t.from, to: t.to });
      if (t.use.some(Boolean)) costs.push({ chat: t.chat, at: t.to, usd: agyCost(t.model, t.use.slice(0, 4), t.to, agyBillingOf(t.account, t.billing, t.model)) });
    }
  } catch { /* a ledger that cannot be read counts nothing */ }
  return { runs, costs };
}
