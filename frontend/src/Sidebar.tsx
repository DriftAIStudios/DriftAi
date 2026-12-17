import { ChartSpline, Moon, Search, SquarePen, Sun, X } from 'lucide-react'
import { useState } from 'react'
import { titleOf, type Note } from './notes.ts'

const day = (t: number) => new Date(t).toDateString()
function groupOf(t: number) {
  const now = new Date(), before = new Date(now)
  before.setDate(now.getDate() - 1)
  if (day(t) === now.toDateString()) return 'Today'
  if (day(t) === before.toDateString()) return 'Yesterday'
  return new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(new Date(t).getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}

interface Props {
  notes: Note[]
  openId: string | null
  onOpen: (id: string | null) => void
  onNew: () => void
  light: boolean
  onTheme: () => void
  /** Phones and small screens show this over the page. */
  shown: boolean
  onHide: () => void
}

export default function Sidebar({ notes, openId, onOpen, onNew, light, onTheme, shown, onHide }: Props) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const found = notes.filter(n => !q || `${n.title}\n${n.body}`.toLowerCase().includes(q)).sort((a, b) => b.created - a.created)
  const groups = new Map<string, Note[]>()
  for (const n of found) groups.set(groupOf(n.created), [...(groups.get(groupOf(n.created)) ?? []), n])
  const row = (on: boolean) => `flex min-h-10 w-full items-center gap-2.5 rounded-full px-3 text-left pointer-coarse:min-h-11 ${on ? 'bg-raised text-ink' : 'text-soft hover:bg-raised hover:text-ink'}`
  return (
    <>
      {shown && <div className="fixed inset-0 z-30 bg-black/50 xl:hidden" onClick={onHide} />}
      <aside aria-label="Notes" className={`flex min-h-0 flex-col gap-1 border-r border-line bg-bg p-3 max-xl:fixed max-xl:inset-y-0 max-xl:left-0 max-xl:z-40 max-xl:w-[280px] ${shown ? 'pop' : 'max-xl:hidden'}`}>
        <div className="flex h-11 items-center justify-between pl-2">
          <h1 className="flex items-center gap-2 text-lg font-medium tracking-tight">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.25" aria-hidden><path d="M3 19C7 19 8 6 12.5 6S17 14 21 14" /><circle cx="12.5" cy="6" r="2.5" fill="var(--peak)" stroke="none" /></svg>
            Drift
          </h1>
          <div className="flex">
            <button type="button" onClick={onTheme} aria-label={light ? 'Use dark mode' : 'Use light mode'} className="grid size-11 place-items-center rounded-full text-soft hover:text-ink">{light ? <Moon size={17} /> : <Sun size={17} />}</button>
            <button type="button" onClick={onHide} aria-label="Close the menu" className="grid size-11 place-items-center rounded-full text-soft hover:text-ink xl:hidden"><X size={18} /></button>
          </div>
        </div>
        <button type="button" onClick={onNew} className={row(false)}><SquarePen size={17} aria-hidden /> New note</button>
        <button type="button" aria-current={openId === null ? 'page' : undefined} onClick={() => onOpen(null)} className={row(openId === null)}><ChartSpline size={17} aria-hidden /> My numbers</button>
        <label className="mt-1 flex h-10 items-center gap-2.5 rounded-full border border-line px-3 text-faint focus-within:border-rail pointer-coarse:h-11">
          <Search size={16} aria-hidden /><span className="sr-only">Search notes</span>
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search notes" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
        <nav aria-label="Your notes" className="scroll-thin mt-2 min-h-0 flex-1 overflow-y-auto">
          {found.length === 0 && <p className="px-3 py-2 text-[13px] leading-relaxed text-faint">{q ? 'No notes match that.' : 'No notes yet. Jot down a call or an idea, and Drift adds the numbers.'}</p>}
          {[...groups].map(([name, list]) => (
            <div key={name} className="mb-3">
              <h2 className="px-3 pb-1 pt-1.5 text-xs text-faint">{name}</h2>
              {list.map(n => <button key={n.id} type="button" aria-current={n.id === openId ? 'page' : undefined} onClick={() => onOpen(n.id)} className={row(n.id === openId)}><span className="truncate">{titleOf(n)}</span></button>)}
            </div>
          ))}
        </nav>
        <p className="px-3 pb-1 text-xs leading-relaxed text-faint">Notes are saved only in this browser.</p>
      </aside>
    </>
  )
}
