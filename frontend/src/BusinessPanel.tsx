import { ArrowRight, ChevronDown, Gavel, LoaderCircle, RotateCcw } from 'lucide-react'
import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { LIMITS } from './fallbackEngine.ts'
import type { Inputs, PlanKey } from './types.ts'
import { planColor, usd } from './ui.tsx'

type Key = keyof Inputs
interface FieldProps { k: Key; label: string; value: number; onChange: (k: Key, v: number) => void; unit?: string; hint?: string; slider?: { min: number; max: number; step: number } }

function Field({ k, label, value, onChange, unit, hint, slider }: FieldProps) {
  const id = useId()
  // What is being typed. Cleared on blur, so the box goes back to the number in use.
  const [draft, setDraft] = useState<string | null>(null)
  const [lo, hi] = LIMITS[k]
  const whole = k === 'capacity_per_worker'
  const typed = draft === null ? value : draft.trim() === '' ? NaN : Number(draft)
  const bad = !(typed >= lo && typed <= hi) || (whole && !Number.isInteger(typed))
  const money = unit?.startsWith('$')
  const note = money ? unit!.slice(1).trim() : unit
  return (
    <div>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <label htmlFor={id} className="text-[13px] leading-tight text-soft">{label}</label>
        <div className={`flex h-9 w-[124px] shrink-0 items-center rounded-lg border bg-bg px-2 focus-within:border-soft ${bad ? 'border-bad' : 'border-line'}`}>
          {money && <span className="num text-faint">$</span>}
          <input id={id} inputMode={whole ? 'numeric' : 'decimal'} autoComplete="off" value={draft ?? (money && !Number.isInteger(value) ? value.toFixed(2) : String(value))} aria-invalid={bad} aria-describedby={bad || hint ? `${id}-note` : undefined}
            onFocus={e => e.target.select()} onBlur={() => setDraft(null)} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
            onChange={e => {
              const text = e.target.value.replace(/[$,\s]/g, ''), n = Number(text)
              setDraft(text)
              if (text && n >= lo && n <= hi && (!whole || Number.isInteger(n))) onChange(k, n)
            }}
            className="num w-full min-w-0 bg-transparent text-right outline-none" />
          {note && <span className="ml-1 whitespace-nowrap text-xs text-faint">{note}</span>}
        </div>
      </div>
      {slider && (
        <input type="range" aria-label={`${label} slider`} {...slider} value={Math.min(slider.max, Math.max(slider.min, value))}
          aria-valuetext={usd(value)} onChange={e => { setDraft(null); onChange(k, Math.round(Number(e.target.value) * 100) / 100) }}
          style={{ '--fill': `${Math.min(100, Math.max(0, ((value - slider.min) / (slider.max - slider.min)) * 100))}%` } as CSSProperties} />
      )}
      {(bad || hint) && (
        <p id={`${id}-note`} className={`pb-2 text-xs leading-snug ${bad ? 'text-bad' : 'text-faint'}`}>
          {bad ? `Use ${whole ? 'a whole number' : 'a number'} from ${lo.toLocaleString()} to ${hi.toLocaleString()}.` : hint}
        </p>
      )}
    </div>
  )
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <details open className="group border-t border-line">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-medium [&::-webkit-details-marker]:hidden">
      {title}<ChevronDown size={16} aria-hidden className="text-faint transition-transform group-open:rotate-180" />
    </summary>
    <div className="pb-3">{children}</div>
  </details>
)

interface Props {
  name: string
  onName: (name: string) => void
  inputs: Inputs
  onChange: (k: Key, v: number) => void
  comparing: boolean
  active: PlanKey
  onActive: (p: PlanKey) => void
  onCopy: () => void
  onUndo?: () => void
  convening: boolean
  onConvene: () => void
}

