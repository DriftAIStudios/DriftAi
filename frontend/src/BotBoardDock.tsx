import { Check, Copy, NotebookPen, Shuffle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { NotesReply } from './notes.ts'
import type { Bot, BotId, ChatReply, Inputs, QuickAction } from './types.ts'
import { BotIcon, SHORT_ROLE, botStyle } from './ui.tsx'

const STARTERS: Record<BotId | 'auto', string[]> = {
  auto: ['What should I do first?', 'Should I raise my prices?', 'Can I survive a slow month?'],
  finance_bot: ['Am I making enough profit?', 'How much am I leaving on the table?'],
  analyst_bot: ['What if I raise prices by 10%?', 'How sure is the best price?'],
  marketing_bot: ['Is my ad spend paying off?', 'What if I cut ads by $10?'],
  ops_bot: ['Am I close to a hiring cliff?', 'Do I need everyone on shift?'],
  risk_bot: ['Can I survive a slow month?', 'What if my rent goes up 10%?'],
  supply_chain_bot: ['What if my supplier raises prices by 10%?', 'Are my costs too high?'],
  cx_bot: ['Will regulars be upset by my price?', 'Is my team stretched too thin?'],
  cfo_bot: ['What should I do first?', 'Give me the big picture.'],
}

export type Entry = { id: number } & ({ from: 'owner'; text: string } | { from: 'bot'; reply: ChatReply } | { from: 'notes'; reply: NotesReply })

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [state, setState] = useState(label)
  useEffect(() => {
    if (state === label) return
    const timer = setTimeout(() => setState(label), 2000)
    return () => clearTimeout(timer)
  }, [state, label])
  return (
    <button type="button" aria-live="polite" onClick={() => void navigator.clipboard.writeText(text).then(() => setState('Copied'), () => setState('Could not copy'))}
      className="flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] text-soft hover:bg-raised hover:text-ink pointer-coarse:h-11">
      {state === 'Copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{state}
    </button>
  )
}

interface Props {
  bots: Bot[]
  log: Entry[]
  waiting: BotId | 'auto' | null
  target: BotId | 'auto'
  onTarget: (target: BotId | 'auto') => void
  inputs: Inputs
  planName: string
  ask: (message: string) => void
  onAction: (action: QuickAction) => void
  onOpenNote: (id: string) => void
  status: string
}

export default function BotBoardDock({ bots, log, waiting, target, onTarget, inputs, planName, ask, onAction, onOpenNote, status }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const last = useRef<BotId>('cfo_bot')
  if (target !== 'auto') last.current = target
  const auto = target === 'auto', bot = bots.find(b => b.bot_id === target)
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }) }, [log, waiting])

  return (
    <section aria-labelledby="board" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 items-center justify-between px-4">
        <h2 id="board" className="text-base font-medium">Advisory board</h2>
        <button type="button" role="switch" aria-checked={auto} onClick={() => onTarget(auto ? last.current : 'auto')} className="flex min-h-11 items-center gap-2 text-[13px] text-soft hover:text-ink">
          <Shuffle size={14} aria-hidden /> Auto-route
          <span aria-hidden className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${auto ? 'justify-end bg-cta' : 'bg-rail'}`}><span className={`size-4 rounded-full ${auto ? 'bg-cta-ink' : 'bg-ink'}`} /></span>
        </button>
      </div>
      <div role="group" aria-label="Choose a specialist" className="grid grid-cols-4 gap-1 px-3 pb-2">
        {bots.map(b => {
          const on = b.bot_id === target
          return (
            <button key={b.bot_id} type="button" aria-pressed={on} aria-label={b.role} title={b.role} onClick={() => onTarget(b.bot_id)} style={botStyle(b)}
              className={`bot flex h-[54px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium transition-colors ${on ? 'bg-raised text-ink ring-1 ring-bot' : 'text-soft hover:bg-raised hover:text-ink'}`}>
              <BotIcon bot={b} size={18} />{SHORT_ROLE[b.bot_id] ?? b.name}
            </button>
          )
        })}
      </div>

      <div ref={list} role="log" aria-label="Conversation" tabIndex={0} className="scroll-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {log.length === 0 && (
          <div className="pt-4">
            <p className="text-xl font-medium tracking-tight">{bot ? bot.role : 'What are you deciding?'}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-soft">{bot ? `${bot.focus}.` : `Ask about your numbers or your notes. Buttons under an answer change ${planName}, and Undo takes it back.`}</p>
          </div>
        )}
        {log.map(entry => {
          if (entry.from === 'owner') return <p key={entry.id} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-raised px-4 py-2.5">{entry.text}</p>
          if (entry.from === 'notes') {
            return (
              <div key={entry.id}>
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-soft"><NotebookPen size={15} aria-hidden />Your notes</p>
                <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed">{entry.reply.text}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {entry.reply.refs.map(r => (
                    <button key={r.id} type="button" onClick={() => onOpenNote(r.id)} className="min-h-9 max-w-full truncate rounded-full border border-line px-3 text-[13px] hover:bg-raised pointer-coarse:min-h-11">Open {r.title}</button>
                  ))}
                  {entry.reply.refs.length > 0 && <CopyButton text={entry.reply.text} />}
                </div>
              </div>
            )
          }
          const b = bots.find(x => x.bot_id === entry.reply.bot_id) ?? bots[0]
          return (
            <div key={entry.id} style={botStyle(b)} className="bot">
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-bot"><BotIcon bot={b} size={15} />{entry.reply.role}</p>
              <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed">{entry.reply.reply}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {entry.reply.quick_actions.map(a => {
                  const done = Object.entries(a.suggested_inputs).every(([k, v]) => inputs[k as keyof Inputs] === v)
                  return (
                    <button key={a.label} type="button" disabled={done} onClick={() => onAction(a)}
                      className="flex min-h-9 items-center gap-1.5 rounded-full border border-rail px-3 py-1 text-left text-[13px] hover:bg-raised disabled:border-line disabled:text-faint pointer-coarse:min-h-11">
                      {done && <Check size={14} aria-hidden />}{a.label}{done && <span className="sr-only">, already set</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        {waiting && (
          <p className="typing flex items-center gap-1 text-[13px] text-faint" role="status">
            {waiting === 'auto' ? 'Finding the right specialist' : `${bots.find(b => b.bot_id === waiting)?.role} is thinking`}<span>.</span><span>.</span><span>.</span>
          </p>
        )}
      </div>

      <div className="px-4 pb-3 pt-2">
        <div aria-label="Questions to try" role="group" className="flex flex-wrap gap-1.5">
          {STARTERS[target].map(s => (
            <button key={s} type="button" disabled={!!waiting} onClick={() => ask(s)} className="min-h-9 rounded-full border border-line px-3 py-1 text-left text-[13px] text-soft hover:bg-raised hover:text-ink disabled:opacity-50 pointer-coarse:min-h-11">{s}</button>
          ))}
        </div>
        <p className="mt-2.5 text-xs text-faint">{status}</p>
      </div>
    </section>
  )
}
