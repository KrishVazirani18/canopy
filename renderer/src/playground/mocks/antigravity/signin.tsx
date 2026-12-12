// Signing in to Antigravity: agy's own sign-in (`agy login`), shown as Codex's is (codex-signin.tsx), from the same
// parts (signin-sheet.tsx). agy opens Google's page in the browser itself; the sheet says so, waits, and says how it
// ended, naming the account by its plan only. When the browser can't hand the sign-in back (another device, a
// blocked page), "Use a Code Instead" runs `agy login --no-browser`: agy prints the address and asks for the code,
// and the sheet shows agy's own prompt, as Claude Code's sheet shows Claude Code's. Canopy has no sign-in field of its
// own and never reads what agy prints beyond the address.
//
// Drawn in place over the chat (not in a dialog of its own), so the Playground's toolbar stays in reach.
import { CheckIcon, ChevronRightIcon, CloudIcon, UserRoundIcon, XIcon } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { sheetBox, sheetLink, sheetPrimary, sheetSecondary, sheetWell } from '@/components/canopy/signin-sheet';
import { cn } from '@/lib/utils';
import { ChatWindow, FirstTurn, ModelChip } from './chat';
import { AgyProviderLogo } from './logo';
import { setMock, useMock } from './state';

/** As signin-sheet.tsx's `SheetTop`: whose sign-in it is, the title, one line. */
function SheetTop({ title, mark, children }: { title: string; mark?: 'done' | 'trouble'; children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col items-center text-center">
      <AgyProviderLogo size={56} />
      <h2 className="mt-2.5 flex max-w-full items-center justify-center gap-2 text-title">
        {mark === 'done' && (
          <span aria-hidden className="swap-in size-[18px] shrink-0 items-center justify-center rounded-full bg-foreground text-background">
            <CheckIcon className="size-3" strokeWidth={3} />
          </span>
        )}
        {title}
      </h2>
      <div className={cn('mt-1 max-w-full text-ui text-balance', mark ? 'text-foreground' : 'text-muted-foreground')}>
        {mark === 'trouble' && <span aria-hidden className="mr-2 inline-block size-1.5 -translate-y-0.5 rounded-full bg-warn" />}
        {children}
      </div>
    </div>
  );
}

/** One thing to do, numbered (signin-sheet.tsx's `Step`). */
function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-micro font-medium text-muted-foreground tabular-nums">{n}</span>
      <div className="min-w-0 flex-1">
        <div className="text-ui font-medium">{title}</div>
        <div className="text-small text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

/** agy's own prompt, in the panel Claude Code's sign-in runs in. Sample words: the real ones are agy's. */
function Prompt() {
  return (
    <div className={cn(sheetWell, 'flex h-[132px] shrink-0 flex-col overflow-hidden border-foreground/25')}>
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-hairline pr-3 pl-2.5 text-small text-muted-foreground">
        <AgyProviderLogo size={16} />Antigravity
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-3 py-3 font-mono text-[13px] leading-[17px] text-[color-mix(in_oklch,var(--foreground)_84%,var(--code-bg))]">
        <div>Open this address in your browser and approve the sign-in:</div>
        <div className="truncate text-muted-foreground">https://accounts.google.com/o/oauth2/v2/auth?client_id=…&amp;redirect_uri=…&amp;scope=openid…</div>
        <div className="mt-[17px] flex items-center">Paste the authorization code:&nbsp;<span className="inline-block h-[15px] w-[2px] animate-pulse bg-foreground/80" /></div>
      </div>
    </div>
  );
}

