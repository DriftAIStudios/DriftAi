import { CalendarPlus, ChevronLeft, Menu, RotateCcw } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as api from './api.ts'
import BotBoardDock, { type Entry } from './BotBoardDock.tsx'
import BusinessPanel from './BusinessPanel.tsx'
import Composer from './Composer.tsx'
import CompareStrip from './CompareStrip.tsx'
import type { Brief } from './DecisionBriefModal.tsx'
import ErrorBoundary from './ErrorBoundary.tsx'
import { BOTS } from './fallbackBots.ts'
import * as engine from './fallbackEngine.ts'
import { Alerts, KpiStrip, cardValues, type Flash } from './KpiStrip.tsx'
import LandingPage from './LandingPage.tsx'
import { MoneyFlow, SalesSwing } from './MoneyCharts.tsx'
import { isAboutNotes, linesOf, runRecipe, searchNotes, NOTE_TEMPLATES, RECIPES, type Note, type NotesReply, type RecipeId } from './notes.ts'
import Sidebar from './Sidebar.tsx'
import SimulationChart from './SimulationChart.tsx'
import type {
  AppView,
  BotId,
  BusinessType,
  CalendarEvent,
  CalendarEventInput,
  ChatReply,
  Comparison,
  Inputs,
  Memo,
  PlanKey,
  Plans,
  QuickAction,
  Simulation,
  Template,
} from './types.ts'
import { Pill, gapTone, gapUnclear, usd } from './ui.tsx'
import { readClientFlags } from './intelligence/router.ts'

// Lazy-loaded routes & modals for lean initial landing bundle
const INTELLIGENCE_ENABLED = readClientFlags(import.meta.env as Record<string, unknown>).enabled
const CalendarView = lazy(() => import('./CalendarView.tsx'))
const HowItWorksPage = lazy(() => import('./HowItWorksPage.tsx'))
const DecisionBriefModal = lazy(() => import('./DecisionBriefModal.tsx'))
const NotePage = lazy(() => import('./NotePage.tsx'))
const SignInPage = lazy(() => import('./SignInPage.tsx'))
// Drift Intelligence: development preview, off unless VITE_DRIFT_INTELLIGENCE_ENABLED=true.
// The literal env check lets Vite drop the whole feature (and WebLLM) from builds where it is off.
const IntelligenceStudio = import.meta.env.VITE_DRIFT_INTELLIGENCE_ENABLED === 'true' ? lazy(() => import('./intelligence/IntelligenceStudio.tsx')) : null

const SHORT_NAME: Partial<Record<BusinessType, string>> = { cafe: 'Café', retail_shop: 'Retail Shop', salon_service: 'Salon / Service', fitness_studio: 'Fitness Studio' }
const EXAMPLE_NAMES: Partial<Record<BusinessType, string>> = { cafe: 'My Café', retail_shop: 'My Shop', salon_service: 'My Salon', fitness_studio: 'My Studio' }
const LINK_TEXT: Record<api.Link, string> = {
  live: 'Connected to the live Drift API.',
  reconnecting: 'Connecting to the Drift API…',
  offline: 'Offline — using the built-in local fallback engine.',
}
const LINK_LABEL: Record<api.Link, string> = {
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
}

const TYPES: BusinessType[] = [...engine.TEMPLATES.map(t => t.business_type), 'other']

function isoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function seedDefaultEvents(): CalendarEvent[] {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  const at = (day: number) => isoDate(new Date(y, m, Math.min(28, Math.max(1, day))))
  return [
    { id: 'seed-rent', date: at(1), title: 'Monthly Lease & Rent', category: 'rent', amount: -3600, notes: 'Auto-drafted baseline fixed cost.', source: 'manual' },
    { id: 'seed-payroll-1', date: at(15), title: 'Bi-weekly Payroll Run', category: 'payroll', amount: -2400, notes: 'Scheduled core shifts.', source: 'manual' },
    { id: 'seed-supplier', date: at(18), title: 'Supplier Restock Invoice', category: 'supplier', amount: -980, notes: 'Primary inventory order.', source: 'manual' },
    { id: 'seed-ads', date: at(20), title: 'Paid Campaign Checkpoint', category: 'marketing', amount: -600, notes: 'Review marginal return on ad spend.', source: 'manual' },
    { id: 'seed-rev', date: at(25), title: 'Projected Weekly Sales Deposit', category: 'revenue', amount: 5250, notes: 'Card batch settlement estimate.', source: 'manual' },
  ]
}

