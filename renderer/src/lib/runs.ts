// Run in the chat: the commands run from replies' shell blocks, kept here and not in the block that started them.
// A reply's block remounts all the time (folds, Show earlier, a turn ending), so a run outlives it: the block finds
// its run again by chat and command, and replays what it printed so far. When a run ends by itself, what it printed
// goes to Claude as your next message (or after the turn it's on, if Claude is working); one you stop does not.
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { chats } from './chats';
import { runReport } from './run-report';
import type { RunFamily } from './run-langs';
import type { Store } from './store';

export type RunStatus = 'running' | 'done' | 'stopped' | 'error';
export type Run = { key: string; id: string; code: string; status: RunStatus; exitCode: number | null; error?: string };

const KEEP = 256 * 1024; // characters of output kept for a block that remounts
const MAX_FINISHED = 50; // finished runs kept across long sessions so 256 KB buffers don't accumulate unboundedly
const noop = () => {};

type Entry = Run & {
  /** How it ran, so the report to Claude fences the command in its own language (always 'sh' off Windows). */
  family: RunFamily;
  out: string;
  stopping: boolean;
  store: Store;
  shown: number;
  pane: boolean;
  originSid: string | null;
  sessionId: string | null;
  untrack: () => void;
};
const runs = new Map<string, Entry>();    // key -> its latest run
const byId = new Map<string, Entry>();
const sinks = new Map<string, Set<(data: string) => void>>(); // key -> the terminals drawing it (one per mounted block)
const subs = new Set<() => void>();
let version = 0;
const changed = () => { version++; subs.forEach((f) => f()); };

function trimFinished() {
  let finished = 0;
  for (const x of runs.values()) if (x.status !== 'running') finished++;
  if (finished <= MAX_FINISHED) return;
  for (const [k, x] of runs) {
    if (finished <= MAX_FINISHED) break;
    if (x.status !== 'running' && !sinks.get(k)?.size) {
      runs.delete(k);
      finished--;
    }
  }
  for (const [k, x] of runs) {
    if (finished <= MAX_FINISHED) break;
    if (x.status !== 'running') {
      runs.delete(k);
      finished--;
    }
  }
}

function resolveSid(store: Store, pane: boolean, sessionId: string | null): string | null {
  if (store.sid) return store.sid;
  const fromSession = chats.get(sessionId)?.sid;
  if (fromSession) return fromSession;
  if (pane) return null;
  if (!chats.isActive({ sid: '\0' })) {
    return chats.all().find((s) => chats.isActive(s))?.sid ?? null;
  }
  return chats.all().find((s) => s.active)?.sid ?? null;
}

/** One command in one chat. A chat that has no id yet is known by its store and shown epoch until it gets one. */
const ids = new WeakMap<Store, { shown: number; id: string }>();
export function runKey(store: Store, code: string) {
  let chat = store.meta.sessionId;
  if (!chat) {
    let cur = ids.get(store);
    if (!cur || cur.shown !== store.shown) {
      cur = { shown: store.shown, id: `new-${crypto.randomUUID()}` };
      ids.set(store, cur);
    }
    chat = cur.id;
  }
  return `${chat}\n${code}`;
}

let wired = false;
function wire() {
  if (wired || !api.run) return;
  wired = true;
  api.run.onData(({ id, data }) => {
    const e = byId.get(id);
    if (!e) return;
    e.out = (e.out + data).slice(-KEEP);
    sinks.get(e.key)?.forEach((f) => f(data));
  });
  api.run.onExit(({ id, exitCode }) => {
    const e = byId.get(id);
    if (!e) return;
    e.untrack();
    byId.delete(id);
    e.exitCode = exitCode;
    e.status = e.stopping ? 'stopped' : 'done';
    trimFinished();
    changed();
    if (!e.stopping) tell(e);
  });
}

