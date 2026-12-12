import { useId, useState } from 'react';
import logo from '../../../../assets/logo.svg?raw';
import current from '../../../../assets/icon.svg';

export const title = 'App icons';

// Use the source artwork for every finish, including the relief layers.
const mark = new DOMParser().parseFromString(logo, 'image/svg+xml').documentElement;
const paths = Array.from(mark.querySelectorAll('path'), path => path.getAttribute('d')!);

type Design = {
  name: string;
  tile: [string, string];
  ink: [string, string];
  width: number;
  finish?: 'raised' | 'inset' | 'tiers' | 'outline';
};

const designs: Design[] = [
  { name: 'Mint', tile: ['#effff7','#b7edcf'], ink: ['#148550','#075c39'], width: 71 },
  { name: 'White', tile: ['#fff','#f2f4f5'], ink: ['#38c57d','#067945'], width: 76, finish: 'raised' },
  { name: 'Leaf', tile: ['#55dc8b','#079656'], ink: ['#fff','#f8fffb'], width: 70, finish: 'raised' },
  { name: 'Cut', tile: ['#e9fbef','#c2e7d4'], ink: ['#063e2d','#1c8553'], width: 75, finish: 'inset' },
  { name: 'Tiers', tile: ['#fff','#edf2ee'], ink: ['#54d98c','#087545'], width: 72, finish: 'tiers' },
  { name: 'Line', tile: ['#f6fff9','#daf5e6'], ink: ['#1b8653','#106a43'], width: 78, finish: 'outline' },
  { name: 'Pine', tile: ['#1e815b','#075037'], ink: ['#fff','#eefff6'], width: 64 },
  { name: 'Graphite', tile: ['#393b3b','#171818'], ink: ['#95f5b8','#36c880'], width: 72, finish: 'raised' },
  { name: 'Pearl', tile: ['#fefefe','#e8ecea'], ink: ['#22342d','#11261f'], width: 65, finish: 'inset' },
  { name: 'Night', tile: ['#213f35','#0d201a'], ink: ['#d9ffe7','#69db99'], width: 76, finish: 'tiers' },
];

// A continuous curve keeps the transition from the straight sides to the corners soft.
const silhouette = 'M50 0H34C9 0 0 9 0 34V66C0 91 9 100 34 100H66C91 100 100 91 100 66V34C100 9 91 0 66 0Z';
const outline = paths.join(' ');

function Artwork({ design, id }: { design: Design; id: string }) {
  const { tile, ink, width, finish } = design;
  const url = (key: string) => `url(#${id}-${key})`;
  const transform = `translate(50 49) scale(${width/600}) translate(-768 -503)`;
  const inset = finish === 'inset';
  return <>
    <defs>
      <linearGradient id={id+'-tile'} x2="0" y2="1">
        <stop stopColor={tile[0]}/><stop offset="1" stopColor={tile[1]}/>
      </linearGradient>
      <linearGradient id={id+'-ink'} gradientUnits="userSpaceOnUse" x1="768" y1="256" x2="768" y2="751">
        <stop stopColor={ink[0]}/><stop offset="1" stopColor={ink[1]}/>
      </linearGradient>
      <clipPath id={id+'-mask'}><path transform={transform} d={outline}/></clipPath>
      <filter id={id+'-lift'} x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="1.5" stdDeviation="1.3" floodColor="#002c20" floodOpacity=".22"/>
      </filter>
    </defs>
    <path d={silhouette} fill={url('tile')}/>
    <path d={silhouette} transform="translate(.6 .6) scale(.988)" fill="none" stroke="#ffffff30"/>
    {inset && <g transform="translate(0 1.2)"><path d={outline} transform={transform} fill="#ffffffcc"/></g>}
    <g filter={finish === 'raised' ? url('lift') : undefined} clipPath={finish === 'outline' ? url('mask') : undefined}>
      <g transform={transform}>
        {finish === 'outline' ? <path d={outline} fill="none" stroke={url('ink')} strokeWidth="53"/>
          : paths.map((d,i) => <path key={d} d={d} fill={finish === 'tiers' && i !== 1 ? ink[i/2] : url('ink')}/>)}
      </g>
    </g>
    {inset && <g clipPath={url('mask')}>
      <g transform="translate(0 1.6)">
        <path d={outline} transform={transform} fill="none" stroke="#00191155" strokeWidth="10"/>
      </g>
    </g>}
  </>;
}

function Icon({ index, size, badge = false }: { index: number; size: number; badge?: boolean }) {
  const id = useId();
  const design = designs[index];
  return <span className="relative inline-block shrink-0" style={{ width: size, height: size, filter: 'drop-shadow(0 2px 2px #0002)' }}>
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      {design ? <Artwork design={design} id={id}/> : <image href={current} x="-12" y="-12" width="124" height="124"/>}
    </svg>
    {badge && <span className="absolute grid place-items-center rounded-full bg-[#ff382e] font-medium text-white shadow-md"
      style={{ width: '50%', height: '50%', top: '-13%', right: '-11%', fontSize: size/4 }}>2</span>}
  </span>;
}

const backgrounds = {
  Ocean: 'linear-gradient(165deg,#0d2342,#146278 50%,#56baca 80%,#1e6488)',
  Light: '#deddd9',
  Dark: '#151519',
};

export default function AppIcons() {
  const [index, select] = useState(0);
  const [gray, grayscale] = useState(false);
  const [badge, toggle] = useState(true);
  const [size, resize] = useState(72);
  const [wall, change] = useState<keyof typeof backgrounds>('Ocean');
  return <div className="h-full overflow-y-auto" style={{ filter: gray ? "grayscale(1)" : undefined }}>
    <div className="mx-auto flex max-w-[860px] flex-col gap-5 px-6 py-7 text-ui">
      <div className="flex flex-wrap items-center gap-4">
        <strong className="mr-auto font-medium">Dock preview</strong>
        <label className="flex items-center gap-2"><input type="checkbox" checked={gray} onChange={() => grayscale(!gray)}/>Grayscale</label>
        <select className="bg-background" aria-label="Background" value={wall} onChange={e => change(e.target.value as keyof typeof backgrounds)}>
          {Object.keys(backgrounds).map(name => <option key={name}>{name}</option>)}
        </select>
        <label className="flex items-center gap-2"><input type="checkbox" checked={badge} onChange={() => toggle(!badge)}/>Badge</label>
        <label className="flex items-center gap-2 tabular-nums"><input className="w-24" type="range" aria-label="Dock icon size" min="16" max="96" value={size} onChange={e => resize(+e.target.value)}/>{size} px</label>
      </div>
      <div className="flex h-52 items-center justify-center rounded-2xl" style={{ background: backgrounds[wall] }}>
        <div className="flex items-center justify-center gap-8 rounded-[28px] border border-white/35 bg-white/15 px-8 py-5 shadow-lg">
          {[-1,index].map(i => <div key={i} className="flex w-24 flex-col items-center gap-2">
            <Icon index={i} size={size} badge={badge}/>
            <span className={wall === 'Light' ? 'text-black' : 'text-white'}>{designs[i]?.name ?? 'Current'}</span>
          </div>)}
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(130px,100%),1fr))] gap-3">
        {designs.map(({name},i) => <button key={name} aria-pressed={index === i} onClick={() => select(i)}
          className="flex flex-col items-center gap-3 rounded-xl py-4 hover:bg-accent aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-foreground/40">
          <Icon index={i} size={94}/>
          <span><span className="mr-2 text-muted-foreground tabular-nums">{String(i+1).padStart(2,'0')}</span>{name}</span>
        </button>)}
      </div>
    </div>
  </div>;
}
