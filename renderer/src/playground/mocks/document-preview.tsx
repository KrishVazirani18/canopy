// Document preview, as it ships: a file a chat makes opens in its own pane beside the chat and redraws after every
// edit, so iterating on a case study, a résumé or a deck never means leaving for Finder. Built from the real pieces
// (the pane's bar, the cards under a reply, the file drawings); only the pages are drawn here instead of by pdf.js.
// The Playground bar switches how it opens (Canopy notices the file, or the model's show_file points at a page) and
// shows every file drawing side by side.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowUpIcon, ChevronDownIcon, FolderIcon, PanelRightIcon, XIcon } from 'lucide-react';
import { UserBubble } from '@/components/canopy/transcript';
import { PreviewBar } from '@/components/canopy/preview-pane';
import { ReplyFileCard } from '@/components/canopy/turn-files';
import { FileArt } from '@/components/canopy/file-art';
import { cn } from '@/lib/utils';

export const title = 'Document preview';
export const note = 'Sample case study. Send the follow-up to play an edit';

type Mode = 'auto' | 'model';
type Section = { id: string; head: string; body: string[] };
type Version = { sections: Section[]; changed: string[]; ask: string; reply: string; page: number };

const FILE = 'case-study.pdf';
const FOLDER = '~/Documents/Interview prep';

const base: Section[] = [
  { id: 'situation', head: 'Situation', body: [
    'Northline Coffee runs 14 cafés across Columbus. Delivery orders grew from 6% to 19% of revenue in two years, but most of them come out of three downtown cafés that already run at capacity at lunch.',
    'The CEO asks whether to open a delivery-only kitchen in the Short North to take that load.'] },
  { id: 'sizing', head: 'Market sizing', body: [
    'Roughly 180,000 working adults live or work inside a 15-minute delivery radius. About a third order coffee or lunch for delivery at least once a week, and an average order is $14.',
    'That suggests weekly demand of about $840,000 in the radius, of which Northline would need under 2% to break even.'] },
  { id: 'options', head: 'Options', body: [
    'A. Open the delivery kitchen. About $410,000 to fit out, break-even in roughly 20 months.',
    'B. Extend hours at the three busy cafés. Cheap, but it does not add lunch capacity.',
    'C. Cap delivery at peak times. Protects the cafés but gives share away to competitors.'] },
  { id: 'rec', head: 'Recommendation', body: [
    'I would probably lean toward option A, though it depends on a number of factors that are worth exploring further before deciding.'] },
];

const v = (edit: (s: Section[]) => Section[], rest: Omit<Version, 'sections'>, prev: Section[]): Version => ({ sections: edit(structuredClone(prev)), ...rest });
const v1: Version = { sections: base, changed: [], ask: 'Turn my notes into a one-page case write-up, as a PDF.', reply: 'Done. It follows your notes: situation, sizing, three options and a recommendation.', page: 1 };
const v2 = v((s) => { s[1].body = [
  '180,000 working adults in a 15-minute radius × 33% weekly delivery users × $14 average order ≈ $840K a week.',
  'Northline needs 1.8% of that to break even, against 2.6% it already captures downtown.']; return s; },
  { changed: ['sizing'], ask: 'Tighten the market sizing, show the math in one line.', reply: 'Sizing is now one line of math, plus the share Northline needs against the share it already has.', page: 1 }, v1.sections);
const v3 = v((s) => { s[3].body = [
  'Open the delivery kitchen. Demand already exists, the busy cafés are turning orders away at lunch, and Northline needs less share than it holds today.',
  'Decide by March so the kitchen opens before the summer slowdown ends.']; return s; },
  { changed: ['rec'], ask: 'Make the recommendation punchier. Lead with the answer.', reply: 'The recommendation now leads with the answer and gives the three reasons in one sentence.', page: 2 }, v2.sections);
const v4 = v((s) => [...s, { id: 'risks', head: 'Risks', body: [
  'Delivery platforms take 25 to 30% per order. A first-party ordering app would recover part of that within a year.',
  'If demand comes in 30% under the estimate, break-even moves from 20 to 31 months; still inside the lease term.'] }],
  { changed: ['risks'], ask: 'Add a short risks section after the recommendation.', reply: 'Added Risks after the recommendation: platform fees and a downside case for demand.', page: 2 }, v3.sections);
