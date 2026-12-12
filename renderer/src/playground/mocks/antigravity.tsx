// Antigravity, Google's coding agent, as Canopy's optional third engine: every new piece of window it needs, built
// from Canopy's own components over sample data. Nothing here calls main.
//
//   Onboarding         the optional step after Your Accounts: Choose Other Providers (antigravity/onboarding.tsx)
//   Settings           Accounts with Antigravity under Claude Code and Codex, and Antigravity's own page, in six
//                      states (antigravity/settings.tsx)
//   Model menu         Antigravity's models beside Claude's and OpenAI's (antigravity/menu.tsx)
//   Usage              the toolbar's popover with Antigravity's windows (antigravity/usage.tsx)
//   Move a chat        "Move to …" for each other maker, and the handoff lines (antigravity/move.tsx)
//   Sign-in sheet      agy's own sign-in, shown as Codex's (antigravity/signin.tsx)
//
// The toolbar picks the view and its frame, how the maker is named (Antigravity, Gemini or Google) and
// how its mark is drawn (ink or Google's colours). Each has a link: ?mock=antigravity&view=…&f=…&name=…&logo=…; a
// frame given in the link is held still (no clocks), for screenshots.
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { MenuView } from './antigravity/menu';
import { MoveView } from './antigravity/move';
import { OnboardingView } from './antigravity/onboarding';
import { SettingsView } from './antigravity/settings';
import { SigninView } from './antigravity/signin';
import { MAKER_LABEL, setMock, useMock, VIEWS, type Look, type Naming, type View } from './antigravity/state';
import { UsageView } from './antigravity/usage';

export const title = 'Antigravity';
export const note = 'Google’s agent as a third engine: onboarding, Settings, model menu, usage, moving a chat, sign-in';

const select = 'h-7 rounded-md border border-hairline bg-card px-1.5 text-small text-foreground outline-none';

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} title={label} className="flex shrink-0 items-center gap-0.5 rounded-md border border-hairline bg-background p-0.5">
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={cn('h-6 rounded-sm px-2 text-small', value === id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>{text}</button>
      ))}
    </div>
  );
}

export function Toolbar() {
  const { view, frame, naming, look } = useMock();
  const frames = VIEWS.find((v) => v.id === view)!.frames;
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <select aria-label="View" value={view} onChange={(e) => setMock({ view: e.target.value as View })} className={select}>
        {VIEWS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
      </select>
      <select aria-label="Frame" value={frame} onChange={(e) => setMock({ frame: e.target.value })} className={cn(select, 'max-w-44')}>
        {frames.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
      <Seg label="How the maker is named" value={naming} onChange={(v: Naming) => setMock({ naming: v })}
        options={(['antigravity', 'gemini', 'google'] as Naming[]).map((n) => [n, MAKER_LABEL[n]])} />
      <Seg label="How Antigravity’s mark is drawn" value={look} onChange={(v: Look) => setMock({ look: v })} options={[['mono', 'Ink'], ['color', 'Colour']]} />
    </div>
  );
}

export default function Antigravity() {
  const { view, frame } = useMock();
  // The app's own provider, for the title bar's buttons: opened alone (?mock=antigravity) the mock is outside App.
  return (
    <TooltipProvider delayDuration={450} skipDelayDuration={200}>
      <div key={`${view}:${frame}`} className="h-full w-full">
        {view === 'onboarding' && <OnboardingView />}
        {(view === 'accounts' || view === 'page') && <SettingsView />}
        {view === 'menu' && <MenuView />}
        {view === 'usage' && <UsageView />}
        {view === 'move' && <MoveView />}
        {view === 'signin' && <SigninView />}
      </div>
    </TooltipProvider>
  );
}
