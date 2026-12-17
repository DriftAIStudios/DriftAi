import { Moon, Sun } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as api from './api.ts'
import BotBoardDock from './BotBoardDock.tsx'
import BusinessPanel from './BusinessPanel.tsx'
import CompareStrip from './CompareStrip.tsx'
import DecisionBriefModal, { type Brief } from './DecisionBriefModal.tsx'
import { BOTS } from './fallbackBots.ts'
import * as engine from './fallbackEngine.ts'
import { Alerts, KpiStrip, cardValues, type Flash } from './KpiStrip.tsx'
import { MoneyFlow, SalesSwing } from './MoneyCharts.tsx'
import SimulationChart from './SimulationChart.tsx'
import type { BotId, BusinessType, Comparison, Inputs, PlanKey, Plans, QuickAction, Simulation, Template } from './types.ts'
import { Pill, gapTone, gapUnclear, usd } from './ui.tsx'

const SHORT_NAME: Partial<Record<BusinessType, string>> = { cafe: 'Café', retail_shop: 'Retail Shop', salon_service: 'Salon / Service', fitness_studio: 'Fitness Studio' }
const LINK_TEXT: Record<api.Link, string> = {
  'built-in': 'Using the built-in engine and bots.', connected: 'Connected to the Drift server.', lost: 'Cannot reach the Drift server, so the built-in engine is answering.',
}

interface Doc { name: string; type: BusinessType; plans: Plans; comparing: boolean; active: PlanKey }
interface Results { A: Simulation; B: Simulation; comparison: Comparison }

const isInputs = (x: unknown): x is Inputs => !!x && (Object.keys(engine.LIMITS) as (keyof Inputs)[]).every(k => {
  const v = (x as Inputs)[k]
  return typeof v === 'number' && v >= engine.LIMITS[k][0] && v <= engine.LIMITS[k][1]
})
function load(): Doc {
  const inputs = engine.TEMPLATES[0].inputs
  const fresh: Doc = { name: 'My Café', type: 'cafe', plans: { A: inputs, B: inputs }, comparing: false, active: 'A' }
  try {
    const old = JSON.parse(localStorage.getItem('drift-plans') ?? 'null') as Doc | null
    return old && typeof old.name === 'string' && isInputs(old.plans?.A) && isInputs(old.plans?.B) && (old.active === 'A' || old.active === 'B') ? { ...fresh, ...old } : fresh
  } catch { return fresh }
}
const solve = (p: Plans): Results => ({ A: engine.simulate(p.A), B: engine.simulate(p.B), comparison: engine.compare(p.A, p.B) })

