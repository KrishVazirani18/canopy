// Antigravity's mark: the arch. Drawn two ways, so one can be picked in the toolbar:
//   mono    plain ink, like OpenAI's mark (maker-logo.tsx): it takes the colour of the text around it
//   color   Google's colours, as the mark is published: soft colour fields seen through the arch. Small, and only
//           where Claude's spark is drawn in its clay (Settings, Usage, onboarding, the sign-in sheet); where Claude's
//           mark is ink (the model menu, the handoff line) Antigravity's is ink too, whichever look is picked.
// The paths are LobeHub's Antigravity icon (MIT, lobehub.com/icons/antigravity), on the 24-unit grid the other marks
// use, so it sits beside them at 14 to 16px.
import { useId } from 'react';
import { cn } from '@/lib/utils';
import { useMock } from './state';

const ARCH = 'M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z';

// The colour version: each field a shape, its colour, and how far it is blurred (its filter's box and deviation).
type Field = { d: string; fill: string; box: [number, number, number, number]; blur: number };
const FIELDS: Field[] = [
  { d: 'M-1.018-3.992c-.408 3.591 2.686 6.89 6.91 7.37 4.225.48 7.98-2.043 8.387-5.633.408-3.59-2.686-6.89-6.91-7.37-4.225-.479-7.98 2.043-8.387 5.633z', fill: '#FFE432', box: [-3.288, -11.917, 19.838, 17.587], blur: 1.117 },
  { d: 'M15.269 7.747c1.058 4.557 5.691 7.374 10.348 6.293 4.657-1.082 7.575-5.653 6.516-10.21-1.058-4.556-5.691-7.374-10.348-6.292-4.657 1.082-7.575 5.653-6.516 10.21z', fill: '#FC413D', box: [4.251, -13.493, 38.9, 38.565], blur: 5.4 },
  { d: 'M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z', fill: '#00B95C', box: [-21.889, -10.592, 40.955, 36.517], blur: 4.591 },
  { d: 'M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z', fill: '#00B95C', box: [-21.889, -10.592, 40.955, 36.517], blur: 4.591 },
  { d: 'M-7.608 14.703c3.352 3.424 9.126 3.208 12.896-.483 3.77-3.69 4.108-9.459.756-12.883C2.69-2.087-3.083-1.871-6.853 1.82c-3.77 3.69-4.108 9.458-.755 12.883z', fill: '#00B95C', box: [-19.099, -10.278, 36.632, 36.595], blur: 4.591 },
  { d: 'M9.932 27.617c1.04 4.482 5.384 7.303 9.7 6.3 4.316-1.002 6.971-5.448 5.93-9.93-1.04-4.483-5.384-7.304-9.7-6.301-4.316 1.002-6.971 5.448-5.93 9.93z', fill: '#3186FF', box: [0.981, 8.758, 33.533, 34.087], blur: 4.363 },
  { d: 'M2.572-8.185C.392-3.329 2.778 2.472 7.9 4.771c5.122 2.3 11.042.227 13.222-4.63 2.18-4.855-.205-10.656-5.327-12.955-5.122-2.3-11.042-.227-13.222 4.63z', fill: '#FBBC04', box: [-6.143, -21.659, 35.978, 35.276], blur: 3.954 },
  { d: 'M-3.267 38.686c-5.277-2.072 3.742-19.117 5.984-24.83 2.243-5.712 8.34-8.664 13.616-6.592 5.278 2.071 11.533 13.482 9.29 19.195-2.242 5.713-23.613 14.298-28.89 12.227z', fill: '#3186FF', box: [-11.96, -0.46, 45.114, 46.523], blur: 3.531 },
  { d: 'M28.71 17.471c-1.413 1.649-5.1.808-8.236-1.878-3.135-2.687-4.531-6.201-3.118-7.85 1.412-1.649 5.1-.808 8.235 1.878s4.532 6.2 3.119 7.85z', fill: '#749BFF', box: [10.485, 0.58, 25.094, 24.054], blur: 3.159 },
  { d: 'M18.163 9.077c5.81 3.93 12.502 4.19 14.946.577 2.443-3.612-.287-9.727-6.098-13.658-5.81-3.931-12.502-4.19-14.946-.577-2.443 3.612.287 9.727 6.098 13.658z', fill: '#FC413D', box: [5.833, -12.467, 33.508, 30.007], blur: 2.669 },
  { d: 'M-.915 2.684c-1.44 3.473-.97 6.967 1.05 7.804 2.02.837 4.824-1.3 6.264-4.772 1.44-3.473.97-6.967-1.05-7.804-2.02-.837-4.824 1.3-6.264 4.772z', fill: '#FFEE48', box: [-8.355, -8.876, 22.194, 26.151], blur: 3.303 },
];

type LogoProps = { className?: string; title?: string };

/** The mark, in ink or in colour. Size from the class (`size-3.5` unless another is given), as the other marks. */
export function AntigravityLogo({ className, title, color = false }: LogoProps & { color?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const a11y = { role: title ? 'img' : undefined, 'aria-label': title, 'aria-hidden': title ? undefined : true } as const;
  if (!color) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" {...a11y} className={cn('size-3.5 shrink-0', className)}>
        <path d={ARCH} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" {...a11y} className={cn('size-3.5 shrink-0', className)}>
      <defs>
        <mask id={`${id}-m`} maskUnits="userSpaceOnUse" x="0" y="1" width="24" height="23"><path d={ARCH} fill="#fff" /></mask>
        {FIELDS.map((f, i) => (
          <filter key={i} id={`${id}-f${i}`} x={f.box[0]} y={f.box[1]} width={f.box[2]} height={f.box[3]} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation={f.blur} />
          </filter>
        ))}
      </defs>
      <g mask={`url(#${id}-m)`}>
        {FIELDS.map((f, i) => <g key={i} filter={`url(#${id}-f${i})`}><path d={f.d} fill={f.fill} /></g>)}
      </g>
    </svg>
  );
}

/** The mark where a maker's mark stands in its own colour (Claude's clay): colour, or ink in the colour of the words
 *  around it, as the toolbar says. */
export function AgyMark(props: LogoProps) {
  const { look } = useMock();
  return <AntigravityLogo {...props} color={look === 'color'} />;
}

/** As provider-logo.tsx's `ProviderLogo`: the mark in a square of `size` px, drawn a little under it, in ink (as
 *  OpenAI's is there) or in colour. The arch is one solid shape where the spark and the blossom are open ones, so it
 *  is drawn a little smaller than they are (0.62 of the square, theirs 0.72) to weigh the same beside them. */
export function AgyProviderLogo({ size = 32, className }: { size?: number; className?: string }) {
  const mark = Math.round(size * 0.62 * 10) / 10;
  return (
    <span role="img" aria-label="Antigravity" className={cn('flex shrink-0 select-none items-center justify-center', className)} style={{ width: size, height: size }}>
      <span className="flex text-foreground" style={{ width: mark, height: mark }}><AgyMark className="size-full" /></span>
    </span>
  );
}

/** As account-actions.tsx's `RowMark`: the mark that leads an account's row in Settings. */
export function AgyRowMark() {
  return <span aria-hidden className="flex size-8 shrink-0 items-center justify-center"><AgyProviderLogo size={40} className="max-w-none" /></span>;
}