function ViewSkeleton({ label = 'Loading view…' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="mx-auto flex min-h-[60vh] max-w-[1100px] flex-col gap-4 px-5 py-10">
      <div className="h-8 w-56 animate-pulse rounded-lg bg-surface-2" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="h-24 animate-pulse rounded-xl border border-line bg-panel" />
        <div className="h-24 animate-pulse rounded-xl border border-line bg-panel" />
        <div className="h-24 animate-pulse rounded-xl border border-line bg-panel" />
      </div>
      <div className="h-72 animate-pulse rounded-2xl border border-line bg-panel" />
    </div>
  )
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
    return old && typeof old.name === 'string' && isInputs(old.plans?.A) && isInputs(old.plans?.B) && (old.active === 'A' || old.active === 'B')
      ? { ...fresh, ...old, comparing: old.comparing === true, type: TYPES.includes(old.type) ? old.type : 'other' } : fresh
  } catch { return fresh }
}
function loadNotes(): Note[] {
  try {
    const old = JSON.parse(localStorage.getItem('drift-notes') ?? '[]') as Note[]
    return Array.isArray(old) ? old.filter(n => n && typeof n.id === 'string' && typeof n.title === 'string' && typeof n.body === 'string' && typeof n.created === 'number' && n.template in NOTE_TEMPLATES)
      .map(n => ({ ...n, done: Array.isArray(n.done) ? n.done : [], enhanced: n.enhanced && typeof n.enhanced.body === 'string' && isInputs(n.enhanced.inputs) ? n.enhanced : null })) : []
  } catch { return [] }
}
function loadInitialCalendar(): CalendarEvent[] {
  const existing = api.readLocalCalendar()
  if (existing.length > 0) return existing
  const seeded = seedDefaultEvents()
  api.writeLocalCalendar(seeded)
  return seeded
}
const solve = (p: Plans): Results => ({ A: engine.simulate(p.A), B: engine.simulate(p.B), comparison: engine.compare(p.A, p.B) })

