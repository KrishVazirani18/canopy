import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpIcon, SquareIcon, XIcon } from 'lucide-react';
import { api, type Engine, type SideQuestionAction, type SideQuestionView, type SideQuestionTarget } from '@/lib/api';
import { MessageResponse } from '@/components/ai-elements/message';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Reveal } from './reveal';

export const emptySideView: SideQuestionView = { version: 0, history: [], pending: null, error: null };
/** How long the panel takes to fold out of the composer and back into it. */
export const SIDE_FOLD_MS = 260;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

type SideTarget = Omit<SideQuestionTarget, 'sessionId'> & { sessionId: string | null };
export async function requestSideQuestion({ sid, sessionId, engine }: SideTarget, action: SideQuestionAction, question?: string) {
  if (!sessionId) return { error: 'Send a message first, then ask a side question.' };
  if (!api.sideQuestion) return { error: 'Restart Canopy to use side questions.' };
  try {
    return await api.sideQuestion({ sid, sessionId, engine, action, question }) ?? { error: 'Side questions are unavailable.' };
  } catch { return { error: 'Couldn’t reach this chat. Try again.' }; }
}
export type SideRequest = ReturnType<typeof requestSideQuestion>;

/** Each chat's last answers, so a panel that opens again (or comes back with its chat) shows them at once. */
const seen = new Map<string, SideQuestionView>();

/** The live panel: the dock and the panel, talking to this chat's side questions in main. `poke` counts every /btw
 *  sent while it is open; `ask` is the question that /btw carried, if any. */
export function SideQuestion({ sid, sessionId, engine, open, appear, poke, ask, focused, onClose, onClosed }: {
  sid: string | null; sessionId: string | null; engine: Engine; open: boolean; appear: boolean;
  poke: number; ask?: SideRequest; focused: boolean; onClose: () => void; onClosed: () => void;
}) {
  const key = `${engine}:${sessionId}`;
  const [view, setView] = useState(() => seen.get(key) ?? emptySideView);
  const [fresh] = useState(() => view.history.length); // answers from here on arrived while you watched
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState('');
  const mounted = useRef(false);
  const owner = useRef({ focused, open, onClose });
  owner.current = { focused, open, onClose };
  const receive = (next: SideQuestionView, read = false) => setView(old => {
    if (!read && next.version < old.version) return old;
    seen.set(key, next);
    return next;
  });
  async function display(request: SideRequest, read = false) {
    const reply = await request;
    if (!mounted.current) return;
    if ('version' in reply) { setNotice(''); receive(reply, read); }
    else setNotice(reply.error);
  }
  function act(action: SideQuestionAction, question?: string) {
    return display(requestSideQuestion({ sid, sessionId, engine }, action, question), action === 'read');
  }
  useEffect(() => {
    mounted.current = true;
    const unlisten = api.onSideQuestion?.(ev => {
      if (ev.engine === engine && ev.sessionId === sessionId) receive(ev.view);
    });
    // Opening or reattaching a panel reads state. Only an explicit user action submits a question.
    void act('read');
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !owner.current.focused || !owner.current.open) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"]')) return;
      e.preventDefault(); e.stopImmediatePropagation(); owner.current.onClose();
    };
    window.addEventListener('keydown', dismiss, true);
    return () => { mounted.current = false; unlisten?.(); window.removeEventListener('keydown', dismiss, true); };
  }, []); // The composer keys the panel by chat and opening.
  // Every /btw while the panel is open lands here too (the panel takes the cursor for each).
  useEffect(() => { if (ask) void display(ask); }, [poke]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) return;
    const t = setTimeout(onClosed, reducedMotion() ? 0 : SIDE_FOLD_MS);
    return () => clearTimeout(t);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <SideQuestionDock open={open} appear={appear}>
      <SideQuestionPanel view={view} notice={notice} draft={draft} onDraft={setDraft} focusKey={poke} fresh={fresh}
        canAsk={!!sessionId} onAsk={q => { setDraft(''); void act('ask', q); }} onRetry={q => void act('ask', q)}
        onStop={() => {
          // A question you stopped goes back in the field, to change and ask again.
          if (view.pending && !draft.trim()) setDraft(view.pending);
          void act('cancel');
        }}
        onClear={() => void act('clear')} onClose={onClose} />
    </SideQuestionDock>
  );
}

