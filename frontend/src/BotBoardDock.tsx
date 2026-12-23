import { Check, Copy, NotebookPen, Shuffle, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { NotesReply } from './notes.ts'
import type { Bot, BotId, ChatReply, Inputs, QuickAction } from './types.ts'
import { ADVISORS } from './advisors.ts'
import { useTeamLooks } from './BotAvatar.tsx'
import { BotIcon, SHORT_ROLE, botStyle, usd } from './ui.tsx'

const STARTERS: Record<BotId | 'auto', string[]> = {
  auto: ['What should I do first?', 'Should I raise my prices?', 'Can I survive a slow month?'],
  finance_bot: ['Am I making enough profit?', 'What price would the model test next?'],
  analyst_bot: ['What if I raise prices by 10%?', 'How sure is the best price?'],
  marketing_bot: ['Is my ad spend paying off?', 'What if I cut ads by $10?'],
  ops_bot: ['When would I need another worker?', 'Do I need everyone on shift?'],
  risk_bot: ['Can I survive a slow month?', 'What if my rent goes up 10%?'],
  supply_chain_bot: ['What if my supplier raises prices by 10%?', 'Are my costs too high?'],
  cx_bot: ['Will regulars be upset by my price?', 'Is my team stretched too thin?'],
  cfo_bot: ['What should I do first?', 'Give me the big picture.'],
}

export interface ReplyBasis { plan: string; price: number; dailyProfit: number; demand: number }
export type Entry = { id: number; basis?: ReplyBasis } & ({ from: 'owner'; text: string; resolvedQuestion?: string } | { from: 'bot'; reply: ChatReply } | { from: 'notes'; reply: NotesReply })

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [state, setState] = useState(label)
  useEffect(() => {
    if (state === label) return
    const timer = setTimeout(() => setState(label), 2000)
    return () => clearTimeout(timer)
  }, [state, label])
  return (
    <button type="button" aria-live="polite" onClick={async () => {try {await navigator.clipboard.writeText(text); setState('Copied')} catch {setState('Could not copy')}}}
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
  inputs: Inputs
  planName: string
  ask: (message: string) => void
  onAction: (action: QuickAction) => void
  onOpenNote: (id: string) => void
  status: string
}

export default function BotBoardDock({ bots, log, waiting, target, inputs, planName, ask, onAction, onOpenNote, status }: Props) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.focus({preventScroll:true}) }, [target])
  const bot = bots.find(b => b.bot_id === target)
  const { nameOf } = useTeamLooks()
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [log, waiting])

  return (
    <section aria-label="Advisory conversation" className="workspace-chat flex min-h-[280px] flex-1 flex-col">
      <div ref={list} role="log" aria-label="Conversation" tabIndex={0} className="workspace-chat-log scroll-thin min-h-[100px] flex-1 space-y-6 overflow-y-auto">
        {log.length === 0 && (
          <div className="workspace-chat-empty">
            {bot && <span className="workspace-mascot-greeting"><BotIcon bot={bot} size={108} /></span>}
            <p className="text-2xl font-semibold tracking-tight">{bot ? `Hi, I’m ${nameOf(bot.bot_id)}.` : 'What are you deciding?'}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-soft">{bot ? `${bot.role}. ${ADVISORS[bot.bot_id].job}` : `Ask about your numbers or your notes. Review suggestions before applying them to ${planName}, and Undo takes it back.`}</p>
          </div>
        )}
        {log.map(entry => {
          if (entry.from === 'owner') return <p key={entry.id} className="workspace-owner-message ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-raised px-5 py-3">{entry.text}</p>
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
            <div key={entry.id} style={botStyle(b)} className={'bot workspace-reply' + (entry === log[log.length - 1] ? ' workspace-reply-arrive' : '')}>
              <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-bot"><BotIcon bot={b} size={36} />{nameOf(b.bot_id)}, {entry.reply.role}
                <span className="ml-auto text-xs font-normal text-faint">{entry.reply.source === 'supplied' ? 'Your figures' : entry.reply.source === 'purchases' ? 'Your purchase list' : entry.reply.source === 'evidence' ? 'Evidence' : entry.reply.source === 'clarify' ? 'Needs details' : entry.reply.source === 'reported' ? 'Your counts · local' : entry.reply.source === 'guidance' ? 'Guided suggestion' : entry.reply.source === 'device-model' ? 'On-device calculation' : entry.reply.source === 'server-model' ? 'Model calculation' : entry.reply.source === 'ai-wording' ? ('AI response · '+(entry.reply.providerName??'modeled inputs')) : 'Advisor response'}</span>
              </div>
              {entry.reply.source==='ai-wording' && <p className="text-xs text-soft">Based on plan estimates. Verify the advice before acting.</p>}
              {entry.reply.wording==='local' && entry.reply.source!=='device-model' && <p className="text-xs text-soft">Answered on this device using rules.</p>}
              {entry.reply.wording==='fallback' && <p className="text-xs text-soft">AI unavailable or reply rejected. Showing a rules-based answer.</p>}
              {['unauthenticated','unavailable'].includes(entry.reply.wording||'') && <p className="text-xs text-soft">AI unavailable for this request. Using plan rules.</p>}
              <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed">{entry.reply.reply}</p>
              {entry.basis && entry.reply.source!=='guidance' && <details><summary>Plan assumptions at reply</summary><p className="workspace-reply-basis text-xs text-faint">{entry.basis.plan} · {usd(entry.basis.price)} per sale · {entry.basis.demand.toLocaleString()} modeled sales · {usd(entry.basis.dailyProfit)}/day profit · whole shifts · 30-day month</p></details>}
              {entry.reply.source==='guidance'&&entry.reply.reply.includes('Divide first-time')&&<p className="text-xs text-soft mt-3">Enter aggregate counts only, in this format: “X of Y returned within 30 days”.</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {entry.reply.quick_actions.map(a => {
                  const done = Object.entries(a.suggested_inputs).every(([k, v]) => inputs[k as keyof Inputs] === v)
                  return (
                    <button key={a.label} type="button" disabled={done} onClick={() => onAction(a)}
                      className="flex min-h-9 items-center gap-1.5 rounded-full border border-rail px-3 py-1 text-left text-[13px] hover:bg-raised disabled:border-line disabled:text-faint pointer-coarse:min-h-11">
                      {done && <Check size={14} aria-hidden />}{done ? a.label : 'Review: ' + a.label}{done && <span className="sr-only">, already set</span>}
                    </button>
                  )
                })}
                <CopyButton text={entry.reply.reply} />
              </div>
            </div>
          )
        })}
        {waiting === target && (
          <p className="typing flex items-center gap-1 text-[13px] text-faint" role="status">
            {bot && <span className="workspace-mascot-thinking"><BotIcon bot={bot} size={42} state="thinking"/></span>}
            {waiting === 'auto' ? 'Checking the question' : `${waiting ? nameOf(waiting) : 'Drift'} is checking the model`}<span className="typing-dot">.</span><span className="typing-dot">.</span><span className="typing-dot">.</span>
          </p>
        )}
      </div>

      <div className="workspace-chat-starters shrink-0 px-2 pb-2 pt-2">
        {log.length === 0 && <div aria-label="Questions to try" role="group" className="scroll-thin flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
          {STARTERS[target].map(s => (
            <button key={s} type="button" disabled={!!waiting} onClick={() => ask(s)} className="min-h-9 rounded-full border border-line px-3 py-1 text-left text-[13px] text-soft hover:bg-raised hover:text-ink disabled:opacity-50 pointer-coarse:min-h-11">{s}</button>
          ))}
        </div>}
        <p className="mt-2.5 text-xs text-faint">{status}</p>
      </div>
    </section>
  )
}

