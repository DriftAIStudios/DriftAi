import { Moon, Sun } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { askCoach, hasApi, simulateRemote } from './coach'
import ControlPanel from './ControlPanel'
import DiagnosticCard, { type Reading } from './DiagnosticCard'
import { DEFAULTS, RUNWAY_DAYS, simulate, usd } from './fallbackEngine'
import SimulationChart from './SimulationChart'
import type { Levers, Move, ScenarioId, Simulation } from './types'
import { gapTone, Pill, toneText } from './ui'

const SCENARIOS: { id: ScenarioId; name: string; title: string; brief: string }[] = [
  { id: 'cafe', name: 'Café Elasticity', title: 'Find the price that pays best.', brief: 'Every cup you sell needs someone to make it. Raise the price and customers leave. Lower it and you may need another barista.' },
  { id: 'supply', name: 'Supply Shock', title: 'Beans just got expensive.', brief: 'Each cup used to cost $1.10 to make. Now it costs $2.60. The dashed curve is the shop you had last week.' },
  { id: 'runway', name: 'Compound Runway', title: 'Today’s price decides next month’s crowd.', brief: `You have $3,000 and ${RUNWAY_DAYS} days. Prices under $5.50 win regulars every day, and prices over it lose them.` },
]

const keyOf = (s: ScenarioId, l: Levers) => `${s}:${l.price}:${l.adSpend}:${l.wage}`
const toMove = (s: Simulation): Move => ({ scenario: s.scenario, levers: s.levers, profit: s.profit, driftGap: s.driftGap, at: performance.now() + Math.random() })
const firstMoves = () => Object.fromEntries(SCENARIOS.map(({ id }) => [id, [toMove(simulate(id, DEFAULTS[id]))]])) as Record<ScenarioId, Move[]>

