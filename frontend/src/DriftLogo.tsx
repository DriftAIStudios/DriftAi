/**
 * Minimal, swappable inline SVG mark for Drift.
 * Edit this single file to replace the logo later.
 */
interface DriftLogoProps {
  size?: number
  showWordmark?: boolean
  className?: string
}

export default function DriftLogo({ size = 22, showWordmark = true, className = '' }: DriftLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        viewBox="0 0 28 28"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        {/* Minimal hairline square frame */}
        <rect
          x="1.25"
          y="1.25"
          width="25.5"
          height="25.5"
          rx="6"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="1.25"
        />
        {/* Clean profit curve converging to optimal peak */}
        <path
          d="M6 19.5C9.2 19.5 10.6 9.5 14.5 9.5C18.4 9.5 19.2 16 22.5 16"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        {/* Subtle slate-indigo peak marker (easy to swap color token) */}
        <circle cx="14.5" cy="9.5" r="2.5" fill="var(--brand-accent, #818cf8)" />
      </svg>
      {showWordmark && (
        <span className="text-[15px] font-semibold tracking-[-0.025em] text-ink">
          Drift
        </span>
      )}
    </span>
  )
}
