import { ArrowRight, ChevronDown, Gavel, LoaderCircle, Tags, Users, Megaphone } from 'lucide-react'
import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { LIMITS, outcome } from './fallbackEngine.ts'
import type { Inputs, PlanKey } from './types.ts'
import './decision-design.css'
import { planColor, usd } from './ui.tsx'

type Key = keyof Inputs
interface FieldProps { k: Key; label: string; value: number; onChange: (k: Key, v: number) => void; unit?: string; hint?: string; slider?: { min: number; max: number; step: number } }

function Field({ k, label, value, onChange, unit, hint, slider }: FieldProps) {
  const id = useId()
  // What is being typed. Cleared on blur, so the box goes back to the number in use.
  const [draft, setDraft] = useState<string | null>(null)
  const [lo, hi] = LIMITS[k]
  const whole = k === 'capacity_per_worker'
  const money = unit?.startsWith('$')
  const valid = (s:string) => (money ? /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/ : /^(?:\d+\.?\d*|\.\d+)$/).test(s)
  const typed = draft === null ? value : !valid(draft) ? NaN : Number(draft)
  const bad = !(typed >= lo && typed <= hi) || (whole && !Number.isInteger(typed))
  const note = money ? unit!.slice(1).trim() : unit
  return (
    <div className={"decision-field"+(slider?" decision-wide":"")}>
      <div className="decision-field-line">
        <label htmlFor={id} className="decision-label">{label}</label>
        <div className={`decision-input ${bad ? 'border-bad' : 'border-line'}`}>
          {money && <span className="num text-faint">$</span>}
          <input id={id} inputMode={whole ? 'numeric' : 'decimal'} autoComplete="off" value={draft ?? (money && !Number.isInteger(value) ? value.toFixed(2) : String(value))} aria-invalid={bad} aria-describedby={bad || hint ? `${id}-note` : undefined}
            onFocus={e => e.target.select()} onBlur={() => setDraft(null)} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
            onChange={e => {
              const text = e.target.value.trim().replace(/^\$/, '').replace(/^(\d{1,3}(?:,\d{3})+)(?=\.|$)/, group=>group.replaceAll(',', '')), n = Number(text)
              setDraft(text)
              if (valid(text) && n >= lo && n <= hi && (!whole || Number.isInteger(n))) onChange(k, n)
            }}
            className="decision-value w-full min-w-0 bg-transparent outline-none" />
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
          {bad ? `Use ${whole ? 'a whole number' : money ? 'up to two decimal places' : 'a number'} from ${lo.toLocaleString()} to ${hi.toLocaleString()}.` : hint}
        </p>
      )}
    </div>
  )
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <details className="group decision-assumptions">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-medium [&::-webkit-details-marker]:hidden">
      {title}<ChevronDown size={16} aria-hidden className="text-faint transition-transform group-open:rotate-180" />
    </summary>
    <div className="decision-fields">{children}</div>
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
  convening: boolean
  onConvene: () => void
}