/** Folds the panel out of the composer's top edge and back into it, like the other trays docked there. The chat
 *  above gives it room: when you were at the end of the chat, its last lines stay in view just above the panel. */
export function SideQuestionDock({ open, appear = true, children }: { open: boolean; appear?: boolean; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let log: Element | null = null;
    for (let p = el.parentElement; p && !log; p = p.parentElement) log = p.querySelector('[role="log"]');
    const scroller = log?.querySelector<HTMLElement>('[data-pad]')?.parentElement;
    if (!scroller) return;
    let last = el.offsetHeight;
    const ro = new ResizeObserver(() => {
      const h = el.offsetHeight, grew = h - last;
      last = h;
      if (grew <= 0) return; // shrinking: the browser keeps the end in place by itself
      const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (gap <= grew + 2) scroller.scrollTop = scroller.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={root} inert={!open}>
      <Reveal show={open} from="bottom" duration={SIDE_FOLD_MS} appear={appear}>{children}</Reveal>
    </div>
  );
}

/** The panel itself, from what it is told: the Playground draws it from sample states. */
export function SideQuestionPanel({ view, notice, draft, onDraft, onAsk, onStop, onRetry, onClear, onClose, focusKey = 0, canAsk = true, fresh = 0 }: {
  view: SideQuestionView; notice?: string; draft: string; onDraft: (text: string) => void;
  onAsk: (question: string) => void; onStop: () => void; onRetry: (question: string) => void; onClear: () => void; onClose: () => void;
  /** The field takes the cursor as the panel appears, and again each time this changes. */ focusKey?: number;
  canAsk?: boolean; /** Answers at this index and later ease in as they arrive. */ fresh?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  // preventScroll: while the panel folds out, its clipped frame must not scroll to show the field.
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, [focusKey]);
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  // The panel's height follows what is in it: a question going in, its answer arriving, Clear. It eases there,
  // and while it grows the content is clipped (no scroll bar flashing in for the length of the ease).
  useLayoutEffect(() => {
    const b = body.current, c = content.current;
    if (!b || !c) return;
    b.style.height = `${c.offsetHeight}px`;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      const next = c.offsetHeight, now = parseFloat(b.style.height) || 0;
      if (Math.abs(next - now) < 0.5) return;
      if (next > now && !reducedMotion()) {
        b.style.overflowY = 'hidden';
        clearTimeout(t);
        t = setTimeout(() => { b.style.overflowY = ''; }, SIDE_FOLD_MS + 40);
      }
      b.style.height = `${next}px`;
    });
    ro.observe(c);
    return () => { ro.disconnect(); clearTimeout(t); };
  }, []);
  // A new question, and then its answer, come into view from the question's first line, so a long answer is read
  // from its start. Opening again goes straight to the latest one.
  const opened = useRef(false);
  useLayoutEffect(() => {
    const b = body.current, c = content.current;
    const last = c?.lastElementChild as HTMLElement | null;
    if (!b || !c || !last) return;
    const max = parseFloat(getComputedStyle(b).maxHeight) || Infinity;
    const room = Math.min(c.offsetHeight, max);
    const top = Math.max(0, Math.min(last.offsetTop - 12, c.offsetHeight - room));
    b.scrollTo({ top, behavior: opened.current && !reducedMotion() ? 'smooth' : 'auto' });
    opened.current = true;
  }, [view.version, view.history.length, view.pending, view.error, notice]);

  const rows = view.history.length + (view.pending || view.error ? 1 : 0);
  const busy = !!view.pending;
  const ready = !!draft.trim() && canAsk && !busy;
  return (
    <section aria-label="Side question" data-side-question
      className="mx-4 -mb-px flex flex-col overflow-hidden rounded-t-2xl border border-b-0 border-black/[0.06] bg-card dark:border-white/[0.07] dark:bg-[oklch(0.27_0_0)]">
      <header className={cn('flex h-9 shrink-0 items-center gap-2 border-b pr-1.5 pl-4 transition-colors', scrolled ? 'border-hairline' : 'border-transparent')}>
        <span className="shrink-0 text-small font-medium text-foreground/85">Side question</span>
        <span className="min-w-0 truncate text-small text-faint">Not added to the chat</span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {(rows > 0 || !!notice) && (
            <button type="button" onClick={onClear} className="enter-fade h-6 rounded-md px-2 text-small text-muted-foreground hover:bg-accent hover:text-foreground">Clear</button>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label="Close side question" onClick={onClose}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
                <XIcon className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Close <Kbd>Esc</Kbd></TooltipContent>
          </Tooltip>
        </div>
      </header>
      <div ref={body} aria-live="polite" onScroll={e => setScrolled(e.currentTarget.scrollTop > 0)}
        className="relative max-h-[min(36vh,22rem)] overflow-y-auto overscroll-contain transition-[height] duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)] [scrollbar-gutter:stable] motion-reduce:transition-none">
        <div ref={content} className="flex flex-col gap-4 pr-1.5 pl-4 [&:not(:empty)]:pt-1 [&:not(:empty)]:pb-2">
          {view.history.map((row, i) => (
            <Exchange key={i} question={row.question}>
              <Answer text={row.response} entering={i >= fresh} />
            </Exchange>
          ))}
          {view.pending ? (
            <Exchange key={view.history.length} question={view.pending}>
              <p role="status" className="shimmer-text enter-fade h-6 w-fit text-ui leading-6">Thinking</p>
            </Exchange>
          ) : view.error && (
            <Exchange key={view.history.length} question={view.error.question}>
              <p className="enter-fade text-ui text-muted-foreground">
                {view.error.message}{' '}
                {canAsk && <button type="button" onClick={() => onRetry(view.error!.question)} className="text-foreground underline-offset-2 hover:underline">Try again</button>}
              </p>
            </Exchange>
          )}
          {notice && <p className="enter-fade text-ui text-muted-foreground">{notice}</p>}
        </div>
      </div>
      {/* The panel is the box, as the message box is: the field is its last row, with the box's own send key. */}
      <form className={cn('flex h-12 shrink-0 items-center gap-2 border-t pr-[6px] pl-4 transition-colors', rows || notice ? 'border-hairline' : 'border-transparent')}
        onSubmit={e => {
          e.preventDefault();
          const q = draft.trim();
          if (q && ready) onAsk(q);
        }}>
        <input ref={input} aria-label="Side question for this chat" value={draft} onChange={e => onDraft(e.target.value)}
          placeholder={rows ? 'Ask a follow-up' : 'Ask about this chat'}
          className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-faint" />
        <button type={busy ? 'button' : 'submit'} data-slot="composer-submit" onClick={busy ? onStop : undefined}
          aria-label={busy ? 'Stop side question' : 'Ask side question'} disabled={!busy && !ready}
          className={cn('press flex size-8 shrink-0 items-center justify-center rounded-full',
            busy ? 'bg-foreground text-background hover:bg-foreground/85'
              : ready ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'bg-foreground/[0.06] text-faint')}>
          <span key={busy ? 's' : 'a'} className="swap-in">
            {busy ? <SquareIcon className="size-3 fill-current" /> : <ArrowUpIcon className="size-4" />}
          </span>
        </button>
      </form>
    </section>
  );
}

/** One question, as your messages look in the chat (a bubble on the right), with what came back under it. */
function Exchange({ question, children }: { question: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p data-selectable className="ml-auto max-w-[85%] rounded-xl bg-secondary px-3 py-1.5 text-ui whitespace-pre-wrap wrap-anywhere">{question}</p>
      {children}
    </div>
  );
}

function Answer({ text, entering }: { text: string; entering: boolean }) {
  return <div className={cn('prose-reply prose-compact wrap-anywhere', entering && 'reply-in')}><MessageResponse>{text}</MessageResponse></div>;
}
