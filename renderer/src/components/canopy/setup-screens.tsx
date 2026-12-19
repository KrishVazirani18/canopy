// The three screens that fill the window before the app itself is on it: the logo while Canopy starts, the one for
// when Canopy could not start, and the welcome that asks for a first project.
// They are opaque: under native vibrancy the window itself is clear.
import { FolderOpenIcon, RotateCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Logo } from '@/components/canopy/logo';

/** What stands between Canopy and its first chat. */
export type Problem = 'error';

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col bg-background">
      <div className="h-11 shrink-0 border-b bg-sidebar [-webkit-app-region:drag]" />
      <div className="flex flex-1 items-center justify-center p-6 pb-24">
        <div className="w-full max-w-sm text-center">{children}</div>
      </div>
    </div>
  );
}

/** While Canopy starts. The logo only fades in if startup is slow (250ms), so a fast boot shows no flash at all. */
export function LoadingScreen() {
  return (
    <div className="flex h-full flex-col bg-background">
      <div className="h-11 shrink-0 border-b bg-sidebar [-webkit-app-region:drag]" />
      <div className="flex flex-1 items-center justify-center pb-11">
        {/* Continues the logo index.html shows before React loads: same spot, same timing, so it never blinks. */}
        <Logo variant="filled" className="grow size-10 text-brand" style={{ ['--t0' as string]: `-${Math.round(performance.now())}ms` }} />
      </div>
    </div>
  );
}

/** Canopy couldn't start at all. Nothing else is a full screen: a Mac with no AI ready opens the app and is asked
 *  there (setup-prompt.tsx). `still`: a "Try again" found it still failing, so the screen can say so. `onCheck` tries again. */
export function SetupScreen({ detail, rechecking, still, onCheck }: { detail?: string; rechecking: boolean; still: Problem | null; onCheck: () => void }) {
  return (
    <Centered>
      <Logo className="mx-auto mb-6 size-12 text-brand" />
      <h1 className="mb-2 text-display">Canopy couldn’t start</h1>
      <div className="space-y-3 text-ui text-muted-foreground">
        <p data-selectable>{detail}</p>
      </div>
      {/* Focused from the start so Return tries again. aria-disabled, not disabled, while it checks: a
          disabled button drops focus, and Return would stop working after the first try. */}
      <Button autoFocus aria-disabled={rechecking || undefined} className="mt-8 w-full aria-disabled:pointer-events-none aria-disabled:opacity-50"
        onClick={onCheck}>
        {rechecking ? <Spinner className="size-4" /> : <RotateCwIcon />}Try again
      </Button>
      {/* Always takes its line, so nothing shifts when the message appears. */}
      <p role="status" className="mt-3 h-5 text-ui text-muted-foreground">
        {still && <span className="enter-fade">Still couldn’t start.</span>}
      </p>
    </Centered>
  );
}

/** The first launch with no project yet. */
export function WelcomeScreen({ onPick }: { onPick: () => void }) {
  return (
    <Centered>
      <Logo className="mx-auto mb-6 size-12 text-brand" />
      <h1 className="mb-2 text-display">Welcome to Canopy</h1>
      <p className="mb-8 text-ui text-muted-foreground">Canopy runs the Claude Code and Codex you already have. Choose a project to begin.</p>
      <Button className="w-full" size="lg" onClick={onPick}><FolderOpenIcon />Choose a project folder…</Button>
      <p className="mt-4 text-micro text-faint">Not affiliated with Anthropic or OpenAI.</p>
    </Centered>
  );
}