export default function BusinessPanel({ name, onName, inputs: i, onChange, comparing, active, onActive, onCopy, convening, onConvene }: Props) {
  const nameId = useId()
  const [category,setCategory] = useState<'sales'|'team'|'ads'>('sales')
  const live = outcome(i)
  const field = (k: Key, label: string, rest: Partial<FieldProps> = {}) => <Field key={`${active}-${k}`} k={k} label={label} value={i[k]} onChange={onChange} {...rest} />
  const lost = Math.round((1 - 1.1 ** -i.price_elasticity) * 100)
  const fromAds = outcome(i).demand - outcome({...i, daily_ad_spend: 0}).demand
  return (
    <section aria-labelledby={`${nameId}-h`} className="flex flex-col decision-editor" style={{ '--accent': planColor(comparing ? active : 'A') } as CSSProperties}>
      <div className="flex min-h-11 items-center justify-between">
        <h2 id={`${nameId}-h`} className="text-base font-medium">Business name</h2>
      </div>
      <label htmlFor={nameId} className="sr-only">Business name</label>
      <input id={nameId} value={name} maxLength={120} onChange={e => onName(e.target.value)} placeholder="Business name" autoComplete="organization"
        className="mb-4 h-11 rounded-full border border-line bg-panel px-4 text-[15px] placeholder:text-faint" />

      {comparing && (
        <div className="mb-4">
          <div role="group" aria-label="Plan to edit" className="grid grid-cols-2 gap-1 rounded-full bg-raised p-1">
            {(['A', 'B'] as const).map(p => (
              <button key={p} type="button" aria-pressed={active === p} onClick={() => onActive(p)}
                className={`flex h-9 items-center justify-center gap-2 rounded-full text-[13px] font-medium ${active === p ? 'bg-panel text-ink shadow-sm' : 'text-soft hover:text-ink'}`}>
                <span className="size-2.5 rounded-full" style={{ background: planColor(p) }} /> Edit Plan {p}
              </button>
            ))}
          </div>
          <button type="button" onClick={onCopy} className="mt-1 flex min-h-11 items-center gap-1.5 text-[13px] text-soft hover:text-ink">
            Copy Plan A to Plan B <ArrowRight size={14} aria-hidden />
          </button>
        </div>
      )}

      <div className="decision-impact">
        <span>Modeled daily profit</span>
        <strong className={live.net_daily_profit>=0?'text-good':'text-bad'}>{usd(live.net_daily_profit)}</strong>
        <div><span>{live.demand.toLocaleString()} sales</span><span>{live.workers} {live.workers===1?'worker':'workers'}</span></div>
      </div>
      <div className="decision-tabs" role="group" aria-label="Number categories">
        {([['sales','Pricing',Tags],['team','Team & rent',Users],['ads','Advertising',Megaphone]] as const).map(([key,label,Icon])=><button type="button" key={key} aria-pressed={category===key} onClick={()=>setCategory(key)}><Icon size={19} aria-hidden/>{label}</button>)}
      </div>
      {category==='sales' && <div className="decision-content">
        <h3>Price & sales</h3>
        <p>Set a test price. Your usual price and sales describe the baseline.</p>
        <div className="decision-fields">
          {field('avg_price','Average price',{unit:'$',slider:{min:.01,max:Math.max(1,i.baseline_price*2.5,i.avg_price),step:0.01}})}
          {field('baseline_price','Usual price',{unit:'$'})}
          {field('baseline_daily_demand','Daily sales at that price')}
          {field('unit_cost','Cost to make one sale',{unit:'$',hint:'Excludes rent and wages.'})}
        </div>
        <Section title="Demand assumption">
          {field('price_elasticity','Price sensitivity',{hint:`A 10% price rise would lose about ${lost}% of regulars in this model.`})}
        </Section>
      </div>}
      {category==='team' && <div className="decision-content">
        <h3>Team & operating costs</h3><p>Enter your wages, rent and the sales your team can handle.</p>
        <div className="decision-fields">
          {field('monthly_rent','Monthly rent',{unit:'$'})}
          {field('hourly_wage','Hourly wage',{unit:'$ /hr'})}
          {field('shift_hours','Shift length',{unit:'hours'})}
          {field('capacity_per_worker','Sales one worker can handle',{unit:'/day'})}
        </div>
      </div>}
      {category==='ads' && <div className="decision-content">
        <h3>Advertising budget</h3><p>Set the daily spend and adjust your estimate of its effectiveness.</p>
        <div className="decision-fields">
          {field('daily_ad_spend','Daily ad spend',{unit:'$',slider:{min:0,max:Math.max(200,i.daily_ad_spend),step:.01}})}
        </div>
        <Section title="Advertising assumption">
          {field('ad_sensitivity','Ad strength',{hint:`At this budget, the model estimates ${fromAds.toLocaleString()} additional ${fromAds===1?'sale':'sales'} a day at your current price.`})}
        </Section>
      </div>}
      <div className="sticky bottom-0 -mx-4 border-t border-line bg-bg px-4 pb-4 pt-3">
        <button type="button" onClick={onConvene} disabled={convening}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-cta font-semibold text-cta-ink transition-opacity hover:opacity-90 disabled:opacity-70">
          {convening ? <><LoaderCircle size={18} aria-hidden className="animate-spin" /> The board is meeting…</> : <><Gavel size={18} aria-hidden /> Convene 8-Bot Brief</>}
        </button>
      </div>
    </section>
  )
}