/** What it printed goes to Claude, as you'd have pasted it. */
function tell(e: Entry) {
  const text = runReport(e.code, e.exitCode, e.out, e.family);
  if (e.pane || e.store.shown === e.shown) {
    if (e.store.meta.busy) e.store.enqueue(text, []);
    else e.store.dispatch(text, [], false);
    return;
  }
  // Switched to another chat (or ⌘N) before this command finished: route only to the originating chat's session.
  const sid = e.originSid ?? chats.get(e.sessionId)?.sid ?? null;
  if (!sid || !api.pane) return;
  const st = chats.all().find((s) => s.sid === sid) ?? chats.get(e.sessionId);
  const busy = st?.state === 'working' || st?.state === 'needs-you';
  if (busy) void api.pane.queue(sid, text, []).catch(noop);
  else void api.pane.send(sid, text, []).catch(noop);
}

export const canRun = () => !!api.run;

/** Start `code` in the chat's folder (again, if it ran before). `lang`: the block's language, for main to pick the
 *  shell (Windows only: left out on a Mac, where main is told exactly what it always was). `family`: how it runs. */
export async function startRun(store: Store, code: string, size: { cols: number; rows: number }, lang?: string, family: RunFamily = 'sh'): Promise<Run | null> {
  if (!api.run) return null;
  wire();
  const key = runKey(store, code);
  const prev = runs.get(key);
  if (prev?.status === 'running') return prev;
  prev?.untrack();
  runs.delete(key);
  const shown = store.shown;
  const pane = store.pane;
  const sessionId = store.meta.sessionId;
  const originSid = resolveSid(store, pane, sessionId);
  const e: Entry = {
    key, id: crypto.randomUUID(), code, family, status: 'running', exitCode: null, out: '', stopping: false,
    store, shown, pane, originSid, sessionId, untrack: noop,
  };
  if (!originSid) {
    const sync = () => {
      if (e.store.shown === e.shown && !e.sessionId && e.store.meta.sessionId) {
        e.sessionId = e.store.meta.sessionId;
      }
      if (!e.originSid) {
        e.originSid = e.store.shown === e.shown
          ? resolveSid(e.store, e.pane, e.sessionId)
          : chats.get(e.sessionId)?.sid ?? null;
        if (e.originSid) e.untrack();
      }
    };
    const offStore = store.subscribe(sync);
    const offChats = chats.subscribe(sync);
    e.untrack = () => { offStore(); offChats(); e.untrack = noop; };
  }
  runs.set(key, e);
  byId.set(e.id, e);
  trimFinished();
  changed();
  const r = await api.run.start(e.id, { sid: e.originSid, cwd: store.cwd, code, cols: size.cols, rows: size.rows, ...(lang !== undefined && { lang }) }).catch((err) => ({ error: String(err?.message ?? err) }));
  if (r?.error) {
    e.untrack();
    byId.delete(e.id);
    e.status = 'error';
    e.error = r.error;
    trimFinished();
    changed();
  }
  return e;
}

export function stopRun(key: string) {
  const e = runs.get(key);
  if (!e || e.status !== 'running') return;
  e.stopping = true;
  void api.run?.stop(e.id);
}

export const typeInto = (key: string, data: string) => { const e = runs.get(key); if (e?.status === 'running') api.run?.input(e.id, data); };
export const resizeRun = (key: string, cols: number, rows: number) => { const e = runs.get(key); if (e?.status === 'running') api.run?.resize(e.id, cols, rows); };

/** Everything the latest run printed so far (to draw a block that mounts mid-run or after), and each new piece
 *  after that, from this run and any run of the same command started later. */
export function watchOutput(key: string, sink: (data: string) => void): { sofar: string; stop: () => void } {
  let set = sinks.get(key);
  if (!set) sinks.set(key, (set = new Set()));
  set.add(sink);
  const mine = set;
  return { sofar: runs.get(key)?.out ?? '', stop: () => { mine.delete(sink); if (!mine.size) sinks.delete(key); } };
}

/** The latest run of this command in this chat, kept up to date. */
export function useRun(key: string): Run | undefined {
  useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => version);
  const e = runs.get(key);
  return e ? { key: e.key, id: e.id, code: e.code, status: e.status, exitCode: e.exitCode, error: e.error } : undefined;
}
