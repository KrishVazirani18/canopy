// Antigravity upkeep: what is agy's own about keeping the user's Antigravity current. The loop itself (when to check,
// never while a chat is working, a repair at most every 10 minutes, the drift list) is the Upkeep class in
// upkeep.mjs, run a third time with the pieces below.
//
//   AGY_MIN_VERSION          the oldest agy this Canopy drives (agy-host.mjs)
//   agyTooOld(version)       is this agy older than that? An unknown version is not
//   AGY_TOO_OLD              what a chat that cannot open on it answers
//   updateAgy(...)           run `agy update` and say what happened, judged by the version before and after
//   restartIdleAgy(...)      after an update: let go of every agy process that is not working
//   agyUpkeep(deps)          the Upkeep instance, with the pieces above
//
// agy also updates itself: it checks for a new version on its own (and says "Last check was less than 15 minutes ago,
// skipping update" when asked again too soon). Canopy's run is the same command on a schedule, so an agy nobody opens
// in a terminal stays current too; a version that moved by itself is noticed at the next check, as for Claude Code.
// agy has no setting of its own for "do not update me", so nothing blocks a run but Canopy's own switch.
//
// Contract:
//  - Nothing here throws or rejects.
//  - `agy update` runs with the environment of agy's own sign-in (agyEnv: no key), in Canopy's scratch folder.
//  - Nothing under ~/.gemini is read or written.
//  - A process that is working, or waiting on the user, is never stopped here.
import { AGY_MIN_VERSION, agyEnv, scratchDir } from './agy-host.mjs';
import { Upkeep, compareVersions, failureReason, outputForLog, runCommand, versionText } from './upkeep.mjs';

export { AGY_MIN_VERSION };
export const AGY_TOO_OLD = 'Antigravity is too old for this version of Canopy. Canopy is updating it. Try again in a minute.';

const UPDATE_LIMIT_MS = 10 * 60_000; // a download of a few hundred megabytes on a slow connection
const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

/** Is this agy older than Canopy needs? False for a version that could not be read: nothing is blocked on a guess. */
export function agyTooOld(version, min = AGY_MIN_VERSION) {
  return compareVersions(version, min) === -1;
}

/**
 * Run `agy update` and say what happened. Judged by `agy --version` before and after, never by what the command
 * prints: the wording changes between releases. `runFn` is how a command is run (tests always pass one: a real update
 * is never run by a test).
 * @returns {Promise<{result: 'updated'|'current'|'failed', from?: string, to?: string, version?: string|null, detail?: string}>}
 */
export async function updateAgy({ agyPath, env, runFn = runCommand, timeoutMs = UPDATE_LIMIT_MS, cwd } = {}) {
  try {
    if (typeof agyPath !== 'string' || !agyPath) return { result: 'failed', version: null, detail: 'Antigravity is not installed.' };
    const childEnv = agyEnv(isPlain(env) ? env : undefined);
    const where = typeof cwd === 'string' && cwd ? cwd : scratchDir();
    const version = async () => {
      const r = await runFn(agyPath, ['--version'], { env: childEnv, cwd: where, timeoutMs: 15_000 });
      return r?.ok ? versionText(r.stdout) ?? versionText(r.stderr) : null;
    };
    const before = await version();
    const r = await runFn(agyPath, ['update'], { env: childEnv, cwd: where, timeoutMs });
    const after = await version();
    if (before && after && compareVersions(after, before) === 1) return { result: 'updated', from: before, to: after };
    if (r?.ok) return { result: 'current', version: after ?? before };
    const detail = r?.timedOut ? 'The update took too long and was stopped.' : failureReason(r?.stdout, r?.stderr) ?? 'Antigravity did not say why.';
    return { result: 'failed', version: after ?? before, detail, output: outputForLog(r?.stdout, r?.stderr) };
  } catch (err) { return { result: 'failed', version: null, detail: String(err?.message ?? err).slice(0, 300) }; }
}

const working = (s) => (typeof s?.working === 'boolean' ? s.working : !!s?.busy || (s?.pending?.size ?? 0) > 0);

/**
 * agy was updated: every agy process that is doing nothing is let go, so the next thing it is asked runs on the new
 * agy. The shared helper (AgyService) is retired unless a call is in flight. An idle chat's process is stopped: the
 * conversation is kept and the next message loads it again. A chat that is working, or waiting for an answer, is left
 * exactly as it is.
 * @param {{ service?: { active?: number, retire?: () => unknown } | null, sessions?: () => object[] }} o `sessions`: every open chat's session
 * @returns {Promise<{ retired: boolean, stopped: number }>}
 */
export async function restartIdleAgy({ service, sessions } = {}) {
  const out = { retired: false, stopped: 0 };
  try {
    if (service && typeof service.retire === 'function' && !(service.active > 0)) { await Promise.resolve(service.retire()).catch(() => {}); out.retired = true; }
  } catch { /* it goes on its own a minute after its last call */ }
  let list = [];
  try { const got = typeof sessions === 'function' ? sessions() : []; list = Array.isArray(got) ? got : []; } catch { list = []; }
  for (const s of list) {
    try {
      if (s?.engine !== 'antigravity' || s.closed || working(s) || typeof s.stop !== 'function') continue;
      Promise.resolve(s.stop()).catch(() => {});
      out.stopped += 1;
    } catch { /* one chat never stops the rest */ }
  }
  return out;
}

/**
 * The Upkeep instance that keeps agy current.
 * @param {{
 *   tool: () => ({ path: string | null, env: object | null, version: string | null }),   where agy is, its shell
 *                                     environment and its version (main's envInfo)
 *   refreshVersion: () => Promise<string | null>,   read the version again after an update
 *   service?: () => object | null,    the shared AgyService, let go of after an update
 *   sessions?: () => object[],        every open chat's session
 *   onUpdated?: () => void,           agy was updated (its models are worth reading again)
 *   isBusy: () => boolean, load?: () => object | null, save?: (s: object) => void,
 *   onChange?: (status: object, note: object | null) => void, log?: (msg: string) => void,
 *   schedule?: boolean, runFn?: typeof runCommand, now?: () => number, timers?: object,
 *   online?: () => boolean, sleeps?: () => number,   is the Mac online, and how often it has slept (see Upkeep)
 * }} deps
 */
export function agyUpkeep({ tool, refreshVersion, service, sessions, onUpdated, isBusy, load, save, onChange, log, schedule, runFn, now, timers, online, sleeps } = {}) {
  return new Upkeep({
    name: 'Antigravity',
    claude: tool,
    update: async (c) => {
      const r = await updateAgy({ agyPath: c.path, env: c.env, ...(runFn && { runFn }) });
      if (r.result === 'updated') {
        let svc = null;
        try { svc = service?.() ?? null; } catch { svc = null; }
        await restartIdleAgy({ service: svc, sessions });
        try { onUpdated?.(); } catch { /* the next model read picks it up */ }
      }
      return r;
    },
    refreshVersion,
    // agy has no "do not update me" of its own: Claude Code's environment switches say nothing about it.
    blocked: () => null,
    isBusy, engineVersion: AGY_MIN_VERSION, load, save, onChange, log, schedule, online, sleeps,
    ...(now && { now }), ...(timers && { timers }),
  });
}
