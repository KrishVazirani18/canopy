// Signing in to Antigravity, on screen: the sheet, and the confirmation before signing out.
//
// agy's own sign-in (`agy login`), shown as Codex's is (codex-signin.tsx), from the same parts (signin-sheet.tsx).
// The sheet is drawn once, at the top of the app, and shows itself from main's state (lib/antigravity.ts): whoever
// offers the sign-in only calls `signInToAntigravity()`. agy opens Google's page in the browser itself; the sheet
// says so, waits, and says how it ended, naming the account by its plan only. When the browser can't hand the sign-in
// back (another device, a blocked page), "Use a Code Instead" runs agy's no-browser sign-in (`agy login --no-browser`):
// main opens the page agy printed, and the code Google shows is pasted into agy's prompt, drawn in the sheet as Claude
// Code's sign-in is. What is pasted there goes to agy and nowhere else, and is not kept.
//
// Every place that offers the sign-in opens the sheet on its first page: how do you pay for Gemini? "Google account"
// is the sign-in above. "Google Cloud project" (pay as you go, billed to the project) has no `agy login` of its own:
// only agy's own screen can pick a project, so main runs plain `agy` in a terminal in the sheet (as Claude Code's
// sign-in runs, signin-sheet.tsx) and the user picks there with the arrow keys and Return. Main asks agy every few
// seconds whether it is signed in, never reading the screen, and the sheet says which project once it is. If agy is
// signed in already, the sheet first says this replaces that sign-in, and agy is signed out only on that click.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronRightIcon, CloudIcon, UserRoundIcon, XIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { AGY_CLOUD_NOTE, AGY_WAYS, KEPT_BY_AGY, agyDoneLine, agyReplaceLine, agySheet, type AgySheet } from '@/lib/agy-rules';
import {
  cancelAgyCloud, cancelAgySignIn, chooseAgySignIn, closeAgyChoice, codeSignInToAntigravity, dismissAgyCloud, dismissAgySignIn, enterAgyCode,
  reopenAgySignIn, replaceAgySignIn, signInToAntigravity, signInWithGoogleCloud, signOutOfAntigravity, useAgy,
} from '@/lib/antigravity';
import { api, type AgyCloud } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ProviderLogo } from './provider-logo';
import { SheetTop, SignInTerminal, Step, sheetBox, sheetLink, sheetPrimary, sheetSecondary, sheetWell, type TermIO } from './signin-sheet';
import { systemWords } from '@/lib/platform';

const RUNS_HERE = 'Antigravity runs its own sign-in here. Canopy never sees your password.';

// The way out of a question, as in Canopy's other small dialogs (restart-dialog.tsx): quiet words on the left.
const quiet = 'flex h-8 items-center justify-center rounded-lg px-3.5 text-ui text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60';

/**
 * agy's own prompt, in the panel Claude Code's sign-in runs in: what `agy login --no-browser` says, and the code typed
 * after it, as in a terminal. `asks`: agy is waiting for the code, so the prompt takes it; Return hands it to agy.
 * Google's page is not shown: main keeps it and opens it ("Open Page"), so only where it is from is said here.
 */
function AgyPrompt({ asks }: { asks: boolean }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (asks) field.current?.focus(); else setText(''); }, [asks]);
  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    if (await enterAgyCode(t)) setText('');
    setSending(false);
  };
  return (
    <div onClick={() => field.current?.focus()}
      className={cn(sheetWell, 'flex h-[132px] shrink-0 cursor-text flex-col overflow-hidden transition-[border-color] duration-150 focus-within:border-foreground/25', asks && 'border-foreground/25')}>
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-hairline pr-3 pl-2.5 text-small text-muted-foreground">
        <ProviderLogo engine="antigravity" size={16} />Antigravity
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }}
        className="min-h-0 flex-1 overflow-hidden px-3 py-3 font-mono text-[13px] leading-[17px] text-[color-mix(in_oklch,var(--foreground)_84%,var(--code-bg))]">
        <div>Open this address in your browser and approve the sign-in:</div>
        <div className="truncate text-muted-foreground">https://accounts.google.com/…</div>
        <label className="mt-[17px] flex items-center whitespace-nowrap">
          Paste the authorization code:&nbsp;
          <input ref={field} value={text} onChange={(e) => setText(e.target.value)} disabled={!asks || sending} aria-label="Authorization code"
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
            className="h-[17px] min-w-0 flex-1 bg-transparent p-0 font-mono text-[13px] leading-[17px] text-inherit caret-foreground outline-none disabled:opacity-100" />
        </label>
      </form>
    </div>
  );
}

