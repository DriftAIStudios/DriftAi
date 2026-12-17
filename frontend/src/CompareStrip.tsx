import type { Delta } from './types.ts'
import { signed, usd } from './ui.tsx'

/** `better` is the direction that helps the owner. Volume and headcount alone are neither good nor bad. */
const ROWS: { key: keyof Delta; label: string; better: 1 | -1 | 0; show: (n: number) => string }[] = [
  { key: 'monthly_profit_delta', label: 'Monthly profit', better: 1, show: n => usd(n, 0) },
  { key: 'daily_volume_delta', label: 'Daily sales', better: 0, show: n => n.toLocaleString() },
  { key: 'workers_delta', label: 'Workers', better: 0, show: String },
  { key: 'break_even_delta', label: 'Break-even', better: -1, show: n => n.toLocaleString() },
  { key: 'gross_margin_delta', label: 'Gross margin', better: 1, show: n => `${n.toFixed(1)} pts` },
  { key: 'drift_gap_delta', label: 'Drift Gap', better: 1, show: n => usd(n) },
]

export default function CompareStrip({ delta }: { delta: Delta }) {
  return (
    <section aria-label="Plan B compared with Plan A" className="@container rounded-[20px] border border-line bg-panel p-4">
      <h2 className="text-[13px] text-soft">If you move from Plan A to Plan B</h2>
      <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-3 @min-[480px]:grid-cols-3 @min-[800px]:grid-cols-6">
        {ROWS.map(({ key, label, better, show }) => {
          const v = delta[key]
          if (v === null) {
            return (
              <div key={key}>
                <dt className="text-xs text-faint">{label}</dt>
                <dd className="num mt-0.5 text-[15px] font-semibold text-bad">N/A (selling below cost)</dd>
              </div>
            )
          }
          const good = v * better
          return (
            <div key={key}>
              <dt className="text-xs text-faint">{label}</dt>
              <dd className={`num mt-0.5 text-[17px] font-semibold ${good > 0 ? 'text-good' : good < 0 ? 'text-bad' : ''}`}>{v ? signed(v, show) : 'Same'}</dd>
            </div>
          )
        })}
      </dl>
    </section>
  )
}
