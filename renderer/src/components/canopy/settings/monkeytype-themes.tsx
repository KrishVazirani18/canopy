import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, FolderIcon, PanelRightIcon, PaperclipIcon, RotateCcwIcon, SearchIcon, XIcon } from 'lucide-react';
import { MessageResponse } from '@/components/ai-elements/message';
import { CanopyWordmark, Logo } from '@/components/canopy/logo';
import { Button, IconButton, SearchField, Section, plural } from '@/components/canopy/settings/kit';
import { UserBubble } from '@/components/canopy/transcript';
import { cachedMonkeytypePalettes, isDarkPalette, loadMonkeytypePalettes, monkeytypeAppearance, monkeytypeSource, monkeytypeVariables, paletteName, searchMonkeytypePalettes, serikaDark, withCanopyPalettes, type Palette } from '@/themes/monkeytype';
import { setMonkeytypeTheme, useMonkeytypeTheme } from '@/themes/theme';
import { cn } from '@/lib/utils';
import { PaperSwatch } from './paper-swatch';

const filters = ['All', 'Light', 'Dark'] as const;

function Swatch({ palette }: { palette: Palette }) {
  const { ink } = monkeytypeAppearance(palette);
  return (
    <span className="relative h-9 w-[58px] shrink-0 overflow-hidden rounded-md border border-foreground/15">
      <PaperSwatch stock={palette.bg} back={palette.subAlt} sheet={'color-mix(in srgb, ' + palette.bg + ' 92%, ' + ink + ')'}
        ink={ink} accent={palette.main} compact />
    </span>
  );
}