/** One way to sign in, as a row you click (the sheet's first page). */
function Way({ icon, title, line, disabled, onClick }: { icon: ReactNode; title: string; line: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-accent/60 disabled:opacity-60 disabled:hover:bg-transparent">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-ui font-medium">{title}</span><span className="block text-small text-muted-foreground">{line}</span></span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-faint" />
    </button>
  );
}

/** The first page: how do you pay for Gemini? The choice starts the sign-in; the page stays until main has answered. */
function ChooseBody() {
  const [busy, setBusy] = useState(false);
  const choose = async (way: 'google' | 'cloud') => {
    if (busy) return;
    setBusy(true);
    try { await chooseAgySignIn(way); } finally { setBusy(false); }
  };
  return (
    <>
      <SheetTop engine="antigravity" title="Sign in to Antigravity">How do you pay for Gemini?</SheetTop>
      <div className={cn(sheetWell, 'mt-5 flex shrink-0 flex-col divide-y divide-hairline overflow-hidden p-0')}>
        <Way icon={<UserRoundIcon className="size-4" />} {...AGY_WAYS.google} disabled={busy} onClick={() => choose('google')} />
        <Way icon={<CloudIcon className="size-4" />} {...AGY_WAYS.cloud} disabled={busy} onClick={() => choose('cloud')} />
      </div>
      <p className="mt-2.5 shrink-0 text-center text-micro text-faint">{KEPT_BY_AGY}</p>
      <button type="button" className={cn(sheetSecondary, 'mt-5 w-full')} onClick={() => closeAgyChoice()}>Cancel</button>
    </>
  );
}