export default function App() {
  const [view, setView] = useState<AppView>('landing')
  const [doc, setDoc] = useState(load)
  const local = useMemo(() => solve(doc.plans), [doc.plans])
  const [remote, setRemote] = useState<{ plans: Plans; results: Partial<Results> } | null>(null)
  const [syncing, setSyncing] = useState(false)
  const results: Results = remote?.plans === doc.plans ? { ...local, ...remote.results } : local
  const [past, setPast] = useState<{ plans: Plans; type: BusinessType }[]>([])
  const [templates, setTemplates] = useState<Template[]>(engine.TEMPLATES)
  const [bots, setBots] = useState(BOTS)
  const [flash, setFlash] = useState<Flash>({ n: 0, changed: new Set() })
  const [notes, setNotes] = useState(loadNotes)
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(loadInitialCalendar)
  const [toast, setToast] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [deleted, setDeleted] = useState<Note | null>(null)
  const [notSaved, setNotSaved] = useState(false)
  const [menu, setMenu] = useState(false)
  const [tab, setTab] = useState<'numbers' | 'board'>('numbers')
  const [target, setTarget] = useState<BotId | 'auto'>('auto')
  const [log, setLog] = useState<Entry[]>([])
  const [waiting, setWaiting] = useState<BotId | 'auto' | null>(null)
  const [convening, setConvening] = useState(false)
  const [brief, setBrief] = useState<Brief | null>(null)
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')
  const link = useSyncExternalStore(api.onLink, api.getLink)

  const { plans, type, comparing } = doc, active = comparing ? doc.active : 'A'
  const inputs = plans[active], sim = results[active]
  const business = doc.name.trim() || 'My business'

  useEffect(() => {
    void api.getTemplates().then(setTemplates)
    void api.getBots().then(setBots)
    void api.listCalendarEvents().then(remoteEvents => {
      if (remoteEvents.length > 0) setCalendarEvents(remoteEvents)
    })
  }, [])
  useEffect(() => { try { localStorage.setItem('drift-plans', JSON.stringify(doc)) } catch { /* private browsing */ } }, [doc])
  useEffect(() => { api.writeLocalCalendar(calendarEvents) }, [calendarEvents])

  useEffect(() => {
    try { localStorage.setItem('drift-notes', JSON.stringify(notes)); setNotSaved(false) } catch { setNotSaved(notes.length > 0) }
  }, [notes])
  useEffect(() => {
    if (!deleted) return
    const timer = setTimeout(() => setDeleted(null), 8000)
    return () => clearTimeout(timer)
  }, [deleted])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  // Debounce /api/simulate calls (~150 ms) during slider drags
  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      setSyncing(true)
      Promise.all([
        api.simulate('A', type, plans.A, stop.signal),
        comparing ? api.simulate('B', type, plans.B, stop.signal) : null,
        comparing ? api.compare(type, plans, stop.signal) : null,
      ])
        .then(
          ([A, B, comparison]) => {
            setRemote({ plans, results: { A, ...(B && { B }), ...(comparison && { comparison }) } })
            setSyncing(false)
          },
          () => { setSyncing(false) },
        )
    }, 150)
    return () => { clearTimeout(timer); stop.abort() }
  }, [plans, type, comparing])

  const edited = useRef(false)
  useEffect(() => {
    if (!edited.current) return
    const timer = setTimeout(() => { edited.current = false; void api.savePlan(active, type, plans[active]) }, 1500)
    return () => clearTimeout(timer)
  }, [plans, type, active])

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

  // Calendar CRUD + optimistic localStorage cache synced with /api/calendar
  function addCalendarEvent(input: CalendarEventInput) {
    const localEv: CalendarEvent = { id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ...input }
    setCalendarEvents(all => [...all, localEv])
    void api.createCalendarEvent(input, localEv).then(saved => {
      if (saved && saved.id !== localEv.id) {
        setCalendarEvents(all => all.map(ev => (ev.id === localEv.id ? saved : ev)))
      }
    })
    return localEv
  }
  function updateCalendarEvent(id: string, input: CalendarEventInput) {
    const updated: CalendarEvent = { id, ...input }
    setCalendarEvents(all => all.map(ev => (ev.id === id ? updated : ev)))
    void api.updateCalendarEvent(id, input, updated)
  }
  function deleteCalendarEvent(id: string) {
    setCalendarEvents(all => all.filter(ev => ev.id !== id))
    void api.deleteCalendarEvent(id)
  }

  function scheduleCurrentTest() {
    const nextDate = new Date()
    nextDate.setDate(nextDate.getDate() + 1)
    const testPrice = sim.next_test.price
    const dailyGain = sim.next_test.daily_gain
    addCalendarEvent({
      date: isoDate(nextDate),
      title: `Price test: ${usd(testPrice)} (${business})`,
      category: 'decision',
      amount: Math.round(dailyGain * 14),
      notes: `14-day trial vs. current ${usd(inputs.avg_price)}. Estimated daily gain ${usd(dailyGain)}.`,
      source: 'simulator',
    })
    setToast(`Scheduled price test (${usd(testPrice)}) to Calendar`)
  }

  function scheduleBriefSteps(memo: Memo) {
    const base = new Date()
    memo.action_steps.forEach((step, idx) => {
      const d = new Date(base)
      d.setDate(d.getDate() + (idx + 1) * 7)
      addCalendarEvent({
        date: isoDate(d),
        title: `Brief Step ${idx + 1}: ${memo.memo_title.slice(0, 32)}`,
        category: idx === 1 ? 'marketing' : 'decision',
        amount: idx === 0 ? Math.round(memo.estimated_monthly_upside / 2) : 0,
        notes: step,
        source: 'brief',
      })
    })
    setToast('Added 3 Decision Brief action steps to Calendar')
  }

  const nextId = useRef(0)
  const say = (entry: { from: 'owner'; text: string } | { from: 'bot'; reply: ChatReply } | { from: 'notes'; reply: NotesReply }) => setLog(l => [...l, { id: nextId.current++, ...entry }])
  const openNote = notes.find(n => n.id === openId)
  async function ask(text: string) {
    if (waiting) return
    setTab('board')
    say({ from: 'owner', text })
    const written = notes.filter(n => n.title.trim() || linesOf(n.body).length)
    if (target === 'auto' && written.length && isAboutNotes(text)) return say({ from: 'notes', reply: searchNotes(text, written) })
    setWaiting(target)
    const reply = await api.chat(target, text, business, type, inputs, engine.summary(sim))
    setWaiting(null)
    say({ from: 'bot', reply })
  }
  function recipe(id: RecipeId) {
    setTab('board')
    say({ from: 'owner', text: RECIPES.find(r => r.id === id)!.name })
    say({ from: 'notes', reply: runRecipe(id, notes, openNote, inputs) })
  }
  function go(id: string | null) {
    setOpenId(id)
    setView('simulator')
    setMenu(false)
    setNotes(all => all.filter(n => n.id === id || n.title.trim() || n.body.trim()))
  }
  function newNote() {
    const note: Note = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, title: '', body: '', template: 'quick', created: Date.now(), done: [], enhanced: null }
    setNotes(all => [...all.filter(n => n.title.trim() || n.body.trim()), note])
    setOpenId(note.id)
    setView('simulator')
    setMenu(false)
  }
  const changeNote = (id: string, change: Partial<Note>) => setNotes(all => all.map(n => (n.id === id ? { ...n, ...change } : n)))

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
  function handleStart(preset?: BusinessType, targetBot?: BotId) {
    if (preset) {
      const found = templates.find(t => t.business_type === preset)
      if (found) {
        edit('template', d => ({
          ...d,
          type: found.business_type,
          plans: { A: found.inputs, B: found.inputs },
          name: EXAMPLE_NAMES[found.business_type] ?? d.name,
        }))
      }
    }
    if (targetBot) {
      setTarget(targetBot)
      setTab('board')
    }
    setOpenId(null)
    setView('simulator')
  }

  // Dedicated standalone views wrapped in ErrorBoundary + Suspense
  if (view === 'landing') {
    return (
      <ErrorBoundary fallbackTitle="Could not render the landing page">
        <LandingPage
          templates={templates}
          bots={bots}
          sim={sim}
          light={light}
          onToggleTheme={toggleTheme}
          onStart={handleStart}
          onNavigate={setView}
          linkStatus={link}
        />
      </ErrorBoundary>
    )
  }
  if (view === 'signin') {
    return (
      <ErrorBoundary fallbackTitle="Could not load Sign In">
        <Suspense fallback={<ViewSkeleton label="Loading sign in…" />}>
          <SignInPage
            light={light}
            onToggleTheme={toggleTheme}
            onBack={() => setView('landing')}
            onSuccess={() => {
              void api.listCalendarEvents().then(remoteEvents => {
                if (remoteEvents.length > 0) setCalendarEvents(remoteEvents)
              })
              setView('simulator')
            }}
            sim={sim}
          />
        </Suspense>
      </ErrorBoundary>
    )
  }
  if (view === 'how-it-works') {
    return (
      <ErrorBoundary fallbackTitle="Could not load How It Works">
        <Suspense fallback={<ViewSkeleton label="Loading methodology page…" />}>
          <HowItWorksPage onBack={() => setView('landing')} onNavigate={setView} />
        </Suspense>
      </ErrorBoundary>
    )
  }
  if (view === 'intelligence' && INTELLIGENCE_ENABLED && IntelligenceStudio) {
    return (
      <ErrorBoundary fallbackTitle="Could not load Drift Intelligence">
        <Suspense fallback={<ViewSkeleton label="Loading Drift Intelligence…" />}>
          <IntelligenceStudio onBack={() => setView('simulator')} />
        </Suspense>
      </ErrorBoundary>
    )
  }
  if (view === 'calendar') {
    return (
      <ErrorBoundary fallbackTitle="Could not load Calendar">
        <Suspense fallback={<ViewSkeleton label="Loading cash-flow calendar…" />}>
          <CalendarView
            events={calendarEvents}
            onAdd={addCalendarEvent}
            onUpdate={updateCalendarEvent}
            onDelete={deleteCalendarEvent}
            onBack={() => setView('simulator')}
          />
        </Suspense>
      </ErrorBoundary>
    )
  }

  const pill = (on: boolean) => `h-8 shrink-0 whitespace-nowrap rounded-lg border px-3 text-[12.5px] transition-colors pointer-coarse:h-10 ${on ? 'border-rail bg-surface-2 text-ink' : 'border-transparent text-soft hover:bg-surface-1 hover:text-ink'}`
  const bot = bots.find(b => b.bot_id === target)
  const linkBadgeTone = link === 'live' ? 'border-peak/30 bg-good-bg text-peak' : link === 'reconnecting' ? 'border-warn/30 bg-warn-bg text-warn' : 'border-line bg-surface-1 text-faint'
  const linkDotTone = link === 'live' ? 'bg-peak' : link === 'reconnecting' ? 'bg-warn animate-pulse' : 'bg-faint'

  return (
    <ErrorBoundary fallbackTitle="Simulator encountered an error">
      <div className="grid min-h-dvh grid-cols-1 lg:h-dvh lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[238px_minmax(0,1fr)_350px]">
        <Sidebar
          notes={notes}
          openId={openId}
          onOpen={go}
          onNew={newNote}
          onNavigate={v => { setMenu(false); setView(v) }}
          light={light}
          onTheme={toggleTheme}
          shown={menu}
          onHide={() => setMenu(false)}
          calendarCount={calendarEvents.length}
        />

        <main className="relative flex min-w-0 flex-col lg:min-h-0">
          <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-line bg-bg px-4 py-2">
            <button type="button" onClick={() => setMenu(true)} aria-label="Open the menu" className="-ml-2 grid size-10 place-items-center rounded-lg text-soft hover:text-ink xl:hidden"><Menu size={18} /></button>
            {openNote ? (
              <button type="button" onClick={() => go(null)} className={`${pill(false)} flex items-center gap-1 pl-2`}><ChevronLeft size={15} aria-hidden /> Simulator</button>
            ) : (
              <div role="group" aria-label="Start from an example business" className="scroll-thin order-last flex w-full gap-0.5 overflow-x-auto 2xl:order-none 2xl:w-auto">
                {templates.map(t => (
                  <button key={t.business_type} type="button" aria-pressed={type === t.business_type} className={pill(type === t.business_type)}
                    onClick={() => edit('template', d => ({ ...d, type: t.business_type, plans: { A: t.inputs, B: t.inputs }, name: Object.values(EXAMPLE_NAMES).includes(d.name) ? EXAMPLE_NAMES[t.business_type] ?? d.name : d.name }))}>
                    {SHORT_NAME[t.business_type] ?? t.name}
                  </button>
                ))}
                <button type="button" aria-pressed={type === 'other'} className={pill(type === 'other')} title="Keeps the numbers you have entered" onClick={() => edit('template', d => ({ ...d, type: 'other' }))}>Other</button>
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              <span
                role="status"
                title={LINK_TEXT[link]}
                className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[12px] sm:inline-flex ${linkBadgeTone}`}
              >
                <span className={`size-1.5 rounded-full ${linkDotTone}`} />
                {syncing && link === 'live' ? 'Syncing…' : LINK_LABEL[link]}
              </span>
              {!openNote && (
                <button
                  type="button"
                  onClick={scheduleCurrentTest}
                  title="Schedule the suggested price test to your Calendar"
                  className="hidden h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-1 px-2.5 text-[12px] text-soft transition-colors hover:border-rail hover:text-ink md:inline-flex"
                >
                  <CalendarPlus size={13} aria-hidden /> Schedule
                </button>
              )}
              <button type="button" onClick={undo} disabled={!past.length} className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-soft hover:text-ink disabled:opacity-40 pointer-coarse:h-10"><RotateCcw size={13} aria-hidden /> Undo</button>
              <span className="hidden sm:block"><Pill tone={gapTone(sim)}>
                <span className="num">{gapUnclear(sim) ? 'Best price unclear' : gapTone(sim) === 'good' ? 'At your best price' : `${usd(-sim.drift_gap)}/day left on table`}</span>
              </Pill></span>
              {!openNote && <div role="group" aria-label="View" className="flex rounded-lg border border-line bg-surface-1 p-0.5">
                {[false, true].map(c => (
                  <button key={String(c)} type="button" aria-pressed={comparing === c} onClick={() => setDoc(d => ({ ...d, comparing: c, active: c ? 'B' : 'A' }))}
                    className={`h-7 rounded-md px-2.5 text-[12px] pointer-coarse:h-9 ${comparing === c ? 'bg-surface-3 text-ink' : 'text-soft hover:text-ink'}`}>{c ? 'Compare A vs. B' : 'Single Plan'}</button>
                ))}
              </div>}
            </div>
          </header>

          <div className="scroll-thin flex flex-1 flex-col gap-3 px-3 pb-6 pt-3 sm:px-4 lg:min-h-0 lg:overflow-y-auto lg:pb-28">
            {openNote ? (
              <Suspense fallback={<ViewSkeleton label="Loading note…" />}>
                <NotePage key={openNote.id} note={openNote} inputs={inputs} onChange={c => changeNote(openNote.id, c)} onEnhance={() => changeNote(openNote.id, { enhanced: { body: openNote.body, inputs, type } })}
                  onDelete={() => { setDeleted(openNote); setNotes(all => all.filter(n => n.id !== openNote.id)); setOpenId(null) }}
                  onTry={c => applyAction({ label: 'note', suggested_inputs: c })} onLoadNumbers={i => applyAction({ label: 'note', suggested_inputs: i })} />
              </Suspense>
            ) : (
              <>
                {comparing && (
                  <p className="flex items-center gap-2 px-1 text-[13px] text-soft"><span className="size-2.5 rounded-full" style={{ background: active === 'A' ? 'var(--plan-a)' : 'var(--plan-b)' }} />Showing Plan {active}, the one you are editing</p>
                )}
                <KpiStrip m={sim} flash={flash} />
                <Alerts m={sim} />
                {comparing && <CompareStrip delta={results.comparison.delta} />}
                <section aria-labelledby="curve" className="rounded-[16px] border border-line bg-panel p-4">
                  <h2 id="curve" className="mb-3 text-[14px] font-medium">Daily profit at every price</h2>
                  <SimulationChart active={active} plans={(comparing ? ['A', 'B'] as const : ['A'] as const).map(key => ({ key, price: plans[key].avg_price, usualPrice: plans[key].baseline_price, sensitivity: plans[key].price_elasticity, sim: results[key] }))} />
                </section>
                <div className="@container">
                  <div className="grid gap-3 @min-[620px]:grid-cols-2">
                    <MoneyFlow m={sim} ads={inputs.daily_ad_spend} />
                    <SalesSwing inputs={inputs} demand={sim.demand} />
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="no-print pointer-events-none inset-x-0 bottom-0 z-30 bg-linear-to-t from-bg from-55% to-transparent px-3 pb-3 pt-6 *:pointer-events-auto max-lg:fixed lg:absolute lg:px-4 lg:pb-4">
            {toast && (
              <p role="status" className="pop mx-auto mb-2 flex w-fit items-center gap-3 rounded-lg border border-rail bg-surface-2 px-4 py-2 text-[12.5px] text-ink shadow-xl">
                {toast}
                <button type="button" onClick={() => setView('calendar')} className="font-medium text-brand-accent underline underline-offset-4">View Calendar</button>
              </p>
            )}
            {deleted && <p role="status" className="pop mx-auto mb-2 flex w-fit items-center gap-3 rounded-full bg-cta px-4 text-[13px] text-cta-ink">Note deleted <button type="button" onClick={() => { setNotes(all => [...all, deleted]); setOpenId(deleted.id); setDeleted(null) }} className="h-10 font-semibold underline underline-offset-4">Undo</button></p>}
            {notSaved && <p role="alert" className="mx-auto mb-2 w-fit rounded-full bg-bad-bg px-4 py-2 text-[13px] text-bad">Your browser is not saving notes. Copy anything you need before closing this page.</p>}
            <Composer placeholder={bot ? `Ask the ${bot.role}` : notes.length ? 'Ask about your numbers or notes' : 'Ask anything about your business'} busy={!!waiting} onAsk={t => void ask(t)} onRecipe={recipe} />
          </div>
        </main>

        <aside className={`flex min-w-0 flex-col border-line bg-bg max-lg:border-t lg:min-h-0 lg:border-l ${tab === 'board' ? 'max-lg:fixed max-lg:inset-0 max-lg:z-20 max-lg:pb-[84px]' : 'max-lg:pb-[84px]'}`}>
          <div role="tablist" aria-label="Side panel" className="mx-4 my-2.5 grid shrink-0 grid-cols-2 gap-1 rounded-lg border border-line bg-surface-1 p-1">
            {([['numbers', 'Edit numbers'], ['board', 'Ask the board']] as const).map(([t, name]) => (
              <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-8 rounded-md text-[12.5px] font-medium pointer-coarse:h-10 ${tab === t ? 'bg-surface-3 text-ink' : 'text-soft hover:text-ink'}`}>{name}</button>
            ))}
          </div>
          {tab === 'numbers' ? (
            <div className="scroll-thin min-h-0 flex-1 px-4 lg:overflow-y-auto">
              <BusinessPanel name={doc.name} onName={name => setDoc(d => ({ ...d, name }))} inputs={inputs} onChange={(k, v) => edit(`${active} ${k}`, merge({ [k]: v }))}
                comparing={comparing} active={active} onActive={p => setDoc(d => ({ ...d, active: p }))} onCopy={() => edit(`copy ${Date.now()}`, d => ({ ...d, plans: { A: d.plans.A, B: d.plans.A } }))}
                convening={convening} onConvene={() => void convene()} />
            </div>
          ) : (
            <BotBoardDock bots={bots} log={log} waiting={waiting} target={target} onTarget={setTarget} inputs={inputs} planName={comparing ? `Plan ${active}` : 'your plan'} ask={t => void ask(t)} onAction={applyAction}
              onOpenNote={id => { go(id); if (innerWidth < 1024) setTab('numbers') }} status={LINK_TEXT[link]} />
          )}
        </aside>
        {brief && (
          <Suspense fallback={null}>
            <DecisionBriefModal brief={brief} bots={bots} onClose={() => setBrief(null)} onScheduleBrief={scheduleBriefSteps} />
          </Suspense>
        )}
      </div>
    </ErrorBoundary>
  )
}
