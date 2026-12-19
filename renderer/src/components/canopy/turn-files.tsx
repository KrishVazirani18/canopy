// The files a reply made, as cards under it ("case-study.pdf · Updated"), and the preview opening by itself when a
// turn ends having made a document (lib/preview.ts has the rules). A click opens the file beside the chat as it was at
// that reply; ⌥-click shows it in Finder. In Multi mode, where there is no room beside the chat, a click opens it in
// its own app.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, type PreviewFile } from '@/lib/api';
import { usePane } from '@/lib/pane';
import { OPENS_ITSELF, extOf, preview, showCalls, showedWidget, turnCandidates, usePreview } from '@/lib/preview';
import type { Item } from '@/lib/store';
import { cn } from '@/lib/utils';
import { FileArt } from './file-art';

const SHOWN = 4;

/** One file's card. Shared with the Playground's mock. */
export function ReplyFileCard({ name, word, active, onOpen, className }: { name: string; word: string; active?: boolean; onOpen: (reveal: boolean) => void; className?: string }) {
  const ext = extOf(name).toUpperCase();
  return (
    <button type="button" title={name} aria-label={`Open ${name}`} aria-pressed={active}
      onClick={(e) => onOpen(e.altKey)}
      className={cn('flex h-[72px] w-60 min-w-0 shrink-0 items-center gap-3 rounded-lg border bg-muted/60 pr-3 pl-1.5 text-left transition-colors duration-120 hover:bg-muted',
        active ? 'border-foreground/25' : 'border-border', className)}>
      <span className="grid h-[60px] w-[52px] shrink-0 place-items-center rounded-md bg-background/70"><FileArt file={name} className="size-11" /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-small leading-[17px] font-medium text-foreground">{name}</span>
        <span className="flex items-center gap-1.5 text-[11px] leading-none text-faint">
          {ext && <span className="rounded-[3px] border border-border px-1 py-[2px] text-[10px] font-semibold tracking-[0.02em] text-muted-foreground">{ext}</span>}
          <span className="truncate">{word}</span>
        </span>
      </span>
    </button>
  );
}

type Props = { items: Item[]; startedAt: number; endedAt: number | null; live: boolean; chat: string; cwd: string | null; className?: string };

export const TurnFiles = memo(function TurnFiles({ items, startedAt, endedAt, live, chat, cwd, className }: Props) {
  const { multi, focused } = usePane();
  const { byChat } = usePreview();
  const [files, setFiles] = useState<PreviewFile[]>([]);
  const [all, setAll] = useState(false);
  // Seen working: this turn ran while on screen, so its end may open the preview. A turn from history never does.
  const wasLive = useRef(live);
  const shows = useRef(0);

  // What to ask main about, as one string, so a redraw with the same steps asks nothing again.
  const asked = useMemo(() => (live ? '' : JSON.stringify(turnCandidates(items))), [live, items]);
  useEffect(() => {
    if (live) { wasLive.current = true; return; }
    if (!api.preview) return;
    const list = JSON.parse(asked || '[]') as { path: string; named: boolean }[];
    if (!list.length) { setFiles([]); return; }
    let on = true;
    void api.preview.files(list, cwd, startedAt).then((r) => {
      if (!on || !Array.isArray(r)) return;
      setFiles(r);
      if (!wasLive.current) return;
      wasLive.current = false;
      if (multi || !focused || showCalls(items).length || showedWidget(items)) return; // show_file chose already; a widget is what to look at
      const opens = r.filter((f) => f.fresh && OPENS_ITSELF.has(f.kind)).sort((a, b) => b.mtime - a.mtime)[0];
      if (opens) preview.show(chat, opens.path, { auto: true });
    });
    return () => { on = false; };
  }, [live, asked, cwd, startedAt, chat]); // eslint-disable-line react-hooks/exhaustive-deps

  // show_file: the model asked to show a file (and maybe a page). Opens as the call lands, even mid-turn.
  useEffect(() => {
    const calls = showCalls(items);
    if (!live || calls.length <= shows.current) { shows.current = calls.length; return; }
    shows.current = calls.length;
    const last = calls.at(-1)!;
    if (multi || !focused || !api.preview) return;
    const page = typeof last.input.page === 'number' && last.input.page > 0 ? Math.floor(last.input.page) : undefined;
    void api.preview.files([{ path: String(last.input.path), named: true }], cwd, 0).then((r) => {
      if (Array.isArray(r) && r[0]) preview.show(chat, r[0].path, { page });
    });
  }, [live, items, cwd, chat, multi, focused]);

  if (live || !files.length) return null;
  const shown = byChat[chat];
  const list = all ? files : files.slice(0, SHOWN);
  const open = async (f: PreviewFile, reveal: boolean) => {
    if (!reveal && !multi && api.preview) { preview.show(chat, f.path, { before: endedAt }); return; }
    const r = await api.openPath(f.path, cwd, reveal);
    if (!r.ok) toast(r.missing ? `${f.name} isn’t there anymore.` : r.error || `Couldn’t open ${f.name}.`);
  };
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {list.map((f) => (
        <ReplyFileCard key={f.path} name={f.name} word={f.made ? 'Made' : f.fresh ? 'Updated' : 'Shown'}
          active={shown?.path === f.path && shown.before === endedAt}
          onOpen={(reveal) => void open(f, reveal)} />
      ))}
      {files.length > SHOWN && !all && (
        <button type="button" onClick={() => setAll(true)} className="h-[72px] rounded-lg border border-dashed px-4 text-small text-muted-foreground hover:bg-muted hover:text-foreground">
          {files.length - SHOWN} more
        </button>
      )}
    </div>
  );
});
