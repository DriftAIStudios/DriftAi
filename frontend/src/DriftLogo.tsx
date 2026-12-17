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
        viewBox="0 0 100 100"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
      <path d="M17 44 C 28 34, 41 44, 53 38 C 63 33, 62 19, 50 18 C 44 17.5, 40 22, 41 26" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M17 57 C 28 47, 46 46, 56 54 C 66 62, 62 77, 50 77 C 41 77, 39 65, 29 66 C 25 66.5, 23 69, 23 71" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="77" cy="48" r="7.5" fill="currentColor" />
    </svg>
      {showWordmark && (
        <span className="text-[15px] font-semibold tracking-[-0.025em] text-ink">
          Drift
        </span>
      )}
    </span>
  )
}
