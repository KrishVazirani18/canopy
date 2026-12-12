// Onboarding's optional step, after Your Accounts and before Pick Your Models: Choose Other Providers. On the card
// Setup and Accounts sit on (first-run/onboarding.tsx `Page`), with the heading and Continue in the same places.
//
// One row per provider, Antigravity the first. Nothing is picked when the step opens, and Continue is there from the
// start: going on without picking downloads nothing. Picking a row walks it through, in the row itself:
//   Google's installer downloads (about 275 MB; a bar along the row's foot, as Setup's), then the row offers
//   "Sign In with Google" (agy opens the browser; the button waits, as Your Canopy Account's does), then the row says
//   which plan it is ("Signed in · Google AI Pro"), never an address. (No tick at its end: the box it was picked
//   with already has one.) Already on this Mac: no download, straight to
//   the sign-in. A download that fails: Try Again in the row, and "You can finish this later in Settings."
// Every part that comes and goes (the bar, the button, the tick, the second line) has its room kept from the start,
// so nothing on the card moves; what arrives fades in where it stands.
//
// The frames: ?f=pick|installing|signin|waiting|done|found|failed holds one still; play, play-found and play-fail
// run it (click the row, then the button).
import { useEffect, useState } from 'react';
import { ArrowRightIcon, CheckIcon } from 'lucide-react';
import { AsciiLight } from '@/components/canopy/first-run/onboarding';
import { cn } from '@/lib/utils';
import { AgyMark } from './logo';
import { HELD, useMock } from './state';

// ---------- the clock, as onboarding's ----------

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);

/** ms since the screen opened; `still` holds it past the opening (a frame shown as it settles). */
function useClock(run: number, still: boolean) {
  const [t, setT] = useState(still ? 1e6 : 0);
  useEffect(() => {
    if (still) { setT(1e6); return; }
    let raf = 0; const start = performance.now();
    const tick = (now: number) => { setT(now - start); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, still]);
  return t;
}

// ---------- the card, as onboarding's `Page` ----------

function Card({ t, title, line, children, footer, footerShow }: { t: number; title: string; line: string; children: React.ReactNode; footer: React.ReactNode; footerShow: number }) {
  const card = easeOut(span(t, 0, 450)), head = easeOut(span(t, 80, 580)), body = easeOut(span(t, 200, 700));
  return (
    <div className="flex h-full w-full overflow-auto px-8 py-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div data-m="card" className="m-auto flex h-[620px] w-full max-w-[720px] shrink-0 flex-col rounded-[20px] border border-hairline bg-card/85 px-10 pb-9 pt-10 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.18)] backdrop-blur-md"
        style={{ opacity: card, transform: `scale(${0.985 + 0.015 * card})` }}>
        <div style={{ opacity: head, transform: `translateY(${(1 - head) * 6}px)` }}>
          <h1 data-m="heading" className="h-[34px] text-[26px] font-semibold leading-[34px] tracking-[-0.025em]">{title}</h1>
          <p data-m="line" className="mt-1.5 h-[22px] text-[14.5px] leading-[22px] text-foreground/50">{line}</p>
        </div>
        <div className="mt-8 min-h-0" style={{ opacity: body, transform: `translateY(${(1 - body) * 6}px)` }}>{children}</div>
        <div className="mt-auto flex h-11 shrink-0 items-center gap-4 transition-opacity duration-500" style={{ opacity: footerShow, pointerEvents: footerShow > 0.5 ? 'auto' : 'none' }}>{footer}</div>
      </div>
    </div>
  );
}

// ---------- the providers ----------
// Antigravity is the first. The list is built for more: each is a row of the same shape, one under another.

type Provider = { id: string; name: string; what: string; mb: number; version: string; plan: string };
const PROVIDERS: Provider[] = [
  { id: 'antigravity', name: 'Antigravity', what: 'Google’s coding agent, with Gemini models', mb: 275, version: '1.5.29', plan: 'Google AI Pro' },
];

// Where a row stands. `at`: when on the screen's clock it got there, for what plays out from it.
type Phase = 'off' | 'installing' | 'signin' | 'waiting' | 'done' | 'failed';
type Live = { phase: Phase; at: number; tries: number };
const DOWNLOAD = 3800, UNPACK = 700, BROWSER = 2400, FAILS_AT = 0.58;

