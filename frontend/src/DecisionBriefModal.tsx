import { CalendarPlus, CircleAlert, CircleCheck, Eye, Printer, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Bot, Memo, RiskCategory, Status, Verdict } from './types.ts'
import { BotIcon, Pill, botStyle, usd } from './ui.tsx'

const VERDICT: Record<Verdict, [Status, string]> = { approve: ['good', 'Approve'], revise: ['watch', 'Revise'], caution: ['alert', 'Caution'] }
const STATUS: Record<Status, [string, typeof Eye]> = { good: ['Good', CircleCheck], watch: ['Watch', Eye], alert: ['Alert', CircleAlert] }
const RISK: Record<RiskCategory, string> = {
  labor_cliff: 'Hiring cliff', elasticity_loss: 'Losing customers on price', margin_squeeze: 'Thin margin', ad_diminishing_returns: 'Ads paying back less',
  cash_flow_risk: 'Cash flow', supplier_cost_risk: 'Supplier costs', service_strain: 'Stretched team',
}

export interface Brief { memo: Memo & {origin?:string}; business: string; about: string; date: Date }

export default function DecisionBriefModal({
  brief: { memo, business, about, date },
  bots,
  onClose,
  onScheduleBrief,
}: {
  brief: Brief
  bots: Bot[]
  onClose: () => void
  onScheduleBrief?: (memo: Memo) => void
}) {
  const closeButton = useRef<HTMLButtonElement>(null), close = useRef(onClose)
  const [scheduled, setScheduled] = useState(false)
  close.current = onClose
  useEffect(() => {
    const root = document.getElementById('root')!, before = document.activeElement as HTMLElement | null, title = document.title
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current() }
    root.inert = true
    document.body.style.overflow = 'hidden'
    document.body.classList.add('is-printing-brief')
    document.title = `Drift brief, ${business}`
    closeButton.current?.focus()
    addEventListener('keydown', onKey)
    return () => {
      root.inert = false
      document.body.style.overflow = ''
      document.body.classList.remove('is-printing-brief')
      document.title = title
      removeEventListener('keydown', onKey)
      before?.focus()
    }
  }, [business])
  const [tone, verdict] = VERDICT[memo.verdict]
  const cfo = bots.find(b => b.bot_id === 'cfo_bot')

  return createPortal(
    <div className="brief fixed inset-0 z-50 overflow-y-auto bg-black/75 p-3 backdrop-blur-xs sm:p-8" onClick={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="memo-title" className="paper mx-auto max-w-[860px] rounded-[20px] border border-line bg-panel p-5 text-ink shadow-2xl sm:p-8 print:text-black">
        <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => window.print()} className="flex h-10 items-center gap-2 rounded-full bg-cta px-4 text-[13px] font-medium text-cta-ink hover:opacity-90">
              <Printer size={15} aria-hidden /> Print or save PDF
            </button>
            {onScheduleBrief && (
              <button
                type="button"
                disabled={scheduled}
                onClick={() => { onScheduleBrief(memo); setScheduled(true) }}
                className="flex h-10 items-center gap-2 rounded-full border border-rail bg-raised px-4 text-[13px] font-medium text-ink transition-colors hover:border-ink disabled:opacity-60"
              >
                <CalendarPlus size={15} aria-hidden /> {scheduled ? 'Scheduled to Calendar' : 'Schedule steps to Calendar'}
              </button>
            )}
          </div>
          <button ref={closeButton} type="button" onClick={onClose} aria-label="Close the brief" className="grid size-10 place-items-center rounded-full text-soft hover:bg-raised hover:text-ink"><X size={19} /></button>
        </div>

        <header className="border-b-2 border-ink pb-4 print:pb-2">
          <p className="flex flex-wrap justify-between gap-x-6 text-[13px] text-soft print:text-[9pt]">
            <span>Drift Decision Brief for <strong className="font-semibold text-ink">{business}</strong>, {about}{memo.origin && ' · '+memo.origin}</span>
            <time dateTime={date.toISOString()}>{date.toLocaleDateString('en-US', { dateStyle: 'long' })}</time>
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 print:mt-1.5">
            <h2 id="memo-title" className="text-2xl font-semibold tracking-tight print:text-[17pt]">{memo.memo_title}</h2>
            <span className={`rounded-full px-4 py-1.5 text-base font-semibold print:py-0.5 print:text-[11pt] ${tone === 'good' ? 'bg-good-bg text-good' : tone === 'watch' ? 'bg-warn-bg text-warn' : 'bg-bad-bg text-bad'}`}>{verdict}</span>
          </div>
        </header>

        <section className="grid gap-5 py-5 sm:grid-cols-[1fr_200px] print:grid-cols-[1fr_44mm] print:gap-4 print:py-2.5">
          <div>
            <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-soft print:text-[9pt]">{cfo && <span className="bot" style={botStyle(cfo)}><BotIcon bot={cfo} size={15} /></span>} From your Virtual CFO</h3>
            <p className="mt-1.5 text-[15px] leading-relaxed print:mt-0.5 print:text-[10pt] print:leading-snug">{memo.executive_summary}</p>
          </div>
          <div className="rounded-xl bg-raised p-4 print:p-2.5">
            <p className="text-[13px] text-soft print:text-[8.5pt]">Estimated upside</p>
            <p className="num mt-1 text-2xl font-semibold print:mt-0 print:text-[15pt]">{usd(memo.estimated_monthly_upside, 0)}</p>
            <p className="text-[13px] text-soft print:text-[8.5pt]">a month</p>
          </div>
        </section>

        <h3 className="mb-2.5 font-semibold print:mb-1.5">What the seven specialists said</h3>
        <div className="grid gap-2.5 sm:grid-cols-2 print:grid-cols-2 print:gap-1.5">
          {memo.bot_opinions.map((o, n) => {
            const bot = bots.find(b => b.bot_id === o.bot_id), [text, Icon] = STATUS[o.status]
            return (
              <article key={o.bot_id} style={bot && botStyle(bot)} className={`bot rounded-xl border border-line p-3.5 print:p-2 ${n === 6 ? 'sm:col-span-2 print:col-span-2' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-[13px] font-semibold print:text-[9pt]">{bot && <BotIcon bot={bot} size={15} />}{o.role}</h4>
                  <Pill tone={o.status}><Icon size={12} aria-hidden />{text}</Pill>
                </div>
                <p className="mt-1.5 text-[13.5px] leading-snug text-soft print:mt-0.5 print:text-[8.8pt]">{o.take}</p>
              </article>
            )
          })}
        </div>

        <section className="mt-4 rounded-xl border border-warn bg-warn-bg p-4 print:mt-2.5 print:p-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="font-semibold">Top hidden risk</h3>
            <span className="rounded-md border border-warn px-2 py-0.5 text-xs font-medium text-warn">{RISK[memo.top_hidden_risk.category] ?? memo.top_hidden_risk.category}</span>
          </div>
          <p className="mt-1.5 leading-relaxed print:mt-0.5 print:leading-snug">{memo.top_hidden_risk.detail}</p>
        </section>

        <section className="mt-5 print:mt-2.5">
          <h3 className="font-semibold">Your three-step plan</h3>
          <ol className="mt-2.5 space-y-2.5 print:mt-1 print:space-y-1">
            {memo.action_steps.map((step, n) => (
              <li key={n} className="flex gap-3 leading-relaxed print:leading-snug"><span className="num grid size-6 shrink-0 place-items-center rounded-full bg-ink text-[13px] font-semibold text-panel print:size-5 print:text-[9pt]">{n + 1}</span><span>{step}</span></li>
            ))}
          </ol>
        </section>
        <p className="mt-5 border-t border-line pt-3 text-xs text-faint print:mt-2.5 print:pt-1.5 print:text-[8pt]">These are estimates from the numbers you entered, not a forecast. Test small changes first.</p>
      </div>
    </div>, document.body)
}
