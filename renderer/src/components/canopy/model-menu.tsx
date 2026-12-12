import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpRightIcon, BookmarkIcon, CheckIcon, GripVerticalIcon, SearchIcon, XIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { Engine } from '@/lib/api';
import { ENGINES } from '@/lib/engine-registry';
import { MAKERS, changeModelFavorite, makerEngine, menuRows, searchModels, useSavedModels, type Effort, type Maker, type Model, type effortSlider } from '@/lib/models';
import { rowWords, type Movable } from '@/lib/move-rules';
import { cn } from '@/lib/utils';
import { EffortSlider } from './effort-slider';
import { MakerLogo, ModelLogo } from './maker-logo';
import { useFavoriteReorder } from './use-favorite-reorder';

type Scope = 'favorites' | Maker;
const providerName = (maker: Maker) => ENGINES[makerEngine(maker)].short;
type MenuProps = {
  all: Model[];
  active: Model | null;
  engine: Engine;
  started: boolean;
  move?: Movable;
  onPick: (model: Model) => void;
  onClose: () => void;
  children: React.ReactNode;
};

export function ModelMenu(props: MenuProps) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <Popover.Portal>
      <Popover.Content aria-label="Model menu" side="top" align="end" sideOffset={8} collisionPadding={10} sticky="always"
        onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus({ preventScroll: true }); }}
        className="elev-pop menu-pop z-50 flex h-[min(262px,var(--radix-popover-content-available-height))] w-[392px] max-w-[calc(100vw-20px)] flex-col overflow-hidden rounded-[10px] border border-hairline bg-popover text-popover-foreground outline-none">
        <MenuBody {...props} field={field} />
      </Popover.Content>
    </Popover.Portal>
  );
}