// agy's own screen, in the panel: its bytes go to and come from main's Cloud sign-in, by its id.
const cloudIO: TermIO = {
  attach: (id, cols, rows) => api.agyCloud?.attach(id, cols, rows),
  input: (id, data) => api.agyCloud?.input(id, data),
  resize: (id, cols, rows) => api.agyCloud?.resize(id, cols, rows),
  onData: (cb) => api.agyCloud?.onData(cb),
};
// Google's sign-in page, if agy prints it: offered again as "Open Page" (only Google's own page over https).
const GOOGLE_PAGE = /https:\/\/accounts\.google\.com\/[^\s"'<>]+/;
const CLOUD_WIDE = new Set<AgyCloud['phase']>(['ready', 'running', 'checking']);

/** Signing in with a Google Cloud project, from main's state: the question before replacing a sign-in, agy's own
 *  screen in the wide sheet, and how it ended. */
function CloudBody({ cloud }: { cloud: AgyCloud }) {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => { setLink(null); }, [cloud.id]);
  const { phase } = cloud;

  if (CLOUD_WIDE.has(phase) && cloud.id) return (
    <>
      <SheetTop engine="antigravity" title="Sign in with Google Cloud">{RUNS_HERE}</SheetTop>
      <ol className="mt-5 flex shrink-0 flex-col gap-2.5">
        <Step n={1} title="Approve in your browser">
          <span className="flex items-center justify-between gap-3">
            <span>Sign in with the Google account that owns the project.</span>
            <button type="button" disabled={!link} className={sheetLink} onClick={() => { if (link) window.open(link); }}>Open Page</button>
          </span>
        </Step>
        <Step n={2} title="Pick your project below">Choose “Use a Google Cloud project”, then the project and Pay as you go. Arrow keys and {systemWords().enter}.</Step>
      </ol>
      <div className="mt-3.5 flex min-h-0 flex-col">
        <SignInTerminal key={cloud.id} id={cloud.id} live={phase !== 'checking'} onReady={() => {}} onLink={setLink}
          engine="antigravity" io={cloudIO} link={GOOGLE_PAGE} className="h-[188px]" />
      </div>
      <div className="mt-3 flex min-h-8 shrink-0 items-center gap-3.5 text-muted-foreground">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 text-ui">
          <Spinner className="mt-[3px] size-3.5 shrink-0" />
          <span role="status" className="min-w-0 flex-1">{phase === 'checking' ? 'Checking with Antigravity…' : 'Waiting for you to finish in Antigravity…'}</span>
        </div>
      </div>
    </>
  );

  if (phase === 'done') return (
    <>
      <SheetTop engine="antigravity" title="Signed in to Antigravity" mark="done">{agyDoneLine(cloud)}</SheetTop>
      {cloud.via === 'cloud' && <p className="mt-2 shrink-0 text-center text-small text-faint">{AGY_CLOUD_NOTE}</p>}
      <button type="button" autoFocus className={cn(sheetPrimary, 'mt-5 w-full')} onClick={() => dismissAgyCloud()}>Done</button>
    </>
  );

  if (phase === 'failed') return (
    <>
      <SheetTop engine="antigravity" title="Sign in with Google Cloud" mark="trouble">{cloud.message || 'The sign-in was not finished.'}</SheetTop>
      <div className="mt-5 flex shrink-0 items-center gap-2">
        <button type="button" className={cn(sheetSecondary, 'flex-1')} onClick={() => dismissAgyCloud()}>Close</button>
        <button type="button" autoFocus className={cn(sheetPrimary, 'flex-1')} onClick={() => { void signInWithGoogleCloud(); }}>Try Again</button>
      </div>
    </>
  );

  // Someone is signed in: said plainly, and nothing changes until Continue (which signs that one out).
  if (phase === 'confirm' || phase === 'leaving') {
    const leaving = phase === 'leaving';
    return (
      <>
        <SheetTop engine="antigravity" title="Sign in with Google Cloud">{agyReplaceLine(cloud.current)}</SheetTop>
        <p className="mt-2.5 shrink-0 text-center text-micro text-faint">{KEPT_BY_AGY}</p>
        <div className="mt-5 flex shrink-0 items-center gap-2">
          {/* Cancel has the focus, as in the sign-out question: Return never signs anyone out by itself. */}
          <button type="button" autoFocus disabled={leaving} className={cn(sheetSecondary, 'flex-1')} onClick={() => cancelAgyCloud()}>Cancel</button>
          <button type="button" disabled={leaving} className={cn(sheetPrimary, 'flex-1 gap-1.5')} onClick={() => { void replaceAgySignIn(); }}>
            {leaving && <Spinner className="size-3.5" />}{leaving ? 'Signing out…' : 'Continue'}
          </button>
        </div>
      </>
    );
  }

  // Asking agy who is signed in (a moment).
  return (
    <>
      <SheetTop engine="antigravity" title="Sign in with Google Cloud">{RUNS_HERE}</SheetTop>
      <div className={cn(sheetWell, 'mt-5 flex min-h-12 shrink-0 items-center gap-2.5 px-3.5 py-2 text-ui text-muted-foreground')}>
        <Spinner className="size-3.5 shrink-0" /><span className="min-w-0 flex-1">Checking Antigravity…</span>
      </div>
      <button type="button" className={cn(sheetSecondary, 'mt-5 w-full')} onClick={() => cancelAgyCloud()}>Cancel</button>
    </>
  );
}

