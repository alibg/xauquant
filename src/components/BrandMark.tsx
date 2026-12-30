export function BrandMark({ size = 34, framed = true }: { size?: number; framed?: boolean }) {
  const svg = (
    <svg
      width={framed ? size * 0.68 : size}
      height={framed ? size * 0.68 : size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
    >
      {/* Architectural institutional "A" frame */}
      <path
        d="M18 3.5L5.2 31.5H10.1L12.9 25.2H23.1L25.9 31.5H30.8L18 3.5Z"
        stroke="var(--agq-gold)"
        strokeWidth="2.05"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Refined serifed apex & base anchors */}
      <line x1="15.2" y1="3.5" x2="20.8" y2="3.5" stroke="var(--agq-gold)" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="3.2" y1="31.5" x2="11.6" y2="31.5" stroke="var(--agq-gold)" strokeWidth="2" strokeLinecap="round" />
      <line x1="24.4" y1="31.5" x2="32.8" y2="31.5" stroke="var(--agq-gold)" strokeWidth="2" strokeLinecap="round" />

      {/* Integrated tactical sniper scope reticle centered inside the "A" */}
      <circle
        cx="18"
        cy="18.2"
        r="5.6"
        fill="var(--agq-gold)"
        fillOpacity="0.14"
        stroke="var(--agq-gold)"
        strokeWidth="1.45"
      />
      {/* Crosshair scope arms */}
      <line x1="18" y1="10.4" x2="18" y2="15.1" stroke="var(--agq-gold)" strokeWidth="1.45" strokeLinecap="round" />
      <line x1="18" y1="21.3" x2="18" y2="26.0" stroke="var(--agq-gold)" strokeWidth="1.45" strokeLinecap="round" />
      <line x1="10.2" y1="18.2" x2="14.9" y2="18.2" stroke="var(--agq-gold)" strokeWidth="1.45" strokeLinecap="round" />
      <line x1="21.1" y1="18.2" x2="25.8" y2="18.2" stroke="var(--agq-gold)" strokeWidth="1.45" strokeLinecap="round" />
      {/* Precision center target pinpoint */}
      <circle cx="18" cy="18.2" r="1.45" fill="var(--agq-gold)" />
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
