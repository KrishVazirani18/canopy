// "Set up an AI to start": the dialog over the app when nothing can answer a message yet (lib/setup.ts has when).
// One row per tool Canopy sets up itself (Claude Code, Codex), each with the one button that gets it going: Set up
// (install it with its maker's own installer, then open its sign-in), Sign in (installed, signed out), or a tick.
// The sign-in is the tool's own, inside Canopy: Claude Code's in a sheet (signin-sheet.tsx), Codex's in the browser
// with its sheet (codex-signin.tsx). This dialog steps aside while either is up, and is gone once one tool works.
//
// Built like account-prompt.tsx (a Mac alert: whose it is, one sentence, then the buttons) with the rows of
// onboarding's Setting Things Up, which installs the same way.
import { useEffect, useRef, useState } from 'react';
import { CheckIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { useAccounts } from '@/lib/accounts';
import { api, type Engine } from '@/lib/api';
import { useCodexLogin } from '@/lib/codex-login';
import { engineReady } from '@/lib/engine-rules';
import { ENGINES, ENGINE_IDS } from '@/lib/engine-registry';
import { noteEnv } from '@/lib/antigravity';
import { systemWords } from '@/lib/platform';
import { noteSetupEnv, putOffSetup, useNeedsSetup, useSetupPrompt } from '@/lib/setup';
import { openSignIn, useSignIn } from '@/lib/signin';
import { cn } from '@/lib/utils';
import { ProviderLogo } from './provider-logo';

/** The tools set up from here: the ones onboarding installs (never Antigravity, which you add in Settings). */
const TOOLS = ENGINE_IDS.filter((e) => ENGINES[e].setup);
/** Whose account each tool signs in with, for the row's second line. */
const ACCOUNT: Partial<Record<Engine, string>> = { claude: 'your Claude account', codex: 'your ChatGPT account' };

const btn = 'flex h-8 items-center justify-center rounded-lg px-3.5 text-ui transition-colors';
const rowBtn = 'press flex h-7 min-w-[72px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-small font-medium transition-colors';

type Work = { kind: 'installing' } | { kind: 'failed'; line: string };

/** `active`: the app is past its start-up screens and the first-run tour. */
export function SetupPrompt({ active, onReady }: { active: boolean; onReady: (engine: Engine) => void }) {
  const needed = useNeedsSetup();
  const { env, open } = useSetupPrompt();
  const accounts = useAccounts();
  const { run } = useSignIn();
  const codex = useCodexLogin();
  const [work, setWork] = useState<Partial<Record<Engine, Work>>>({});

  // Once a tool works, the app moves on to it (a new chat there, when the one on screen can't use it).
  const was = useRef(needed);
  useEffect(() => {
    if (was.current && !needed) {
      const ready = TOOLS.find((e) => engineReady(accounts, e));
      if (ready) onReady(ready);
    }
    was.current = needed;
  }, [needed, accounts, onReady]);

  // Steps aside while a sign-in is on screen: Claude Code's sheet, or Codex's while it is under way.
  const signingIn = !!run || (!!codex && codex.phase !== 'idle' && codex.phase !== 'done');
  const show = active && needed && open && !signingIn;

  const installed = (e: Engine) => !!env?.[ENGINES[e].pathKey];
  const go = async (e: Engine) => {
    if (work[e]?.kind === 'installing') return;
    if (!installed(e)) {
      if (!api.setup?.install) return;
      setWork((w) => ({ ...w, [e]: { kind: 'installing' } }));
      const r = await api.setup.install(e).catch((err) => ({ error: String(err?.message ?? err) }));
      if ('error' in r) { setWork((w) => ({ ...w, [e]: { kind: 'failed', line: r.error } })); return; }
      noteSetupEnv(r.env);
      noteEnv(r.env);
      setWork((w) => { const { [e]: _, ...rest } = w; return rest; });
    }
    await openSignIn(e);
  };

  // Return presses the first row's button.
  const first = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={show} onOpenChange={(o) => { if (!o) putOffSetup(); }}>
      <DialogContent showCloseButton={false} style={{ left: 'calc(50% + var(--canopy-sidebar, 0px) / 2)' }}
        onOpenAutoFocus={(e) => { e.preventDefault(); first.current?.focus(); }}
        className="w-[420px] max-w-[90vw] gap-0 p-5 sm:max-w-[90vw]">
        <DialogTitle className="text-ui font-semibold">Set up an AI to start</DialogTitle>
        <DialogDescription className="mt-1 text-small text-balance text-muted-foreground">
          Canopy works with Claude and ChatGPT. Sign in to either one. If it isn’t on your {systemWords().computer} yet, Canopy installs it first.
        </DialogDescription>

        <div className="mt-4 flex flex-col">
          {TOOLS.map((e, i) => {
            const w = work[e];
            const ready = engineReady(accounts, e);
            const line = w?.kind === 'installing' ? 'Installing…'
              : w?.kind === 'failed' ? w.line
              : ready ? 'Ready'
              : installed(e) ? `Sign in with ${ACCOUNT[e] ?? 'your account'}`
              : `Not on your ${systemWords().computer} yet`;
            const label = w?.kind === 'failed' ? 'Try again' : installed(e) ? 'Sign in' : 'Set up';
            return (
              // Each row a fixed height, so nothing moves as a row changes.
              <div key={e} className="flex h-[58px] items-center gap-3 border-t border-hairline last:border-b">
                <span aria-hidden className="block shrink-0" style={{ margin: -3 }}><ProviderLogo engine={e} size={32} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-ui font-medium text-foreground">{ENGINES[e].tool}</div>
                  <div className={cn('truncate text-small', w?.kind === 'failed' ? 'text-foreground/80' : 'text-muted-foreground')} title={line}>{line}</div>
                </div>
                {ready ? <CheckIcon aria-label="Ready" className="mr-2 size-4 text-muted-foreground" />
                  : w?.kind === 'installing' ? <span className={cn(rowBtn, 'text-muted-foreground')}><Spinner className="size-3.5" /></span>
                  : (
                    <button ref={i === 0 ? first : undefined} type="button" onClick={() => { void go(e); }}
                      className={cn(rowBtn, 'border border-hairline text-foreground hover:bg-accent')}>
                      {label}
                    </button>
                  )}
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex items-center">
          <button type="button" className={cn(btn, '-ml-2.5 px-2.5 text-muted-foreground hover:bg-accent hover:text-foreground')} onClick={putOffSetup}>Not now</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