/** The frames held still: where the row stands, and how far along the download is. */
const STILL: Record<string, { phase: Phase; progress: number; found: boolean }> = {
  pick: { phase: 'off', progress: 0, found: false },
  installing: { phase: 'installing', progress: 0.41, found: false },
  signin: { phase: 'signin', progress: 1, found: false },
  waiting: { phase: 'waiting', progress: 1, found: false },
  done: { phase: 'done', progress: 1, found: false },
  found: { phase: 'signin', progress: 0, found: true },
  failed: { phase: 'failed', progress: FAILS_AT, found: false },
};

/** What a played row shows at time `t`: the download runs, fails once when asked to, then waits on you. */
function shown(live: Live, t: number, fail: boolean): { phase: Phase; progress: number } {
  if (live.phase === 'installing') {
    const p = span(t, live.at, live.at + DOWNLOAD);
    if (fail && live.tries === 0 && p >= FAILS_AT) return { phase: 'failed', progress: FAILS_AT };
    if (t >= live.at + DOWNLOAD + UNPACK) return { phase: 'signin', progress: 1 };
    return { phase: 'installing', progress: p };
  }
  if (live.phase === 'waiting' && t >= live.at + BROWSER) return { phase: 'done', progress: 1 };
  return { phase: live.phase, progress: live.phase === 'off' ? 0 : 1 };
}

function Check({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn('flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-200', on ? 'border-foreground bg-foreground' : 'border-foreground/25')}>
      <CheckIcon className={cn('size-3 text-background transition-opacity duration-200', on ? 'opacity-100' : 'opacity-0')} strokeWidth={3} />
    </span>
  );
}

const spinner = <span className="size-4 shrink-0 animate-spin rounded-full border-[1.5px] border-foreground/15 border-t-foreground/70" />;

function ProviderRow({ p, phase, progress, found, t, onPick, onSignIn, onRetry, style }: {
  p: Provider; phase: Phase; progress: number; found: boolean; t: number;
  onPick: () => void; onSignIn: () => void; onRetry: () => void; style?: React.CSSProperties;
}) {
  const on = phase !== 'off';
  const unpacking = phase === 'installing' && progress >= 1;
  const line = phase === 'installing' ? (unpacking ? 'Installing…' : `Downloading from Google · ${Math.round(progress * p.mb)} of ${p.mb} MB`)
    : phase === 'failed' ? 'Couldn’t install it. Check your connection.'
    : phase === 'signin' ? (found ? `Already on your Mac · ${p.version}` : `Installed · ${p.version}`)
    : phase === 'waiting' ? 'Finish in your browser…'
    : phase === 'done' ? `Signed in · ${p.plan}`
    : p.what;
  // The second line fades when it says something new, not as the download counts up.
  const lineKey = phase === 'installing' ? (unpacking ? 'unpacking' : 'downloading') : phase;
  const slot = phase === 'signin' || phase === 'waiting' ? 'button' : phase;
  return (
    <div role="checkbox" aria-checked={on} tabIndex={0} data-m="tile" style={{ ...style, height: 76 }}
      // A click on a row that is not signed in yet takes it back; once it is signed in, it stays.
      onClick={() => { if (phase !== 'waiting' && phase !== 'done') onPick(); }}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); if (phase !== 'waiting' && phase !== 'done') onPick(); } }}
      className={cn('relative flex w-full cursor-default items-center gap-3.5 rounded-xl border px-4 text-left outline-none transition-[background-color,border-color] duration-200 focus-visible:ring-1 focus-visible:ring-foreground/25',
        on ? 'border-foreground/[0.18] bg-foreground/[0.06]' : 'border-foreground/[0.06] bg-foreground/[0.025] hover:border-foreground/[0.1] hover:bg-foreground/[0.045]')}>
      <Check on={on} />
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-foreground/[0.06] text-foreground"><AgyMark className="size-[18px]" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-[14.5px] font-medium text-foreground/90">{p.name}</div>
        <div data-m="tile-line" className={cn('mt-0.5 h-[18px] truncate text-[13px] leading-[18px]', phase === 'failed' || phase === 'done' ? 'text-foreground/75' : 'text-foreground/45')}>
          <span key={lineKey} className="enter-fade">{line}</span>
        </div>
      </div>
      {/* The right end keeps the width of its widest content, the sign-in button, whatever it holds now. */}
      <div data-m="slot" className="flex h-9 w-[176px] shrink-0 items-center justify-end" onClick={(e) => e.stopPropagation()}>
        <div key={slot} className="enter-fade flex h-full w-full items-center justify-end">
          {(phase === 'signin' || phase === 'waiting') && (
            <button type="button" onClick={onSignIn} data-m="signin"
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-border bg-card text-[13.5px] font-medium text-foreground transition-opacity hover:opacity-90">
              {phase === 'waiting' ? <>{spinner}Waiting for Google…</> : 'Sign In with Google'}
            </button>
          )}
          {phase === 'failed' && (
            <button type="button" onClick={onRetry} className="whitespace-nowrap rounded-md bg-foreground/[0.08] px-2.5 py-1 text-[12.5px] text-foreground/85 hover:bg-foreground/[0.12]">Try Again</button>
          )}
        </div>
      </div>
      {/* The download's bar, along the row's foot under the words, as Setup's. Its room is always there. */}
      <div className="absolute bottom-[9px] left-[98px] right-4 h-[3px] overflow-hidden rounded-full bg-foreground/[0.08] transition-opacity duration-300" style={{ opacity: phase === 'installing' ? 1 : 0 }}>
        {unpacking
          ? <div className="h-full w-[30%] rounded-full bg-foreground/70" style={{ transform: `translateX(${((t / 1400) % 1.3 - 0.3) * 333}%)` }} />
          : <div className="h-full rounded-full bg-foreground/70" style={{ width: `${8 + (phase === 'installing' || phase === 'failed' ? progress : 0) * 92}%` }} />}
      </div>
    </div>
  );
}

