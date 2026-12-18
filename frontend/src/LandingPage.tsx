import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  FileText,
  Gavel,
  LineChart,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Sparkles,
  Sun,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { getLink, onLink, type Link } from './api'
import {
  CartesianGrid,
  Line,
  LineChart as ReLineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import BotConstellation from './BotConstellation.tsx'
import { useAuth, UserAvatar } from './auth.tsx'
import DriftLogo from './DriftLogo.tsx'
import * as engine from './fallbackEngine.ts'
import type { AppView, Bot, BotId, BusinessType, Simulation, Template } from './types.ts'
import { usd } from './ui.tsx'

interface LandingPageProps {
  templates: Template[]
  bots: Bot[]
  sim: Simulation
  light: boolean
  onToggleTheme: () => void
  onStart: (preset?: BusinessType, targetBot?: BotId) => void
  onNavigate: (view: AppView) => void
  linkStatus?: 'live' | 'offline' | 'reconnecting'
}

type ModuleTab = 'simulator' | 'board' | 'brief' | 'calendar'

const PRESET_META: Partial<Record<BusinessType, { label: string; tag: string; note: string }>> = {
  cafe: { label: 'Café / Bakery', tag: 'High frequency', note: 'Cup margins, rush-hour staffing cliffs' },
  retail_shop: { label: 'Retail Shop', tag: 'Unit economics', note: 'Inventory COGS & foot-traffic ads' },
  salon_service: { label: 'Salon / Service', tag: 'Capacity bound', note: 'Chair utilization & sticky regulars' },
  fitness_studio: { label: 'Fitness Studio', tag: 'Fixed-cost heavy', note: 'Rent leverage & class capacity' },
}

const MODULES: Record<ModuleTab, { label: string; icon: typeof LineChart; headline: string; copy: string; bullets: string[]; metricLabel: string; metricValue: string }> = {
  simulator: {
    label: 'Simulator',
    icon: LineChart,
    headline: 'Stress-test every price, shift, and ad dollar before committing.',
    copy: 'Drag live sliders to model power-law price elasticity, diminishing ad returns, and discrete whole-worker hiring cliffs. Compare Plan A directly against Plan B with exact deltas.',
    bullets: ['4 calibrated business presets + custom mode', 'Recharts profit curve with labor-cliff zones', 'Instant Plan A vs. Plan B side-by-side comparison'],
    metricLabel: 'Engine Parity',
    metricValue: '100% deterministic',
  },
  board: {
    label: '8-Bot Board',
    icon: MessageSquare,
    headline: 'Seven specialists and a decisive Virtual CFO, grounded in your numbers.',
    copy: 'Auto-route any question or speak directly to Finance, Analyst, Marketing, Operations, Risk, Supply Chain, or CX. Every reply returns clickable one-tap input changes.',
    bullets: ['Auto-routing across 8 executive personas', 'Interactive quick_actions modify the live model', 'LLM number-verification rejects hallucinated figures'],
    metricLabel: 'Specialists',
    metricValue: '7 + Virtual CFO',
  },
  brief: {
    label: 'Decision Brief',
    icon: FileText,
    headline: 'Turn raw simulations into a printable boardroom memo.',
    copy: 'Convene all eight bots simultaneously for a structured verdict (Approve, Revise, or Caution), top hidden risk category, monthly upside estimate, and a three-step test plan.',
    bullets: ['Print / Save PDF ready layout via window.print()', 'Surfaces disagreements settled by net profit', '1-click Schedule Action Steps to Calendar'],
    metricLabel: 'Output Format',
    metricValue: 'Printable Memo',
  },
  calendar: {
    label: 'Calendar',
    icon: CalendarDays,
    headline: 'Map pricing tests, payroll runs, and rent against real cash flow.',
    copy: 'Switch between month grid and agenda views. Track color-coded inflows, payroll, rent, suppliers, marketing budgets, and decision milestones with live net cash-flow impact.',
    bullets: ['Color-coded cash-flow categories & net strip', '1-click Schedule to Calendar from Simulator & Brief', 'Instant localStorage persistence + API ready'],
    metricLabel: 'Views',
    metricValue: 'Month + Agenda',
  },
}

/** Crisp SVG arc gauge for the 3-column intelligence strip. */
function UtilizationGauge({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct))
  const r = 56
  const circ = Math.PI * r
  const offset = circ - (clamped / 100) * circ
  const color = clamped > 90 ? 'var(--bad)' : clamped > 80 ? 'var(--warn)' : 'var(--peak)'
  return (
    <div className="flex flex-col items-center justify-center py-2">
      <svg viewBox="0 0 140 82" className="w-[180px]" aria-label={`Worker utilization ${clamped}%`}>
        <path
          d="M 14 70 A 56 56 0 0 1 126 70"
          fill="none"
          stroke="var(--rail)"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <path
          d="M 14 70 A 56 56 0 0 1 126 70"
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className="transition-all duration-500"
        />
        <text x="70" y="61" textAnchor="middle" fill="var(--ink)" fontSize="24" fontWeight="600" fontFamily="var(--font-mono)">
          {clamped}%
        </text>
        <text x="70" y="76" textAnchor="middle" fill="var(--faint)" fontSize="12" fontFamily="var(--font-mono)" letterSpacing="0.08em">
          CAPACITY LOAD
        </text>
      </svg>
    </div>
  )
}