/** agy's own sign-in menu, run in the panel: you pick with the arrow keys and Return. Sample words: the real ones are agy's. */
function CloudPrompt() {
  const row = (on: boolean, text: string) => (
    <div className={cn('flex', on ? 'text-foreground' : 'text-muted-foreground')}><span className="w-4 shrink-0">{on ? '›' : ''}</span>{text}</div>
  );
  return (
    <div className={cn(sheetWell, 'flex h-[188px] shrink-0 flex-col overflow-hidden border-foreground/25')}>
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-hairline pr-3 pl-2.5 text-small text-muted-foreground">
        <AgyProviderLogo size={16} />Antigravity
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-3 py-3 font-mono text-[13px] leading-[17px] text-[color-mix(in_oklch,var(--foreground)_84%,var(--code-bg))]">
        <div>Signed in with Google. How should Antigravity bill?</div>
        <div className="mt-[17px]">{row(false, 'Google AI plan (your plan’s limits)')}{row(true, 'Use a Google Cloud project')}</div>
        <div className="mt-[17px] text-muted-foreground">Project</div>
        <div>{row(true, 'sample-antigravity')}{row(false, 'Another project…')}</div>
      </div>
    </div>
  );
}

/** One way to sign in, as a row you click. */
function Way({ icon, title, line, onClick }: { icon: React.ReactNode; title: string; line: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-accent/60">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-ui font-medium">{title}</span><span className="block text-small text-muted-foreground">{line}</span></span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-faint" />
    </button>
  );
}

