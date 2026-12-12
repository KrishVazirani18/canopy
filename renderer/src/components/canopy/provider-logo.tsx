// The maker's mark beside an account (Claude, Codex, Antigravity), used only to say whose account it is: the accounts in Settings
// (on the Claude Code and Codex pages), the Usage tab, the signed-out prompt and the sign-in sheets. Never as
// Canopy's own mark.
//
// The same marks the model menu and the Settings list use (maker-logo.tsx), each in its maker's own colour
// (`BrandLogo`): Claude's spark in Claude's clay, Antigravity's arch in Google's colours, OpenAI's blossom in the text
// colour. Drawn bare, the way other apps that run these agents show them, a little under the footprint so a row's mark
// sits like an icon rather than a tile. The arch is one solid shape where the spark and the blossom are open ones, so
// it is drawn a little smaller (0.62 of the square, theirs 0.72) to weigh the same beside them.
import { ENGINES, makerOf, type Engine } from '@/lib/engine-registry';
import { BrandLogo } from './maker-logo';
import { cn } from '@/lib/utils';

/** Whose account it is: the engine (the name is older than the registry). */
export type Maker = Engine;

/** The maker's mark in a square of `size` px (the footprint every caller lays out by). */
export function ProviderLogo({ engine, size = 32, className }: { engine: Maker; size?: number; className?: string }) {
  const mark = Math.round(size * (engine === 'antigravity' ? 0.62 : 0.72) * 10) / 10;
  return (
    <span role="img" aria-label={(ENGINES[engine] ?? ENGINES.claude).short} className={cn('flex shrink-0 select-none items-center justify-center', className)} style={{ width: size, height: size }}>
      <span className="flex" style={{ width: mark, height: mark }}>
        <BrandLogo maker={makerOf(engine)} className="size-full" />
      </span>
    </span>
  );
}
