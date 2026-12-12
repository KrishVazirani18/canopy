// A PDF in the preview, drawn with pdf.js: its pages one under the other on the panel's grey, as wide as the panel.
// Loaded on its own (preview-pane.tsx imports it lazily), so the app pays for pdf.js only once a PDF is shown.
//
// When the file changes (a new version from the same chat), the new pages are drawn under the old ones before they
// are swapped in, so nothing flashes, and the scroll stays where you were. If what changed is on a page you can't
// see, a small "Changed on page 3" button takes you there instead of the panel jumping by itself.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { cn } from '@/lib/utils';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const PAGE_CAP = 400; // pages laid out; a longer PDF shows its first PAGE_CAP
const TEXT_CAP = 80;  // pages compared for "Changed on page N"
const PAD = 20;
const GAP = 16;

type Loaded = { pdf: PDFDocumentProxy; sizes: { w: number; h: number }[]; texts: Promise<string[]>; id: number; destroy: () => Promise<void> };
let ids = 0;

async function open(url: string): Promise<Loaded> {
  const task = pdfjs.getDocument({ url });
  const pdf = await task.promise;
  const n = Math.min(pdf.numPages, PAGE_CAP);
  const sizes = await Promise.all(Array.from({ length: n }, async (_, i) => {
    const vp = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
    return { w: vp.width, h: vp.height };
  }));
  // Text is read only when a later version needs comparing against it.
  let texts: Promise<string[]> | null = null;
  const loaded: Loaded = {
    pdf, sizes, id: ++ids, destroy: () => task.destroy(),
    get texts() {
      texts ??= Promise.all(Array.from({ length: Math.min(n, TEXT_CAP) }, async (_, i) =>
        (await (await pdf.getPage(i + 1)).getTextContent()).items.map((t) => ('str' in t ? t.str : '')).join(' ')));
      return texts;
    },
  };
  return loaded;
}

/** The first page (1-based) whose words differ, or null. */
async function changedPage(before: Loaded, after: Loaded) {
  const [a, b] = await Promise.all([before.texts, after.texts]);
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i + 1;
  return before.sizes.length !== after.sizes.length ? Math.min(before.sizes.length, after.sizes.length) + 1 : null;
}

function Page({ doc, index, width }: { doc: Loaded; index: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const size = doc.sizes[index];
  const height = Math.round((width * size.h) / size.w);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setSeen(true); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen || width <= 0) return;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    let live = true;
    (async () => {
      const page = await doc.pdf.getPage(index + 1);
      if (!live) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: (width / size.w) * dpr });
      // Drawn off screen, then copied over in one go: the page on screen never goes blank while it redraws.
      const off = document.createElement('canvas');
      off.width = Math.floor(viewport.width); off.height = Math.floor(viewport.height);
      task = page.render({ canvas: off, viewport });
      await task.promise;
      const el = canvas.current;
      if (!live || !el) return;
      el.width = off.width; el.height = off.height;
      el.getContext('2d')?.drawImage(off, 0, 0);
    })().catch(() => { /* a cancelled or broken page stays as it was */ });
    return () => { live = false; task?.cancel(); };
  }, [seen, doc, index, width, size.w]);
  return (
    <canvas ref={canvas} data-page={index + 1} aria-label={`Page ${index + 1}`}
      className="block bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_1px_rgb(0_0_0/0.05)]" style={{ width, height }} />
  );
}

export default function PdfView({ url, path, jump, onError }: { url: string; path: string; jump?: { page: number; seq: number }; onError: (message: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<Loaded | null>(null);
  const [width, setWidth] = useState(0);
  const [changed, setChanged] = useState<number | null>(null);
  const current = useRef<{ doc: Loaded; path: string } | null>(null);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(0, Math.min(el.clientWidth - PAD * 2, 900))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    open(url).then(async (next) => {
      if (!live) { void next.destroy(); return; }
      const prev = current.current;
      current.current = { doc: next, path };
      setDoc(next);
      if (prev && prev.path === path) {
        const page = await changedPage(prev.doc, next).catch(() => null);
        if (live) setChanged(page);
        void prev.doc.destroy();
      } else {
        setChanged(null);
        scroller.current?.scrollTo({ top: 0 });
        if (prev) void prev.doc.destroy();
      }
    }, (err) => { if (live) onError(String(err?.message ?? err)); });
    return () => { live = false; };
  }, [url, path, onError]);

  useEffect(() => () => { void current.current?.doc.destroy(); }, []);

  const goTo = (page: number, smooth = true) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - PAD, behavior: smooth ? 'smooth' : 'auto' });
  };
  useEffect(() => { if (jump && doc) requestAnimationFrame(() => goTo(jump.page)); }, [jump?.seq, doc]); // eslint-disable-line react-hooks/exhaustive-deps

  // The changed page in view (or a jump there): nothing left to point at.
  const visible = (page: number) => {
    const s = scroller.current;
    const el = s?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (!s || !el) return false;
    return el.offsetTop < s.scrollTop + s.clientHeight - 60 && el.offsetTop + el.offsetHeight > s.scrollTop + 60;
  };
  useEffect(() => { if (changed && visible(changed)) setChanged(null); }, [changed]);
  // Which way the changed page is from here, for the arrow.
  const above = (() => {
    const s = scroller.current;
    const el = changed ? s?.querySelector<HTMLElement>(`[data-page="${changed}"]`) : null;
    return !!(s && el && el.offsetTop + el.offsetHeight <= s.scrollTop);
  })();

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={() => { if (changed && visible(changed)) setChanged(null); }}
        className="h-full overflow-y-auto overscroll-contain" style={{ padding: PAD }}>
        <div className="mx-auto flex w-fit flex-col" style={{ gap: GAP }}>
          {doc && width > 0 && doc.sizes.map((_, i) => <Page key={i} doc={doc} index={i} width={width} />)}
        </div>
        {doc && doc.pdf.numPages > PAGE_CAP && <p className="mt-4 text-center text-small text-faint">The first {PAGE_CAP} of {doc.pdf.numPages} pages. Open it to see the rest.</p>}
      </div>
      {!doc && <div className="absolute inset-0 grid place-items-center"><span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" /></div>}
      <button type="button" tabIndex={changed ? 0 : -1} aria-hidden={!changed} onClick={() => { if (changed) goTo(changed); setChanged(null); }}
        className={cn('absolute bottom-4 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border bg-card px-3 text-small text-foreground shadow-sm transition-[opacity,translate] duration-200 ease-out hover:bg-accent',
          changed ? 'opacity-100' : 'pointer-events-none translate-y-1 opacity-0')}>
        Changed on page {changed ?? ''}{above ? <ChevronUpIcon className="size-3.5 text-muted-foreground" /> : <ChevronDownIcon className="size-3.5 text-muted-foreground" />}
      </button>
    </div>
  );
}
