// Document preview: the file a chat made, open beside the chat (lib/preview.ts says which, src/preview.mjs checks it).
// Its own pane, not a tab of the right panel: it slides in from the right of the conversation and the conversation
// makes room for it. A bar names the file and steps between the versions Canopy kept of it; under it the file is
// drawn the way its kind needs (a PDF's pages, a picture, a Word or PowerPoint file as macOS's Quick Look draws it, a
// web page, Markdown, a table, text, a video). The file on screen is watched: it redraws whenever it changes.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, FolderIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';
import { api, type PreviewKind, type PreviewVersion } from '@/lib/api';
import { baseName, kindOf, preview, type Shown } from '@/lib/preview';
import { cn } from '@/lib/utils';
import { MessageResponse } from '@/components/ai-elements/message';
import { TitleBarButton } from './title-bar';
import { FileArt } from './file-art';
import { isMac, systemWords } from '@/lib/platform';

const PdfView = lazy(() => import('./preview-pdf'));

/** The version a pane shows: the newest kept at or before `before`, or the newest of all. */
export function pickVersion(versions: PreviewVersion[], before: number | null) {
  if (!versions.length) return -1;
  if (before == null) return versions.length - 1;
  let at = 0;
  versions.forEach((v, i) => { if (v.mtime <= before + 1500) at = i; });
  return at;
}

/** The bar over the file: its name, the versions, and Finder, open and close. Shared with the Playground's mock. */
export function PreviewBar({ name, title, at, total, onStep, onReveal, onOpen, onClose }: {
  name: string; title?: string; at: number; total: number; onStep: (to: number) => void; onReveal: () => void; onOpen: () => void; onClose: () => void;
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline pr-1.5 pl-3">
      <FileArt file={name} className="size-5 shrink-0" />
      <span className="min-w-0 truncate text-small font-medium" title={title}>{name}</span>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {total > 1 && <>
          <TitleBarButton label="Older version" disabled={at <= 0} onClick={() => onStep(at - 1)} className="disabled:pointer-events-none disabled:opacity-35"><ChevronLeftIcon className="size-4" /></TitleBarButton>
          <span className="min-w-[4.5rem] text-center text-small text-muted-foreground tabular-nums" aria-live="polite">
            {at === total - 1 ? 'Latest' : `${at + 1} of ${total}`}
          </span>
          <TitleBarButton label="Newer version" disabled={at >= total - 1} onClick={() => onStep(at + 1)} className="disabled:pointer-events-none disabled:opacity-35"><ChevronRightIcon className="size-4" /></TitleBarButton>
          <span aria-hidden className="mx-1 h-4 w-px bg-hairline" />
        </>}
        <TitleBarButton label={systemWords().showInFiles} onClick={onReveal}><FolderIcon className="size-4" /></TitleBarButton>
        <TitleBarButton label="Open" onClick={onOpen}><ExternalLinkIcon className="size-4" /></TitleBarButton>
        <TitleBarButton label="Close preview" onClick={onClose}><XIcon className="size-4" /></TitleBarButton>
      </div>
    </div>
  );
}

const Waiting = () => <div className="grid flex-1 place-items-center"><span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" /></div>;
const Note = ({ children }: { children: React.ReactNode }) => <div className="grid flex-1 place-items-center px-8 text-center text-ui text-muted-foreground">{children}</div>;

/** A CSV or TSV as rows of cells: quotes understood, the first 1,000 rows. */
function parseTable(text: string, tab: boolean) {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const sep = tab ? '\t' : ',';
  for (let i = 0; i < text.length && rows.length < 1000; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function TextView({ version, kind, path }: { version: PreviewVersion; kind: PreviewKind; path: string }) {
  const [text, setText] = useState<{ text: string; cut: boolean } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void api.preview?.text(version.file).then((r) => { if (live) setText(r && !('error' in r) ? r : null); });
    return () => { live = false; };
  }, [version.file, version.mtime]);
  if (text === undefined) return <Waiting />;
  if (text === null) return <Note>Couldn’t read {baseName(path)}.</Note>;
  if (kind === 'markdown') {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <article className="mx-auto max-w-[680px] rounded-md bg-card px-8 py-7 text-body shadow-[0_1px_3px_rgb(0_0_0/0.08),0_0_0_1px_var(--border)]">
          <MessageResponse>{text.text}</MessageResponse>
        </article>
      </div>
    );
  }
  if (kind === 'table') {
    const rows = parseTable(text.text, /\.tsv$/i.test(path));
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="min-w-full border-collapse text-small tabular-nums">
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={cn('border-b border-hairline', i === 0 && 'sticky top-0 bg-sidebar-solid font-medium')}>
                {r.map((c, j) => <td key={j} className="max-w-[24rem] truncate px-3 py-1.5 whitespace-nowrap">{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {(rows.length >= 1000 || text.cut) && <p className="p-3 text-small text-faint">The first {rows.length.toLocaleString()} rows. Open it to see the rest.</p>}
      </div>
    );
  }
  return <pre className="min-h-0 flex-1 overflow-auto p-5 font-mono text-[12px] leading-[1.55] whitespace-pre-wrap">{text.text}</pre>;
}


function OfficeView({ version, path }: { version: PreviewVersion; path: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    void api.preview?.office(version.file).then((r) => { if (live) setUrl(typeof r === 'string' ? r : null); });
    return () => { live = false; };
  }, [version.file, version.mtime]);
  if (url === undefined) return <Waiting />;
  // The Mac's words name macOS, which would be untrue anywhere else (lib/platform.ts says which this is).
  if (url === null) return <Note>{isMac() ? <>macOS has no preview for {baseName(path)}.</> : <>There’s no preview of {baseName(path)} on this {systemWords().computer}.</>} Open it to see it.</Note>;
  // Quick Look's own page (on Windows, a page holding the picture Windows draws of the file), from canopy-preview://
  // (an origin of its own) and with no scripts: it needs none to draw.
  return <iframe key={url} title={baseName(path)} src={url} sandbox="allow-same-origin" className="min-h-0 w-full flex-1 border-0 bg-white" />;
}

