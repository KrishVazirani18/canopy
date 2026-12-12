import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowUpIcon, BookmarkIcon, CheckIcon, ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { Bolt } from '@/components/canopy/controls';
import { EffortSlider } from '@/components/canopy/effort-slider';
import { NewChatGarden } from '@/components/canopy/new-chat-garden';
import { MakerLogo } from '@/components/canopy/maker-logo';
import { ApprovalIcon } from '@/components/canopy/permission-icons';
import { Switch } from '@/components/canopy/settings/kit';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { effortLabel, effortLevel, effortSettings, effortSlider, searchModels, type Effort, type Maker, type Model, type Picks } from '@/lib/model-rules';
import { cn } from '@/lib/utils';
import { sampleFavorites, sampleModels } from './model-menu-t3';

export const title = 'Model menu';

type Scope = 'favorites' | Maker;
type Preference = { effort?: Effort; fast?: boolean };
type MenuState = {
  active: Model;
  preference: Preference | undefined;
  favorites: string[];
  select: (model: Model) => void;
  toggleFavorite: (model: Model) => void;
  update: (change: Preference) => void;
};

const scopes: { id: Scope; label: string }[] = [
  { id: 'favorites', label: 'Favorites' },
  { id: 'claude', label: 'Claude' }, { id: 'openai', label: 'Codex' }, { id: 'google', label: 'Antigravity' },
];

function ProviderRail({ scope, change }: { scope: Scope; change: (next: Scope) => void }) {
  return (
    <nav aria-label="Model providers" className="flex w-[41px] shrink-0 flex-col items-center gap-1 border-r border-hairline bg-sidebar-solid px-1.5 py-1.5">
      <TooltipProvider delayDuration={250}>
        {scopes.map(({ id, label }) => (
          <div key={id} className={cn(id === 'claude' && 'mt-0.5 border-t border-hairline pt-1.5')}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label={label} aria-pressed={scope === id} onClick={() => change(id)}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground">
                  {id === 'favorites' ? <BookmarkIcon aria-hidden className="size-3.5" /> : <MakerLogo maker={id} className="size-4" />}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{label}</TooltipContent>
            </Tooltip>
          </div>
        ))}
      </TooltipProvider>
    </nav>
  );
}

function ModelRow({ model, state, showMaker }: { model: Model; state: MenuState; showMaker: boolean }) {
  const selected = state.active.key === model.key;
  const favorite = state.favorites.includes(model.key);
  return (
    <div className={cn('group flex min-w-0 items-center rounded-md pr-1 hover:bg-accent/65 focus-within:bg-accent/65', selected && 'bg-accent')}>
      <button type="button" data-model-row aria-pressed={selected} onClick={() => state.select(model)}
        className="flex h-[29px] min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-ui focus-visible:outline focus-visible:-outline-offset-1">
        {showMaker && <MakerLogo maker={model.maker} className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className={cn('min-w-0 flex-1 truncate', selected && 'font-medium')} title={model.label}>{model.label}</span>
        {selected && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
      </button>
      <button type="button" aria-pressed={favorite} aria-label={favorite ? `Remove ${model.label} from favorites` : `Add ${model.label} to favorites`}
        title={favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => state.toggleFavorite(model)}
        className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100">
        <BookmarkIcon aria-hidden className={cn('size-3.5', favorite && 'fill-current')} />
      </button>
    </div>
  );
}

function ModelBrowser({ state, scope, field }: { state: MenuState; scope: Scope; field: RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const scopeName = scopes.find(item => item.id === scope)?.label;
  const searching = /[a-z0-9]/i.test(query);
  const results = scope === 'favorites'
    ? searching ? searchModels(sampleModels, query) : sampleModels.filter(model => state.favorites.includes(model.key))
    : searchModels(sampleModels.filter(model => model.maker === scope), query);
  useLayoutEffect(() => { list.current?.scrollTo({ top: 0 }); }, [scope]);

  function changeQuery(next: string) {
    setQuery(next);
    list.current?.scrollTo({ top: 0 });
  }

  function navigate(event: KeyboardEvent) {
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const nodes = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-model-row]') ?? []);
    const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
    if (document.activeElement !== field.current && index < 0) return;
    event.preventDefault();
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) field.current?.focus();
    else nodes[next]?.focus();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={navigate}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-hairline px-2.5">
        <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <input type="search" ref={field} aria-label="Search models" placeholder={scope === 'favorites' ? 'Search models' : `Search ${scopeName}`}
          value={query} onChange={event => changeQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' && results[0]) { event.preventDefault(); state.select(results[0]); }
          }}
          className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden" />
        {query && <button type="button" aria-label="Clear search" className="grid size-6 shrink-0 place-items-center rounded text-faint hover:bg-accent hover:text-foreground"
          onClick={() => { changeQuery(''); field.current?.focus(); }}><XIcon aria-hidden className="size-3" /></button>}
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1.5 [scrollbar-gutter:stable]">
        {!results.length && <p className="px-2 py-2 text-small text-muted-foreground">{searching ? 'No matching models' : 'No favorites yet'}</p>}
        {results.map(model => <ModelRow key={model.key} model={model} state={state} showMaker={scope === 'favorites'} />)}
      </div>
    </div>
  );
}

