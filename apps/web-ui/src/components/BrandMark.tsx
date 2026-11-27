export interface BrandMarkProps {
  size?: number;
  className?: string;
}

const RULER_TICKS: ReadonlyArray<{ x: number; y2: number }> = [
  { x: 21.2, y2: 52.8 },
  { x: 24.33, y2: 52.15 },
  { x: 27.47, y2: 52.55 },
  { x: 30.6, y2: 53.05 },
  { x: 33.73, y2: 52.55 },
  { x: 36.87, y2: 52.15 },
  { x: 40, y2: 52.8 },
];

export function BrandMark({ size = 26, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect
        width="64"
        height="64"
        rx="14"
        style={{ fill: 'var(--bg-pane-elevated)' }}
      />
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="13"
        style={{ stroke: 'var(--border-strong)' }}
        strokeWidth="2"
      />
      <rect
        x="18.8"
        y="51.2"
        width="23.6"
        height="2.8"
        rx="0.75"
        style={{ fill: 'var(--brand-ruler-fill, #BDC5D3)' }}
      />
      {RULER_TICKS.map((tick) => (
        <line
          key={tick.x}
          x1={tick.x}
          y1={51.1}
          x2={tick.x}
          y2={tick.y2}
          style={{ stroke: 'var(--brand-ruler-tick, #15171C)' }}
          strokeWidth="0.58"
          strokeLinecap="butt"
        />
      ))}
      <g transform="translate(-2.2 -2.6) rotate(-11.5 32 33)">
        <rect
          x="30.3"
          y="11.2"
          width="3.4"
          height="4"
          rx="1.7"
          style={{ fill: 'var(--ink-primary)' }}
        />
        <path
          d="M30.8 18.2L17 49.8L24.7 45.2L32.8 23Z"
          style={{ fill: 'var(--brand-compass-grey, #8C96A8)' }}
        />
        <path
          d="M33.2 18.2L45.3 45.2H41L31.2 23Z"
          style={{ fill: 'var(--ink-primary)' }}
        />
        <circle
          cx="32"
          cy="18.2"
          r="4.2"
          style={{ fill: 'var(--ink-primary)' }}
        />
        <circle
          cx="32"
          cy="18.2"
          r="1.7"
          style={{ fill: 'var(--bg-pane-elevated)' }}
        />
        <line
          x1="22.4"
          y1="38.8"
          x2="40.8"
          y2="36"
          style={{ stroke: 'var(--accent-primary)' }}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
