import {
  ArrowLeft,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import type { CalendarCategory, CalendarEvent, CalendarEventInput } from './types.ts'
import { signed, usd } from './ui.tsx'

export const CATEGORY_META: Record<CalendarCategory, { label: string; dot: string; badge: string }> = {
  revenue: { label: 'Revenue', dot: 'bg-good', badge: 'border-good/30 bg-good-bg text-good' },
  payroll: { label: 'Payroll', dot: 'bg-warn', badge: 'border-warn/30 bg-warn-bg text-warn' },
  rent: { label: 'Rent & Fixed', dot: 'bg-bad', badge: 'border-bad/30 bg-bad-bg text-bad' },
  supplier: { label: 'Suppliers', dot: 'bg-sky-400', badge: 'border-sky-400/30 bg-sky-400/10 text-sky-300' },
  marketing: { label: 'Marketing', dot: 'bg-brand-accent', badge: 'border-brand-accent/30 bg-brand-accent/10 text-brand-accent' },
  decision: { label: 'Decision Test', dot: 'bg-brand-terracotta', badge: 'border-brand-terracotta/30 bg-brand-terracotta/10 text-brand-terracotta' },
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function isoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function seedDefaultEvents(): CalendarEvent[] {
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

interface CalendarViewProps {
  events: CalendarEvent[]
  onAdd: (input: CalendarEventInput) => void
  onUpdate: (id: string, input: CalendarEventInput) => void
  onDelete: (id: string) => void
  onBack: () => void
  onClearAll?: () => void
}

export default function CalendarView({ events, onAdd, onUpdate, onDelete, onBack }: CalendarViewProps) {
  const [cursor, setCursor] = useState(() => new Date())
  const [view, setView] = useState<'month' | 'agenda'>('month')
  const [filter, setFilter] = useState<CalendarCategory | 'all'>('all')
  const [editing, setEditing] = useState<{ mode: 'new' | 'edit'; event?: CalendarEvent; date?: string } | null>(null)

  const [formTitle, setFormTitle] = useState('')
  const [formDate, setFormDate] = useState(isoDate(new Date()))
  const [formCategory, setFormCategory] = useState<CalendarCategory>('decision')
  const [formAmount, setFormAmount] = useState('0')
  const [formNotes, setFormNotes] = useState('')

  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`
  const monthLabel = cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

  const filtered = useMemo(
    () => events.filter(e => filter === 'all' || e.category === filter).sort((a, b) => a.date.localeCompare(b.date)),
    [events, filter],
  )

  const monthEvents = useMemo(
    () => filtered.filter(e => e.date.startsWith(monthPrefix)),
    [filtered, monthPrefix],
  )

  // Net cash-flow impact strip totals for the visible month
  const totals = useMemo(() => {
    let inflows = 0
    let outflows = 0
    for (const e of monthEvents) {
      if (e.amount > 0) inflows += e.amount
      else if (e.amount < 0) outflows += e.amount
    }
    return { inflows, outflows, net: inflows + outflows, count: monthEvents.length }
  }, [monthEvents])

  // Build 42-cell month grid
  const cells = useMemo(() => {
    const first = new Date(year, month, 1)
    const startOffset = first.getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const out: { date: string; day: number; inMonth: boolean }[] = []
    for (let i = 0; i < 42; i++) {
      const d = new Date(year, month, i - startOffset + 1)
      out.push({ date: isoDate(d), day: d.getDate(), inMonth: i >= startOffset && i < startOffset + daysInMonth })
    }
    return out
  }, [year, month])

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const e of filtered) {
      const list = map.get(e.date) ?? []
      list.push(e)
      map.set(e.date, list)
    }
    return map
  }, [filtered])

  function openNew(date?: string) {
    setFormTitle('')
    setFormDate(date ?? isoDate(new Date(year, month, Math.min(28, new Date().getDate()))))
    setFormCategory('decision')
    setFormAmount('0')
    setFormNotes('')
    setEditing({ mode: 'new', date })
  }

  function openEdit(ev: CalendarEvent) {
    setFormTitle(ev.title)
    setFormDate(ev.date)
    setFormCategory(ev.category)
    setFormAmount(String(ev.amount))
    setFormNotes(ev.notes ?? '')
    setEditing({ mode: 'edit', event: ev })
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!formTitle.trim()) return
    const parsed = Number(formAmount)
    const input: CalendarEventInput = {
      title: formTitle.trim(),
      date: formDate,
      category: formCategory,
      amount: Number.isFinite(parsed) ? parsed : 0,
      notes: formNotes.trim() || undefined,
      source: editing?.event?.source ?? 'manual',
    }
    if (editing?.mode === 'edit' && editing.event) {
      onUpdate(editing.event.id, input)
    } else {
      onAdd(input)
    }
    setEditing(null)
  }

  const todayIso = isoDate(new Date())

  return (
    <div className="min-h-dvh bg-bg text-ink">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur-md">
        <div className="arch-frame flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button type="button" onClick={onBack} className="inline-flex h-8 items-center gap-1.5 border border-line bg-surface-1 px-3 text-[12.5px] text-soft transition-colors hover:border-rail hover:text-ink">
              <ArrowLeft size={13} aria-hidden /> Simulator
            </button>
            <h1 className="text-[15px] font-medium text-ink">Business Calendar</h1>
          </div>
          <div className="flex items-center gap-2">
            <div role="group" aria-label="Calendar view" className="flex border border-line bg-surface-1 p-0.5">
              <button
                type="button"
                aria-pressed={view === 'month'}
                onClick={() => setView('month')}
                className={`inline-flex h-7 items-center gap-1.5 px-2.5 text-[12px] ${view === 'month' ? 'bg-surface-3 text-ink' : 'text-soft hover:text-ink'}`}
              >
                <CalendarIcon size={13} aria-hidden /> Month
              </button>
              <button
                type="button"
                aria-pressed={view === 'agenda'}
                onClick={() => setView('agenda')}
                className={`inline-flex h-7 items-center gap-1.5 px-2.5 text-[12px] ${view === 'agenda' ? 'bg-surface-3 text-ink' : 'text-soft hover:text-ink'}`}
              >
                <List size={13} aria-hidden /> Agenda
              </button>
            </div>
            <button
              type="button"
              onClick={() => openNew()}
              className="inline-flex h-8 items-center gap-1.5 bg-cta px-3.5 text-[12.5px] font-medium text-cta-ink transition-opacity hover:opacity-90"
            >
              <Plus size={14} aria-hidden /> Add Event
            </button>
          </div>
        </div>
      </header>

      <main className="arch-frame pb-16">
        {/* Net Impact Strip */}
        <section aria-label="Monthly cash flow impact" className="grid grid-cols-2 divide-x divide-y divide-line border-b border-line bg-surface-1 md:grid-cols-4 md:divide-y-0">
          <div className="p-4 sm:p-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.09em] text-faint">Scheduled Inflows</p>
            <p className="num mt-1 text-xl font-semibold text-good">{usd(totals.inflows, 0)}</p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.09em] text-faint">Scheduled Outflows</p>
            <p className="num mt-1 text-xl font-semibold text-bad">{usd(totals.outflows, 0)}</p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.09em] text-faint">Net Monthly Impact</p>
            <p className={`num mt-1 text-xl font-semibold ${totals.net >= 0 ? 'text-good' : 'text-bad'}`}>
              {totals.net ? signed(totals.net, n => usd(n, 0)) : usd(0, 0)}
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.09em] text-faint">Events in {cursor.toLocaleDateString('en-US', { month: 'short' })}</p>
            <p className="num mt-1 text-xl font-semibold text-ink">{totals.count}</p>
          </div>
        </section>

        {/* Month Navigation + Category Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCursor(new Date(year, month - 1, 1))}
              aria-label="Previous month"
              className="grid size-8 place-items-center border border-line bg-surface-1 text-soft hover:border-rail hover:text-ink"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="min-w-[140px] text-center text-[14px] font-medium text-ink">{monthLabel}</span>
            <button
              type="button"
              onClick={() => setCursor(new Date(year, month + 1, 1))}
              aria-label="Next month"
              className="grid size-8 place-items-center border border-line bg-surface-1 text-soft hover:border-rail hover:text-ink"
            >
              <ChevronRight size={15} />
            </button>
            <button
              type="button"
              onClick={() => setCursor(new Date())}
              className="ml-1 h-8 border border-line bg-surface-1 px-2.5 font-mono text-[11px] uppercase tracking-wider text-soft hover:border-rail hover:text-ink"
            >
              Today
            </button>
          </div>

          <div className="scroll-thin flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`h-7 shrink-0 border px-2.5 text-[11.5px] ${filter === 'all' ? 'border-ink bg-surface-3 text-ink' : 'border-line bg-surface-1 text-soft hover:text-ink'}`}
            >
              All
            </button>
            {(Object.keys(CATEGORY_META) as CalendarCategory[]).map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilter(cat)}
                className={`inline-flex h-7 shrink-0 items-center gap-1.5 border px-2.5 text-[11.5px] ${filter === cat ? CATEGORY_META[cat].badge : 'border-line bg-surface-1 text-soft hover:text-ink'}`}
              >
                <span className={`size-1.5 rounded-full ${CATEGORY_META[cat].dot}`} />
                {CATEGORY_META[cat].label}
              </button>
            ))}
          </div>
        </div>

        {/* Month Grid View */}
        {view === 'month' ? (
          <div className="overflow-x-auto">
            <div className="min-w-[700px]">
              <div className="grid grid-cols-7 border-b border-line bg-surface-1">
                {WEEKDAYS.map(d => (
                  <div key={d} className="border-r border-line px-3 py-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-faint last:border-r-0">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {cells.map((cell, idx) => {
                  const list = eventsByDate.get(cell.date) ?? []
                  const isToday = cell.date === todayIso
                  return (
                    <div
                      key={cell.date}
                      onClick={() => openNew(cell.date)}
                      className={`group flex min-h-[108px] cursor-pointer flex-col border-b border-r border-line p-2 transition-colors hover:bg-surface-2/60 ${
                        (idx + 1) % 7 === 0 ? 'border-r-0' : ''
                      } ${cell.inMonth ? 'bg-bg' : 'bg-surface-1/40 text-faint'}`}
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className={`num inline-flex size-6 items-center justify-center text-[11.5px] ${isToday ? 'bg-brand-accent font-semibold text-black' : cell.inMonth ? 'text-soft' : 'text-faint/60'}`}>
                          {cell.day}
                        </span>
                        <Plus size={12} className="text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                      </div>
                      <div className="space-y-1">
                        {list.slice(0, 3).map(ev => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={e => { e.stopPropagation(); openEdit(ev) }}
                            className={`flex w-full items-center justify-between gap-1 border px-1.5 py-0.5 text-left text-[10.5px] transition-opacity hover:opacity-85 ${CATEGORY_META[ev.category].badge}`}
                          >
                            <span className="truncate font-medium">{ev.title}</span>
                            {ev.amount !== 0 && <span className="num shrink-0">{ev.amount > 0 ? '+' : ''}{usd(ev.amount, 0)}</span>}
                          </button>
                        ))}
                        {list.length > 3 && (
                          <p className="px-1 font-mono text-[10px] text-faint">+{list.length - 3} more</p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        ) : (
          /* Agenda View */
          <div className="divide-y divide-line">
            {monthEvents.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-[14px] text-soft">No events scheduled for {monthLabel}.</p>
                <button
                  type="button"
                  onClick={() => openNew()}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 border border-rail bg-surface-2 px-4 text-[13px] text-ink hover:border-ink"
                >
                  <Plus size={14} aria-hidden /> Add first event
                </button>
              </div>
            ) : (
              monthEvents.map(ev => (
                <div
                  key={ev.id}
                  onClick={() => openEdit(ev)}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-surface-1 sm:px-6"
                >
                  <div className="flex min-w-0 items-start gap-4">
                    <span className="num w-[88px] shrink-0 text-[12px] text-faint">{ev.date}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-medium text-ink">{ev.title}</span>
                        <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${CATEGORY_META[ev.category].badge}`}>
                          <span className={`size-1.5 rounded-full ${CATEGORY_META[ev.category].dot}`} />
                          {CATEGORY_META[ev.category].label}
                        </span>
                      </div>
                      {ev.notes && <p className="mt-1 text-[12.5px] text-soft">{ev.notes}</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className={`num text-[14px] font-semibold ${ev.amount > 0 ? 'text-good' : ev.amount < 0 ? 'text-bad' : 'text-faint'}`}>
                      {ev.amount === 0 ? 'Milestone' : signed(ev.amount, n => usd(n, 0))}
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete ${ev.title}`}
                      onClick={e => { e.stopPropagation(); onDelete(ev.id) }}
                      className="grid size-8 place-items-center border border-transparent text-faint hover:border-line hover:text-bad"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </main>

      {/* Add / Edit Event Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-xs" onClick={e => e.target === e.currentTarget && setEditing(null)}>
          <form onSubmit={handleSubmit} className="pop w-full max-w-[440px] border border-rail bg-surface-1 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-[15px] font-medium text-ink">{editing.mode === 'edit' ? 'Edit Event' : 'Schedule Cash-Flow Event'}</h2>
              <button type="button" onClick={() => setEditing(null)} aria-label="Close modal" className="grid size-7 place-items-center text-faint hover:text-ink">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3.5 text-[13px]">
              <label className="block">
                <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-faint">Title</span>
                <input
                  required
                  value={formTitle}
                  onChange={e => setFormTitle(e.target.value)}
                  placeholder="e.g., Price test ($5.95)"
                  className="h-9 w-full border border-line bg-bg px-3 text-ink outline-none focus:border-brand-accent"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-faint">Date</span>
                  <input
                    required
                    type="date"
                    value={formDate}
                    onChange={e => setFormDate(e.target.value)}
                    className="num h-9 w-full border border-line bg-bg px-2.5 text-ink outline-none focus:border-brand-accent"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-faint">Category</span>
                  <select
                    value={formCategory}
                    onChange={e => setFormCategory(e.target.value as CalendarCategory)}
                    className="h-9 w-full border border-line bg-bg px-2.5 text-ink outline-none focus:border-brand-accent"
                  >
                    {(Object.keys(CATEGORY_META) as CalendarCategory[]).map(cat => (
                      <option key={cat} value={cat}>{CATEGORY_META[cat].label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-faint">Cash-flow amount (+ inflow, − outflow, 0 milestone)</span>
                <input
                  type="number"
                  step="any"
                  value={formAmount}
                  onChange={e => setFormAmount(e.target.value)}
                  className="num h-9 w-full border border-line bg-bg px-3 text-ink outline-none focus:border-brand-accent"
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-faint">Notes</span>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="Optional details or expected impact"
                  className="w-full resize-none border border-line bg-bg px-3 py-2 text-ink outline-none focus:border-brand-accent"
                />
              </label>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
              {editing.mode === 'edit' && editing.event ? (
                <button
                  type="button"
                  onClick={() => { onDelete(editing.event!.id); setEditing(null) }}
                  className="inline-flex h-9 items-center gap-1.5 px-2 text-[12.5px] text-bad hover:underline"
                >
                  <Trash2 size={13} aria-hidden /> Delete
                </button>
              ) : <span />}
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setEditing(null)} className="h-9 border border-line px-3.5 text-[12.5px] text-soft hover:text-ink">Cancel</button>
                <button type="submit" className="h-9 bg-cta px-4 text-[12.5px] font-medium text-cta-ink hover:opacity-90">
                  {editing.mode === 'edit' ? 'Save changes' : 'Add event'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