function Sheet({ frame }: { frame: string }) {
  const wide = frame === 'code' || frame === 'cloud';
  return (
    <div className={cn('absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-popover elev-pop', sheetBox, 'max-h-[calc(100%-2rem)]', wide ? 'w-[620px]' : 'w-[420px]')}>
      <div key={frame} className="enter-fade flex min-h-0 flex-col">
        {wide && (
          <button type="button" aria-label="Close" className="absolute top-3 right-3 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <XIcon className="size-4" />
          </button>
        )}

        {frame === 'choose' && <>
          <SheetTop title="Sign in to Antigravity">How do you pay for Gemini?</SheetTop>
          <div className={cn(sheetWell, 'mt-5 flex shrink-0 flex-col divide-y divide-hairline overflow-hidden p-0')}>
            <Way icon={<UserRoundIcon className="size-4" />} title="Google account" line="Your Google AI plan and its limits" onClick={() => setMock({ frame: 'waiting' })} />
            <Way icon={<CloudIcon className="size-4" />} title="Google Cloud project" line="Pay as you go, billed to the project and its credits" onClick={() => setMock({ frame: 'cloud' })} />
          </div>
          <p className="mt-2.5 shrink-0 text-center text-micro text-faint">Antigravity keeps the login. Canopy never sees your password.</p>
          <button className={cn(sheetSecondary, 'mt-5 w-full')}>Cancel</button>
        </>}

        {frame === 'cloud' && <>
          <SheetTop title="Sign in with Google Cloud">Antigravity runs its own sign-in here. Canopy never sees your password.</SheetTop>
          <ol className="mt-5 flex shrink-0 flex-col gap-2.5">
            <Step n={1} title="Approve in your browser">
              <span className="flex items-center justify-between gap-3"><span>Sign in with the Google account that owns the project.</span><button type="button" className={sheetLink}>Open Page</button></span>
            </Step>
            <Step n={2} title="Pick your project below">Choose “Use a Google Cloud project”, then the project and Pay as you go. Arrow keys and Return.</Step>
          </ol>
          <div className="mt-3.5 flex min-h-0 flex-col"><CloudPrompt /></div>
          <div className="mt-3 flex min-h-8 shrink-0 items-center gap-3.5 text-muted-foreground">
            <div className="flex min-w-0 flex-1 items-start gap-2.5 text-ui">
              <Spinner className="mt-[3px] size-3.5 shrink-0" /><span role="status" className="min-w-0 flex-1">Waiting for you to finish in Antigravity…</span>
            </div>
            <button type="button" className={sheetLink} onClick={() => setMock({ frame: 'cloud-done' })}>Skip ahead</button>
          </div>
        </>}

        {frame === 'cloud-done' && <>
          <SheetTop title="Signed in to Antigravity" mark="done">Google Cloud · sample-antigravity · Pay as you go</SheetTop>
          <p className="mt-2 shrink-0 text-center text-small text-faint">Billed to the project, so there are no limits. Canopy counts what each chat costs.</p>
          <button className={cn(sheetPrimary, 'mt-5 w-full')} onClick={() => setMock({ view: 'accounts', frame: 'signedin' })}>Done</button>
        </>}

        {frame === 'waiting' && <>
          <SheetTop title="Sign in to Antigravity">Your browser opened Google’s sign-in page.</SheetTop>
          <div className={cn(sheetWell, 'mt-5 flex min-h-12 shrink-0 items-center gap-2.5 px-3.5 py-2 text-ui text-muted-foreground')}>
            <Spinner className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1">Waiting for you to sign in there…</span>
            <button className={sheetLink}>Open the page again</button>
          </div>
          <p className="mt-2.5 shrink-0 text-center text-micro text-faint">Antigravity keeps the login. Canopy never sees your password.</p>
          <div className="mt-5 flex shrink-0 items-center gap-2">
            <button className={cn(sheetSecondary, 'flex-1')} onClick={() => setMock({ frame: 'code' })}>Use a Code Instead</button>
            <button className={cn(sheetSecondary, 'flex-1')}>Cancel</button>
          </div>
        </>}

        {frame === 'code' && <>
          <SheetTop title="Sign in to Antigravity">Antigravity runs its own sign-in here. Canopy never sees your password.</SheetTop>
          <ol className="mt-5 flex shrink-0 flex-col gap-2.5">
            <Step n={1} title="Approve in your browser">
              <span className="flex items-center justify-between gap-3"><span>Antigravity printed Google’s sign-in page.</span><button type="button" className={sheetLink}>Open Page</button></span>
            </Step>
            <Step n={2} title="Paste the code here">Google shows a code once you approve. Click the box, paste it, and press Return.</Step>
          </ol>
          <div className="mt-3.5 flex min-h-0 flex-col"><Prompt /></div>
          <div className="mt-3 flex min-h-8 shrink-0 items-center gap-3.5 text-muted-foreground">
            <div className="flex min-w-0 flex-1 items-start gap-2.5 text-ui">
              <Spinner className="mt-[3px] size-3.5 shrink-0" /><span role="status" className="min-w-0 flex-1">Waiting for you to sign in…</span>
            </div>
            <button type="button" className={sheetLink} onClick={() => setMock({ frame: 'waiting' })}>Use the browser instead</button>
          </div>
        </>}

        {frame === 'failed' && <>
          <SheetTop title="Sign in to Antigravity" mark="trouble">The sign-in was not finished.</SheetTop>
          <p className="mt-2 shrink-0 text-center text-small break-words text-faint">Google’s page was closed before it answered.</p>
          <div className="mt-5 flex shrink-0 items-center gap-2">
            <button className={cn(sheetSecondary, 'flex-1')}>Close</button>
            <button className={cn(sheetPrimary, 'flex-1')} onClick={() => setMock({ frame: 'waiting' })}>Try Again</button>
          </div>
        </>}

        {frame === 'done' && <>
          <SheetTop title="Signed in to Antigravity" mark="done">Google AI Pro</SheetTop>
          <button className={cn(sheetPrimary, 'mt-5 w-full')} onClick={() => setMock({ view: 'accounts', frame: 'signedin' })}>Done</button>
        </>}
      </div>
    </div>
  );
}

export function SigninView() {
  const { frame } = useMock();
  return (
    <div className="relative h-full">
      <ChatWindow model={<ModelChip model="Opus 5.5" effort="High" />}><FirstTurn /></ChatWindow>
      <div className="absolute inset-0 bg-[var(--scrim)]" />
      <Sheet frame={frame} />
    </div>
  );
}
