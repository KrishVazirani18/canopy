// The words of Canopy's own updates: the line in Settings, the sidebar card, the "Update required" screen and the
// two quiet toasts. Plain functions of the status main sends (src/core/app-update.mjs): no window and no clock of
// their own unless none is given, so node tests them as they are. Nothing here throws.
import type { AppUpdateStatus, PendingWork } from './api';
import { platform, systemWords, type Platform } from './platform.ts';
import { ago } from './upkeep-words.ts'; // with its extension: node runs this file as it is, in the tests

export type UpdateNote = NonNullable<AppUpdateStatus['note']>;

const percent = (s: AppUpdateStatus) => (typeof s.progress === 'number' ? ` ${Math.round(s.progress * 100)}%` : '');
/** Why this copy cannot replace itself, said as what to do about it. */
export const MOVE_HINT = 'Move Canopy to your Applications folder to get updates.';
/** The same on Windows, where a copy that cannot update itself is put right by installing it again. */
export const REINSTALL_HINT = 'Reinstall Canopy from the download to get updates.';
// Which computer the update is for: main says so in the status; a main from before it did not, and then the window's
// own word for it (lib/platform.ts) is the answer, which is the Mac unless something says otherwise.
const systemOf = (s: AppUpdateStatus): Platform => s.platform ?? platform();
const onWindows = (s: AppUpdateStatus) => systemOf(s) === 'win32';
/** What to do about a copy that cannot replace itself, on this computer. */
export const moveHint = (s: AppUpdateStatus) => (onWindows(s) ? REINSTALL_HINT : MOVE_HINT);
/** "this Mac", or on Windows "this computer", in the one word Canopy uses for it everywhere. */
const here = (s: AppUpdateStatus) => `this ${systemWords(systemOf(s)).computer}`;

/** Settings: the line under "Install updates automatically". `checking`: Check for Updates was just pressed. */
export function updateLine(s: AppUpdateStatus, checking = false, now: number = Date.now()): string {
  if (s.state === 'installing') return 'Restarting to update…';
  if (s.state === 'downloading') return `Downloading Canopy ${s.available ?? ''}…${percent(s)}`.replace('  ', ' ');
  if (checking || s.state === 'checking') return 'Checking for updates…';
  if (s.ready) return `Canopy ${s.ready} is ready. Restart to update.`;
  if (s.available && !s.canInstall) return `Canopy ${s.available} is out. ${moveHint(s)}`;
  if (s.available && s.error && s.lastCheck?.result !== 'failed') return `Couldn’t download Canopy ${s.available}. Canopy tries again later.`;
  if (s.available && s.failed === s.available) return `Canopy ${s.available} didn’t start on ${here(s)}. Check again to retry.`;
  if (s.available) return `Canopy ${s.available} is available.`;
  if (s.lastCheck?.result === 'failed') return `Couldn’t check for updates · ${ago(s.lastCheck.at, now)}`;
  if (s.lastCheck) return `Up to date · checked ${ago(s.lastCheck.at, now)}`;
  return 'Not checked yet';
}

/** Settings: what the button beside the line does now. */
export function updateAction(s: AppUpdateStatus): 'restart' | 'download' | 'check' {
  if (s.ready) return 'restart';
  if (s.available && s.canInstall && s.state === 'idle' && (!s.auto || s.failed === s.available)) return 'download';
  return 'check';
}

const finishing = (n: number) => (n > 1 ? `${n} chats finish` : '1 chat finishes');
const working = (n: number) => (n > 1 ? `${n} chats are still working` : '1 chat is still working');

/**
 * The sidebar card, or null when there is nothing to say. `busy`: chats a restart would cut off. `waiting`: Restart
 * was pressed while chats were working, and Canopy restarts once they finish.
 *   ready        downloaded: Restart to update (it waits for working chats)
 *   offered      automatic updates are off: Download
 *   elsewhere    this copy cannot replace itself: where to get the new one
 */
