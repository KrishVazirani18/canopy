import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, FolderIcon, SearchIcon, StarIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { EffortSlider } from '@/components/canopy/effort-slider';
import { Logo } from '@/components/canopy/logo';
import { MakerLogo } from '@/components/canopy/maker-logo';
import { Switch } from '@/components/canopy/settings/kit';
import type { ListedModel } from '@/lib/api';
import { allModels, effortLabel, effortLevel, effortSettings, effortSlider, menuRows, searchModels, type Effort, type Maker, type Model, type Picks } from '@/lib/model-rules';
import { cn } from '@/lib/utils';

export const title = 'T3 model menu';
export const note = 'Sample catalog';

function listed(maker: 'google' | 'openai', value: string, displayName: string, description: string, levels: Effort[], fast = false): ListedModel {
  return { engine: maker === 'google' ? 'antigravity' : 'codex', maker, value, displayName, description,
    supportedEffortLevels: levels, supportsEffort: levels.length > 0, defaultEffort: levels.includes('high') ? 'high' : (levels[0] ?? null),
    supportsFastMode: fast, isDefault: value === 'gpt-6.1-sol' || value === 'gemini-4-neon' };
}

const models = allModels([
  { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5', description: 'Opus 5.5 · Complex coding tasks', supportsFastMode: true },
  { value: 'fable[1m]', displayName: 'Fable 5.2', resolvedModel: 'claude-fable-5-2[1m]', description: 'Fable 5.2 · Long, demanding work' },
  { value: 'sonnet', displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5', description: 'Sonnet 5.5 · Everyday development' },
  { value: 'haiku', displayName: 'Haiku 5.5', resolvedModel: 'claude-haiku-5-5', description: 'Haiku 5.5 · Quick edits and questions' },
], [
  listed('openai', 'gpt-6.1-sol', 'GPT-6.1-Sol', 'General coding and reasoning', ['low', 'medium', 'high', 'xhigh'], true),
  listed('openai', 'gpt-6-astra', 'GPT-6-Astra', 'Deeper reasoning', ['medium', 'high', 'xhigh']),
  listed('openai', 'gpt-5.5', 'GPT-5.5', 'General-purpose reasoning', ['low', 'medium', 'high']),
  listed('openai', 'gpt-5.4-mini', 'GPT-5.4 Mini', 'Small edits and quick tasks', ['low', 'medium', 'high']),
], [
  listed('google', 'gemini-4-neon', 'Gemini 4 Neon', 'Agentic coding', ['low', 'medium', 'high', 'xhigh']),
  listed('google', 'gemini-4-carbon', 'Gemini 4 Carbon', 'Everyday development', ['low', 'medium', 'high']),
  listed('google', 'gemini-3.8-flash', 'Gemini 3.8 Flash', 'Quick answers and edits', ['low', 'high']),
  listed('google', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 'Runs through Antigravity', ['low', 'medium', 'high']),
  listed('google', 'gemini-pro-orchestrator', 'Orchestrator', 'Plans work across models', []),
]);

const providers = [
  { id: 'favorites', label: 'Favorites' },
  { id: 'claude', label: 'Claude' },
  { id: 'openai', label: 'Codex' },
  { id: 'google', label: 'Antigravity' },
] as const;
type Provider = Maker | 'favorites';
const initialFavorites = menuRows(models).map(model => model.key);
const first = models[0];

export { models as sampleModels, initialFavorites as sampleFavorites };

export default function T3ModelMenuMock() {
  const [open, setOpen] = useState(true);
  const [provider, setProvider] = useState<Provider>('favorites');
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(first);
  const [favorites, setFavorites] = useState(initialFavorites);
  const [picks, setPicks] = useState<Partial<Record<Maker, { effort?: Effort; fast?: boolean }>>>({});
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const listId = useId();
  const searching = /[a-z0-9]/i.test(search);
  const available = searching ? searchModels(models, search) : provider === 'favorites' ? models.filter(model => favorites.includes(model.key)) : models.filter(model => model.maker === provider);
  const current = picks[active.maker];
  const own = effortSettings(active, current?.effort ?? null);
  const settings: Picks = active.engine === 'claude' ? own : { [active.engine]: own };
  const effort = effortLevel(active, settings);
  const slider = effortSlider(active, settings);
  const setOption = (patch: { effort?: Effort; fast?: boolean }) => setPicks(previous => ({ ...previous, [active.maker]: { ...previous[active.maker], ...patch } }));

  function pick(model: Model) {
    setActive(model);
    if (model.efforts.length > 1) requestAnimationFrame(() => options.current?.querySelector<HTMLElement>('[role="slider"]')?.focus({ preventScroll: true }));
  }

  function changeOpen(next: boolean) {
    if (next) { setSearch(''); setProvider(favorites.length ? 'favorites' : active.maker); }
    setOpen(next);
  }

  function chooseProvider(next: Provider) {
    setProvider(next);
    setSearch('');
    list.current?.scrollTo({ top: 0 });
  }

  function navigateRows(event: KeyboardEvent<HTMLElement>) {
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.metaKey || event.ctrlKey) return;
    const rows = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-model-pick]') ?? []);
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = at === -1 ? (event.key === 'ArrowDown' ? rows[0] : rows.at(-1)) : rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
    event.preventDefault();
    if (next) next.focus();
    else if (at === 0 && event.key === 'ArrowUp') field.current?.focus();
  }

  return (
    <div className="flex h-full min-h-0 bg-background text-foreground">
      <aside aria-hidden className="hidden w-54 shrink-0 flex-col gap-5 border-r border-hairline bg-sidebar px-4 py-4 md:flex">
        <div className="flex items-center gap-2 font-brand text-[20px] font-bold"><Logo className="size-5 text-brand" />Canopy</div>
        <div className="flex items-center gap-2 px-1 text-ui text-muted-foreground"><FolderIcon className="size-4" />Canopy</div>
        <div className="-mt-2 ml-2 rounded-md bg-sidebar-accent px-2 py-1.5 text-ui">New chat</div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col justify-end">
        <div className="mx-auto w-full max-w-[var(--col)] px-4 pb-6">
          <div className="composer-box rounded-[22px] border border-hairline bg-card px-2.5 pb-2.5 pt-3 shadow-sm">
            <textarea aria-label="Draft message" placeholder="Ask Canopy" rows={2} className="block w-full resize-none bg-transparent px-2 text-body outline-none placeholder:text-muted-foreground" />
            <div className="flex items-center justify-between">
              <Popover.Root open={open} onOpenChange={changeOpen}>
                <Popover.Trigger asChild>
                  <button type="button" aria-label={`Choose model, ${active.label}`} className="flex h-8 items-center gap-1.5 rounded-md px-2 text-ui hover:bg-accent aria-expanded:bg-accent">
                    <span>{active.label}</span>{effort && <span className="text-muted-foreground">{effortLabel(effort)}</span>}
                    <ChevronDownIcon className="size-3 text-faint" />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content aria-label="Model picker" side="top" align="start" sideOffset={9} collisionPadding={10}
                    onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus({ preventScroll: true }); }}
                    className="elev-pop z-50 grid h-[min(340px,var(--radix-popover-content-available-height))] w-[min(674px,calc(100vw-20px))] grid-cols-[minmax(100px,0.5fr)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden rounded-xl border border-hairline bg-popover text-popover-foreground outline-none sm:grid-cols-[128px_minmax(0,1fr)_212px] sm:grid-rows-1">
                    <nav aria-label="Model providers" className="min-h-0 space-y-0.5 overflow-y-auto border-r border-hairline bg-sidebar/70 p-1.5">
                      {providers.map(({ id, label }) => (
                        <button key={id} type="button" aria-pressed={!searching && id === provider} onClick={() => chooseProvider(id)}
                          className="flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-small text-muted-foreground hover:bg-sidebar-hover hover:text-foreground aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-foreground sm:gap-2 sm:px-2">
                          {id === 'favorites' ? <StarIcon className="size-3.5 shrink-0" aria-hidden /> : <MakerLogo maker={id} />}
                          <span className="min-w-0 truncate">{label}</span>
                        </button>
                      ))}
                    </nav>
                    <section className="flex min-h-0 min-w-0 flex-col">
                      <label className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-3 focus-within:bg-background/50">
                        <SearchIcon className="size-4 shrink-0 text-faint" aria-hidden />
                        <input ref={field} type="search" aria-label="Search all models" aria-controls={listId} placeholder="Search all models" value={search}
                          onChange={event => { setSearch(event.target.value); list.current?.scrollTo({ top: 0 }); }}
                          onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter' && available[0]) { event.preventDefault(); pick(available[0]); } else navigateRows(event); }}
                          className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-faint" />
                      </label>
                      <div ref={list} id={listId} onKeyDown={navigateRows} className="min-h-0 flex-1 space-y-px overflow-y-auto px-1.5 py-1.5 [scrollbar-gutter:stable]">
                        {available.length === 0 && <p className="px-2 py-3 text-ui text-muted-foreground">{searching ? 'No matching models.' : 'Star a model to add it to Favorites.'}</p>}
                        {available.map(model => {
                          const selected = model.key === active.key;
                          const favorite = favorites.includes(model.key);
                          const description = model.description.replace(/^.*? · /, '');
                          return <div key={model.key} className={cn('flex min-w-0 items-center gap-1 rounded-md pr-1 hover:bg-accent/65 focus-within:bg-accent/65', selected && 'bg-accent')}>
                            <button type="button" data-model-pick aria-pressed={selected} onClick={() => pick(model)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-ring">
                              <MakerLogo maker={model.maker} className="text-muted-foreground" />
                              <span className="min-w-0 flex-1"><span className="block truncate text-ui font-medium">{model.label}</span><span className="block truncate text-small text-faint">{description}</span></span>
                              {selected && <CheckIcon className="size-3.5 shrink-0" aria-hidden />}
                            </button>
                            <button type="button" aria-label={`${favorite ? 'Remove' : 'Add'} ${model.label} ${favorite ? 'from' : 'to'} Favorites`} aria-pressed={favorite} title={favorite ? 'Remove from Favorites' : 'Add to Favorites'}
                              onClick={() => {
                                setFavorites(current => favorite ? current.filter(key => key !== model.key) : [...current, model.key]);
                                if (favorite && provider === 'favorites' && !searching) field.current?.focus({ preventScroll: true });
                              }} className={cn('grid size-7 shrink-0 place-items-center rounded-md hover:bg-background', favorite ? 'text-foreground' : 'text-faint hover:text-foreground')}>
                              <StarIcon className={cn('size-3.5', favorite && 'fill-current')} aria-hidden />
                            </button>
                          </div>;
                        })}
                      </div>
                    </section>
                    <div ref={options} className="col-span-2 flex min-h-0 flex-col border-t border-hairline bg-sidebar/70 sm:col-span-1 sm:border-l sm:border-t-0">
                      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
                        <div className="truncate text-ui font-medium" title={active.label}>{active.label}</div>
                        <div className="mt-0.5 text-small text-muted-foreground">{providers.find(p => p.id === active.maker)?.label}</div>
                        <div className="mt-3 space-y-3 border-t border-hairline pt-2.5">
                          {slider && <div>
                            <div className="mb-1 text-small text-muted-foreground">Effort</div>
                            <EffortSlider labels={slider.labels} index={slider.index} isDefault={slider.isDefault} defaultAt={slider.defaultAt} ultraAt={slider.ultraAt}
                              onChange={i => setOption({ effort: slider.stops[i] })} />
                          </div>}
                          {active.fast && <div className="flex items-center justify-between gap-2 text-small">
                            <span>Fast</span><Switch label="Fast" on={!!current?.fast} onChange={fast => setOption({ fast })} />
                          </div>}
                          {!slider && !active.fast && <p className="text-small text-muted-foreground">No adjustable settings.</p>}
                        </div>
                      </div>
                      <div className="flex shrink-0 justify-end border-t border-hairline p-2">
                        <Popover.Close asChild><button type="button" className="h-7 rounded-md bg-accent px-3 text-small font-medium hover:bg-sidebar-accent">Done</button></Popover.Close>
                      </div>
                    </div>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
              <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-faint"><ArrowUpIcon className="size-4" /></span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
