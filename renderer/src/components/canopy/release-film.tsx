import { useEffect, useRef, useState } from 'react';
import { ArrowRightIcon, PlayIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { finishReleaseFilm, useReleaseFilmOpen, WHATS_NEW_VERSION } from '@/lib/new-look';
import { Logo } from './logo';
import './release-film.css';

const FILM = `../../canopy-launch-${WHATS_NEW_VERSION}.mp4`; // a signed resource beside app.asar
const FADE_AND_BLACK_HOLD = 780;
const LOAD_TIMEOUT = 8000;
const FITS_WINDOW = '(min-aspect-ratio: 7/4) and (max-aspect-ratio: 9/5)';

export function ReleaseFilm() {
  const open = useReleaseFilmOpen();
  const [phase, setPhase] = useState<'ready' | 'playing' | 'black' | 'credit'>('ready');
  const [buffering, setBuffering] = useState(true);
  const film = useRef<HTMLVideoElement>(null);
  const matte = useRef<HTMLCanvasElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || !buffering) return;
    const timer = setTimeout(finishReleaseFilm, LOAD_TIMEOUT);
    return () => clearTimeout(timer);
  }, [buffering, open]);

  useEffect(() => {
    if (!open || phase !== 'black') return;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setPhase('credit'), reducedMotion ? 160 : FADE_AND_BLACK_HOLD);
    return () => clearTimeout(timer);
  }, [open, phase]);

  useEffect(() => {
    const video = film.current;
    const canvas = matte.current;
    const context = canvas?.getContext('2d');
    if (!open || phase !== 'playing' || !video || !canvas || !context) return;
    const fitsWindow = matchMedia(FITS_WINDOW);
    let lastPaint = -Infinity;
    let frame = 0;
    const paint = (now: number) => {
      // Fill the margins from the same frame when cropping would cut text off.
      if (!fitsWindow.matches && now - lastPaint >= 80 && video.readyState >= 2) {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        lastPaint = now;
      }
      frame = video.requestVideoFrameCallback(paint);
    };
    frame = video.requestVideoFrameCallback(paint);
    return () => video.cancelVideoFrameCallback(frame);
  }, [open, phase]);

  useEffect(() => {
    if (phase === 'playing') scene.current?.focus();
    if (phase === 'credit') continueButton.current?.focus();
  }, [phase]);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && phase === 'credit') finishReleaseFilm(); }}>
      <DialogContent ref={scene} tabIndex={-1} className="release-screening" overlayClassName="release-screening-overlay"
        showCloseButton={false} data-phase={phase}
        onOpenAutoFocus={(event) => { event.preventDefault(); scene.current?.focus(); }}
        onEscapeKeyDown={(event) => { if (phase !== 'credit') event.preventDefault(); }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation(); }}>
        <DialogTitle className="sr-only">Canopy video</DialogTitle>
        <DialogDescription className="sr-only">
          {phase === 'credit' ? 'Select Continue to return to Canopy.' : 'Select Play to watch.'}
        </DialogDescription>
        {open && phase !== 'credit' && <>
          <canvas ref={matte} className="release-film-matte" width={48} height={27} aria-hidden />
          <video ref={film} className="release-film" src={FILM} preload="auto" playsInline tabIndex={-1}
            disablePictureInPicture disableRemotePlayback aria-label="Canopy launch video"
            onCanPlay={() => setBuffering(false)}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => { setBuffering(false); setPhase('playing'); }}
            onEnded={() => { setBuffering(false); setPhase('black'); }}
            onError={finishReleaseFilm}
          />
        </>}
        {phase === 'ready' && <button type="button" className="release-film-play" aria-label="Play video"
          onClick={() => { setBuffering(true); void film.current?.play().catch(finishReleaseFilm); }}>
          <PlayIcon aria-hidden size={24} fill="currentColor" strokeWidth={1.4} />
        </button>}
        {phase === 'credit' && <section className="release-film-credit">
          <Logo className="release-film-logo" />
          <h1>We made this video with <span>Canopy.</span></h1>
          <p>A glimpse of what you can build with it. Enjoy {WHATS_NEW_VERSION}.</p>
          <button type="button" ref={continueButton} className="release-film-continue" onClick={finishReleaseFilm}>
            Continue <ArrowRightIcon aria-hidden size={15} strokeWidth={1.6} />
          </button>
        </section>}
      </DialogContent>
    </Dialog>
  );
}