function ModelOptions({ state }: { state: MenuState }) {
  const { active, preference, update } = state;
  const settings = effortSettings(active, preference?.effort ?? null);
  const picks: Picks = active.engine === 'claude' ? settings : { [active.engine]: settings };
  const slider = effortSlider(active, picks);
  return (
    <div className="flex min-h-[54px] items-center gap-2 px-3 py-1.5">
      {slider ? <div className="min-w-0 flex-1 px-2">
        <EffortSlider key={active.key} {...slider} onChange={index => update({ effort: slider.stops[index] })} />
      </div> : <span className="min-w-0 flex-1 text-small text-muted-foreground">Model defaults</span>}
      {active.fast && <div className="flex shrink-0 flex-col items-center gap-0.5 border-l border-hairline pl-2">
        <Switch label="Fast" on={!!preference?.fast} onChange={fast => update({ fast })} />
        <span className="text-micro text-muted-foreground">Fast</span>
      </div>}
    </div>
  );
}

export default function ModelMenuMock() {
  const [open, setOpen] = useState(true);
  const [active, setActive] = useState(sampleModels[0]);
  const [scope, setScope] = useState<Scope>('favorites');
  const [favorites, setFavorites] = useState(sampleFavorites);
  const [preferences, setPreferences] = useState<Record<string, Preference | undefined>>({});
  const field = useRef<HTMLInputElement>(null);
  const preference = preferences[active.key];
  const current = preference?.effort ?? effortLevel(active, null);
  const state: MenuState = {
    active, favorites, preference,
    select: model => { setActive(model); setOpen(false); },
    toggleFavorite: model => setFavorites(previous => previous.includes(model.key) ? previous.filter(key => key !== model.key) : [...previous, model.key]),
    update: change => setPreferences(previous => ({ ...previous, [active.key]: { ...previous[active.key], ...change } })),
  };

  return (
    <main className="relative flex h-full min-h-0 flex-col items-center justify-center overflow-hidden bg-background pb-[min(12vh,96px)] text-foreground">
      <NewChatGarden paused />
      <h1 className="relative mb-8 px-5 text-center text-display">What are we working on?</h1>
      <div className="relative z-10 mx-auto w-full max-w-[calc(var(--col)+80px)] px-6">
        <div className="composer-box relative rounded-[22px] border border-black/[0.06] bg-card shadow-[0_6px_28px_-6px_rgb(0_0_0/0.10)] dark:border-white/[0.07] dark:bg-[oklch(0.27_0_0)]">
          <textarea aria-label="Message draft" placeholder="Ask anything" rows={1}
            className="block min-h-[104px] w-full resize-none bg-transparent px-5 pb-3 pt-5 text-body outline-none placeholder:text-faint" />
          <div className="flex h-13 items-center gap-1 px-3 pb-3">
            <span aria-hidden className="grid size-8 place-items-center text-muted-foreground"><PlusIcon className="size-4" /></span>
            <span aria-hidden className="chip flex h-8 items-center gap-1.5 rounded-full px-2 text-ui text-muted-foreground">
              <ApprovalIcon className="size-3.5" />Ask<ChevronDownIcon className="size-3 text-faint" />
            </span>
            <div className="flex-1" />
            <Popover.Root open={open} onOpenChange={setOpen}>
              <Popover.Trigger asChild>
                <button type="button" aria-label={`Choose model, ${active.label}`}
                  className="chip flex h-8 min-w-0 select-none items-center gap-1.5 rounded-full pl-2.5 pr-2 text-ui hover:bg-accent data-[state=open]:bg-accent">
                  <span className="min-w-0 truncate">{active.label}</span>
                  {current && <span className={cn('shrink-0', current === 'ultra' ? 'ultra-text font-medium' : 'text-muted-foreground')}>{effortLabel(current)}</span>}
                  {active.fast && preference?.fast && <span aria-label="Fast is on"><Bolt className="h-3.5 w-auto" /></span>}
                  <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-faint" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content aria-label="Model menu" side="top" align="end" sideOffset={8} collisionPadding={10}
                  onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus({ preventScroll: true }); }}
                  className="elev-pop menu-pop z-50 flex h-[min(232px,var(--radix-popover-content-available-height))] w-[360px] max-w-[calc(100vw-20px)] flex-col overflow-hidden rounded-[10px] border border-hairline bg-popover text-popover-foreground outline-none">
                  <div className="flex min-h-0 flex-1">
                    <ProviderRail scope={scope} change={setScope} />
                    <ModelBrowser field={field} scope={scope} state={state} />
                  </div>
                  <div className="shrink-0 border-t border-hairline bg-sidebar-solid"><ModelOptions state={state} /></div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-faint"><ArrowUpIcon className="size-4" /></span>
          </div>
        </div>
      </div>
    </main>
  );
}