export default function LandingPage({ templates, bots, sim, light, onToggleTheme, onStart, onNavigate }: LandingPageProps) {
  const [moduleTab, setModuleTab] = useState<ModuleTab>('simulator')
  const activeModule = MODULES[moduleTab]

  // Build comparative preview data for the framed preview & 3-column multi-line chart
  const preview = useMemo(() => {
    const base = templates[0]?.inputs ?? engine.TEMPLATES[0].inputs
    const simA = engine.simulate(base)
    const simB = engine.simulate({ ...base, avg_price: simA.optimal_price, daily_ad_spend: Math.max(0, base.daily_ad_spend - 10) })
    const map = new Map<number, { price: number; planA: number; planB: number }>()
    for (const p of simA.curve_points) {
      if (p.price >= base.baseline_price * 0.6 && p.price <= base.baseline_price * 1.9) {
        map.set(p.price, { price: p.price, planA: p.net_profit, planB: p.net_profit })
      }
    }
    for (const p of simB.curve_points) {
      const existing = map.get(p.price)
      if (existing) existing.planB = p.net_profit
    }
    return {
      rows: [...map.values()].sort((a, b) => a.price - b.price),
      simA,
      simB,
      base,
    }
  }, [templates])

  const { user, signOut } = useAuth()
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [linkStatus, setLinkStatus] = useState<Link>(() => getLink())

  useEffect(() => onLink(() => setLinkStatus(getLink())), [])
  useEffect(() => {
    if (!mobileMenuOpen && !profileMenuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMobileMenuOpen(false); setProfileMenuOpen(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileMenuOpen, profileMenuOpen])

  const utilPct = Math.round(sim.worker_utilization * 100)
  const driftGapAbs = Math.abs(sim.drift_gap)

  useEffect(() => {
    const sections = Array.from(document.querySelectorAll('section'))
    sections.forEach((el, idx) => {
      if (idx === 0) return
      el.classList.add('drift-reveal')
    })

    const io = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            io.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -48px 0px' }
    )
    sections.forEach((el, idx) => { if (idx > 0) io.observe(el) })

    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0
      document.documentElement.style.setProperty('--scroll-progress', String(ratio))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      io.disconnect()
      window.removeEventListener('scroll', onScroll)
    }
  }, [])


  return (
    <div className="min-h-dvh bg-bg text-ink">
      <div className="drift-progress" aria-hidden="true" />
      {/* Slim top announcement bar */}
      <div className="border-b border-line bg-surface-1 px-4 py-2 text-center text-[12px] text-soft">
        <span className="inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-mono text-[12px] uppercase tracking-[0.08em] text-brand-accent">
            <Sparkles size={11} aria-hidden /> Drift v2
          </span>
          <span className="text-faint">|</span>
          <span>Exact backend parity · 8-Bot Executive Board · Cash-Flow Calendar</span>
          <button
            type="button"
            onClick={() => onNavigate('how-it-works')}
            className="inline-flex items-center gap-1 font-medium text-ink underline-offset-4 hover:underline"
          >
            Read architecture <ArrowRight size={12} aria-hidden />
          </button>
        </span>
      </div>

      {/* Sticky minimal navbar */}
      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur-md">
        <div className="arch-frame flex h-14 items-center justify-between px-5 sm:px-8">
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} className="focus-visible:outline-none">
            <DriftLogo size={22} />
          </button>
          <nav aria-label="Primary" className="hidden items-center gap-6 text-[13px] text-soft md:flex">
            <button type="button" onClick={() => onNavigate('how-it-works')} className="transition-colors hover:text-ink">How it works</button>
            <button type="button" onClick={() => onStart()} className="transition-colors hover:text-ink">Simulator</button>
            <a href="#board-network" className="transition-colors hover:text-ink">Advisory Board</a>
            <button type="button" onClick={() => onNavigate('calendar')} className="transition-colors hover:text-ink">Calendar</button>
          </nav>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}
              className="grid size-8 place-items-center border border-line bg-surface-1 text-soft transition-colors hover:border-rail hover:text-ink"
            >
              {light ? <Moon size={14} /> : <Sun size={14} />}
            </button>
            <span
              className={`hidden items-center gap-1.5 border px-2 py-1 font-mono text-[12px] sm:inline-flex ${
                linkStatus === 'live'
                  ? 'border-peak/30 bg-good-bg text-peak'
                  : linkStatus === 'reconnecting'
                    ? 'border-warn/30 bg-warn-bg text-warn'
                    : 'border-line bg-surface-1 text-faint'
              }`}
              title={
                linkStatus === 'live'
                  ? 'Connected to live Drift API'
                  : linkStatus === 'reconnecting'
                    ? 'Connecting to Drift API'
                    : 'Using local fallback engine'
              }
            >
              <span className={`size-1.5 rounded-full ${linkStatus === 'live' ? 'bg-peak' : linkStatus === 'reconnecting' ? 'bg-warn' : 'bg-faint'}`} />
              {linkStatus === 'live' ? 'Live' : linkStatus === 'reconnecting' ? 'Connecting' : 'Offline'}
            </span>
            {user ? (
              <div className="relative hidden sm:block">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen(o => !o)}
                  aria-expanded={profileMenuOpen}
                  aria-label="Account menu"
                  className="inline-flex h-8 items-center gap-2 border border-line bg-surface-1 pl-1.5 pr-2.5 text-[12.5px] text-ink transition-colors hover:border-rail"
                >
                  <UserAvatar user={user} size={20} />
                  <span className="max-w-[96px] truncate">{user.name}</span>
                </button>
                {profileMenuOpen && (
                  <div className="pop absolute right-0 top-10 z-50 w-56 border border-rail bg-surface-1 p-1.5 shadow-xl">
                    <div className="border-b border-line px-2.5 py-2">
                      <p className="truncate text-[13px] font-medium text-ink">{user.name}</p>
                      {user.email && <p className="truncate text-[12px] text-faint">{user.email}</p>}
                      <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.06em] text-soft">
                        {user.provider === 'google'
                          ? user.verified
                            ? 'Google · Verified'
                            : 'Google · Local token'
                          : user.provider === 'email-local'
                            ? 'Local preview'
                            : 'Guest session'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setProfileMenuOpen(false); onStart() }}
                      className="mt-1 flex h-9 w-full items-center gap-2 px-2.5 text-left text-[12.5px] text-soft transition-colors hover:bg-surface-2 hover:text-ink"
                    >
                      Open Simulator
                    </button>
                    <button
                      type="button"
                      onClick={() => { setProfileMenuOpen(false); signOut() }}
                      className="flex h-9 w-full items-center gap-2 px-2.5 text-left text-[12.5px] text-bad transition-colors hover:bg-bad-bg"
                    >
                      <LogOut size={13} aria-hidden /> Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('signin')}
                className="hidden h-8 items-center border border-line bg-surface-1 px-3 text-[12.5px] font-medium text-soft transition-colors hover:border-rail hover:text-ink sm:inline-flex"
              >
                Sign in
              </button>
            )}
            <button
              type="button"
              onClick={() => onStart()}
              className="hidden h-8 items-center gap-1.5 bg-cta px-3.5 text-[12.5px] font-medium text-cta-ink transition-opacity hover:opacity-90 sm:inline-flex"
            >
              Start Now <ArrowRight size={13} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(o => !o)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label="Open navigation menu"
              className="grid size-9 place-items-center border border-line bg-surface-1 text-ink transition-colors hover:border-rail md:hidden"
            >
              {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav
            id="mobile-nav-drawer"
            aria-label="Mobile navigation"
            className="border-t border-line bg-bg px-5 py-3 md:hidden"
          >
            <div className="flex flex-col gap-1 text-[14px]">
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onNavigate('how-it-works') }}
                className="flex h-11 items-center justify-between border-b border-line text-left text-soft hover:text-ink"
              >
                How it works <ArrowRight size={14} aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onStart() }}
                className="flex h-11 items-center justify-between border-b border-line text-left text-soft hover:text-ink"
              >
                Simulator <ArrowRight size={14} aria-hidden />
              </button>
              <a
                href="#board-network"
                onClick={() => setMobileMenuOpen(false)}
                className="flex h-11 items-center justify-between border-b border-line text-soft hover:text-ink"
              >
                Advisory Board <ArrowRight size={14} aria-hidden />
              </a>
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onNavigate('calendar') }}
                className="flex h-11 items-center justify-between text-left text-soft hover:text-ink"
              >
                Calendar <ArrowRight size={14} aria-hidden />
              </button>
              {user ? (
                <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-3">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <UserAvatar user={user} size={28} />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-ink">{user.name}</span>
                      <span className="block truncate text-[12px] text-faint">
                        {user.email || (user.provider === 'guest' ? 'Guest session' : 'Local preview')}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => { setMobileMenuOpen(false); signOut() }}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 border border-line px-2.5 text-[12px] text-bad hover:bg-bad-bg"
                  >
                    <LogOut size={13} aria-hidden /> Sign out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => { setMobileMenuOpen(false); onNavigate('signin') }}
                  className="mt-2 flex h-10 w-full items-center justify-center border border-rail bg-surface-1 text-[13px] font-medium text-ink"
                >
                  Sign in
                </button>
              )}
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onStart() }}
                className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 bg-cta text-[13px] font-medium text-cta-ink"
              >
                Start Now <ArrowRight size={14} aria-hidden />
              </button>
            </div>
          </nav>
        )}
      </header>

      {/* Main centered architectural frame */}
      <main className="arch-frame">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-line px-5 pb-16 pt-16 sm:px-10 sm:pb-20 sm:pt-24">
          {/* Restrained ambient radial glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-28 left-1/2 h-[380px] w-[720px] -translate-x-1/2 rounded-full opacity-20 blur-[110px]"
            style={{ background: 'radial-gradient(circle, var(--brand-accent) 0%, transparent 70%)' }}
          />
          <div className="relative mx-auto max-w-[780px] text-center">
            <p className="drift-rise inline-flex items-center gap-2 border border-line bg-surface-1 px-3 py-1 font-mono text-[12px] uppercase tracking-[0.09em] text-soft">
              <span className="size-1.5 rounded-full bg-brand-accent" />
              Unit Economics &amp; Decision Intelligence
            </p>
            <h1 className="drift-rise drift-rise-1 mt-6 text-[38px] font-medium leading-[1.08] tracking-[-0.035em] text-ink sm:text-[58px]">
              Stop guessing the margin between your price and profit.
            </h1>
            <p className="drift-rise drift-rise-2 mx-auto mt-5 max-w-[580px] text-[15.5px] leading-relaxed text-soft sm:text-[17px]">
              Model pricing elasticity, discrete hiring cliffs, and ad fatigue in real time—then pressure-test every move with an eight-bot executive board.
            </p>
            <div className="drift-rise drift-rise-3 mt-8 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onStart()}
                className="inline-flex h-11 items-center gap-2 bg-cta px-6 text-[14px] font-medium text-cta-ink transition-opacity hover:opacity-90"
              >
                Start Now <ArrowRight size={15} aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('how-it-works')}
                className="inline-flex h-11 items-center gap-2 border border-rail bg-surface-1 px-5 text-[14px] font-medium text-ink transition-colors hover:bg-surface-2"
              >
                How Drift Works
              </button>
            </div>
          </div>

          {/* Framed Live App Preview */}
          <div className="drift-rise drift-rise-3 mx-auto mt-14 max-w-[980px] border border-line bg-surface-1 shadow-[0_24px_80px_rgb(0_0_0/0.6)]">
            <div className="flex items-center justify-between border-b border-line bg-surface-2 px-4 py-2.5 text-[12px] font-mono text-faint">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full border border-rail" />
                <span className="size-2 rounded-full border border-rail" />
                <span className="size-2 rounded-full border border-rail" />
                <span className="ml-2 text-soft">drift.local / simulator / café-baseline</span>
              </div>
              <span className="hidden text-peak sm:inline">● LIVE ENGINE PARITY</span>
            </div>
            <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-[1fr_260px] md:divide-x md:divide-y-0">
              <div className="p-5">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-faint">Daily Profit Curve</p>
                    <p className="mt-0.5 text-[15px] font-medium text-ink">Current plan vs. optimal pricing peak</p>
                  </div>
                  <div className="flex items-center gap-4 font-mono text-[12px]">
                    <span className="flex items-center gap-1.5 text-soft"><span className="size-2 rounded-full bg-ink" /> Plan A ({usd(preview.base.avg_price)})</span>
                    <span className="flex items-center gap-1.5 text-peak"><span className="size-2 rounded-full bg-peak" /> Optimal ({usd(preview.simA.optimal_price)})</span>
                  </div>
                </div>
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ReLineChart data={preview.rows} margin={{ top: 8, right: 12, bottom: 2, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--line)" />
                      <XAxis dataKey="price" tickFormatter={v => usd(Number(v), 0)} tick={{ fill: 'var(--faint)', fontSize: 11 }} axisLine={{ stroke: 'var(--line)' }} tickLine={false} />
                      <YAxis tickFormatter={v => usd(Number(v), 0)} tick={{ fill: 'var(--faint)', fontSize: 11 }} axisLine={false} tickLine={false} width={54} />
                      <ReferenceLine y={0} stroke="var(--rail)" strokeDasharray="4 4" />
                      <Tooltip
                        contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--rail)', borderRadius: 0, fontSize: 12 }}
                        formatter={(val: unknown) => [usd(Number(val)), 'Daily profit']}
                        labelFormatter={lbl => `Price ${usd(Number(lbl))}`}
                      />
                      <Line type="monotone" dataKey="planA" stroke="var(--ink)" strokeWidth={2} dot={false} isAnimationActive={false} />
                      <ReferenceDot x={preview.simA.optimal_price} y={preview.simA.optimal_daily_profit} r={4.5} fill="var(--peak)" stroke="var(--surface-1)" strokeWidth={2} />
                    </ReLineChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="flex flex-col divide-y divide-line bg-surface-1 text-[13px]">
                <div className="p-4">
                  <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-faint">Net Daily Profit</p>
                  <p className="num mt-1 text-2xl font-semibold text-ink">{usd(preview.simA.net_daily_profit)}</p>
                  <p className="mt-0.5 font-mono text-[12px] text-soft">{usd(preview.simA.monthly_net_profit, 0)} / mo</p>
                </div>
                <div className="p-4">
                  <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-faint">Drift Gap</p>
                  <p className="num mt-1 text-xl font-semibold text-warn">{usd(preview.simA.drift_gap)}</p>
                  <p className="mt-0.5 text-[12px] text-soft">per day below model peak</p>
                </div>
                <div className="p-4">
                  <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-faint">Staffing Load</p>
                  <p className="num mt-1 text-xl font-semibold text-ink">{preview.simA.workers_needed} workers</p>
                  <p className="mt-0.5 text-[12px] text-soft">{Math.round(preview.simA.worker_utilization * 100)}% capacity utilized</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Horizontal Presets Strip */}
        <section className="border-b border-line bg-surface-1">
          <div className="border-b border-line px-5 py-3 font-mono text-[12px] uppercase tracking-[0.1em] text-faint sm:px-8">
            Start from a calibrated business preset
          </div>
          <div className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
            {templates.map(t => {
              const meta = PRESET_META[t.business_type]
              const presetSim = engine.simulate(t.inputs)
              return (
                <button
                  key={t.business_type}
                  type="button"
                  onClick={() => onStart(t.business_type)}
                  className="group flex flex-col justify-between p-5 text-left transition-colors hover:bg-surface-2 sm:p-6"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] uppercase tracking-[0.08em] text-faint">{meta?.tag ?? 'Template'}</span>
                      <ArrowRight size={13} className="text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
                    </div>
                    <h2 className="mt-2.5 text-[15px] font-medium text-ink">{meta?.label ?? t.name}</h2>
                    <p className="mt-1 text-[12.5px] leading-snug text-soft">{meta?.note ?? `Unit: ${t.unit}`}</p>
                  </div>
                  <div className="mt-5 flex items-baseline justify-between border-t border-line pt-3 font-mono text-[12px]">
                    <span className="text-faint">Base {usd(t.inputs.avg_price)}</span>
                    <span className={presetSim.net_daily_profit >= 0 ? 'text-peak' : 'text-bad'}>
                      {usd(presetSim.net_daily_profit, 0)}/day
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </section>

        {/* 8-Bot Constellation / Node Network */}
        <section id="board-network" className="grid grid-cols-1 border-b border-line lg:grid-cols-[400px_1fr]">
          <div className="flex flex-col justify-between border-b border-line p-6 sm:p-10 lg:border-b-0 lg:border-r">
            <div>
              <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-brand-accent">Advisory Constellation</p>
              <h2 className="mt-3 text-[28px] font-medium leading-[1.15] tracking-[-0.025em] text-ink">
                Eight specialized perspectives. One reconciled call.
              </h2>
              <p className="mt-4 text-[14.5px] leading-relaxed text-soft">
                Every node reads its own slice of engine math—from discrete shift cliffs and price elasticity to supplier hikes and regular churn. When specialists disagree, the Virtual CFO breaks the tie on net profit after every cost.
              </p>
            </div>
            <div className="mt-8 border-t border-line pt-5">
              <p className="font-mono text-[12px] uppercase tracking-[0.06em] text-faint">Built-in Guardrail</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-soft">
                Optional LLM wording is verified figure-by-figure against backend arithmetic. Any invented number automatically falls back to deterministic engine rules.
              </p>
            </div>
          </div>
          <div className="arch-dot-bg bg-surface-1 p-4 sm:p-6">
            <BotConstellation
              bots={bots}
              onSelect={botId => onStart(undefined, botId)}
            />
          </div>
        </section>

        {/* Tabbed Module Showcase */}
        <section className="border-b border-line">
          <div className="flex overflow-x-auto border-b border-line bg-surface-1 scroll-thin">
            {(Object.keys(MODULES) as ModuleTab[]).map(key => {
              const Icon = MODULES[key].icon
              const active = moduleTab === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setModuleTab(key)}
                  className={`flex h-12 shrink-0 items-center gap-2 border-r border-line px-5 text-[13px] font-medium transition-colors sm:px-7 ${
                    active
                      ? 'bg-surface-2 text-ink shadow-[inset_0_-2px_0_var(--brand-accent)]'
                      : 'text-soft hover:bg-surface-2/60 hover:text-ink'
                  }`}
                >
                  <Icon size={14} aria-hidden />
                  {MODULES[key].label}
                </button>
              )
            })}
          </div>
          <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-[1.3fr_0.7fr] md:divide-x md:divide-y-0">
            <div className="p-6 sm:p-10">
              <h3 className="text-[24px] font-medium leading-tight tracking-[-0.02em] text-ink">{activeModule.headline}</h3>
              <p className="mt-3 max-w-[580px] text-[14.5px] leading-relaxed text-soft">{activeModule.copy}</p>
              <ul className="mt-6 space-y-2.5 text-[13.5px] text-soft">
                {activeModule.bullets.map(b => (
                  <li key={b} className="flex items-start gap-2.5">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-accent" aria-hidden />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col justify-between bg-surface-1 p-6 sm:p-10">
              <div>
                <p className="font-mono text-[12px] uppercase tracking-[0.09em] text-faint">{activeModule.metricLabel}</p>
                <p className="num mt-2 text-2xl font-semibold text-ink">{activeModule.metricValue}</p>
              </div>
              <button
                type="button"
                onClick={() => (moduleTab === 'calendar' ? onNavigate('calendar') : onStart())}
                className="mt-8 inline-flex h-10 w-fit items-center gap-2 border border-rail bg-surface-2 px-4 text-[13px] font-medium text-ink transition-colors hover:border-ink"
              >
                Open {activeModule.label} <ArrowRight size={13} aria-hidden />
              </button>
            </div>
          </div>
        </section>

        {/* 3-Column Data Intelligence Strip */}
        <section className="grid grid-cols-1 divide-y divide-line border-b border-line md:grid-cols-3 md:divide-x md:divide-y-0">
          {/* Column 1: Multi-line comparison chart */}
          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-[12px] uppercase tracking-[0.09em] text-faint">01 · Sensitivity Telemetry</p>
              <h3 className="mt-1.5 text-[15px] font-medium text-ink">Plan A vs. Optimized B</h3>
            </div>
            <div className="mt-4 h-[140px]">
              <ResponsiveContainer width="100%" height="100%">
                <ReLineChart data={preview.rows} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--line)" />
                  <XAxis dataKey="price" hide />
                  <YAxis hide />
                  <Line type="monotone" dataKey="planA" stroke="var(--soft)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="planB" stroke="var(--brand-accent)" strokeWidth={2} dot={false} strokeDasharray="4 3" isAnimationActive={false} />
                </ReLineChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-3 text-[12px] text-soft">
              Live curve tracks discrete worker shifts across your entire price domain.
            </p>
          </div>

          {/* Column 2: Arc gauge */}
          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-[12px] uppercase tracking-[0.09em] text-faint">02 · Staffing Efficiency</p>
              <h3 className="mt-1.5 text-[15px] font-medium text-ink">Active Team Utilization</h3>
            </div>
            <UtilizationGauge pct={utilPct} />
            <p className="mt-1 text-[12px] text-soft">
              {sim.workers_needed} {sim.workers_needed === 1 ? 'worker' : 'workers'} handling {sim.demand} projected daily sales.
            </p>
          </div>

          {/* Column 3: Diagnostic Alert Card */}
          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-[12px] uppercase tracking-[0.09em] text-faint">03 · Diagnostic Signal</p>
              <h3 className="mt-1.5 text-[15px] font-medium text-ink">Real-Time Risk Check</h3>
            </div>
            <div className="my-4 border border-line bg-surface-2 p-4">
              <div className="flex items-center gap-2 font-mono text-[12px] uppercase tracking-wider text-brand-terracotta">
                <AlertTriangle size={13} aria-hidden />
                {sim.hiring_cliff_warning ? 'Hiring cliff ahead' : driftGapAbs > 10 ? 'Drift Gap detected' : 'Operating near peak'}
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-ink">
                {sim.hiring_cliff_warning
                  ? 'Roughly 5% more volume triggers another full paid shift.'
                  : driftGapAbs > 10
                    ? `Current pricing leaves ${usd(driftGapAbs)}/day on the table compared to the model peak.`
                    : 'Current pricing sits within 2% of the theoretical optimum.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onStart()}
              className="inline-flex items-center gap-1.5 font-mono text-[12px] uppercase tracking-[0.06em] text-ink hover:text-brand-accent"
            >
              Inspect in simulator <ArrowRight size={12} aria-hidden />
            </button>
          </div>
        </section>

        {/* Clean Hairline Comparison Table */}
        <section className="border-b border-line px-5 py-14 sm:px-10">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-faint">Why Drift</p>
              <h2 className="mt-2 text-[26px] font-medium tracking-[-0.025em] text-ink">Built for real operational trade-offs</h2>
            </div>
          </div>
          <div className="overflow-x-auto border border-line">
            <table className="w-full min-w-[600px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-surface-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
                  <th className="px-5 py-3.5 font-normal">Capability</th>
                  <th className="px-5 py-3.5 font-normal">Static Spreadsheet</th>
                  <th className="px-5 py-3.5 font-normal">Generic AI Chat</th>
                  <th className="px-5 py-3.5 font-normal text-ink">Drift Workspace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[
                  ['Discrete labor cliffs', 'Manual IF() formulas', 'Often ignored', 'Exact whole-worker math'],
                  ['Price elasticity curve', 'Static point estimate', 'Rough prose guess', '400-point live curve'],
                  ['Executive advisory review', 'None', 'Unverified numbers', '8-bot board + number check'],
                  ['Plan A vs. Plan B delta', 'Duplicate tabs', 'Not comparable', 'Instant 6-metric delta'],
                  ['Printable decision brief', 'Screenshot / manual', 'Unstructured text', 'Structured print/PDF memo'],
                  ['Cash-flow calendar sync', 'Disconnected sheet', 'Not available', '1-click schedule from plan'],
                ].map(([cap, sheet, chat, drift]) => (
                  <tr key={cap} className="transition-colors hover:bg-surface-1">
                    <td className="px-5 py-3.5 font-medium text-ink">{cap}</td>
                    <td className="px-5 py-3.5 text-faint">{sheet}</td>
                    <td className="px-5 py-3.5 text-faint">{chat}</td>
                    <td className="px-5 py-3.5 text-ink">
                      <span className="inline-flex items-center gap-1.5">
                        <Check size={13} className="text-peak" aria-hidden />
                        {drift}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Closing CTA band */}
        <section className="flex flex-col items-center justify-between gap-6 bg-surface-1 px-5 py-14 text-center sm:px-10 md:flex-row md:text-left">
          <div>
            <h2 className="text-[24px] font-medium tracking-[-0.02em] text-ink">Ready to test your own numbers?</h2>
            <p className="mt-1.5 text-[14px] text-soft">Runs instantly offline in your browser, or connects directly to your local FastAPI backend.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="inline-flex h-11 items-center gap-2 border border-rail bg-surface-2 px-5 text-[13.5px] font-medium text-ink transition-colors hover:border-ink"
            >
              <CalendarDays size={15} aria-hidden /> Open Calendar
            </button>
            <button
              type="button"
              onClick={() => onStart()}
              className="inline-flex h-11 items-center gap-2 bg-cta px-6 text-[13.5px] font-medium text-cta-ink transition-opacity hover:opacity-90"
            >
              <Gavel size={15} aria-hidden /> Launch Simulator
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="arch-frame flex flex-wrap items-center justify-between gap-4 px-5 py-6 text-[12px] text-faint sm:px-8">
          <DriftLogo size={18} />
          <p>Deterministic engine parity with <code className="font-mono text-soft">backend/engine.py</code> &amp; <code className="font-mono text-soft">backend/bots.py</code>.</p>
        </div>
      </footer>
    </div>
  )
}
