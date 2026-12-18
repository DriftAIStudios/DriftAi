import { ArrowLeft, ArrowRight, Bot, CalendarDays, CheckCircle2, Info, LineChart, Moon, Sun } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useAuth } from './auth.tsx'
import DriftLogo from './DriftLogo.tsx'
import * as engine from './fallbackEngine.ts'
import type { Simulation } from './types.ts'
import { usd } from './ui.tsx'

interface SignInPageProps {
  light: boolean
  onToggleTheme: () => void
  onBack: () => void
  onSuccess: () => void
  sim?: Simulation
}

/** Official multi-color Google "G" mark (24x24 viewBox). */
function GoogleGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.18 7.18 0 0 1 4.89 12c0-.79.14-1.57.38-2.29V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z"
      />
    </svg>
  )
}

function MiniSparkCurve({ sim }: { sim: Simulation }) {
  const pts = useMemo(() => {
    const raw = sim.curve_points.slice(0, 48)
    if (raw.length < 2) return ''
    const minX = raw[0].price
    const maxX = raw[raw.length - 1].price || minX + 1
    const ys = raw.map(p => p.net_profit)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    const spanY = maxY - minY || 1
    return raw
      .map(p => {
        const x = ((p.price - minX) / (maxX - minX || 1)) * 240
        const y = 52 - ((p.net_profit - minY) / spanY) * 44
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [sim])

  return (
    <svg viewBox="0 0 240 58" className="h-14 w-full overflow-visible" aria-hidden="true">
      <line x1="0" y1="54" x2="240" y2="54" stroke="var(--line)" strokeWidth="1" />
      <polyline
        fill="none"
        stroke="var(--ink)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
      <circle cx="132" cy="18" r="3" fill="var(--brand-accent)" />
    </svg>
  )
}

const TRUST_POINTS = [
  {
    icon: LineChart,
    title: 'Deterministic math engine',
    copy: 'Exact parity between browser and server for elasticity, ad decay, and discrete hiring cliffs.',
  },
  {
    icon: Bot,
    title: '8-bot executive board',
    copy: 'Seven specialists and a Virtual CFO grounded in your live numbers, with verified figures.',
  },
  {
    icon: CalendarDays,
    title: 'Live synced calendar',
    copy: 'Map price tests, payroll runs, and supplier invoices against real cash-flow milestones.',
  },
] as const

export default function SignInPage({ light, onToggleTheme, onBack, onSuccess, sim }: SignInPageProps) {
  const {
    user,
    googleConfigured,
    googleReady,
    signInWithLocalEmail,
    signInAsGuest,
    renderGoogleButton,
    googleError,
    clearGoogleError,
  } = useAuth()

  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [showSetupHint, setShowSetupHint] = useState(false)
  const gsiContainerRef = useRef<HTMLDivElement | null>(null)

  const previewSim = useMemo(() => sim ?? engine.simulate(engine.TEMPLATES[0].inputs), [sim])
  const utilPct = Math.round(previewSim.worker_utilization * 100)

  // Redirect into simulator once a Google sign-in succeeds on this page
  const prevUserSubRef = useRef(user?.sub ?? null)
  useEffect(() => {
    if (user && user.sub !== prevUserSubRef.current) {
      prevUserSubRef.current = user.sub
      onSuccess()
    }
  }, [user, onSuccess])

  // Render the official Google Identity Services button when configured & ready
  useEffect(() => {
    if (!googleConfigured || !googleReady || !gsiContainerRef.current) return
    const width = Math.min(360, gsiContainerRef.current.clientWidth || 340)
    renderGoogleButton(gsiContainerRef.current, {
      theme: light ? 'outline' : 'filled_black',
      width,
    })
  }, [googleConfigured, googleReady, light, renderGoogleButton])

  function handleEmailSubmit(e: FormEvent) {
    e.preventDefault()
    const trimmed = email.trim()
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setEmailError('Enter a valid email address to continue.')
      return
    }
    setEmailError(null)
    signInWithLocalEmail(trimmed)
    onSuccess()
  }

  function handleGuestContinue() {
    signInAsGuest()
    onSuccess()
  }

  function handleUnconfiguredGoogleClick() {
    clearGoogleError()
    setShowSetupHint(true)
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-bg text-ink">
      {/* Subtle architectural top bar */}
      <header className="relative z-20 border-b border-line bg-bg/90 backdrop-blur-md">
        <div className="arch-frame flex h-14 items-center justify-between px-5 sm:px-8">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onBack}
              className="focus-visible:outline-none"
              aria-label="Back to Drift overview"
            >
              <DriftLogo size={22} />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-8 items-center gap-1.5 border border-transparent px-2.5 text-[12.5px] text-soft transition-colors hover:border-line hover:text-ink"
            >
              <ArrowLeft size={13} aria-hidden /> Back
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}
              className="grid size-8 place-items-center border border-line bg-surface-1 text-soft transition-colors hover:border-rail hover:text-ink"
            >
              {light ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          </div>
        </div>
      </header>

      {/* Main full-screen split inside centered architectural frame */}
      <main className="arch-frame relative flex flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
        {/* Restrained ambient radial glow matching landing hero */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-32 left-1/4 h-[360px] w-[620px] -translate-x-1/2 rounded-full opacity-[0.14] blur-[110px]"
          style={{ background: 'radial-gradient(circle, var(--brand-accent) 0%, transparent 70%)' }}
        />

        {/* Left: Auth column */}
        <section className="relative z-10 flex flex-1 flex-col justify-center px-6 py-12 sm:px-10 lg:border-r lg:border-line lg:py-16">
          <div className="mx-auto w-full max-w-[360px]">
            <div className="mb-7">
              <div className="mb-5 inline-flex text-ink">
                <DriftLogo size={28} showWordmark={false} />
              </div>
              <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-ink sm:text-[32px]">
                Sign in to Drift
              </h1>
              <p className="mt-2 text-[14px] leading-relaxed text-soft">
                Save your pricing scenarios, sync cash-flow milestones, and keep your 8-bot advisory board ready.
              </p>
            </div>

            {/* Already signed in subtle notice */}
            {user && (
              <div className="mb-5 flex items-center justify-between gap-3 border border-peak/30 bg-good-bg px-3.5 py-2.5 text-[12.5px] text-ink">
                <span className="flex min-w-0 items-center gap-2">
                  <CheckCircle2 size={15} className="shrink-0 text-peak" aria-hidden />
                  <span className="truncate">
                    Signed in as <span className="font-medium">{user.email || user.name}</span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={onSuccess}
                  className="shrink-0 font-medium text-ink underline underline-offset-4 hover:opacity-80"
                >
                  Open
                </button>
              </div>
            )}

            {/* Google Sign-In control */}
            <div className="space-y-2.5">
              {googleConfigured && googleReady ? (
                <div className="space-y-2">
                  <div
                    ref={gsiContainerRef}
                    className="flex min-h-[44px] w-full items-center justify-center overflow-hidden"
                    aria-label="Continue with Google"
                  />
                  <p className="text-center text-[12px] text-faint">
                    Verified via Google Identity Services
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleUnconfiguredGoogleClick}
                  className="flex h-11 w-full items-center justify-center gap-3 border border-rail bg-surface-1 px-4 text-[14px] font-medium text-ink transition-all hover:border-ink/40 hover:bg-surface-2 active:scale-[0.985]"
                >
                  <GoogleGlyph />
                  <span>Continue with Google</span>
                </button>
              )}

              {googleError && (
                <p role="alert" className="border border-bad/30 bg-bad-bg px-3 py-2 text-[12.5px] leading-snug text-bad">
                  {googleError}
                </p>
              )}

              {(!googleConfigured || showSetupHint) && (
                <div className="flex items-start gap-2.5 border border-line bg-surface-1 px-3.5 py-2.5 text-[12px] leading-relaxed text-soft">
                  <Info size={14} className="mt-0.5 shrink-0 text-brand-accent" aria-hidden />
                  <div>
                    <span className="font-medium text-ink">Google OAuth setup pending.</span>{' '}
                    Set <code className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[12px] text-ink">VITE_GOOGLE_CLIENT_ID</code> to enable live Google sign-in. Until then, use the local preview or guest option below.
                  </div>
                </div>
              )}
            </div>

            {/* Quiet divider */}
            <div className="my-6 flex items-center gap-3">
              <div className="h-px flex-1 bg-line" />
              <span className="font-mono text-[12px] lowercase text-faint">or</span>
              <div className="h-px flex-1 bg-line" />
            </div>

            {/* Optional local email session preview */}
            <form onSubmit={handleEmailSubmit} className="space-y-3" noValidate>
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor="signin-email" className="text-[12.5px] font-medium text-soft">
                    Email address
                  </label>
                  <span className="font-mono text-[12px] text-faint">Local preview</span>
                </div>
                <input
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={e => {
                    setEmail(e.target.value)
                    if (emailError) setEmailError(null)
                  }}
                  placeholder="you@company.com"
                  className="h-11 w-full border border-line bg-surface-1 px-3.5 text-[14px] text-ink outline-none transition-colors placeholder:text-faint focus:border-rail"
                />
                {emailError && (
                  <p role="alert" className="mt-1.5 text-[12px] text-bad">
                    {emailError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="flex h-11 w-full items-center justify-center gap-2 bg-cta px-4 text-[14px] font-medium text-cta-ink transition-all hover:opacity-90 active:scale-[0.985]"
              >
                Continue with email <ArrowRight size={15} aria-hidden />
              </button>
              <p className="text-[12px] leading-relaxed text-faint">
                Stores a local session preview in this browser only — no password or email verification is sent.
              </p>
            </form>

            {/* Subtle guest continue link */}
            <div className="mt-6 flex items-center justify-center">
              <button
                type="button"
                onClick={handleGuestContinue}
                className="inline-flex items-center gap-1.5 text-[13px] text-soft underline decoration-line underline-offset-4 transition-colors hover:text-ink hover:decoration-rail"
              >
                Continue as guest <ArrowRight size={13} aria-hidden />
              </button>
            </div>

            {/* Terms / Privacy micro-copy (>=12px, AA contrast) */}
            <p className="mt-10 text-center text-[12px] leading-relaxed text-faint">
              By continuing, you agree to Drift&apos;s{' '}
              <button
                type="button"
                onClick={onBack}
                className="text-soft underline underline-offset-4 transition-colors hover:text-ink"
              >
                Terms
              </button>{' '}
              and{' '}
              <button
                type="button"
                onClick={onBack}
                className="text-soft underline underline-offset-4 transition-colors hover:text-ink"
              >
                Privacy Policy
              </button>
              .
            </p>
          </div>
        </section>

        {/* Right: Quiet value & preview panel (desktop) */}
        <aside
          aria-label="Drift workspace highlights"
          className="arch-dot-bg relative hidden flex-col justify-between px-12 py-14 lg:flex xl:px-16"
        >
          <div className="max-w-[460px]">
            <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-brand-accent">
              Decision workspace
            </p>
            <h2 className="mt-3 text-[26px] font-semibold leading-[1.18] tracking-[-0.025em] text-ink">
              Clarity before you change a single price.
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-soft">
              Every slider drag recalculates your margin, labor threshold, and cash-flow runway in real time.
            </p>

            <ul className="mt-9 divide-y divide-line border-t border-b border-line">
              {TRUST_POINTS.map(({ icon: Icon, title, copy }) => (
                <li key={title} className="flex items-start gap-3.5 py-4">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center bg-surface-2 text-ink">
                    <Icon size={15} aria-hidden />
                  </span>
                  <div>
                    <p className="text-[13.5px] font-medium text-ink">{title}</p>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-soft">{copy}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Clean mini preview card — zero wireframe clutter */}
          <div className="mt-10 max-w-[420px] border-t border-line bg-surface-1/85 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
                Café snapshot
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-peak">
                <span className="size-1.5 rounded-full bg-peak" /> Deterministic
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-4">
              <div>
                <p className="text-[12px] text-faint">Daily profit</p>
                <p className="num mt-0.5 text-[18px] font-semibold text-ink">
                  {usd(previewSim.net_daily_profit)}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-faint">Best price</p>
                <p className="num mt-0.5 text-[18px] font-semibold text-ink">
                  {usd(previewSim.optimal_price)}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-faint">Team load</p>
                <p className="num mt-0.5 text-[18px] font-semibold text-ink">{utilPct}%</p>
              </div>
            </div>

            <div className="mt-4">
              <MiniSparkCurve sim={previewSim} />
            </div>
          </div>
        </aside>
      </main>
    </div>
  )
}
