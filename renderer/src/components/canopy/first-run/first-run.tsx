// The first run, over the app: onboarding (Hello, your Canopy account, setting things up, your accounts), then the
// tour on the real window. Shown once: App asks main whether it's behind you (onboarding:get) and tells it when the
// tour is over (onboarding:done). The app is drawn underneath from the start, so it's ready the moment onboarding
// finishes: Continue on the last step fades onboarding away and the tour begins.
import { useCallback, useState } from 'react';
import { openWhatsNew, rememberWhatsNew } from '@/lib/new-look';
import { WindowsWelcome } from './windows-welcome';
import { api } from '@/lib/api';
import { platform } from '@/lib/platform';
import Onboarding from './onboarding';
import { TourOverlay } from './tour';

// Onboarding sits under Canopy's dialogs (z-50 and up), so a sign-in sheet opened from Your Accounts shows over it.
// `appReady`: the app itself is on screen (not a setup screen such as "Sign in to Claude Code", which has none of the
// tour's stops). The tour waits for it: onboarding ends, the setup screen gets its turn, and the tour runs after.
export function FirstRun({ design = false, onDone, appReady = true, showWindowsWelcome = false }: { design?: boolean; onDone?: () => void; appReady?: boolean; showWindowsWelcome?: boolean }) {
  const [phase, setPhase] = useState<'welcome' | 'onboarding' | 'preparing-tour' | 'leaving' | 'tour'>(
    showWindowsWelcome ? 'welcome' : 'onboarding',
  );
  const welcomeDone = useCallback(() => {
    void api?.onboarding?.windowsWelcomeDone?.().catch(() => {});
    setPhase('onboarding');
  }, []);
  const revealTour = useCallback(() => {
    setPhase('leaving');
    window.setTimeout(() => setPhase('tour'), 400);
  }, []);
  const finish = () => {
    if (appReady && platform() === 'win32') {
      setPhase('preparing-tour');
      return;
    }
    setPhase('leaving');
    window.setTimeout(() => setPhase('tour'), 650);
  };
  const finished = () => {
    if (typeof api?.onboarding?.done === 'function') void api.onboarding.done();
    if (!design && platform() === 'win32') {
      rememberWhatsNew();
      window.setTimeout(openWhatsNew, 900);
    }
    onDone?.();
  };
  if (phase === 'welcome') return <WindowsWelcome onDone={welcomeDone} />;
  const startingTour = platform() === 'win32' && (phase === 'preparing-tour' || phase === 'leaving');
  return (
    <>
      {phase !== 'tour' && (
        <div data-tour-handoff={startingTour ? phase : undefined}
          className={platform() === 'win32' ? 'fixed inset-0 transition-opacity duration-[400ms] ease-out' : 'fixed inset-0 transition-opacity duration-[650ms] ease-out'}
          style={{ zIndex: startingTour && appReady ? 101 : 45, opacity: phase === 'leaving' ? 0 : 1 }}
          inert={phase === 'preparing-tour' || phase === 'leaving'}>
          <div className="h-full bg-white">
            <div className={showWindowsWelcome ? 'h-full motion-safe:animate-[windows-welcome-enter_1500ms_cubic-bezier(.18,.5,.36,1)_both]' : 'h-full'}>
              <Onboarding onFinish={finish} design={design} />
            </div>
          </div>
        </div>
      )}
      {(startingTour || phase === 'tour') && appReady && (
        <TourOverlay design={design} onFinished={finished} onReady={phase === 'preparing-tour' ? revealTour : undefined} />
      )}
    </>
  );
}
