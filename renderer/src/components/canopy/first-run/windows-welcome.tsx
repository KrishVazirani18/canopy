import { useEffect, useRef, useState } from 'react';
import { PlayIcon } from 'lucide-react';

export function WindowsWelcome({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState<'ready' | 'starting' | 'playing' | 'white'>('ready');
  const film = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (phase === 'white') {
      const timer = window.setTimeout(onDone, 1500);
      return () => window.clearTimeout(timer);
    }
    if (phase === 'starting') {
      const timer = window.setTimeout(() => setPhase('white'), 6500);
      return () => window.clearTimeout(timer);
    }
  }, [phase, onDone]);

  function play() {
    if (!film.current) return;
    setPhase('starting');
    void film.current.play().catch(() => setPhase('white'));
  }

  const showFilm = phase === 'ready' || phase === 'starting' || phase === 'playing';
  return (
    <section className="fixed inset-0 z-[90] overflow-hidden" style={{ background: phase === 'white' ? 'white' : 'black' }}>
      {showFilm && <>
        <video ref={film} className="pointer-events-none block size-full object-contain transition-opacity duration-150 motion-reduce:transition-none" style={{ opacity: phase === 'playing' ? 1 : 0 }} aria-label="Canopy Windows welcome film"
          src="./windows-welcome.mp4"
          playsInline preload="auto" disablePictureInPicture disableRemotePlayback tabIndex={-1}
          onPlaying={() => setPhase('playing')}
          onEnded={() => setPhase('white')}
          onError={() => setPhase('white')}
          onContextMenu={event => event.preventDefault()}
        />
        {phase === 'ready' && <button className="absolute top-1/2 left-1/2 grid size-[68px] -translate-x-1/2 -translate-y-1/2 place-items-center border border-[#3d3d3d] bg-[#111] pl-[3px] text-white hover:border-[#676767] hover:bg-[#1e1e1e] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white" type="button" aria-label="Play video" onClick={play}>
          <PlayIcon aria-hidden size={23} fill="currentColor" strokeWidth={1.5} />
        </button>}
      </>}
    </section>
  );
}
