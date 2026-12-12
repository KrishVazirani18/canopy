import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, LoaderCircleIcon, SquareIcon, XIcon } from 'lucide-react';
import { DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { AgentStep, AgentStepDetail } from '@/lib/api';
import { cn } from '@/lib/utils';
import { clock } from '@/lib/wait';
import { MessageResponse } from '@/components/ai-elements/message';
import { isImageView, ToolInputView, ToolResultView, toolSummary } from './tool-details';
import './agent-activity.css';

// The tool renderer can change height again when output or syntax highlighting arrives.
function ActivityFold({ open, children, id }: { open: boolean; children: ReactNode; id?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [retained, setRetained] = useState(false);
  const visible = open || retained;
  useLayoutEffect(() => {
    if (open) setRetained(true);
    if (!open && retained) {
      const timer = setTimeout(() => setRetained(false), 240);
      return () => clearTimeout(timer);
    }
  }, [open, retained]);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!visible || !el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  return <div id={id} className="agent-activity-fold" style={{ height: open ? height : 0 }} aria-hidden={!open} inert={!open}>
    {visible && <div ref={inner} className="flow-root">{children}</div>}
  </div>;
}

function StepDetail({ detail, label, working, loading }: { detail?: AgentStepDetail | null; label: string; working: boolean; loading: boolean }) {
  if (!detail) return <p className="text-small text-faint">{loading ? 'Reading step…' : 'No details were recorded for this step.'}</p>;
  const { tool, input = {}, result, failed, inputPreview } = detail;
  const context = tool === 'Bash' ? 'Command' : tool === 'Grep' ? toolSummary(tool, input) :
    input.file_path ?? input.pattern ?? input.url ?? input.query;
  const image = isImageView(tool, input);
  return <>
    {failed && <ToolResultView name={tool} input={input} result={result || 'The step ended without output.'} isError />}
    {typeof context === 'string' && <div className="break-all text-small text-muted-foreground">{context}</div>}
    {inputPreview ? <pre className="whitespace-pre-wrap break-all text-code">{inputPreview}</pre> : <ToolInputView name={tool} input={tool === 'Bash' && input.description === label ? { ...input, description: undefined } : input} />}
    {!failed && (result === undefined ? <p className="text-small text-muted-foreground">{working ? 'Waiting for output…' : 'No output was recorded.'}</p>
      : image ? <p className="text-small text-muted-foreground">{result || 'Image read.'}</p>
      : result ? <ToolResultView name={tool} input={input} result={result} />
      : tool === 'Bash' && <p className="text-small text-muted-foreground">Finished with no output.</p>)}
  </>;
}

function StepRow({ step, startedAt, expanded, toggle, detail, working, loading }: {
  step: AgentStep; startedAt: number | null; expanded: boolean; toggle: () => void; detail?: AgentStepDetail | null; working: boolean; loading: boolean;
}) {
  const region = useId();
  // Keep the last detail in place throughout its exit, even when another row has already loaded.
  const last = useRef<AgentStepDetail | null>(null);
  useLayoutEffect(() => { if (detail) last.current = detail; }, [detail]);
  return <li className="border-b border-hairline last:border-0">
    <button type="button" aria-expanded={expanded} aria-controls={region} onClick={toggle}
      className="flex min-h-9 w-full items-center gap-2 rounded-sm px-1.5 py-1.5 text-left text-ui hover:bg-accent/50 focus-visible:outline-ring">
      <ChevronRightIcon aria-hidden className={cn('size-3.5 shrink-0 text-faint transition-transform motion-reduce:transition-none', expanded && 'rotate-90')} />
      <span className="min-w-0 flex-1 break-words">{step.text}</span>
      {step.at != null && startedAt != null && <span className="shrink-0 tabular-nums text-small text-faint">{clock(step.at - startedAt)}</span>}
    </button>
    <ActivityFold open={expanded} id={region}>
      <div className="mb-3 ml-3 mr-1 min-w-0 space-y-2 border-l border-hairline pl-3 pt-1">
        <StepDetail label={step.text} detail={detail ?? last.current} working={working} loading={loading} />
      </div>
    </ActivityFold>
  </li>;
}

type CardProps = {
  title: string; status: 'Working' | 'Done' | 'Failed' | 'Stopped'; summary: string; duration: number | null;
  steps: AgentStep[]; startedAt: number | null; total: number; selected: string | null; select: (id: string | null) => void;
  detail?: AgentStepDetail | null; loading?: boolean; unavailable?: boolean; report?: string | null; action?: ReactNode;
  overChat?: boolean; onClosed?: () => void;
};

export function AgentActivityCard({ title, status, summary, duration, steps, startedAt, total, selected, select,
  detail, loading = false, unavailable, report, action, overChat, onClosed }: CardProps) {
  const [all, setAll] = useState(false);
  const [reading, setReading] = useState(false);
  const heading = useId();
  const working = status === 'Working';
  const Mark = working ? LoaderCircleIcon : status === 'Done' ? CheckIcon : status === 'Failed' ? XIcon : SquareIcon;
  const row = (s: AgentStep) => <StepRow key={s.id} step={s} startedAt={startedAt} expanded={s.id === selected}
    toggle={() => select(s.id === selected ? null : s.id)} detail={s.id === detail?.id ? detail : null} working={working} loading={loading} />;
  // New steps can arrive mid-read. Keep the selected row on screen until the user closes it.
  const recentCount = !all && selected ? Math.max(5, steps.findIndex(s => s.id === selected) + 1) : 5;
  const older = steps.slice(recentCount);
  const expandList = () => {
    if (all && older.some(s => s.id === selected)) select(null);
    setAll(!all);
  };
  return <DialogContent overlayClassName="agent-activity-scrim" onCloseAutoFocus={() => { setAll(false); setReading(false); onClosed?.(); }}
    style={overChat ? { left: 'calc(50% + var(--canopy-sidebar, 0px) / 2)', maxWidth: 'calc(100vw - var(--canopy-sidebar, 0px) - 24px)' } : undefined}
    className="agent-activity-card flex max-h-[82vh] w-[min(560px,calc(100vw-32px))] flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
    <header className="shrink-0 px-5 pt-5 pb-4">
      <div className="flex items-center gap-2 text-small text-muted-foreground">
        <Mark aria-hidden className={cn('size-3.5', working && 'animate-spin text-brand motion-reduce:animate-none', status === 'Failed' && 'text-destructive')} />
        Agent · {status}{duration != null && <> · <span className="tabular-nums">{clock(duration)}</span></>}
      </div>
      <DialogTitle className="mt-2 line-clamp-2 break-words pr-6 text-heading font-medium" title={title}>{title}</DialogTitle>
      <DialogDescription className="mt-1 line-clamp-2 break-words text-ui">{summary}</DialogDescription>
    </header>
    <div className="min-h-0 overflow-y-auto overscroll-contain border-t border-hairline px-5 py-3">
      <ActivityFold open={reading && !!report}><div className="prose-reply prose-compact mb-4"><MessageResponse>{report ?? ''}</MessageResponse></div></ActivityFold>
      <h3 id={heading} className="mb-1 text-label text-muted-foreground">{all ? steps.length < total ? `Latest ${steps.length} of ${total} steps` : 'All steps' : 'Recent steps'}</h3>
      <div className="relative min-h-7">
        <div className="agent-step-list" data-ready={steps.length > 0}>
          <div className="min-h-0 overflow-clip">
            <ol aria-labelledby={heading}>{steps.slice(0, recentCount).map(row)}</ol>
            <ActivityFold open={all}>{older.length > 0 && <ol aria-label="Earlier steps" className="border-t border-hairline">{older.map(row)}</ol>}</ActivityFold>
          </div>
        </div>
        {!steps.length && <p className="absolute inset-x-0 top-0 py-1 text-small text-faint">{loading ? 'Reading its steps…' : unavailable ? 'Step history is unavailable.' : working ? 'Waiting for the first step…' : 'No steps were recorded.'}</p>}
      </div>
    </div>
    {(older.length > 0 || report || action) && <footer className="flex shrink-0 items-center gap-2 border-t border-hairline px-4 py-2 text-small">
      {older.length > 0 && <button type="button" aria-expanded={all} onClick={expandList} className="flex h-7 items-center gap-1 rounded px-2 text-muted-foreground hover:bg-accent">
        {all ? 'Show recent steps' : steps.length < total ? `Show latest ${steps.length} steps` : `Show all ${total} steps`}
        <ChevronDownIcon aria-hidden className={cn('size-3.5 transition-transform motion-reduce:transition-none', all && 'rotate-180')} /></button>}
      {report && <button type="button" aria-expanded={reading} onClick={() => setReading(!reading)} className="ml-auto h-7 rounded-md px-2 hover:bg-accent">{reading ? 'Hide report' : 'Read the report'}</button>}
      {action && <div className="ml-auto">{action}</div>}
    </footer>}
  </DialogContent>;
}