export function BotSelector({ bots, target, onTarget, compact = false, previews = {} }: { previews?: Record<string, string>; bots: Bot[]; target: BotId | 'auto' | null; onTarget: (target: BotId | 'auto') => void; compact?: boolean }) {
  const strip = useRef<HTMLDivElement>(null)
  const { nameOf } = useTeamLooks()
  useEffect(()=>{
    const el=strip.current
    const selected=el?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if(!compact || !el || !selected || el.scrollWidth<=el.clientWidth) return
    const offset=selected.getBoundingClientRect().left - el.getBoundingClientRect().left
    if(offset<0 || offset+selected.offsetWidth>el.clientWidth) el.scrollLeft+=offset-(el.clientWidth-selected.offsetWidth)/2
  },[compact,target])
  const primary: BotId[] = ['finance_bot', 'analyst_bot', 'cfo_bot']
  const ordered = compact ? bots : [...bots].sort((a,b) => (primary.includes(a.bot_id) ? primary.indexOf(a.bot_id) : 3) - (primary.includes(b.bot_id) ? primary.indexOf(b.bot_id) : 3))
  return (
    <section aria-label="Advisory team" className="shrink-0">
      <div className="flex min-h-11 items-center justify-between px-1">
        <h2 className="text-sm font-semibold">Advisory team</h2>
        <div className="flex items-center gap-1"><button type="button" title="Auto-route" aria-label="Auto-route" aria-pressed={target === 'auto'} onClick={() => onTarget('auto')} className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs text-soft hover:bg-raised hover:text-ink"><Shuffle size={13} aria-hidden /> Auto-route</button>
          {compact && <button type="button" aria-label="Scroll through advisors" title="Scroll through advisors" className="workspace-more-advisors" onClick={() => {
            const el=strip.current; if (!el) return
            if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 5) el.scrollTo({left:0, behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
            else el.scrollBy({left:el.clientWidth * .8,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
          }}><ChevronRight size={16}/></button>}</div>
      </div>
      <div ref={strip} role="group" aria-label="Choose a specialist" className={compact ? "workspace-mobile-team" : "workspace-team-grid"}>
        {ordered.map((b, i) => (
          <button key={b.bot_id} type="button" aria-pressed={target === b.bot_id} title={`Chat with ${nameOf(b.bot_id)}, ${b.role}`} onClick={() => onTarget(b.bot_id)} style={botStyle(b)}
            className={`bot workspace-bot ${compact ? 'workspace-bot-tile' : i < 3 ? 'workspace-bot-tile' : 'workspace-bot-row'}`}>
            <BotIcon bot={b} size={compact ? 65 : i < 3 ? 46 : 37} />
            <span className="min-w-0"><span className="block truncate font-medium">{compact ? SHORT_ROLE[b.bot_id] ?? b.name : nameOf(b.bot_id)}</span>{!compact && i >= 3 && <span className="block truncate text-[11px] text-faint">{previews[b.bot_id] || b.role}</span>}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
