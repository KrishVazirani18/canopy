// "Update required": the whole window, when the release feed says this version of Canopy may no longer be used
// (src/core/app-update.mjs: minVersion). One message, in the release's own words, and one button that downloads the
// update if that has not happened yet, installs it and restarts. Whatever a restart would cut off is waited for, as
// main counts it (working chats, helpers, queued follow-ups, and chats waiting on you); the screen says so. A chat
// waiting for your answer never finishes on its own, so "Go to Chat" lifts the screen to answer it there; the screen
// comes back once nothing is waiting on you, and Canopy restarts when the rest is done. Nothing is answered for you. It only ever appears after a feed was read in this run, so being offline never brings it up, and when the
// update cannot be downloaded or installed, "Not now" lets Canopy be used all the same, for an hour (SNOOZE_MS).
//
// When Canopy can install it, it starts at once: the screen opens already downloading, with how far along it is, and
// restarts when it's done. There is nothing to decide, so there is no button to press first. Starting by itself is
// not a retry: a version that did not start on this Mac waits for Try Again, and so does a download that failed.
//
// Laid out like Canopy's other full-window stops (App.tsx: Install Claude Code, Canopy couldn't start): the mark, a
// title, a line or two, one button. Under it, room kept for what is going on and, only when the update cannot be had,
// "Not now", so nothing shifts.
import { useEffect, useState } from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { appUpdate, useAppUpdate, usePendingWork } from '@/lib/app-update';
import { requiredView } from '@/lib/app-update-words';
import { Logo } from './logo';

/** How long "Not now" puts a required update aside: it comes back after this, and on the next launch. */
export const SNOOZE_MS = 60 * 60_000;

export function UpdateRequired() {
  const status = useAppUpdate();
  const going = usePendingWork();                 // what the restart waits for, as main counts it
  const [asked, setAsked] = useState(false);      // the update was started: install as soon as it can be
  const [away, setAway] = useState(false);        // "Go to Chat": lifted while a chat waits for you
  // The version "Not now" was said to (after it could not be installed), and until when.
  const [notNow, setNotNow] = useState<{ version: string; until: number } | null>(null);
  const required = status?.required ?? null;
  const snoozed = !!required && !!notNow && notNow.version === required.version && Date.now() < notNow.until;
  const open = !!status && !!required && !snoozed && !away;
  // Back once nothing waits on you any more (answered, or declined): the rest finishes on its own.
  const stuck = going.waiting + going.chats.filter((c) => c.state === 'queued').length;
  useEffect(() => { if (away && !stuck) setAway(false); }, [away, stuck]);
  // A snooze runs out by itself: the screen comes back an hour later without anything else having to happen.
  useEffect(() => {
    if (!notNow) return;
    const t = setTimeout(() => setNotNow(null), Math.max(0, notNow.until - Date.now()));
    return () => clearTimeout(t);
  }, [notNow]);
  // Installable: start right away, so the screen shows the download under way instead of a button to press. Not a
  // retry: main does not download again a version that did not start here (only the button does that).
  const installable = !!status?.canInstall && !!required;
  useEffect(() => {
    if (open && installable && !asked && !status?.error) { setAsked(true); void appUpdate.installRequired(); }
  }, [open, installable, asked, status?.error]);
  if (!status || !required) return null;
  const view = requiredView(status, asked, going);

  // The button: a person asked, so it is a fresh attempt, whatever failed before.
  const go = () => {
    if (view.elsewhere) { if (status.downloadUrl) window.open(status.downloadUrl); return; }
    setAsked(true);
    void appUpdate.installRequired({ retry: true });
  };
  const later = () => { setAsked(false); setNotNow({ version: required.version, until: Date.now() + SNOOZE_MS }); void appUpdate.cancelRequired(); };
  // To the chat that waits for you (the update stays on: it goes once that chat and the rest are done).
  const toChat = () => {
    const c = going.chats.find((x) => x.state === 'waiting') ?? going.chats.find((x) => x.state === 'queued');
    setAway(true);
    if (c?.cwd) window.dispatchEvent(new CustomEvent('canopy:open-chat', { detail: { cwd: c.cwd, sessionId: c.sessionId } }));
  };

  return (
    <DialogPrimitive.Root open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content data-update-required aria-describedby="update-required-message"
          onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}
          className="fixed inset-0 z-[100] flex flex-col bg-background outline-none enter-fade">
          <div className="h-11 shrink-0 [-webkit-app-region:drag]" />
          <div className="flex flex-1 items-center justify-center p-6 pb-24">
            <div className="flex w-full max-w-md flex-col items-center text-center">
              <Logo className="mb-5 size-10 text-brand" />
              <DialogPrimitive.Title className="mb-1.5 text-display">Update required</DialogPrimitive.Title>
              <p id="update-required-message" className="text-ui text-muted-foreground">{view.message}</p>
              {status.notesUrl && (
                <button type="button" onClick={() => { window.open(status.notesUrl!); }} className="mt-1 rounded text-small text-muted-foreground underline-offset-[0.18em] hover:text-foreground hover:underline">What’s new</button>
              )}
              <Button autoFocus aria-disabled={view.busy || undefined} className="mt-6 min-w-36 aria-disabled:pointer-events-none aria-disabled:opacity-60"
                onClick={() => { if (!view.busy) go(); }}>
                {view.busy && <Spinner className="size-4" />}{view.button}
              </Button>
              {/* Both lines always take their space, so nothing shifts when words appear. */}
              <p role="status" className="mt-3 h-5 text-small text-muted-foreground">{view.line && <span className="enter-fade">{view.line}</span>}</p>
              <p className="mt-1 h-5 text-small">
                {view.escape && <button type="button" onClick={view.toChat ? toChat : later} className="enter-fade rounded text-muted-foreground hover:text-foreground">{view.escapeLabel}</button>}
              </p>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