/** Instant local result, replaced by the API's answer for the same levers when one is configured. */
function useSimulation(scenario: ScenarioId, levers: Levers) {
  const key = keyOf(scenario, levers)
  const local = useMemo(() => simulate(scenario, levers), [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const [remote, setRemote] = useState<{ key: string; sim: Simulation } | null>(null)
  const [down, setDown] = useState(false)
  useEffect(() => {
    if (!hasApi) return
    const ctl = new AbortController()
    const timer = setTimeout(() => {
      simulateRemote({ scenario, levers }, ctl.signal).then(
        sim => { if (!ctl.signal.aborted) { setRemote({ key, sim }); setDown(false) } },
        () => { if (!ctl.signal.aborted) setDown(true) },
      )
    }, 50)
    return () => { clearTimeout(timer); ctl.abort() }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { sim: remote?.key === key ? remote.sim : local, down }
}

function Kpi({ label, value, className = '', children }: { label: string; value: string; className?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col bg-panel p-4 sm:p-5">
      <p className="text-[13px] text-soft">{label}</p>
      <p className={`num mt-2 text-[24px] font-medium leading-none transition-colors sm:text-[28px] ${className}`}>{value}</p>
      <div className="mt-2.5 text-xs text-faint">{children}</div>
    </div>
  )
}

export default function App() {
  const [scenario, setScenario] = useState<ScenarioId>('cafe')
  const [all, setAll] = useState(DEFAULTS)
  const [moves, setMoves] = useState(firstMoves)
  const [reading, setReading] = useState<Reading | null>(null)
  const [thinking, setThinking] = useState(false)
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')
  const asking = useRef<AbortController | null>(null)

  const levers = all[scenario]
  const { sim, down } = useSimulation(scenario, levers)
  const info = SCENARIOS.find(s => s.id === scenario)!
  const key = keyOf(scenario, levers)
  const tone = gapTone(sim.driftGap)

  const setLevers = useCallback((l: Levers) => setAll(a => ({ ...a, [scenario]: l })), [scenario])

  // A move counts once the sliders have rested for a moment.
  useEffect(() => {
    const t = setTimeout(() => setMoves(m => {
      const list = m[scenario], last = list[list.length - 1]
      return last && keyOf(scenario, last.levers) === key ? m : { ...m, [scenario]: [...list, toMove(simulate(scenario, levers))].slice(-5) }
    }), 600)
    return () => clearTimeout(t)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const stopAsking = () => { asking.current?.abort(); asking.current = null; setThinking(false) }
  const pick = (id: ScenarioId) => { if (id !== scenario) { stopAsking(); setReading(null); setScenario(id) } }
  const reset = () => { stopAsking(); setReading(null); setLevers(DEFAULTS[scenario]) }

  async function diagnose() {
    stopAsking()
    const ctl = (asking.current = new AbortController())
    setThinking(true)
    const history = moves[scenario].filter(m => keyOf(scenario, m.levers) !== key).map(({ levers, profit }) => ({ levers, profit }))
    try {
      const { diagnosis, note } = await askCoach({ scenario, levers, history }, ctl.signal)
      if (ctl.signal.aborted) return
      setReading({ diagnosis, note, levers, profit: sim.profit, driftGap: sim.driftGap })
      setThinking(false)
    } catch { /* replaced by a newer question, or the scenario changed */ }
  }

  function toggleTheme() {
    const next = light ? 'dark' : 'light'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem('drift-theme', next) } catch { /* private mode */ }
    setLight(!light)
  }

  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <div className="beam" aria-hidden />
      <div className="relative mx-auto max-w-[1280px] border-dashed border-rail min-[1300px]:border-x">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-4 py-2.5 sm:px-8">
          <p className="flex items-center gap-2 text-lg font-semibold tracking-[-0.03em]">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M2 19C6 19 7.5 6 12 6s6 8 10 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><circle cx="12" cy="6" r="2.6" fill="var(--you)" />
            </svg>
            Drift
          </p>
          <nav aria-label="Scenarios" className="order-last -mx-4 flex w-[calc(100%+2rem)] overflow-x-auto px-3 sm:order-none sm:mx-0 sm:w-auto sm:px-0">
            {SCENARIOS.map(s => (
              <button key={s.id} onClick={() => pick(s.id)} aria-pressed={s.id === scenario}
                className={`h-11 whitespace-nowrap px-2 text-[13px] transition-colors sm:px-3 sm:text-sm ${s.id === scenario ? 'font-medium text-ink underline decoration-you decoration-2 underline-offset-8' : 'text-soft hover:text-ink'}`}>{s.name}</button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Pill tone={tone}><span className="hidden lg:inline">Benchmark Mode</span><span className="lg:hidden">Gap</span><span className="num">{usd(sim.driftGap)}</span></Pill>
            <button onClick={toggleTheme} aria-label={light ? 'Use dark theme' : 'Use light theme'} className="-mr-2 grid size-11 place-items-center rounded-lg text-soft hover:text-ink">
              {light ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </header>

        <main className="px-4 pb-16 sm:px-8">
          <div key={scenario} className="rise py-9 sm:py-12">
            <h1 className="max-w-[18ch] text-balance text-[36px] font-medium leading-[1.04] tracking-[-0.04em] sm:text-[52px]">{info.title}</h1>
            <p className="mt-4 max-w-[58ch] text-base leading-relaxed text-soft">{info.brief}</p>
          </div>

          <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
            <div className="order-2 grid lg:order-none">
              <ControlPanel levers={levers} changed={key !== keyOf(scenario, DEFAULTS[scenario])} thinking={thinking} onChange={setLevers} onReset={reset} onDiagnose={diagnose} />
            </div>
            <div className="contents lg:flex lg:flex-col lg:gap-4">
              <div className="order-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line xl:grid-cols-4">
                <Kpi label={scenario === 'runway' ? 'Average daily profit' : 'Net daily profit'} value={usd(sim.profit)} className={sim.profit < 0 ? 'text-bad' : ''}>
                  {sim.runway
                    ? sim.runway.brokeOnDay ? <span className="text-bad">Out of cash on day {sim.runway.brokeOnDay}</span> : <>{usd(sim.runway.endCash)} after {RUNWAY_DAYS} days</>
                    : 'after wages, ads and rent'}
                </Kpi>
                <Kpi label={scenario === 'runway' ? 'Volume on day one' : 'Daily volume'} value={`${sim.cups} cups`}>{sim.baristas} {sim.baristas === 1 ? 'barista' : 'baristas'} on shift</Kpi>
                <Kpi label="Optimal profit" value={usd(sim.optimal.profit)}>at {usd(sim.optimal.price, 2)} a cup</Kpi>
                <Kpi label="Drift Gap" value={usd(sim.driftGap)} className={toneText[tone]}>{sim.driftGap > -5 ? 'at the peak' : 'below the best price'}</Kpi>
              </div>
              <section aria-label="Profit curve" className="order-1 flex-1 rounded-xl border border-line bg-panel p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="text-[15px] font-medium">Profit at every price</h2>
                  <p className="text-[13px] text-soft">
                    {scenario === 'supply' ? 'Solid is now, dashed is before the shock' : scenario === 'runway' ? `Average per day over ${RUNWAY_DAYS} days` : 'Each drop is one more barista on payroll'}
                  </p>
                </div>
                <SimulationChart sim={sim} />
              </section>
            </div>
          </div>

          <div className="mt-4">
            <DiagnosticCard reading={reading} thinking={thinking} moves={moves[scenario]} onApply={setLevers}
              stale={!!reading && keyOf(scenario, reading.levers) !== key} />
          </div>
          {down && <p className="mt-4 text-[13px] text-warn" role="status">The API could not be reached, so the numbers come from the built-in engine.</p>}
        </main>
      </div>
    </div>
  )
}