const VERSIONS = [v1, v2, v3, v4];

// Playground bar and mock share one small store.
let state = { mode: 'auto' as Mode, seed: 0, view: 'chat' as 'chat' | 'icons' };
const subs = new Set<() => void>();
const setMock = (next: Partial<typeof state>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };
const useMock = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

export function Toolbar() {
  const { mode } = useMock();
  const opts: [Mode, string][] = [['auto', 'Canopy notices the file'], ['model', 'Model shows it']];
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div role="group" aria-label="How the preview opens" className="flex items-center gap-0.5 rounded-md border border-hairline bg-background p-0.5">
        {opts.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMock({ mode: id, seed: state.seed + 1 })}
            className={cn('h-6 rounded-[5px] px-2 text-small transition-colors', mode === id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>{label}</button>
        ))}
      </div>
      <div role="group" aria-label="What to look at" className="flex items-center gap-0.5 rounded-md border border-hairline bg-background p-0.5">
        {([['chat', 'In a chat'], ['icons', 'File drawings']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={state.view === id} onClick={() => setMock({ view: id })}
            className={cn('h-6 rounded-[5px] px-2 text-small transition-colors', state.view === id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}>{label}</button>
        ))}
      </div>
      <button type="button" onClick={() => setMock({ seed: state.seed + 1 })} className="h-7 rounded-md px-2 text-small text-muted-foreground hover:bg-accent hover:text-foreground">Reset</button>
    </div>
  );
}

const ICONS: [string, string][] = [
  ['case-study.pdf', 'PDF'], ['cover-letter.docx', 'Word, Pages, RTF'], ['pitch-deck.pptx', 'PowerPoint, Keynote'], ['model.xlsx', 'Excel, Numbers, CSV'],
  ['chart.png', 'Pictures'], ['landing.html', 'Web pages'], ['notes.md', 'Markdown, text'], ['walkthrough.mp4', 'Video'], ['interview.m4a', 'Audio'],
];