function useMonkeytypeCatalog(selected: Palette | null) {
  const [catalog, setCatalog] = useState(cachedMonkeytypePalettes);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (catalog) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    loadMonkeytypePalettes(signal).then(palettes => {
      if (!controller.signal.aborted) setCatalog(palettes);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [attempt, catalog]);
  return {
    palettes: useMemo(() => withCanopyPalettes(catalog ?? [selected ?? serikaDark]), [catalog, selected]),
    loading: !catalog && !failed,
    failed,
    retry: () => { setFailed(false); setAttempt(n => n + 1); },
  };
}

function ChatPreview({ palette }: { palette: Palette }) {
  const appearance = monkeytypeAppearance(palette);
  return (
    <div aria-label={paletteName(palette.id) + ' chat preview'} data-monkeytype={palette.id} data-monkeytype-dark={String(appearance.dark)}
      style={monkeytypeVariables(appearance)}
      className="monkeytype-chat-preview @container flex min-h-[265px] flex-1 overflow-hidden rounded-xl border border-hairline bg-background text-foreground">
      <aside aria-label="Sample sidebar" className="canopy-sidebar hidden w-[156px] shrink-0 flex-col border-r border-hairline bg-sidebar p-2.5 @min-[560px]:flex">
        <div className="canopy-lockup flex h-9 items-center gap-1.5 px-1.5 text-ui font-semibold">
          <Logo className="size-[22px]" /><CanopyWordmark className="font-brand font-bold" />
        </div>
        <div className="mt-4 flex items-center gap-2 px-1.5 pb-2 text-small text-muted-foreground"><FolderIcon size={13} />Web App</div>
        <div className="rounded-md bg-secondary px-2.5 py-2">
          <div className="flex items-center gap-2 text-small font-medium"><span className="size-1.5 rounded-full bg-primary" />Polish settings</div>
          <div className="mt-1 truncate pl-3.5 text-micro text-muted-foreground">Updated just now</div>
        </div>
        <div className="px-2.5 py-2.5 pl-6 text-small">Keyboard shortcuts<div className="mt-0.5 text-micro text-muted-foreground">Yesterday</div></div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-hairline px-4 text-small font-semibold sm:px-5">
          <span className="flex items-center gap-2"><Logo className="size-[22px] @min-[560px]:hidden" />Polish settings</span><PanelRightIcon size={15} className="text-muted-foreground" aria-hidden="true" />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-4 pt-6 pb-5 sm:px-6 sm:pt-8">
            <UserBubble user={{ t: 'user', key: 'theme-preview', rev: 0, at: 0, images: 0, text: 'Can you make the sidebar easier to scan?' }} />
            <div className="flex items-center gap-1.5 text-small text-muted-foreground"><Logo className="size-4" />Worked for 18s</div>
            <div className="prose-reply"><MessageResponse>I moved the latest update onto its own line and lined up the project names. The unread dot is easier to spot when a few chats are working at once.</MessageResponse></div>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[560px] px-4 pb-4 sm:px-6 sm:pb-5" aria-label="Sample composer">
          <div className="rounded-2xl border border-hairline bg-card">
            <div className="px-3.5 pt-3 text-ui text-muted-foreground">Message Canopy</div>
            <div aria-hidden="true" className="flex items-center gap-2.5 px-3 pt-1 pb-2 text-small text-muted-foreground">
              <PaperclipIcon size={14} /><span className="inline-flex items-center gap-1">GPT-6.2-Sol<ChevronDownIcon size={12} /></span>
              <span className="ml-auto grid size-7 place-items-center rounded-full bg-primary text-primary-foreground"><ArrowUpIcon size={15} /></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MonkeytypeGallery({ selected, onSelect, onReset, className }: {
  selected: Palette | null;
  onSelect: (palette: Palette, control: HTMLElement) => void;
  onReset?: () => void;
  className?: string;
}) {
  const { palettes, loading, failed, retry } = useMonkeytypeCatalog(selected);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const [hover, setHover] = useState<Palette>();
  const results = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const preview = hover ?? selected ?? serikaDark;
  const visible = useMemo(() => searchMonkeytypePalettes(palettes, query)
    .filter(p => filter === 'All' || (filter === 'Dark') === isDarkPalette(p.bg)), [palettes, query, filter]);

  function updateSearch(value: string) {
    setQuery(value);
    resetBrowsePosition();
  }

  function resetBrowsePosition() {
    setHover(undefined);
    results.current?.scrollTo(0, 0);
  }

  return (
    <div className={cn('@container', className)}>
      <div className="grid h-full min-h-0 gap-4 @min-[456px]:grid-cols-[clamp(164px,34%,285px)_minmax(0,1fr)] @min-[456px]:grid-rows-[minmax(0,1fr)]">
        <section aria-label="Themes" className="order-2 flex min-h-0 flex-col overflow-hidden rounded-xl border border-hairline bg-card/60 @min-[456px]:order-1">
          <div className="shrink-0 space-y-2.5 border-b border-hairline p-3">
            <div className="flex h-9 items-center gap-2 rounded-lg border border-hairline bg-background px-2.5 focus-within:border-ring">
              <SearchIcon size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <input ref={searchField} aria-label="Search themes" type="text" placeholder="Search themes" value={query} onChange={e => updateSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); updateSearch(''); } }}
                className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-muted-foreground" />
              {query && <button aria-label="Clear search" onClick={() => { updateSearch(''); searchField.current?.focus(); }}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground"><XIcon size={13} /></button>}
            </div>
            <div className="flex items-center gap-1" role="group" aria-label="Theme brightness">
              {filters.map(option => <button key={option} aria-pressed={filter === option}
                onClick={() => { setFilter(option); resetBrowsePosition(); }}
                className="h-7 rounded-md px-2.5 text-small text-muted-foreground hover:bg-accent aria-pressed:bg-secondary aria-pressed:text-foreground">{option}</button>)}
            </div>
          </div>
          <div ref={results} onMouseLeave={() => setHover(undefined)} className="max-h-[280px] min-h-[145px] flex-1 overflow-y-auto overscroll-contain p-1.5 @min-[456px]:max-h-none @min-[456px]:min-h-0">
            {visible.map(palette => (
              <button key={palette.id} aria-pressed={palette.id === selected?.id} title={paletteName(palette.id)}
                onMouseEnter={() => setHover(palette)} onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setHover(palette); }}
                onBlur={() => setHover(undefined)} onClick={e => { onSelect(palette, e.currentTarget); setHover(undefined); }}
                className="flex h-10 w-full items-center gap-2.5 rounded-md px-2 text-left text-ui text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none aria-pressed:bg-secondary">
                <Swatch palette={palette} /><span className="min-w-0 flex-1 truncate">{paletteName(palette.id)}</span>
                <span className="grid size-4 place-items-center">{palette.id === selected?.id && <CheckIcon size={14} />}</span>
              </button>
            ))}
            {!visible.length && !loading && !failed && <p className="px-3 py-5 text-small text-muted-foreground">No matching themes.</p>}
          </div>
          <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-t border-hairline px-3 py-1.5 text-small text-muted-foreground">
            <span role="status">{loading ? 'Loading themes…' : failed ? 'Couldn’t load the catalog' : `${visible.length} ${visible.length === 1 ? 'theme' : 'themes'}`}</span>
            {failed ? <Button onClick={retry}>Retry</Button>
              : <a href={monkeytypeSource} target="_blank" rel="noreferrer" className="hover:text-foreground hover:underline">Source</a>}
          </div>
        </section>
        <section aria-label="Live preview" className="order-1 flex min-w-0 flex-col @min-[456px]:order-2">
          <div className="mb-2 flex h-7 shrink-0 items-center justify-between gap-2 px-0.5">
            <h2 className="text-label text-muted-foreground">Preview</h2>
            <div className="flex min-w-0 items-center gap-1.5 text-small">
              <span className="truncate">{paletteName(preview.id)}</span>
              {onReset && <IconButton label="Reset to Serika Dark" onClick={() => { onReset(); setFilter('All'); updateSearch(''); }}
                disabled={selected?.id === serikaDark.id && !query && filter === 'All'}><RotateCcwIcon /></IconButton>}
            </div>
          </div>
          <ChatPreview palette={preview} />
        </section>
      </div>
    </div>
  );
}

