export function BrandMark({ size = 34, framed = true }: { size?: number; framed?: boolean }) {
  const svg = (
    <svg
      width={framed ? size * 0.62 : size}
      height={framed ? size * 0.62 : size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
    >
      {/* Outer serif/architectural A monogram matching ALI QUANT emblem */}
      <path
        d="M18 4L5.5 31H10.2L13.2 24.4H22.8L25.8 31H30.5L18 4Z"
        stroke="var(--agq-gold)"
        strokeWidth="2.1"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M18 11.4L14.5 19.8H21.5L18 11.4Z"
        fill="var(--agq-gold)"
        fillOpacity="0.22"
        stroke="var(--agq-gold)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <line x1="3.5" y1="31" x2="12" y2="31" stroke="var(--agq-gold)" strokeWidth="2" strokeLinecap="round" />
      <line x1="24" y1="31" x2="32.5" y2="31" stroke="var(--agq-gold)" strokeWidth="2" strokeLinecap="round" />
      <line x1="15.5" y1="4" x2="20.5" y2="4" stroke="var(--agq-gold)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );

  if (!framed) return svg;

  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)]"
      style={{ width: size, height: size }}
    >
      {svg}
    </span>
  );
}