/** `agy login`, in the browser or with a code (the sign-in this sheet always had). */
function LoginBody({ sheet }: { sheet: AgySheet }) {
  return (
    <>
      <SheetTop engine="antigravity" mark={sheet.signedIn ? 'done' : !sheet.waiting ? 'trouble' : undefined} title={sheet.title}>{sheet.line}</SheetTop>
      {sheet.detail && <p className="mt-2 shrink-0 text-center text-small break-words text-faint">{sheet.detail}</p>}

      {/* agy's no-browser sign-in: the two things to do, agy's own prompt, and one line that says where it stands. */}
      {sheet.wide && <>
        <ol className="mt-5 flex shrink-0 flex-col gap-2.5">
          <Step n={1} title="Approve in your browser">
            <span className="flex items-center justify-between gap-3">
              <span>Antigravity printed Google’s sign-in page.</span>
              <button type="button" disabled={!sheet.reopen} className={sheetLink} onClick={() => reopenAgySignIn()}>Open Page</button>
            </span>
          </Step>
          <Step n={2} title="Paste the code here">Google shows a code once you approve. Click the box, paste it, and press {systemWords().enter}.</Step>
        </ol>
        <div className="mt-3.5 flex min-h-0 flex-col"><AgyPrompt asks={sheet.asks} /></div>
        <div className="mt-3 flex min-h-8 shrink-0 items-center gap-3.5 text-muted-foreground">
          {/* Where it stands, or why a pasted code was not taken (the prompt asks again meanwhile). */}
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-ui">
            {sheet.problem
              ? <><span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-warn" /><span role="alert" className="min-w-0 flex-1 text-foreground/80">{sheet.problem}</span></>
              : <><Spinner className="mt-[3px] size-3.5 shrink-0" /><span role="status" className="min-w-0 flex-1">{sheet.waiting}</span></>}
          </div>
          <button type="button" disabled={!sheet.useBrowser} className={sheetLink} onClick={() => signInToAntigravity('browser')}>Use the browser instead</button>
        </div>
      </>}

      {/* In the browser: one inset line says what the sheet is waiting on, with the way back to the page beside it. */}
      {!sheet.wide && sheet.waiting && (
        <div className={cn(sheetWell, 'mt-5 flex min-h-12 shrink-0 items-center gap-2.5 px-3.5 py-2 text-ui text-muted-foreground')}>
          <Spinner className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{sheet.waiting}</span>
          {sheet.reopen && <button className={sheetLink} onClick={() => reopenAgySignIn()}>Open the page again</button>}
        </div>
      )}
      {!sheet.wide && sheet.note && <p className="mt-2.5 shrink-0 text-center text-micro text-faint">{sheet.note}</p>}

      {!sheet.wide && (
        <div className="mt-5 flex shrink-0 items-center gap-2">
          {/* Under way: the code instead of the browser, and Cancel. Both stay, so the sheet keeps its size. */}
          {sheet.waiting && <button disabled={!sheet.useCode} className={cn(sheetSecondary, 'flex-1')} onClick={() => codeSignInToAntigravity()}>Use a Code Instead</button>}
          {sheet.waiting && <button disabled={!sheet.cancel} className={cn(sheetSecondary, 'flex-1')} onClick={() => cancelAgySignIn()}>Cancel</button>}
          {sheet.close && sheet.retry && <button className={cn(sheetSecondary, 'flex-1')} onClick={() => dismissAgySignIn()}>{sheet.close}</button>}
          {sheet.retry && <button autoFocus className={cn(sheetPrimary, 'flex-1')} onClick={() => signInToAntigravity('browser')}>Try Again</button>}
          {sheet.close && !sheet.retry && <button autoFocus className={cn(sheetPrimary, 'flex-1')} onClick={() => dismissAgySignIn()}>{sheet.close}</button>}
        </div>
      )}
    </>
  );
}

type Shown = { kind: 'choose' } | { kind: 'cloud'; cloud: AgyCloud } | { kind: 'login'; sheet: AgySheet };

