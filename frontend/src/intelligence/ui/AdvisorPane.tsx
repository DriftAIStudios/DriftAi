import { ArrowUp, Square, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BOTS } from '../../fallbackBots.ts'
import type { BotId } from '../../types.ts'
import { BotIcon, botStyle, SHORT_ROLE } from '../../ui.tsx'
import { AdvisorSession, type AdvisorReply } from '../advisors/session.ts'
import { ORIGIN_LABEL } from '../contracts.ts'
import { primary, secondary } from './ModelPanel.tsx'
import type { LocalAi } from './useLocalAi.ts'

interface Entry { id: number; question: string; reply: AdvisorReply | null; error?: string }

/** Specialists: calculator first (works without AI), local-model advice labelled separately. Not saved. */
export default function AdvisorPane({ ai }: { ai: LocalAi }) {
  const session = useRef(new AdvisorSession())
  const [specialist, setSpecialist] = useState<BotId>('finance_bot')
  const [entries, setEntries] = useState<Entry[]>([])
  const [text, setText] = useState('')
  const [fictional, setFictional] = useState(true)
  const [busy, setBusy] = useState(false)
  const [, bump] = useState(0)
  const ctrl = useRef<AbortController | null>(null)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollTo(), which React would treat as a cleanup.
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [entries])
  useEffect(() => () => ctrl.current?.abort(), [])

  const ask = async (e?: FormEvent) => {
    e?.preventDefault()
    const q = text.trim().slice(0, 1500)
    if (!q || busy) return
    setText('')
    const id = Date.now()
    setEntries(list => [...list, { id, question: q, reply: null }].slice(-20))
    setBusy(true)
    ctrl.current = new AbortController()
    try {
      const reply = await session.current.ask(specialist, q, { provider: ai.ready ? ai.provider : null, modelId: ai.ready ? ai.model?.id ?? null : null, signal: ctrl.current.signal }, fictional ? 'fictional_example' : 'user_supplied')
      setEntries(list => list.map(x => (x.id === id ? { ...x, reply } : x)))
    } catch (err) {
      setEntries(list => list.map(x => (x.id === id ? { ...x, error: err instanceof Error ? err.message : 'Failed' } : x)))
    } finally {
      setBusy(false)
    }
  }

  const constraints = session.current.ledger.active('advisor')
  return (
    <section aria-label="Specialists" className="flex min-h-0 flex-1 flex-col gap-3">
      <div role="radiogroup" aria-label="Specialist" className="scroll-thin flex gap-1.5 overflow-x-auto pb-1">
        {BOTS.map(b => (
          <button key={b.bot_id} type="button" role="radio" aria-checked={specialist === b.bot_id} onClick={() => setSpecialist(b.bot_id)} style={botStyle(b)}
            className={`bot inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm ${specialist === b.bot_id ? 'border-rail bg-surface-2 text-ink' : 'border-line bg-surface-1 text-soft'}`}>
            <BotIcon bot={b} size={15} /> {SHORT_ROLE[b.bot_id] ?? b.name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={fictional} onChange={e => setFictional(e.target.checked)} className="size-4" /> My numbers are a fictional example</label>
        <span className="text-faint">· Specialist chats are not saved.</span>
        {!ai.ready && <span className="text-faint">· Local AI is off: you get calculator answers only.</span>}
      </div>
      {constraints.length > 0 && (
        <ul aria-label="Rules for this chat" className="flex flex-wrap gap-1.5">
          {constraints.map(c => (
            <li key={c.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-1 py-0.5 pl-2.5 pr-1 text-xs">{c.text}
              <button type="button" aria-label={`Remove rule: ${c.text}`} onClick={() => { session.current.ledger.remove(c.id); bump(n => n + 1) }} className="grid size-7 place-items-center rounded-full text-faint hover:text-ink"><X size={12} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <div ref={log} aria-live="polite" className="scroll-thin min-h-[200px] flex-1 space-y-4 overflow-y-auto rounded-2xl border border-line bg-surface-1 p-3">
        {!entries.length && <p className="text-sm text-soft">Try: “Fictional shop: 120 units at $10, $4 variable per unit, $200 fixed. What’s my profit?” or “How could I improve customer retention without changing prices?”</p>}
        {entries.map(en => (
          <div key={en.id} className="space-y-2">
            <p className="ml-8 rounded-2xl bg-surface-2 px-3 py-2 text-sm">{en.question}</p>
            {!en.reply && !en.error && <p className="text-sm text-soft">Thinking…</p>}
            {en.error && <p className="text-sm text-bad">{en.error}</p>}
            {en.reply && (
              <div className="space-y-2">
                <p className="text-xs text-faint">{en.reply.role}</p>
                {en.reply.blocks.map((b, n) => (
                  <div key={n} className="rounded-xl border border-line p-2.5">
                    <p className="mb-1 text-xs font-medium text-faint">{b.title} · {ORIGIN_LABEL[b.origin]}{b.incomplete ? ' · incomplete (ran out of room)' : ''}</p>
                    {b.figures ? (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                        {b.figures.map(f => <div key={f.key} className="contents"><dt className="text-soft">{f.label}</dt><dd className="num">{f.value} <span className="text-faint">({f.formula})</span></dd></div>)}
                      </dl>
                    ) : <p className="whitespace-pre-wrap text-sm">{b.text}</p>}
                    {b.note && <p className="mt-1 text-xs text-faint">{b.note}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <form onSubmit={e => void ask(e)} className="flex items-end gap-2">
        <label className="sr-only" htmlFor="intel-adv-input">Question for the specialist</label>
        <textarea id="intel-adv-input" rows={2} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask() } }}
          placeholder="Ask with your numbers, or for advice" className="min-h-12 flex-1 resize-none rounded-2xl border border-line bg-panel px-3 py-2.5 text-base focus:border-rail focus:outline-none" />
        {busy ? <button type="button" className={secondary} onClick={() => ctrl.current?.abort()} aria-label="Stop"><Square size={15} aria-hidden /></button>
          : <button type="submit" className={primary} disabled={!text.trim()} aria-label="Ask"><ArrowUp size={16} aria-hidden /></button>}
      </form>
    </section>
  )
}
