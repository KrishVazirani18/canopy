// The small drawing a file's card under a reply carries: a sheet with a folded corner over a second, tilted one, and
// on it what kind of file it is (a document's lines, a slide's chart, a sheet's grid, a picture's hills). Line art in
// the window's own colours, so it sits in any theme: the sheet is the card colour, its lines the muted text colour,
// its title bar the text colour.
import { cn } from '@/lib/utils';
import { extOf } from '@/lib/preview';

type Motif = 'pdf' | 'doc' | 'slides' | 'sheet' | 'image' | 'page' | 'text' | 'video' | 'audio';
const MOTIFS: Record<string, Motif> = {
  pdf: 'pdf',
  docx: 'doc', doc: 'doc', rtf: 'doc', pages: 'doc', odt: 'doc',
  pptx: 'slides', ppt: 'slides', key: 'slides', odp: 'slides',
  xlsx: 'sheet', xls: 'sheet', numbers: 'sheet', ods: 'sheet', csv: 'sheet', tsv: 'sheet',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', avif: 'image', heic: 'image',
  html: 'page', htm: 'page',
  md: 'text', markdown: 'text', txt: 'text',
  mp4: 'video', mov: 'video', m4v: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', ogg: 'audio',
};
export const motifOf = (file: string): Motif => MOTIFS[extOf(file)] ?? 'doc';

const line = { stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round' as const };
const ink = 'var(--foreground)';
const paper = 'var(--card)';

/** Lines of text from x, one every `gap`, of these widths. */
const Lines = ({ x, y, widths, gap = 3.2, faint }: { x: number; y: number; widths: number[]; gap?: number; faint?: boolean }) => (
  <g opacity={faint ? 0.5 : 0.85}>{widths.map((w, i) => <line key={i} x1={x} x2={x + w} y1={y + i * gap} y2={y + i * gap} {...line} />)}</g>
);

function Portrait({ children }: { children: React.ReactNode }) {
  return <>
    <rect x="8.5" y="9.5" width="26" height="33" rx="0.6" fill={paper} stroke="currentColor" strokeWidth="1.1" opacity="0.55" transform="rotate(-8 21.5 26)" />
    <path d="M13 6.5h20l6.5 6.5v29.5H13z" fill={paper} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M33 6.5V13h6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    {children}
  </>;
}

function Landscape({ children }: { children: React.ReactNode }) {
  return <>
    <rect x="5" y="13.5" width="34" height="24" rx="0.6" fill={paper} stroke="currentColor" strokeWidth="1.1" opacity="0.55" transform="rotate(-7 22 25.5)" />
    <path d="M8 11.5h28l6 6v20H8z" fill={paper} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M36 11.5v6h6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    {children}
  </>;
}

const MARKS: Record<Motif, React.ReactNode> = {
  pdf: <Portrait>
    <rect x="16.5" y="12" width="10" height="2.4" fill={ink} />
    <Lines x={16.5} y={19} widths={[19, 15, 17]} />
    <Lines x={16.5} y={35.5} widths={[11]} faint />
    <rect x="31" y="32.8" width="5" height="5" fill="none" stroke="currentColor" strokeWidth="1.2" />
  </Portrait>,
  doc: <Portrait>
    <rect x="16.5" y="12" width="12" height="2.4" fill={ink} />
    <Lines x={16.5} y={19} widths={[19, 18, 19, 14]} gap={3} />
    <Lines x={16.5} y={32} widths={[19, 16, 10]} gap={3} faint />
  </Portrait>,
  slides: <Landscape>
    <rect x="11.5" y="15.5" width="9" height="2.2" fill={ink} />
    <g fill="currentColor" opacity="0.8">
      <rect x="12" y="27" width="3" height="7" /><rect x="16.5" y="24" width="3" height="10" /><rect x="21" y="29" width="3" height="5" />
    </g>
    <Lines x={28} y={24.5} widths={[9, 7, 8]} gap={3.2} faint />
  </Landscape>,
  sheet: <Portrait>
    <rect x="16.5" y="12" width="19.5" height="4" fill={ink} />
    <g {...line} strokeWidth={1.05} opacity="0.75">
      {[20.5, 25, 29.5, 34, 38.5].map((y) => <line key={y} x1="16.5" x2="36" y1={y} y2={y} />)}
      {[23, 29.5].map((x) => <line key={x} x1={x} x2={x} y1="16" y2="38.5" />)}
    </g>
  </Portrait>,
  image: <Portrait>
    <rect x="16.5" y="12.5" width="19.5" height="22" fill="none" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="31" cy="17.5" r="2" fill={ink} />
    <path d="M17 31.5l5.5-7 4 4.5 2.5-2.5 6.5 5" fill="none" {...line} strokeLinejoin="round" />
    <Lines x={16.5} y={38.5} widths={[11]} faint />
  </Portrait>,
  page: <Portrait>
    <rect x="16.5" y="12" width="19.5" height="4" fill={ink} />
    <g fill="var(--card)"><circle cx="18.6" cy="14" r="0.75" /><circle cx="21" cy="14" r="0.75" /></g>
    <rect x="16.5" y="19.5" width="9" height="8" fill="none" stroke="currentColor" strokeWidth="1.1" opacity="0.8" />
    <Lines x={28} y={20.5} widths={[8, 6, 7]} gap={2.8} />
    <Lines x={16.5} y={32} widths={[19, 15, 17]} gap={3} faint />
  </Portrait>,
  text: <Portrait>
    <g {...line} strokeWidth={1.4} stroke={ink}><line x1="18" x2="17.3" y1="11.5" y2="16.5" /><line x1="21" x2="20.3" y1="11.5" y2="16.5" /><line x1="16.6" x2="22" y1="13.2" y2="13.2" /><line x1="16.4" x2="21.8" y1="15" y2="15" /></g>
    <Lines x={16.5} y={20.5} widths={[19, 17, 19, 12]} gap={3} />
    <Lines x={16.5} y={34} widths={[16, 9]} gap={3} faint />
  </Portrait>,
  video: <Landscape>
    <path d="M21.5 19.5v11l9-5.5z" fill={ink} />
    <Lines x={11.5} y={34} widths={[24]} faint />
    <circle cx="17" cy="34" r="1.3" fill={ink} />
  </Landscape>,
  audio: <Portrait>
    <g {...line} strokeWidth={1.5}>{[[17.5, 4], [20.5, 9], [23.5, 13], [26.5, 7], [29.5, 11], [32.5, 5], [35.5, 3]].map(([x, h]) => <line key={x} x1={x} x2={x} y1={24 - h / 2} y2={24 + h / 2} />)}</g>
    <Lines x={16.5} y={35} widths={[19]} faint />
  </Portrait>,
};

/** The drawing for `file` (a path or a name), by its extension. */
export function FileArt({ file, className }: { file: string; className?: string }) {
  return (
    <svg viewBox="3 3 42 42" aria-hidden className={cn('text-muted-foreground', className)}>{MARKS[motifOf(file)]}</svg>
  );
}