export function updateCard(s: AppUpdateStatus, busy: number, waiting: boolean): { kind: 'ready' | 'offered' | 'elsewhere'; title: string; body: string; action: string } | null {
  if (!s.supported || s.required) return null; // required has the whole window
  if (s.ready) {
    if (waiting) return { kind: 'ready', title: 'Restarting soon', body: `Canopy restarts by itself after ${finishing(busy)}.`, action: 'Cancel' };
    if (busy) return { kind: 'ready', title: 'Update ready', body: `${working(busy).replace(/^./, (c) => c.toUpperCase())}. Restart waits for ${busy > 1 ? 'them' : 'it'} to finish.`, action: 'Restart when done' };
    return { kind: 'ready', title: 'Update ready', body: `Restart to get Canopy ${s.ready}. Your chats pick up where they were.`, action: 'Restart to update' };
  }
  if (!s.available) return null;
  if (!s.canInstall) return { kind: 'elsewhere', title: `Canopy ${s.available} is out`, body: moveHint(s), action: 'Download' };
  if (s.state === 'downloading' && !s.auto) return { kind: 'offered', title: `Canopy ${s.available} is out`, body: 'Downloading. You can keep working.', action: `Downloading…${percent(s)}` };
  if (!s.auto) return { kind: 'offered', title: `Canopy ${s.available} is out`, body: 'Automatic updates are off. Download it when it suits you.', action: 'Download' };
  return null; // on its way in the background: the card comes when it is ready
}

/** What a restart would cut off, as main counts it (PendingWork): only the counts the words need. */
type Going = Pick<PendingWork, 'count' | 'waiting'> & { chats?: Pick<PendingWork['chats'][number], 'state'>[] };

/**
 * The "Update required" screen. `asked`: the update was started (by the screen opening, or the button). `going`:
 * what the restart waits for, as main counts it: working chats, helpers and queued follow-ups finish on their own;
 * a chat waiting for your answer does not, so the screen lets you go to it (`toChat`) and comes back once it is
 * answered. Nothing is ever answered for you.
 *   button   what the one button says, and whether it can be pressed
 *   line     what is going on, under the button (empty: nothing to say)
 *   escape   the quiet link under it: "Not now" once the update could not be had (or while it downloads), or
 *            "Go to Chat" while a chat waits for you (`toChat`)
 */
export function requiredView(s: AppUpdateStatus, asked: boolean, going: Going): { message: string; button: string; busy: boolean; line: string; escape: boolean; escapeLabel: string; toChat: boolean; elsewhere: boolean } {
  const message = s.required?.message ?? '';
  const base = { message, busy: false, line: '', escape: false, escapeLabel: 'Not now', toChat: false, elsewhere: false };
  if (!s.canInstall) return { ...base, button: 'Download Canopy', line: onWindows(s) ? 'Run the installer to replace this one.' : 'Open it and drag Canopy into Applications, replacing this one.', escape: true, elsewhere: true };
  if (s.state === 'installing') return { ...base, button: 'Restarting…', busy: true };
  // Until the button is pressed it says what it does: a download already under way in the background is not its news.
  // While it downloads it can be put off: a download that hangs never holds the window.
  if (s.state === 'downloading' && asked) return { ...base, button: `Downloading…${percent(s)}`, busy: true, line: 'Canopy restarts when it is ready.', escape: true };
  if (asked && s.ready) {
    // A chat waiting for an answer, or holding a message it could not send, only moves when you go to it.
    const stuck = going.waiting + (going.chats?.filter((c) => c.state === 'queued').length ?? 0);
    if (going.waiting > 0) return { ...base, button: 'Waiting for chats…', busy: true, line: going.waiting > 1 ? `${going.waiting} chats are waiting for your answer.` : 'A chat is waiting for your answer.', escape: true, escapeLabel: 'Go to Chat', toChat: true };
    if (stuck > 0 && stuck === going.count) return { ...base, button: 'Waiting for chats…', busy: true, line: 'A chat has a message that hasn’t gone out.', escape: true, escapeLabel: 'Go to Chat', toChat: true };
    if (going.count > 0) return { ...base, button: 'Waiting for chats…', busy: true, line: `Canopy restarts after ${finishing(going.count)}.` };
    return { ...base, button: 'Restarting…', busy: true };
  }
  if (asked && s.state === 'checking') return { ...base, button: 'Checking…', busy: true };
  if (s.error && !s.ready) return { ...base, button: 'Try Again', line: 'Couldn’t download the update. Check your connection.', escape: true };
  if (s.failed === s.required?.version && !s.ready) return { ...base, button: 'Try Again', line: `Canopy ${s.failed} didn’t start on ${here(s)}.`, escape: true };
  return { ...base, button: 'Update Now' };
}

/** The quiet toast after an update went in, or was taken back out because it did not start. */
export function updateToast(n: UpdateNote): { id: string; title: string; description: string } {
  if (n.kind === 'rolled-back') return { id: 'app-update', title: `Canopy ${n.version} didn’t start`, description: 'You’re back on the version you had. The next update is tried as usual.' };
  return { id: 'app-update', title: `Canopy updated to ${n.version}`, description: 'Your chats are where you left them.' };
}