export default function BusinessPanel({ name, onName, inputs: i, onChange, comparing, active, onActive, onCopy, onUndo, convening, onConvene }: Props) {
  const nameId = useId()
  const field = (k: Key, label: string, rest: Partial<FieldProps> = {}) => <Field key={`${active}-${k}`} k={k} label={label} value={i[k]} onChange={onChange} {...rest} />
  const lost = Math.round((1 - 1.1 ** -i.price_elasticity) * 100)
  const fromAds = Math.round(i.ad_sensitivity * Math.sqrt(i.daily_ad_spend))
  const step = i.baseline_price >= 20 ? 0.25 : 0.05
  return (
    <section aria-labelledby={`${nameId}-h`} className="flex flex-col" style={{ '--accent': planColor(comparing ? active : 'A') } as CSSProperties}>
      <div className="flex min-h-11 items-center justify-between">
        <h2 id={`${nameId}-h`} className="text-base font-semibold">My business</h2>
        <button type="button" onClick={onUndo} disabled={!onUndo} className="flex min-h-11 items-center gap-1.5 text-[13px] text-soft hover:text-ink disabled:opacity-40">
          <RotateCcw size={14} aria-hidden /> Undo
        </button>
      </div>
      <label htmlFor={nameId} className="sr-only">Business name</label>
      <input id={nameId} value={name} maxLength={120} onChange={e => onName(e.target.value)} placeholder="Business name" autoComplete="organization"
        className="mb-4 h-11 rounded-lg border border-line bg-bg px-3 text-[15px] placeholder:text-faint" />

      {comparing && (
        <div className="mb-4">
          <div role="group" aria-label="Plan to edit" className="grid grid-cols-2 gap-1 rounded-lg bg-raised p-1">
            {(['A', 'B'] as const).map(p => (
              <button key={p} type="button" aria-pressed={active === p} onClick={() => onActive(p)}
                className={`flex h-9 items-center justify-center gap-2 rounded-md text-[13px] font-medium ${active === p ? 'bg-panel text-ink shadow-sm' : 'text-soft hover:text-ink'}`}>
                <span className="size-2.5 rounded-full" style={{ background: planColor(p) }} /> Edit Plan {p}
              </button>
            ))}
          </div>
          <button type="button" onClick={onCopy} className="mt-1 flex min-h-11 items-center gap-1.5 text-[13px] text-soft hover:text-ink">
            Copy Plan A to Plan B <ArrowRight size={14} aria-hidden />
          </button>
        </div>
      )}

      <Section title="Pricing and demand">
        {field('avg_price', 'Average price', { unit: '$', slider: { min: 0.5, max: Math.max(1, i.baseline_price * 2.5, i.avg_price), step } })}
        {field('baseline_price', 'Usual price', { unit: '$', hint: 'What regulars are used to paying.' })}
        {field('baseline_daily_demand', 'Daily sales at that price')}
        {field('unit_cost', 'Cost to make one sale', { unit: '$', hint: 'Ingredients, stock or supplies. Leave out rent and wages.' })}
        {field('price_elasticity', 'Price sensitivity', { hint: `A 10% price rise would lose about ${lost}% of regulars. This is the number to test, because the best price depends on it most.` })}
      </Section>
      <Section title="Rent and staffing">
        {field('monthly_rent', 'Monthly rent', { unit: '$' })}
        {field('hourly_wage', 'Hourly wage', { unit: '$ /hr' })}
        {field('shift_hours', 'Shift length', { unit: 'hours' })}
        {field('capacity_per_worker', 'Sales one worker can handle', { unit: '/day' })}
      </Section>
      <Section title="Marketing">
        {field('daily_ad_spend', 'Daily ad spend', { unit: '$', slider: { min: 0, max: Math.max(200, i.daily_ad_spend), step: 5 } })}
        {field('ad_sensitivity', 'Ad strength', { hint: `At this budget, ads bring in about ${fromAds} ${fromAds === 1 ? 'sale' : 'sales'} a day.` })}
      </Section>

      <div className="sticky bottom-0 -mx-4 border-t border-line bg-panel px-4 pb-4 pt-3">
        <button type="button" onClick={onConvene} disabled={convening}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-cta font-semibold text-cta-ink transition-opacity hover:opacity-90 disabled:opacity-70">
          {convening ? <><LoaderCircle size={18} aria-hidden className="animate-spin" /> The board is meeting…</> : <><Gavel size={18} aria-hidden /> Convene 8-Bot Brief</>}
        </button>
      </div>
    </section>
  )
}
