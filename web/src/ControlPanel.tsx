import { LoaderCircle, RotateCcw, Sparkles } from 'lucide-react'
import type { CSSProperties } from 'react'
import { RANGES, usd } from './fallbackEngine'
import type { Levers } from './types'

const SLIDERS: { key: keyof Levers; label: string; digits: number; unit: string }[] = [
  { key: 'price', label: 'Drink price', digits: 2, unit: 'a cup' },
  { key: 'adSpend', label: 'Ad spend', digits: 0, unit: 'a day' },
  { key: 'wage', label: 'Barista wage', digits: 2, unit: 'an hour' },
]

interface Props {
  levers: Levers
  changed: boolean
  thinking: boolean
  onChange: (levers: Levers) => void
  onReset: () => void
  onDiagnose: () => void
}

export default function ControlPanel({ levers, changed, thinking, onChange, onReset, onDiagnose }: Props) {
  return (
    <section aria-label="Controls" className="flex flex-col rounded-xl border border-line bg-panel p-5">
      <div className="flex min-h-11 items-center justify-between">
        <h2 className="text-[15px] font-medium">Your move</h2>
        <button onClick={onReset} disabled={!changed}
          className="-mr-2 flex h-11 items-center gap-1.5 rounded-lg px-2 text-[13px] text-soft transition-colors enabled:hover:text-ink disabled:opacity-45">
          <RotateCcw size={14} aria-hidden /> Reset scenario
        </button>
      </div>

      <div className="mt-3 grid gap-6 md:max-lg:grid-cols-3 lg:gap-8">
        {SLIDERS.map(({ key, label, digits, unit }) => {
          const r = RANGES[key], value = levers[key]
          return (
            <div key={key}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <label htmlFor={key} className="text-sm text-soft">{label}</label>
                <output htmlFor={key} className="num rounded-md border border-line bg-raised px-2 py-1 text-[15px] font-medium">{usd(value, digits)}</output>
              </div>
              <input id={key} type="range" min={r.min} max={r.max} step={r.step} value={value}
                aria-valuetext={`${usd(value, digits)} ${unit}`}
                style={{ '--fill': `${((value - r.min) / (r.max - r.min)) * 100}%` } as CSSProperties}
                onChange={e => onChange({ ...levers, [key]: Math.round(e.target.valueAsNumber * 100) / 100 })} />
              <div className="num mt-2 flex justify-between text-xs text-faint" aria-hidden>
                <span>{usd(r.min, digits)}</span><span>{usd(r.max, digits)}</span>
              </div>
            </div>
          )
        })}
      </div>

      <button onClick={onDiagnose} disabled={thinking}
        className="mt-7 flex h-12 items-center justify-center gap-2 rounded-lg bg-cta text-[15px] font-medium text-cta-ink transition-[opacity,transform] hover:opacity-90 active:scale-[0.985] disabled:opacity-70 lg:mt-auto">
        {thinking ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />}
        {thinking ? 'Reading your move' : 'Diagnose my move'}
      </button>
    </section>
  )
}
