import { ArrowLeft, ArrowRight, CheckCircle2, Cpu, Database, ShieldCheck } from 'lucide-react'
import DriftLogo from './DriftLogo.tsx'
import type { AppView } from './types.ts'

interface HowItWorksProps {
  onBack: () => void
  onNavigate: (view: AppView) => void
}

const API_ENDPOINTS = [
  ['GET', '/api/templates', 'Live in backend', 'Returns the 4 calibrated business templates and baseline inputs'],
  ['POST', '/api/simulate', 'Live in backend', 'Runs engine arithmetic, returns KPIs, labor cliffs, and curve points'],
  ['POST', '/api/compare', 'Live in backend', 'Computes Plan A vs. Plan B summaries and 6 delta metrics'],
  ['GET', '/api/bots', 'Live in backend', 'Lists all 8 advisory bots with role, focus, icon, and color'],
  ['POST', '/api/bots/chat', 'Live in backend', 'Auto-routes or addresses one bot, returns reply + quick_actions'],
  ['POST', '/api/decision-brief', 'Live in backend', 'Convenes all 7 specialists + Virtual CFO into a printable Memo'],
  ['GET/POST/PUT/DELETE', '/api/calendar', 'Client fallback ready', 'Persisted via localStorage until wired into backend/main.py'],
]

export default function HowItWorksPage({ onBack, onNavigate }: HowItWorksProps) {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur-md">
        <div className="arch-frame flex h-14 items-center justify-between px-5 sm:px-8">
          <div className="flex items-center gap-4">
            <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-[13px] text-soft transition-colors hover:text-ink">
              <ArrowLeft size={14} aria-hidden /> Back
            </button>
            <span className="h-4 w-px bg-line" aria-hidden />
            <DriftLogo size={18} />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('simulator')}
            className="inline-flex h-8 items-center gap-1.5 bg-cta px-3.5 text-[12.5px] font-medium text-cta-ink transition-opacity hover:opacity-90"
          >
            Open Simulator <ArrowRight size={13} aria-hidden />
          </button>
        </div>
      </header>

      <main className="arch-frame divide-y divide-line">
        {/* Intro */}
        <section className="px-5 py-14 sm:px-10 sm:py-16">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-brand-accent">Methodology &amp; Architecture</p>
          <h1 className="mt-3 max-w-[700px] text-[34px] font-medium leading-[1.1] tracking-[-0.03em] text-ink sm:text-[44px]">
            How Drift models your business without hallucinating a single dollar.
          </h1>
          <p className="mt-4 max-w-[640px] text-[15px] leading-relaxed text-soft">
            Drift pairs a deterministic unit-economics engine with an eight-bot executive board. Whether running offline in the browser or connected to FastAPI, every calculation produces identical numbers down to the cent.
          </p>
        </section>

        {/* Core Equations */}
        <section className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
          {[
            {
              step: '01 · Demand Function',
              title: 'Elasticity + Diminishing Ad Lift',
              formula: 'demand = round(base × (price / usual)^(-e) + k × √ad_spend)',
              desc: 'Regular customers respond to price via power-law elasticity (e). Ad spend lifts demand with square-root decay—each extra dollar brings fewer incremental buyers.',
            },
            {
              step: '02 · Staffing Cliffs',
              title: 'Whole-Worker Step Function',
              formula: 'workers = max(1, ceil(demand / capacity_per_worker))',
              desc: 'You cannot hire 0.15 of a barista or stylist. Rounding up creates sudden profit cliffs whenever a handful of extra sales pushes volume across a shift boundary.',
            },
            {
              step: '03 · Daily Profit',
              title: 'True Contribution After Every Cost',
              formula: 'net = revenue − (rent/30 + workers×shift + demand×unit_cost + ads)',
              desc: 'Net profit deducts fixed rent, full paid shifts, per-unit supplies, and daily ad budget—so growth that triggers an unprofitable shift is caught immediately.',
            },
            {
              step: '04 · The Drift Gap',
              title: 'Distance from the Search Optimum',
              formula: 'drift_gap = net_current − max(net(price))',
              desc: 'The engine sweeps prices in $0.05 increments up to 2.5× your usual price and surfaces both the theoretical best price and a practical ±10% next test.',
            },
          ].map(item => (
            <div key={item.step} className="p-6 sm:p-8">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.09em] text-faint">{item.step}</p>
              <h2 className="mt-2 text-[17px] font-medium text-ink">{item.title}</h2>
              <code className="mt-3 block overflow-x-auto border border-line bg-surface-1 px-3.5 py-2.5 font-mono text-[12px] text-brand-accent">
                {item.formula}
              </code>
              <p className="mt-3 text-[13.5px] leading-relaxed text-soft">{item.desc}</p>
            </div>
          ))}
        </section>

        {/* Three engineering pillars */}
        <section className="grid grid-cols-1 divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
          {[
            { icon: Cpu, title: 'Dual-Engine Parity', body: 'fallbackEngine.ts mirrors backend/engine.py exactly. The repository runs parity tests confirming every simulation, delta, and bot rule matches word for word.' },
            { icon: ShieldCheck, title: 'Verified AI Guardrails', body: 'When an LLM provider is configured on the backend, every number inside generated bot text is verified against engine JSON facts. Unverified text falls back to rules.' },
            { icon: Database, title: 'Offline-First Persistence', body: 'Plans, notes, and calendar events save automatically to localStorage. Setting VITE_API_URL connects seamlessly to FastAPI without losing offline responsiveness.' },
          ].map(({ icon: Icon, title, body }) => (
            <div key={title} className="p-6 sm:p-8">
              <Icon size={18} className="text-brand-accent" aria-hidden />
              <h3 className="mt-3 text-[15px] font-medium text-ink">{title}</h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-soft">{body}</p>
            </div>
          ))}
        </section>

        {/* Backend API Contract Table */}
        <section className="px-5 py-12 sm:px-10">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-faint">API Schema Contract</p>
          <h2 className="mt-2 text-[22px] font-medium tracking-[-0.02em] text-ink">Verified backend endpoints</h2>
          <p className="mt-1.5 text-[13.5px] text-soft">
            Checked directly against <code className="font-mono text-ink">backend/main.py</code> and <code className="font-mono text-ink">backend/models.py</code>.
          </p>
          <div className="mt-6 overflow-x-auto border border-line">
            <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-surface-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-faint">
                  <th className="px-4 py-3 font-normal">Method</th>
                  <th className="px-4 py-3 font-normal">Endpoint</th>
                  <th className="px-4 py-3 font-normal">Status</th>
                  <th className="px-4 py-3 font-normal">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {API_ENDPOINTS.map(([method, path, status, purpose]) => {
                  const isLive = status.startsWith('Live')
                  return (
                    <tr key={path} className="hover:bg-surface-1">
                      <td className="px-4 py-3 font-mono text-[11.5px] text-brand-accent">{method}</td>
                      <td className="px-4 py-3 font-mono text-[12px] text-ink">{path}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10.5px] ${isLive ? 'border-peak/40 bg-good-bg text-peak' : 'border-warn/40 bg-warn-bg text-warn'}`}>
                          {isLive && <CheckCircle2 size={10} aria-hidden />}
                          {status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-soft">{purpose}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  )
}