const themePlaceholderCount = 9;

export function MonkeytypeThemeSection() {
  const selected = useMonkeytypeTheme();
  const { palettes, loading, failed, retry } = useMonkeytypeCatalog(selected);
  const [query, setQuery] = useState('');
  const results = useRef<HTMLDivElement>(null);
  // The theme in use when the page opened leads the list. Picking another one leaves the order and scroll alone, so the next pick is where it was.
  const [pinnedId] = useState(() => selected?.id);
  const matches = useMemo(() => searchMonkeytypePalettes(palettes, query), [palettes, query]);
  const pinned = matches.find(palette => palette.id === pinnedId);
  const ordered = pinned ? [pinned, ...matches.filter(palette => palette !== pinned)] : matches;
  return (
    <Section title="Additional themes" aside={<div className="flex h-7 items-center">
      {selected && <span className="text-small text-muted-foreground">{paletteName(selected.id)}</span>}
    </div>}>
      <div className="px-3 py-2.5">
        <SearchField value={query} onChange={value => { setQuery(value); results.current?.scrollTo(0, 0); }} placeholder="Search by name or color" />
      </div>
      <div className="@container">
        <div ref={results} aria-label="Additional theme palettes" aria-busy={loading}
          className="h-[16.25rem] overflow-y-auto p-2 [scrollbar-gutter:stable] @min-[540px]:h-40">
          <div className="grid auto-rows-[2.75rem] gap-1.5 @min-[310px]:grid-cols-2 @min-[540px]:grid-cols-3">
            {ordered.map(palette => (
              <button key={palette.id} aria-pressed={selected?.id === palette.id} title={paletteName(palette.id)}
                onClick={e => setMonkeytypeTheme(palette, e.currentTarget)}
                className="flex min-w-0 items-center gap-2 rounded-md border border-transparent px-2 text-left text-ui text-foreground hover:bg-accent/60 focus-visible:border-ring focus-visible:outline-none aria-pressed:border-foreground/35 aria-pressed:bg-secondary aria-pressed:font-semibold">
                <Swatch palette={palette} />
                <span className="min-w-0 flex-1 truncate">{paletteName(palette.id)}</span>
                {selected?.id === palette.id && <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" />}
              </button>
            ))}
            {loading && !query && Array.from({ length: themePlaceholderCount - ordered.length }, (_, index) =>
              <span key={index} className="mx-2 my-1 h-9 rounded-md bg-muted/60" aria-hidden="true" />)}
          </div>
          {!ordered.length && !loading && !failed && <p className="px-2 py-2 text-small text-muted-foreground">No matching themes.</p>}
        </div>
      </div>
      <div className="flex min-h-9 items-center justify-between gap-3 px-3 text-small text-muted-foreground">
        <span role="status">{loading ? 'Loading themes…' : failed ? 'Couldn’t load the catalog' : plural(matches.length, 'theme')}</span>
        {failed && <Button onClick={retry}>Retry</Button>}
      </div>
    </Section>
  );
}
