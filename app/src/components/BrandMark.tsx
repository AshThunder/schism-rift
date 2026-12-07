import { clsx } from 'clsx';

interface BrandMarkProps {
  className?: string;
}

/** Geometric split-prism brand mark for SCHISM: RIFT (mirrors public/favicon.svg). */
export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={clsx('shrink-0', className)}
    >
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="6"
        fill="#070B13"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth="1"
      />
      <path
        d="M14.2 5.5L5.2 25.2H13.2L14.2 5.5Z"
        fill="#00E5FF"
        fillOpacity="0.18"
        stroke="#00E5FF"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M17.8 5.5L26.8 25.2H18.8L17.8 5.5Z"
        fill="#FF2E7E"
        fillOpacity="0.18"
        stroke="#FF2E7E"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M16 4.5L15.2 14.5L16.8 17.5L16 27.5"
        stroke="#F7D16C"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="1.5" fill="#F1F5F9" />
    </svg>
  );
}
