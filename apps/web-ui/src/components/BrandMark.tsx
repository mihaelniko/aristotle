export interface BrandMarkProps {
  size?: number;
  className?: string;
}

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
        style={{ fill: 'var(--bg-pane-elevated)', stroke: 'var(--border-strong)' }}
        strokeWidth="2.5"
      />
      <path
        d="M32 14L17 49H23.2L26.5 40.8H37.5L40.8 49H47L32 14Z"
        style={{ fill: 'var(--ink-primary)' }}
      />
      <path
        d="M28.6 35.4L32 26.7L35.4 35.4H28.6Z"
        style={{ fill: 'var(--bg-pane-elevated)' }}
      />
      <rect
        x="26"
        y="45"
        width="12"
        height="3.2"
        rx="1.6"
        style={{ fill: 'var(--accent-primary)' }}
      />
    </svg>
  );
}
