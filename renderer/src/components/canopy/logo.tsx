import { useId, type CSSProperties } from 'react';

// The Canopy mark. Uses currentColor, so it takes the text color it sits in.
const PATHS = [
  'M610 383H928Q942 383 940 368C925 300 860 256 785 256H750C676 256 612 300 598 368Q596 383 610 383Z',
  'M510 552H548Q556 552 562 546C580 528 605 515 638 515H898C931 515 956 528 974 546Q980 552 988 552H1028Q1040 552 1040 540C1040 470 975 411 902 411H634C561 411 497 470 497 540Q497 552 510 552Z',
  'M571 632H704C725 632 741 648 741 670V740Q741 751 752 751H784Q795 751 795 740V670C795 648 811 632 833 632H962Q977 632 976 616C970 575 932 542 897 542H640C602 542 565 575 559 616Q557 632 571 632Z',
];

// Both parts of the lockup use the same broad reflection.
const metalStops = [
  [0, 'shadow'], [.22, 'color'], [.42, 'light'], [.7, 'color'], [1, 'shadow'],
] as const;
const metalPaint = {
  '--canopy-metal-gradient': 'linear-gradient(168deg, ' + metalStops.map(([offset, tone]) =>
    'var(--monkeytype-logo-' + tone + ') ' + Math.round(offset * 100) + '%').join(', ') + ')',
} as CSSProperties;

export function CanopyWordmark({ className }: { className: string }) {
  return <span className={'canopy-wordmark ' + className} style={metalPaint}>Canopy</span>;
}

export type LogoStyle = 'outline' | 'filled';
export const logoStyle = (): LogoStyle => 'filled'; // the green logo is the only logo now

export function Logo({ className, style, variant }: { className?: string; style?: React.CSSProperties; variant?: LogoStyle }) {
  const v = variant ?? logoStyle();
  const id = useId().replace(/:/g, '');
  if (v === 'filled') {
    return (
      <svg viewBox="468 203 600 600" className={className ? 'canopy-mark ' + className : 'canopy-mark'}
        style={{ ...style, '--canopy-mark-gradient': 'url(#' + id + 'shine)' } as CSSProperties}
        aria-label="Canopy" fill="currentColor">
        <defs>
          <linearGradient id={id + 'shine'} gradientUnits="userSpaceOnUse" x1="716" y1="256" x2="821" y2="751">
            {metalStops.map(([offset, tone]) => <stop key={offset} offset={offset} stopColor={'var(--monkeytype-logo-' + tone + ')'} />)}
          </linearGradient>
        </defs>
        {/* data-tier: 0 is the top of the canopy, 2 the bottom tier with the trunk (hover animations move them apart). */}
        {PATHS.map((d, i) => <path key={d} d={d} data-tier={i} />)}
      </svg>
    );
  }
  // Outline: the line sits INSIDE each shape (a doubled stroke clipped to the shape), so the gaps
  // between the tiers stay open at small sizes and the weight matches the bold wordmark.
  return (
    <svg viewBox="468 203 600 600" className={className} style={style} aria-label="Canopy" fill="currentColor">
      {/* data-tier: 0 is the top of the canopy, 2 the bottom tier with the trunk (hover animations move them apart). */}
      {PATHS.map((d, i) => <path key={d} d={d} data-tier={i} />)}
    </svg>
  );
}
