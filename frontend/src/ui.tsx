import type { CSSProperties, ReactNode } from 'react'
import type { Bot, Metrics, PlanKey, Status } from './types.ts'

export { signed, usd } from './format.ts'

export const planColor = (p: PlanKey) => (p === 'A' ? 'var(--plan-a)' : 'var(--plan-b)')

const TONES: Record<Status, string> = { good: 'bg-good-bg text-good', watch: 'bg-warn-bg text-warn', alert: 'bg-bad-bg text-bad' }
export const toneText: Record<Status, string> = { good: 'text-good', watch: 'text-warn', alert: 'text-bad' }
export const Pill = ({ tone, children }: { tone: Status; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>
)

/** The best price is only the highest one searched, so the gap to it is not a finding. */
export const gapUnclear = (m: Metrics) => m.warnings.includes('optimal_price_at_search_limit') || m.warnings.includes('demand_projection_capped')
export function gapTone(m: Metrics): Status {
  const gap = -m.drift_gap
  if (gap < Math.max(5, 0.02 * Math.abs(m.net_daily_profit))) return 'good'
  return gapUnclear(m) || gap <= 0.3 * m.optimal_daily_profit ? 'watch' : 'alert'
}

export { default as BotIcon } from './BotAvatar.tsx'
/** Put this with className="bot" so `text-bot` and friends use the bot's own colour. */
export const botStyle = (bot: Bot) => ({ '--bot-raw': bot.color }) as CSSProperties

/** Titles short enough for the switcher. */
export const SHORT_ROLE: Record<string, string> = {
  finance_bot: 'Finance', analyst_bot: 'Analyst', marketing_bot: 'Marketing', ops_bot: 'Operations', risk_bot: 'Risk', supply_chain_bot: 'Supply',
  cx_bot: 'Customers', cfo_bot: 'CFO',
}