function Body({ shown, version, kind }: { shown: Shown; version: PreviewVersion; kind: PreviewKind }) {
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => setFailed(null), [version.url]);
  const onError = useCallback((m: string) => setFailed(m), []);
  // The file itself keeps its address as it changes, so its time goes on the end to draw it afresh.
  const src = `${version.url}?v=${version.mtime}`;
  const name = baseName(shown.path);
  if (failed) return <Note>Couldn’t show {name}.</Note>;
  switch (kind) {
    case 'pdf':
      return <Suspense fallback={<Waiting />}><PdfView url={version.url} path={shown.path} jump={shown.page ? { page: shown.page, seq: shown.seq } : undefined} onError={onError} /></Suspense>;
    case 'image':
      return <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-5"><img src={src} alt={name} onError={() => setFailed('image')} className="max-h-full max-w-full object-contain shadow-[0_0_0_1px_var(--border)]" /></div>;
    case 'office':
      return <OfficeView version={version} path={shown.path} />;
    case 'html':
      // A page the chat made runs its scripts and loads its pictures, from canopy-preview://: an origin of its own, so
      // it cannot reach Canopy, and it cannot open windows or leave the frame.
      return <iframe key={src} title={name} src={`${version.frame}?v=${version.mtime}`} sandbox="allow-scripts allow-same-origin allow-forms" className="min-h-0 w-full flex-1 border-0 bg-white" />;
    case 'video':
      return <div className="grid min-h-0 flex-1 place-items-center p-5"><video key={src} src={src} controls className="max-h-full max-w-full" /></div>;
    case 'audio':
      return <div className="grid flex-1 place-items-center p-5"><audio key={src} src={src} controls className="w-full max-w-md" /></div>;
    default:
      return <TextView version={version} kind={kind} path={shown.path} />;
  }
}

export function PreviewPane({ chat, shown }: { chat: string; shown: Shown }) {
  const [versions, setVersions] = useState<PreviewVersion[] | null>(null);
  const path = shown.path;
  const kind = kindOf(path);
  const name = baseName(path);

  const load = useCallback(() => api.preview?.versions(path).then((r) => setVersions(Array.isArray(r) ? r : [])), [path]);
  useEffect(() => {
    setVersions(null);
    void load();
    void api.preview?.watch(path);
    const off = api.preview?.onChanged((p) => { if (p.path === path) void load(); });
    return () => { off?.(); void api.preview?.watch(null); };
  }, [path, load]);

  const at = useMemo(() => (versions ? pickVersion(versions, shown.before) : -1), [versions, shown.before]);
  const version = versions?.[at];
  const step = (to: number) => {
    if (!versions?.[to]) return;
    preview.version(chat, to === versions.length - 1 ? null : versions[to].mtime);
  };
  const open = async (reveal: boolean) => {
    const r = await api.openPath(path, null, reveal);
    if (!r.ok) toast(r.missing ? `${name} isn’t there anymore.` : r.error || `Couldn’t open ${name}.`);
  };

  return (
    <section aria-label={`Preview of ${name}`} className="flex h-full min-w-0 flex-col bg-sidebar-solid">
      <PreviewBar name={name} title={path} at={Math.max(0, at)} total={versions?.length ?? 0} onStep={step}
        onReveal={() => void open(true)} onOpen={() => void open(false)} onClose={() => preview.close(chat)} />
      {!kind ? <Note>Canopy can’t show {name}. Open it to see it.</Note>
        : versions === null ? <Waiting />
        : !version ? <Note>{name} isn’t there anymore.</Note>
        : <Body key={path} shown={shown} version={version} kind={kind} />}
    </section>
  );
}