export default function App() {
  const [doc, setDoc] = useState(load)
  const local = useMemo(() => solve(doc.plans), [doc.plans])
  const [remote, setRemote] = useState<{ plans: Plans; results: Partial<Results> } | null>(null)
  const results: Results = remote?.plans === doc.plans ? { ...local, ...remote.results } : local
  const [past, setPast] = useState<{ plans: Plans; type: BusinessType }[]>([])
  const [templates, setTemplates] = useState<Template[]>(engine.TEMPLATES)
  const [bots, setBots] = useState(BOTS)
  const [flash, setFlash] = useState<Flash>({ n: 0, changed: new Set() })
  const [dockOpen, setDockOpen] = useState(true)
  const [convening, setConvening] = useState(false)
  const [brief, setBrief] = useState<Brief | null>(null)
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')
  const link = useSyncExternalStore(api.onLink, api.getLink)

  const { plans, type, comparing } = doc, active = comparing ? doc.active : 'A'
  const inputs = plans[active], sim = results[active]
  const business = doc.name.trim() || 'My business'

  useEffect(() => { void api.getTemplates().then(setTemplates); void api.getBots().then(setBots) }, [])
  useEffect(() => { try { localStorage.setItem('drift-plans', JSON.stringify(doc)) } catch { /* private browsing */ } }, [doc])

  // The server gets one request 50 ms after the last change, and a newer change cancels it. Until it answers, the screen shows the
  // built-in engine's result for the same inputs, so the curve follows the slider. Both engines give identical numbers.
  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      Promise.all([api.simulate('A', type, plans.A, stop.signal), comparing ? api.simulate('B', type, plans.B, stop.signal) : null, comparing ? api.compare(type, plans, stop.signal) : null])
        .then(([A, B, comparison]) => setRemote({ plans, results: { A, ...(B && { B }), ...(comparison && { comparison }) } }), () => { /* cancelled by a newer change */ })
    }, 50)
    return () => { clearTimeout(timer); stop.abort() }
  }, [plans, type, comparing])

  const edited = useRef(false)
  // Store a plan only once the owner has changed it and then left it alone for a moment.
  useEffect(() => {
    if (!edited.current) return
    const timer = setTimeout(() => { edited.current = false; void api.savePlan(active, type, plans[active]) }, 1500)
    return () => clearTimeout(timer)
  }, [plans, type, active])

  // One undo step per action. Dragging or typing in one field counts as a single step.
  const last = useRef({ what: '', when: 0 })
  const edit = useCallback((what: string, change: (d: Doc) => Doc) => {
    const now = Date.now(), same = what === last.current.what && now - last.current.when < 1000
    last.current = { what, when: now }
    edited.current = true
    if (!same) setPast(p => [...p.slice(-49), { plans: doc.plans, type: doc.type }])
    setDoc(change)
  }, [doc.plans, doc.type])
  const merge = (changes: Partial<Inputs>) => (d: Doc): Doc => ({ ...d, plans: { ...d.plans, [active]: { ...d.plans[active], ...changes } } })

  function undo() {
    last.current.what = ''
    setDoc(d => ({ ...d, ...past[past.length - 1] }))
    setPast(p => p.slice(0, -1))
  }
  function applyAction(a: QuickAction) {
    const before = cardValues(sim), after = cardValues(engine.simulate({ ...inputs, ...a.suggested_inputs }))
    setFlash(f => ({ n: f.n + 1, changed: new Set(Object.keys(after).filter(k => after[k] !== before[k])) }))
    edit(`action ${a.label} ${Date.now()}`, merge(a.suggested_inputs))
  }
  const ask = (bot: BotId | 'auto', message: string) => api.chat(bot, message, business, type, inputs, engine.summary(sim))

  async function convene() {
    setConvening(true)
    const pair = (k: PlanKey): [Inputs, ReturnType<typeof engine.summary>] => [plans[k], engine.summary(results[k])]
    const memo = await api.brief(business, type, pair('A'), comparing ? pair('B') : undefined)
    setConvening(false)
    setBrief({ memo, business, about: comparing ? 'Plan B against Plan A' : 'current plan', date: new Date() })
  }
  function toggleTheme() {
    const theme = light ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('drift-theme', theme) } catch { /* private browsing */ }
    setLight(!light)
  }

  const pill = (on: boolean) => `h-9 shrink-0 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium pointer-coarse:h-11 ${on ? 'bg-raised text-ink' : 'text-soft hover:text-ink'}`
  return (
    <div className="flex min-h-dvh flex-col xl:h-dvh">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-panel px-4 py-2">
        <h1 className="flex h-11 items-center gap-2 text-lg font-semibold tracking-tight">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" strokeLinecap="round" strokeWidth="2.25" aria-hidden><path d="M3 19C7 19 8 6 12.5 6S17 14 21 14" stroke="var(--plan-a)" /><circle cx="12.5" cy="6" r="2.5" fill="var(--peak)" /></svg>
          Drift
        </h1>
        <div role="group" aria-label="Start from an example business" className="scroll-thin order-last -mx-1 flex w-full gap-0.5 overflow-x-auto px-1 lg:order-none lg:w-auto">
          {templates.map(t => (
            <button key={t.business_type} type="button" aria-pressed={type === t.business_type} className={pill(type === t.business_type)}
              onClick={() => edit('template', d => ({ ...d, type: t.business_type, plans: { A: t.inputs, B: t.inputs }, name: /^My (Café|Shop|Salon|Studio)$/.test(d.name) ? ({ cafe: 'My Café', retail_shop: 'My Shop', salon_service: 'My Salon', fitness_studio: 'My Studio' } as Record<string, string>)[t.business_type] ?? d.name : d.name }))}>
              {SHORT_NAME[t.business_type] ?? t.name}
            </button>
          ))}
          <button type="button" aria-pressed={type === 'other'} className={pill(type === 'other')} title="Keeps the numbers you have entered" onClick={() => edit('template', d => ({ ...d, type: 'other' }))}>Other</button>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden sm:block"><Pill tone={gapTone(sim)}>
            <span className="num">{gapUnclear(sim) ? 'Best price unclear' : gapTone(sim) === 'good' ? 'At your best price' : `${usd(-sim.drift_gap)} a day left on the table`}</span>
          </Pill></span>
          <div role="group" aria-label="View" className="flex rounded-lg border border-line p-0.5">
            {[false, true].map(c => (
              <button key={String(c)} type="button" aria-pressed={comparing === c} onClick={() => setDoc(d => ({ ...d, comparing: c, active: c ? 'B' : 'A' }))}
                className={`h-8 rounded-md px-2.5 text-[13px] font-medium pointer-coarse:h-10 ${comparing === c ? 'bg-raised text-ink' : 'text-soft hover:text-ink'}`}>{c ? 'Compare A vs. B' : 'Single Plan'}</button>
            ))}
          </div>
          <button type="button" onClick={toggleTheme} aria-label={light ? 'Use dark mode' : 'Use light mode'} className="grid size-11 place-items-center rounded-lg text-soft hover:text-ink">{light ? <Moon size={18} /> : <Sun size={18} />}</button>
        </div>
      </header>

      <div className={`grid min-h-0 flex-1 lg:grid-cols-[300px_minmax(0,1fr)] ${dockOpen ? 'xl:grid-cols-[310px_minmax(0,1fr)_370px]' : 'xl:grid-cols-[310px_minmax(0,1fr)_60px]'}`}>
        <main className="scroll-thin flex min-w-0 flex-col gap-3 p-3 sm:p-4 lg:col-start-2 lg:row-start-1 xl:overflow-y-auto">
          {comparing && (
            <p className="flex items-center gap-2 text-[13px] text-soft"><span className="size-2.5 rounded-full" style={{ background: active === 'A' ? 'var(--plan-a)' : 'var(--plan-b)' }} />Showing Plan {active}, the one you are editing</p>
          )}
          <KpiStrip m={sim} flash={flash} />
          <Alerts m={sim} />
          {comparing && <CompareStrip delta={results.comparison.delta} />}
          <section aria-labelledby="curve" className="rounded-xl border border-line bg-panel p-4">
            <h2 id="curve" className="mb-3 font-semibold">Daily profit at every price</h2>
            <SimulationChart active={active} plans={(comparing ? ['A', 'B'] as const : ['A'] as const).map(key => ({ key, price: plans[key].avg_price, usualPrice: plans[key].baseline_price, sensitivity: plans[key].price_elasticity, sim: results[key] }))} />
          </section>
          <div className="@container">
            <div className="grid gap-3 @min-[620px]:grid-cols-2">
              <MoneyFlow m={sim} ads={inputs.daily_ad_spend} />
              <SalesSwing inputs={inputs} demand={sim.demand} />
            </div>
          </div>
        </main>
        <aside className="scroll-thin border-line bg-panel px-4 pt-2 max-lg:border-t lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:border-r xl:row-span-1 xl:overflow-y-auto">
          <BusinessPanel name={doc.name} onName={name => setDoc(d => ({ ...d, name }))} inputs={inputs} onChange={(k, v) => edit(`${active} ${k}`, merge({ [k]: v }))}
            comparing={comparing} active={active} onActive={p => setDoc(d => ({ ...d, active: p }))} onCopy={() => edit(`copy ${Date.now()}`, d => ({ ...d, plans: { A: d.plans.A, B: d.plans.A } }))}
            onUndo={past.length ? undo : undefined} convening={convening} onConvene={() => void convene()} />
        </aside>
        <aside className="min-w-0 border-line bg-panel max-xl:border-t lg:col-start-2 xl:col-start-3 xl:row-start-1 xl:min-h-0 xl:border-l">
          <BotBoardDock bots={bots} open={dockOpen} onOpen={setDockOpen} inputs={inputs} planName={comparing ? `Plan ${active}` : 'your plan'} ask={ask} onAction={applyAction} status={LINK_TEXT[link]} />
        </aside>
      </div>
      {brief && <DecisionBriefModal brief={brief} bots={bots} onClose={() => setBrief(null)} />}
    </div>
  )
}