function MenuBody({ all, active, engine, started, move, onPick, onClose, children, field }: MenuProps & { field: React.RefObject<HTMLInputElement | null> }) {
  const saved = useSavedModels();
  const favorites = useMemo(() => menuRows(all, saved), [all, saved]);
  const favoriteKeys = new Set(favorites.map(model => model.key));
  const available = MAKERS.filter(maker => all.some(model => model.maker === maker));
  const [selectedScope, setScope] = useState<Scope>('favorites');
  const scope = selectedScope !== 'favorites' && available.includes(selectedScope) ? selectedScope : 'favorites';
  const [query, setQuery] = useState('');
  const searching = /[a-z0-9]/i.test(query);
  const reordering = scope === 'favorites' && !searching;
  const drag = useFavoriteReorder(favorites, all, reordering, () => field.current?.focus({ preventScroll: true }));
  const { list } = drag;
  const catalog = scope === 'favorites' ? all : all.filter(model => model.maker === scope);
  const rows = reordering ? drag.rows : searchModels(catalog, query);
  const blocked = (model: Model) => started && move === 'busy' && model.engine !== engine;
  const firstMatch = searching ? rows.find(model => !blocked(model)) : undefined;
  useLayoutEffect(() => { list.current?.scrollTo({ top: 0 }); }, [scope, query]);

  function pick(model: Model) {
    if (blocked(model)) return;
    onPick(model);
    onClose();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const inField = event.target === field.current;
    const onRow = event.target instanceof HTMLElement && event.target.hasAttribute('data-model-pick');
    if (event.key === 'Enter' && inField) {
      event.preventDefault();
      if (firstMatch) pick(firstMatch);
    } else if ((inField || onRow) && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const candidates = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-model-pick]:not([aria-disabled="true"])') ?? []);
      const at = candidates.indexOf(document.activeElement as HTMLButtonElement);
      const next = at + (event.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) field.current?.focus();
      else candidates[next]?.focus();
    } else if (!inField && ((event.key.length === 1 && event.key !== ' ') || (event.key === 'Backspace' && query))) {
      event.preventDefault();
      setQuery(value => event.key === 'Backspace' ? value.slice(0, -1) : value + event.key);
      field.current?.focus();
    }
  }

  return (
    <>
      <div className="flex min-h-0 flex-1" onKeyDown={onKeyDown}>
        <nav aria-label="Model providers" className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-hairline bg-sidebar-solid px-1.5 py-1.5">
          <TooltipProvider delayDuration={250}>
            {(['favorites', ...available] as Scope[]).map((id, index) => {
              const label = id === 'favorites' ? 'Favorites' : providerName(id);
              return (
                <div key={id} className={cn(index === 1 && 'mt-0.5 border-t border-hairline pt-1.5')}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" aria-label={label} aria-pressed={scope === id} onClick={() => setScope(id)}
                        className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground">
                        {id === 'favorites' ? <BookmarkIcon aria-hidden className="size-4" /> : <MakerLogo maker={id} className="size-4" />}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right">{label}</TooltipContent>
                  </Tooltip>
                </div>
              );
            })}
          </TooltipProvider>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-3">
            <SearchIcon aria-hidden className="size-3.5 shrink-0 text-faint" />
            <input ref={field} type="search" aria-label="Search models" value={query} onChange={event => setQuery(event.currentTarget.value)}
              placeholder={scope === 'favorites' ? 'Search models' : `Search ${providerName(scope)}`}
              autoComplete="off" autoCorrect="off" spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden" />
            {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(''); field.current?.focus(); }}
              className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:bg-accent hover:text-foreground"><XIcon aria-hidden className="size-3.5" /></button>}
          </div>
          <div ref={list} className={cn('isolate min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 [scrollbar-gutter:stable] [overflow-anchor:none]',
            drag.dragging && 'cursor-grabbing select-none [&>*]:pointer-events-none')}>
            {!rows.length && <p className="px-2 py-2 text-small text-muted-foreground">{searching ? 'No models match' : 'No favorites yet'}</p>}
            {rows.map((model, index) => {
              const selected = model.key === active?.key;
              const favorite = favoriteKeys.has(model.key);
              const held = blocked(model);
              const opens = started && model.engine !== engine;
              return (
                <div key={model.key} {...(reordering ? { 'data-model-row': index } : {})}
                  className={cn('group relative flex min-w-0 items-center rounded-md pr-1 transition-none hover:bg-accent/65 focus-within:bg-accent/65', selected && 'bg-accent',
                    drag.dragging === model.key && 'z-20 bg-popover shadow-md ring-1 ring-hairline')}>
                  {reordering && rows.length > 1 && <span onPointerDown={event => drag.grab(index, event)} title="Drag to reorder favorites"
                    className={cn('absolute inset-y-0 -left-1 z-10 flex w-6 cursor-grab touch-none items-center justify-center text-faint group-hover:opacity-100 active:cursor-grabbing',
                      drag.dragging !== model.key && 'opacity-0')}>
                    <GripVerticalIcon aria-hidden className="size-3.5" />
                  </span>}
                  <button type="button" data-model-pick aria-pressed={selected} aria-disabled={held || undefined} tabIndex={held ? -1 : undefined}
                    onClick={() => pick(model)} title={held ? rowWords(move) : model.label}
                    className={cn('flex h-[33px] min-w-0 flex-1 select-none items-center gap-2 rounded-md px-2 text-left text-ui focus-visible:outline focus-visible:-outline-offset-1',
                      reordering && 'pl-[17px]', held && 'cursor-default text-muted-foreground')}>
                    {scope === 'favorites' && <ModelLogo model={model} className="size-3.5 shrink-0 text-muted-foreground" />}
                    <span className={cn('min-w-0 flex-1 truncate', selected && 'font-medium')}>{model.label}</span>
                    {opens && <span className="hidden shrink-0 text-micro text-muted-foreground group-hover:block group-focus-within:block">{rowWords(move)}</span>}
                    {selected ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : opens && <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0 text-faint" />}
                  </button>
                  <button type="button" aria-pressed={favorite} aria-label={favorite ? `Remove ${model.label} from favorites` : `Add ${model.label} to favorites`}
                    title={favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => {
                      changeModelFavorite(model, all);
                      if (reordering) field.current?.focus({ preventScroll: true });
                    }}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100">
                    <BookmarkIcon aria-hidden className={cn('size-3.5', favorite && 'fill-current')} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="shrink-0 border-t border-hairline bg-sidebar-solid">{children}</div>
    </>
  );
}

/** The composer's small switch, drawn only: the button around it is what is clicked. Track 32×18, knob 14 with a 2px
 *  inset; only the knob moves (transform), the track colour snaps. */
function Toggle({ on }: { on: boolean }) {
  return (
    <span aria-hidden data-slot="switch" className={cn('flex h-[18px] w-8 shrink-0 items-center rounded-full p-[2px]', on ? 'bg-foreground' : 'bg-foreground/15')}>
      <span data-slot="switch-thumb" className={cn('size-3.5 rounded-full transition-transform duration-160 ease-drawer',
        on ? 'translate-x-3.5 bg-background shadow-[0_1px_2px_oklch(0_0_0/0.25)]' : 'bg-card shadow-[0_0_0_0.5px_oklch(0_0_0/0.12),0_1px_2px_oklch(0_0_0/0.2)]')} />
    </span>
  );
}

/**
 * Effort and Fast, in one block at the foot of the menu: the slider, and Fast beside it in the slider's own two
 * lines (the control above, its name under it). No heading and no Reset: the stop with the ring is the model's own
 * default, and choosing it means "follow the model" (lib/models.ts `chosenLevel`).
 * Fast appears when the model supports it. Without a slider, Fast has the footer to itself.
 */
export function EffortFast({ slider, onLevel, fast }: {
  /** What lib/models.ts `effortSlider` gives for the model: its stops, where it sits, where Ultra and its default are. */
  slider: ReturnType<typeof effortSlider>;
  /** A stop was chosen. */
  onLevel: (level: Effort) => void;
  /** Fast. `on` is how it is drawn; `title` says why it cannot be changed when `disabled`. */
  fast: { available?: boolean; on: boolean; disabled?: boolean; pending?: boolean; title: string; onChange: (on: boolean) => void };
}) {
  const fastAvailable = fast.available !== false;
  const control = fast.pending ? <Spinner className="size-3" /> : <Toggle on={fast.on} />;
  const press = { type: 'button' as const, role: 'switch', 'aria-checked': fast.on, disabled: fast.disabled, title: fast.title, onClick: () => fast.onChange(!fast.on) };
  if (!slider) {
    return (
      fastAvailable ? <button {...press} className="flex h-[60px] w-full items-center gap-2 px-4 text-ui disabled:opacity-40">
        <span className="flex-1 text-left">Fast</span>
        {control}
      </button> : <p className="flex h-[60px] items-center px-4 text-small text-muted-foreground">Model defaults</p>
    );
  }
  return (
    <div className="flex h-[60px] items-center gap-4 px-4">
      <div className="min-w-0 flex-1 px-1.5">
        <EffortSlider {...slider}
          onChange={(i) => { if (slider.stops[i]) onLevel(slider.stops[i]); }} />
      </div>
      {fastAvailable && <button {...press} className="group flex shrink-0 flex-col items-center border-l border-hairline pl-3 disabled:opacity-40">
        <span className="flex h-5 w-8 items-center justify-center">{control}</span>
        <span className={cn('mt-1 h-4 text-micro', fast.on ? 'font-medium text-foreground' : 'text-muted-foreground group-enabled:group-hover:text-foreground')}>Fast</span>
      </button>}
    </div>
  );
}