function Step({ frame }: { frame: string }) {
  const playing = frame.startsWith('play');
  const [run, setRun] = useState(0);
  const t = useClock(run, !playing);
  const still = STILL[frame];
  const found = still ? still.found : frame === 'play-found';
  const [live, setLive] = useState<Live>({ phase: 'off', at: 0, tries: 0 });
  const now = still ? { phase: still.phase, progress: still.progress } : shown(live, t, frame === 'play-fail');
  const replay = () => { setLive({ phase: 'off', at: 0, tries: 0 }); setRun((n) => n + 1); };

  const pick = () => {
    if (!playing) return;
    if (now.phase !== 'off') { setLive({ phase: 'off', at: t, tries: live.tries }); return; } // picked again: not this one
    setLive({ phase: found ? 'signin' : 'installing', at: t, tries: live.tries });
  };
  const signIn = () => { if (playing) setLive({ phase: 'waiting', at: t, tries: live.tries }); }; // pressed again: the browser opens again
  const retry = () => { if (playing) setLive({ phase: 'installing', at: t, tries: live.tries + 1 }); };

  const helper = now.phase === 'failed' ? 'You can finish this later in Settings.'
    : now.phase === 'done' ? 'Antigravity’s models will be in your model menu.'
    : 'You can add these any time in Settings.';
  const appear = (n: number) => { const k = easeOut(span(t, 200 + n * 70, 620 + n * 70)); return { opacity: k, transform: `translateY(${(1 - k) * 8}px)` }; };
  return (
    <>
      {playing && <button className="absolute bottom-4 right-5 z-10 rounded-md px-2 py-1 text-[12px] text-foreground/35 hover:text-foreground/70" onClick={replay}>Replay</button>}
      <Card t={t} title="Choose Other Providers" line="Add another maker’s agent beside Claude Code and Codex."
        footerShow={easeOut(span(t, 450, 950))} footer={<>
          <button data-m="continue" onClick={replay}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-5 text-[14.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90">
            Continue <ArrowRightIcon className="size-4" />
          </button>
          <span data-m="helper" className="text-[13px] text-foreground/40"><span key={helper} className="enter-fade">{helper}</span></span>
        </>}>
        <div className="flex flex-col gap-2">
          {PROVIDERS.map((p, i) => (
            <ProviderRow key={p.id} p={p} phase={now.phase} progress={now.progress} found={found} t={t} style={appear(i)}
              onPick={pick} onSignIn={signIn} onRetry={retry} />
          ))}
        </div>
      </Card>
    </>
  );
}

/** The backgrounds' own clock, held still with a frame from the address. */
function useTime() {
  const [t, setT] = useState(HELD ? 4000 : 0);
  useEffect(() => {
    if (HELD) return;
    let raf = 0; const start = performance.now();
    const tick = (now: number) => { setT(now - start); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return t;
}

export function OnboardingView() {
  const { frame } = useMock();
  const t = useTime();
  return (
    <div className="relative h-full w-full overflow-hidden bg-background text-foreground">
      {/* The steps' backdrop, as onboarding's: the light on the forest floor, and a pool of the page's colour in the middle. */}
      <div className="pointer-events-none absolute inset-0">
        <AsciiLight t={t} field="floor" />
        <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse 34% 26% at 50% 50%, color-mix(in srgb, var(--background) 85%, transparent), transparent 100%)' }} />
      </div>
      <div key={frame} className="relative h-full w-full"><Step frame={frame} /></div>
    </div>
  );
}
