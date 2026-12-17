import { Check, PanelRightClose, PanelRightOpen, SendHorizontal, Shuffle } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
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

type Entry = { id: number; from: 'owner'; text: string } | { id: number; from: 'bot'; reply: ChatReply }

interface Props {
  bots: Bot[]
  open: boolean
  onOpen: (open: boolean) => void
  inputs: Inputs
  planName: string
  ask: (bot: BotId | 'auto', message: string) => Promise<ChatReply>
  onAction: (action: QuickAction) => void
  status: string
}

export default function BotBoardDock({ bots, open, onOpen, inputs, planName, ask, onAction, status }: Props) {
  const [picked, setPicked] = useState<BotId>('cfo_bot')
  const [auto, setAuto] = useState(true)
  const [log, setLog] = useState<Entry[]>([])
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState<BotId | 'auto' | null>(null)
  const nextId = useRef(0), list = useRef<HTMLDivElement>(null)
  const target = auto ? 'auto' : picked, bot = bots.find(b => b.bot_id === picked) ?? bots[0]
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }) }, [log, waiting])

  const choose = (id: BotId) => { setPicked(id); setAuto(false); onOpen(true) }
  async function send(message: string) {
    if (!message.trim() || waiting) return
    setText('')
    setLog(l => [...l, { id: nextId.current++, from: 'owner', text: message.trim() }])
    setWaiting(target)
    const reply = await ask(target, message.trim())
    setWaiting(null)
    if (target === 'auto') setPicked(reply.bot_id)
    setLog(l => [...l, { id: nextId.current++, from: 'bot', reply }])
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void send(text) }

  if (!open) {
    return (
      <nav aria-label="Advisory board" className="flex items-center gap-1 overflow-x-auto p-2 xl:h-full xl:flex-col xl:overflow-visible">
        <button type="button" onClick={() => onOpen(true)} aria-label="Open the advisory board" title="Open the advisory board" className="grid size-11 shrink-0 place-items-center rounded-lg text-soft hover:bg-raised hover:text-ink"><PanelRightOpen size={18} /></button>
        {bots.map(b => (
          <button key={b.bot_id} type="button" onClick={() => choose(b.bot_id)} aria-label={`Ask the ${b.role}`} title={b.role} style={botStyle(b)} className="bot grid size-11 shrink-0 place-items-center rounded-lg hover:bg-raised"><BotIcon bot={b} size={18} /></button>
        ))}
      </nav>
    )
  }

  return (
    <section aria-labelledby="board" className="flex h-[640px] min-h-0 flex-col xl:h-full">
      <div className="flex items-center justify-between px-4 pt-2">
        <h2 id="board" className="text-base font-semibold">Advisory board</h2>
        <div className="flex items-center">
          <button type="button" role="switch" aria-checked={auto} onClick={() => setAuto(!auto)} className="flex min-h-11 items-center gap-2 px-2 text-[13px] text-soft hover:text-ink">
            <Shuffle size={14} aria-hidden /> Auto-route
            <span aria-hidden className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${auto ? 'justify-end bg-plan-a' : 'bg-rail'}`}><span className="size-4 rounded-full bg-white" /></span>
          </button>
          <button type="button" onClick={() => onOpen(false)} aria-label="Close the advisory board" className="grid size-11 place-items-center rounded-lg text-soft hover:text-ink"><PanelRightClose size={18} /></button>
        </div>
      </div>

      <div role="group" aria-label="Choose a specialist" className="grid grid-cols-4 gap-1.5 px-4 pb-3 pt-1">
        {bots.map(b => {
          const on = !auto && b.bot_id === picked
          return (
            <button key={b.bot_id} type="button" aria-pressed={on} aria-label={b.role} title={b.role} onClick={() => choose(b.bot_id)} style={botStyle(b)}
              className={`bot flex h-[58px] flex-col items-center justify-center gap-1 rounded-lg border text-[11px] font-medium transition-colors ${on ? 'border-bot bg-raised text-ink ring-1 ring-bot' : 'border-line text-soft hover:bg-raised hover:text-ink'}`}>
              <BotIcon bot={b} size={18} />{SHORT_ROLE[b.bot_id] ?? b.name}
            </button>
          )
        })}
      </div>
      <p className="border-b border-line px-4 pb-3 text-[13px] leading-snug text-soft">
        {auto ? 'Ask anything. Your question goes to the specialist who fits best.' : <><span className="font-medium text-ink">{bot.role}.</span> {bot.focus}.</>}
      </p>

      <div ref={list} role="log" aria-label="Conversation" className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {log.length === 0 && <p className="text-[13px] text-faint">Answers use the numbers on your screen. Buttons under an answer change {planName}, and Undo takes it back.</p>}
        {log.map(entry => {
          if (entry.from === 'owner') return <p key={entry.id} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-raised px-3.5 py-2.5">{entry.text}</p>
          const b = bots.find(x => x.bot_id === entry.reply.bot_id) ?? bots[0]
          return (
            <div key={entry.id} style={botStyle(b)} className="bot">
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-bot"><BotIcon bot={b} size={15} />{entry.reply.role}</p>
              <p className="mt-1 whitespace-pre-wrap leading-relaxed">{entry.reply.reply}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {entry.reply.quick_actions.map(a => {
                  const done = Object.entries(a.suggested_inputs).every(([k, v]) => inputs[k as keyof Inputs] === v)
                  return (
                    <button key={a.label} type="button" disabled={done} onClick={() => onAction(a)}
                      className="flex min-h-9 items-center gap-1.5 rounded-full border border-bot px-3 py-1 text-left text-[13px] hover:bg-raised disabled:border-line disabled:text-faint pointer-coarse:min-h-11">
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

      <div className="border-t border-line px-4 pb-3 pt-3">
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {STARTERS[target].map(s => (
            <button key={s} type="button" disabled={!!waiting} onClick={() => void send(s)} className="min-h-8 rounded-full bg-raised px-3 py-1 text-left text-[13px] text-soft hover:text-ink disabled:opacity-50 pointer-coarse:min-h-11">{s}</button>
          ))}
        </div>
        <form onSubmit={submit} className="flex items-center gap-2 rounded-xl border border-line bg-bg pl-3.5 pr-1 focus-within:border-soft">
          <input aria-label="Your question" value={text} maxLength={1000} onChange={e => setText(e.target.value)} placeholder={auto ? 'Ask the board' : `Ask the ${bot.role}`} className="h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" />
          <button type="submit" disabled={!text.trim() || !!waiting} aria-label="Send" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cta text-cta-ink disabled:opacity-30"><SendHorizontal size={16} /></button>
        </form>
        <p className="mt-2 text-xs text-faint">{status}</p>
      </div>
    </section>
  )
}