/** The sign-in sheet. Draw it once, above everything else: it is only on screen while a sign-in is, or has just ended. */
export function AgySignInSheet() {
  const { login, inline, choosing, cloud } = useAgy();
  // A screen showing the browser sign-in in a row of its own (onboarding) has it there instead.
  const loginSheet = useMemo(() => (inline > 0 && login?.mode !== 'code' ? null : agySheet(login)), [login, inline]);
  // The Cloud sign-in first (its sheet replaces the first page), then the first page, then `agy login`'s.
  const now = useMemo<Shown | null>(() => (cloud && cloud.phase !== 'idle' ? { kind: 'cloud', cloud }
    : choosing ? { kind: 'choose' } : loginSheet ? { kind: 'login', sheet: loginSheet } : null), [cloud, choosing, loginSheet]);
  // The last sheet stays drawn while the dialog animates out.
  const [last, setLast] = useState(now);
  useEffect(() => { if (now) setLast(now); }, [now]);
  const shown = now ?? last;
  if (!shown) return null;

  const cloudPhase = shown.kind === 'cloud' ? shown.cloud.phase : null;
  const cloudEnded = cloudPhase === 'done' || cloudPhase === 'failed';
  const wide = shown.kind === 'login' ? shown.sheet.wide : !!cloudPhase && CLOUD_WIDE.has(cloudPhase);
  // While a sign-in is under way the sheet stays put: you come back from the browser by clicking on Canopy, and that
  // click must not call the sign-in off. Escape still cancels, as Cancel does (but not from agy's own screen, where
  // Escape is agy's).
  const underWay = !!now && (now.kind === 'login' ? !now.sheet.close : now.kind === 'cloud' && !cloudEnded);
  const close = () => {
    if (!now) return;
    if (now.kind === 'choose') closeAgyChoice();
    else if (now.kind === 'cloud') { if (cloudEnded) dismissAgyCloud(); else cancelAgyCloud(); }
    else if (now.sheet.cancel) cancelAgySignIn();
    else if (now.sheet.close) dismissAgySignIn();
  };
  const canX = shown.kind === 'cloud' ? !cloudEnded : shown.kind === 'login' && shown.sheet.cancel;
  const page = shown.kind === 'cloud' ? `cloud-${wide ? 'wide' : cloudPhase}` : shown.kind === 'login' ? (wide ? 'code' : 'small') : 'choose';

  return (
    <Dialog open={!!now} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent showCloseButton={false} onInteractOutside={(e) => { if (underWay) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if ((e.target as HTMLElement | null)?.closest?.('.xterm')) e.preventDefault(); }}
        className={cn(sheetBox, wide ? 'w-[620px]' : 'w-[420px]')}>
        <div key={page} className="enter-fade flex min-h-0 flex-col">
          {wide && (
            <button type="button" aria-label="Close" disabled={!canX} onClick={() => (shown.kind === 'cloud' ? cancelAgyCloud() : cancelAgySignIn())}
              className="absolute top-3 right-3 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent">
              <XIcon className="size-4" />
            </button>
          )}
          {shown.kind === 'choose' && <ChooseBody />}
          {shown.kind === 'cloud' && <CloudBody cloud={shown.cloud} />}
          {shown.kind === 'login' && <LoginBody sheet={shown.sheet} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** "Sign out of Antigravity…", asked first. `returnTo`: what gets the focus back when the confirmation closes. */
export function AgySignOutConfirm({ open, onClose, returnTo }: { open: boolean; onClose: () => void; returnTo: RefObject<HTMLButtonElement | null> }) {
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    try { if (await signOutOfAntigravity()) onClose(); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent showCloseButton={false} onCloseAutoFocus={(e) => { if (returnTo.current) { e.preventDefault(); returnTo.current.focus(); } }}
        className="w-[min(440px,90vw)] max-w-none gap-0 p-5 sm:max-w-none">
        <div className="flex items-center gap-3">
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center"><ProviderLogo engine="antigravity" size={40} className="max-w-none" /></span>
          <DialogTitle className="min-w-0 flex-1 text-ui font-semibold">Sign out of Antigravity?</DialogTitle>
        </div>
        <DialogDescription className="mt-3.5 text-small text-muted-foreground">
          Antigravity has one login for this {systemWords().computer}, so this signs it out in the terminal too. Its models stop working in Canopy until you sign in again.
        </DialogDescription>
        <div className="mt-5 flex items-center gap-2">
          <button autoFocus disabled={busy} className={cn(quiet, '-ml-3.5')} onClick={onClose}>Cancel</button>
          <button disabled={busy} className={cn(sheetPrimary, 'ml-auto gap-1.5')} onClick={signOut}>{busy && <Spinner className="size-3.5" />}{busy ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
