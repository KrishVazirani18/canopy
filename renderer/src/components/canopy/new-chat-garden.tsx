import { useSyncExternalStore, type CSSProperties } from 'react';
import crest from './assets/zen-garden/crest.webp';
import high from './assets/zen-garden/high.webp';
import low from './assets/zen-garden/low.webp';
import middle from './assets/zen-garden/middle.webp';
import pine from './assets/zen-garden/pine.webp';
import reach from './assets/zen-garden/reach.webp';
import spire from './assets/zen-garden/spire.webp';
import spray from './assets/zen-garden/spray.webp';
import tip from './assets/zen-garden/tip.webp';
import west from './assets/zen-garden/west.webp';
import './new-chat-garden.css';

// Coordinates on the 1500 × 960 drawing. The smaller shoots move with their
// parent bough as well as flexing around their own attachment point.
type Crop = [x: number, y: number, width: number, height: number];
type Branch = {
  image: string;
  crop: Crop;
  wind?: [pinX: number, pinY: number, arc: number, period: number, delay: number];
  shoot?: Branch;
};

const branches: Branch[] = [
  { image: pine, crop: [0, 0, 464, 884] },
  { image: crest, crop: [0, 0, 379, 143], wind: [131, 135, 1.1, 8.7, -2] },
  { image: high, crop: [218, 0, 312, 119], wind: [244, 110, 1.3, 9.4, -1.6],
    shoot: { image: spire, crop: [367, 0, 291, 68], wind: [371, 52, 1.4, 5.7, -1] } },
  { image: reach, crop: [355, 48, 303, 105], wind: [372, 133, 1.7, 8.6, -1.1],
    shoot: { image: spray, crop: [561, 93, 204, 54], wind: [565, 108, 2.4, 5.4, -3.5] } },
  { image: middle, crop: [37, 162, 350, 172], wind: [47, 324, 1.55, 10.3, -2.1],
    shoot: { image: tip, crop: [276, 136, 194, 92], wind: [280, 222, 2.2, 6.3, -2.4] } },
  { image: low, crop: [61, 302, 189, 223], wind: [64, 513, 1.9, 7.7, -3.9] },
  { image: west, crop: [0, 131, 83, 178], wind: [42, 301, 1.7, 7.1, -2.7] },
];

function Bough({ branch, parent = [0, 0, 1500, 960] }: { branch: Branch; parent?: Crop }) {
  const { image, crop, wind, shoot } = branch;
  const [x, y, w, h] = crop;
  const [px, py, pw, ph] = parent;
  const [pinX, pinY, arc, period, delay] = wind ?? [x, y, 0, 0, 0];
  return <div className={wind ? 'grove-bough' : 'grove-trunk'} style={{
    '--drawing': `url(${image})`,
    left: `${100 * (x - px) / pw}%`, top: `${100 * (y - py) / ph}%`,
    width: `${100 * w / pw}%`, height: `${100 * h / ph}%`,
    transformOrigin: `${100 * (pinX - x) / w}% ${100 * (pinY - y) / h}%`,
    '--arc': `${arc}deg`, '--period': `${period}s`, '--delay': `${delay}s`,
  } as CSSProperties}>
    {shoot && <Bough branch={shoot} parent={crop} />}
  </div>;
}

const isVisible = () => !document.hidden;
function subscribeVisibility(notify: () => void) {
  document.addEventListener('visibilitychange', notify);
  return () => document.removeEventListener('visibilitychange', notify);
}

export function NewChatGarden({ paused = false }: { paused?: boolean }) {
  const visible = useSyncExternalStore(subscribeVisibility, isVisible);
  return <div className="zen-garden" data-paused={paused || !visible} aria-hidden>
    <div className="grove-ridge" />
    <div className="grove-cedars" />
    <div className="grove-cedars grove-far" />
    <div className="grove-pine">
      {branches.map(branch => <Bough key={branch.image} branch={branch} />)}
    </div>
    <div className="grove-stones" />
  </div>;
}
