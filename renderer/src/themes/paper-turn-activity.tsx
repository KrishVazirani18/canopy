import type { TurnActivityPicker } from '@/components/canopy/turn-activity';
import { cn } from '@/lib/utils';

// Each drawing has a fixed silhouette and a single moving detail, legible at 14px live and 12px in history.
const activities = [
  {
    present: 'Setting type', past: 'Set type',
    mark: <>
      <path d="M1.75 13.25h12.5M2.75 10.75v-6h2v6Zm4 0v-8h2v8Z" />
      <path className="paper-sort" d="M10.75 10.75v-5h2v5Z" fill="currentColor" />
    </>,
  },
  {
    present: 'Ruling lines', past: 'Ruled lines',
    mark: <>
      <path d="M3 1.75v12.5M5.5 3.75h7.75M5.5 7.75h7.75" />
      <path className="paper-ink-stroke" pathLength="1" d="M5.5 11.75h6" />
    </>,
  },
  {
    present: 'Inking the roller', past: 'Inked the roller',
    mark: <>
      <path d="M1.5 13.75h13" />
      <g className="paper-roller">
        <path d="M2.75 7h8.5v3.75h-8.5Z" fill="currentColor" />
        <path d="M11.25 8.75h1.5v-4h-5.5v-2.5" />
      </g>
    </>,
  },
  {
    present: 'Pulling proofs', past: 'Pulled proofs',
    mark: <>
      <path d="M2.25 6.75V2.5h11.5v4.25Z" fill="currentColor" />
      <g className="paper-proof"><path d="M4 7v6.5h8V7M6 10.5h4" /></g>
    </>,
  },
  {
    present: 'Folding sheets', past: 'Folded sheets',
    mark: <>
      <path d="M12.75 7v6.5h-10v-11H8Z" />
      <path className="paper-fold" d="M8 2.5V7h4.75" />
    </>,
  },
  {
    present: 'Marking margins', past: 'Marked margins',
    mark: <>
      <path d="M4.75 1.75v12.5M7 4.25h6.5M7 8.25h4.5" />
      <path className="paper-ink-stroke" pathLength="1" d="m1.25 11.5 1.5-2.25 1.5 2.25" />
    </>,
  },
  {
    present: 'Collating pages', past: 'Collated pages',
    mark: <>
      <path d="M2.25 5.25v8.5h8.5" />
      <g className="paper-sheet"><path d="M5 2.25h8.5v9H5ZM7.5 5.25h3.5" /></g>
    </>,
  },
  {
    present: 'Binding pages', past: 'Bound pages',
    mark: <>
      <path d="M3.75 2.25h9v11.5h-9Z" />
      <path d="M1.75 5.25h4.5" />
      <path className="paper-ink-stroke" pathLength="1" d="M1.75 10.5h4.5" />
    </>,
  },
];

export const paperTurnActivity: TurnActivityPicker = seed => {
  const { present, past, mark } = activities[seed % activities.length];
  return {
    present, past,
    renderMark: ({ still, className }) => (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2"
        strokeLinecap="square" strokeLinejoin="miter" data-live={!still || undefined}
        className={cn('paper-work-mark size-3.5 shrink-0', className)}>{mark}</svg>
    ),
  };
};
