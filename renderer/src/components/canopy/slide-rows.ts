/** Animate from the rows' current screen positions, including a slide already in progress. */
export function slideRows(rows: HTMLElement[], change: () => void, held?: HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return; }
  const moving = rows.filter((row) => row !== held);
  const tops = moving.map((row) => row.getBoundingClientRect().top);
  for (const row of moving) row.getAnimations().forEach((a) => a.cancel());
  change();
  moving.forEach((row, i) => {
    const dy = tops[i] - row.getBoundingClientRect().top;
    if (dy) row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 160, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  });
}
