export function PaperSwatch({ stock, back, sheet, ink, accent = 'currentColor', compact = false }: {
  stock: string;
  back: string;
  sheet: string;
  ink: string;
  accent?: string;
  compact?: boolean;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 160 100" className="absolute inset-0 size-full" style={{ background: stock, color: ink }} strokeWidth={compact ? 1.8 : 1}>
      <rect x="30" y="19" width="93" height="65" transform="rotate(-7 76 52)" fill={back} stroke="currentColor" strokeOpacity=".38" />
      <path d="M38 12h77l13 13v57H38Z" fill={sheet} stroke="currentColor" strokeOpacity=".6" />
      <path d="M115 12v13h13" fill={back} stroke="currentColor" strokeOpacity=".6" />
      <path d="M50 27h29" fill="none" stroke={accent} strokeWidth={compact ? 5 : 3.5} />
      <path d="M50 39.5h60m-60 6h48m-48 6h55" fill="none" stroke="currentColor" strokeOpacity=".6" strokeWidth={compact ? 2.4 : 1.5} />
      <path d="M50 68.5h54" stroke="currentColor" strokeOpacity=".35" />
      <path d="M109.5 64.5h8v8h-8Z" fill="none" stroke="currentColor" strokeOpacity=".7" />
    </svg>
  );
}