/** Every drawing, on its card and large, to judge them side by side. */
function Drawings() {
  return (
    <div className="h-full overflow-y-auto bg-background p-10">
      <div className="mx-auto grid max-w-[880px] grid-cols-3 gap-x-6 gap-y-8">
        {ICONS.map(([file, kinds]) => (
          <div key={file} className="flex flex-col gap-3">
            <div className="grid h-36 place-items-center rounded-lg border bg-muted/60"><FileArt file={file} className="size-28" /></div>
            <ReplyFileCard name={file} word={kinds} onOpen={() => {}} className="w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** One US-letter page, drawn the way the PDF itself would look. */
function Page({ n, of, children }: { n: number; of: number; children: ReactNode }) {
  return (
    <div data-page={n} className="relative mx-auto aspect-[8.5/11] w-full max-w-[560px] bg-white px-[9%] py-[8%] text-neutral-900 shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.04)]">
      {children}
      <span className="absolute bottom-[4%] left-0 w-full text-center text-[9px] text-neutral-400">{n} / {of}</span>
    </div>
  );
}

function Doc({ version, flash }: { version: Version; flash: boolean }) {
  const pages = [version.sections.slice(0, 2), version.sections.slice(2)];
  return (
    <div className="flex flex-col gap-5">
      {pages.map((secs, i) => (
        <Page key={i} n={i + 1} of={pages.length}>
          {i === 0 && <>
            <p className="text-[10px] tracking-[0.04em] text-neutral-500">Case write-up · Northline Coffee</p>
            <h1 className="mt-1 mb-5 font-serif text-[22px] leading-tight">Should Northline open a delivery-only kitchen?</h1>
          </>}
          {secs.map((s) => {
            const hit = flash && version.changed.includes(s.id);
            return (
              <section key={s.id} className={cn('-ml-3 mb-4 border-l-2 pl-[10px] transition-colors duration-[1600ms]', hit ? 'border-neutral-900/50' : 'border-transparent')}>
                <h2 className="mb-1 text-[12px] font-semibold">{s.head}</h2>
                {s.body.map((p, j) => <p key={j} className="mb-1.5 text-[11px] leading-[1.55] text-neutral-700">{p}</p>)}
              </section>
            );
          })}
        </Page>
      ))}
    </div>
  );
}

type Turn = { n: number; showed?: number };

export default function DocumentPreviewMock() {
  const { view } = useMock();
  return view === 'icons' ? <Drawings /> : <ChatMock />;
}

function ChatMock() {
  const { mode, seed } = useMock();
  const [turns, setTurns] = useState<Turn[]>([{ n: 1 }, { n: 2 }]);
  const [open, setOpen] = useState(false);
  const [inspector, setInspector] = useState(false); // the existing right panel: its own thing, untouched by the preview
  const [dismissed, setDismissed] = useState(false);
  const [viewing, setViewing] = useState(2); // version shown in the panel
  const [working, setWorking] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [changedPage, setChangedPage] = useState<number | null>(null); // auto mode: where the edit landed, if off screen
  const [width, setWidth] = useState(0.48);
  const scroller = useRef<HTMLDivElement>(null);
  const chat = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; w: number; total: number } | null>(null);
  const latest = turns.at(-1)!.n;
  const nextVersion = VERSIONS[latest];

  useEffect(() => { setTurns([{ n: 1 }, { n: 2 }]); setOpen(false); setDismissed(false); setViewing(2); setWorking(null); setFlash(false); setChangedPage(null); scroller.current?.scrollTo({ top: 0 }); }, [seed, mode]);
  useEffect(() => { chat.current?.scrollTo({ top: chat.current.scrollHeight, behavior: 'smooth' }); }, [turns, working]);

  const goToPage = (page: number) => requestAnimationFrame(() => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 20, behavior: 'smooth' });
  });

  const send = () => {
    if (!nextVersion || working) return;
    const n = latest + 1;
    setWorking('Editing case-study.md');
    setTimeout(() => setWorking('Exporting case-study.pdf'), 900);
    setTimeout(() => {
      setWorking(null);
      setTurns((t) => [...t, { n, showed: mode === 'model' ? nextVersion.page : undefined }]);
      // The panel follows the newest version unless you stepped back to an older one on purpose.
      setViewing((cur) => (cur === latest ? n : cur));
      if (mode === 'model' || !dismissed) setOpen(true);
      setFlash(true); setTimeout(() => setFlash(false), 2600);
      if (mode === 'model') goToPage(nextVersion.page);
      else setChangedPage(nextVersion.page);
    }, 1900);
  };

  const showVersion = (n: number) => { setViewing(n); setOpen(true); };
  const close = () => { setOpen(false); setDismissed(true); };

  return (
    <div className="flex h-full min-h-0 bg-background text-foreground">
      <aside className="hidden w-[212px] shrink-0 flex-col gap-2 border-r border-hairline bg-sidebar px-3 py-4 lg:flex">
        <div className="flex items-center gap-2 px-2 py-1 text-ui text-muted-foreground"><FolderIcon className="size-3.5" />Interview prep</div>
        <div className="ml-2 rounded-md bg-sidebar-accent px-2 py-1.5 text-ui">Northline case write-up</div>
        <div className="ml-2 px-2 py-1.5 text-ui text-muted-foreground">Behavioral answers</div>
      </aside>

      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center justify-end gap-1 border-b border-hairline px-3">
          <button type="button" aria-label={inspector ? 'Close panel' : 'Open panel'} aria-pressed={inspector} onClick={() => setInspector(!inspector)}
            className={cn('grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground', inspector && 'bg-accent text-foreground')}>
            <PanelRightIcon className="size-4" />
          </button>
        </header>
        <div ref={chat} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[var(--col)] flex-col gap-5 px-6 py-7">
            {turns.map(({ n, showed }) => {
              const ver = VERSIONS[n - 1];
              return (
                <div key={n} className="flex flex-col gap-3 enter-fade">
                  <UserBubble user={{ t: 'user', key: `ask-${n}`, rev: 0, at: 0, images: 0, text: ver.ask }} />
                  <div className="text-small text-faint">{n === 1 ? 'Wrote case-study.md, exported case-study.pdf' : 'Edited case-study.md, exported case-study.pdf'}</div>
                  {showed && <div className="text-small text-faint">Show {FILE}  page {showed}</div>}
                  <p className="text-body leading-relaxed">{ver.reply}</p>
                  <ReplyFileCard name={FILE} word={n === 1 ? 'Made' : 'Updated'} active={open && viewing === n} onOpen={() => showVersion(n)} />
                </div>
              );
            })}
            {working && <div className="flex items-center gap-2 text-small text-muted-foreground"><span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" />{working}</div>}
          </div>
        </div>
        <div className="mx-auto w-full max-w-[var(--col)] shrink-0 px-4 pb-4">
          <button type="button" onClick={send} disabled={!nextVersion || !!working}
            className="flex min-h-16 w-full items-end justify-between gap-3 rounded-[22px] border bg-card px-4 py-3 text-left text-body disabled:cursor-default">
            <span className={cn('self-start', nextVersion ? 'text-foreground' : 'text-faint')}>{nextVersion ? nextVersion.ask : 'End of the sample. Reset to play it again.'}</span>
            <ArrowUpIcon className={cn('size-7 shrink-0 rounded-full p-1.5', nextVersion && !working ? 'bg-foreground text-background' : 'bg-accent text-faint')} />
          </button>
        </div>
      </main>

      <div className="relative flex shrink-0 overflow-hidden transition-[width] duration-260 ease-pane" style={{ width: open ? `${width * 100}%` : 0 }}>
        <div role="separator" aria-orientation="vertical" aria-label="Resize preview" tabIndex={0}
          className="absolute inset-y-0 left-0 z-10 w-1.5 -translate-x-0.5 cursor-col-resize hover:bg-brand/30"
          onPointerDown={(e) => { const total = e.currentTarget.parentElement!.parentElement!.clientWidth; drag.current = { x: e.clientX, w: width, total }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { const d = drag.current; if (d) setWidth(Math.min(0.66, Math.max(0.3, d.w + (d.x - e.clientX) / d.total))); }}
          onLostPointerCapture={() => { drag.current = null; }} />
        <section aria-label={`Preview of ${FILE}`} className="flex min-w-[360px] flex-1 flex-col border-l border-sidebar-border bg-sidebar-solid">
          <PreviewBar name={FILE} title={`${FOLDER}/${FILE}`} at={viewing - 1} total={latest} onStep={(to) => setViewing(to + 1)}
            onReveal={() => {}} onOpen={() => {}} onClose={close} />
          <div className="relative min-h-0 flex-1">
            <div ref={scroller} onScroll={(e) => { const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${changedPage}"]`); if (el && e.currentTarget.scrollTop + e.currentTarget.clientHeight > el.offsetTop + 80) setChangedPage(null); }}
              className="h-full overflow-y-auto bg-muted/50 px-5 py-5">
              <Doc version={VERSIONS[viewing - 1]} flash={flash && viewing === latest} />
            </div>
            {changedPage && viewing === latest && (
              <button type="button" onClick={() => { goToPage(changedPage); setChangedPage(null); }}
                className="absolute bottom-4 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border bg-card px-3 text-small text-foreground shadow-sm enter-fade hover:bg-accent">
                Changed on page {changedPage}<ChevronDownIcon className="size-3.5 text-muted-foreground" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* The existing right panel (Stats, Changes, Terminal), stand-in only: it keeps its own place to the right. */}
      <aside aria-label="Panel" className={cn('w-[300px] shrink-0 flex-col border-l border-hairline bg-sidebar-solid', inspector ? 'flex' : 'hidden')}>
        <div className="flex h-11 shrink-0 items-center gap-0.5 border-b px-2">
          {['Stats', 'Changes'].map((t, i) => <span key={t} className={cn('flex h-7 items-center rounded-md px-2.5 text-small', i === 0 ? 'bg-accent text-foreground' : 'text-muted-foreground')}>{t}</span>)}
          <button type="button" onClick={() => setInspector(false)} aria-label="Close panel" className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><XIcon className="size-4" /></button>
        </div>
        <p className="p-4 text-small text-faint">Chat stats, as today.</p>
      </aside>
    </div>
  );
}
