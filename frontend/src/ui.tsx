import { ChartLine, CircleDollarSign, Gavel, HardHat, HeartHandshake, Megaphone, MessageCircle, Package, ShieldAlert, type LucideIcon } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import type { Bot, Metrics, PlanKey, Status } from './types.ts'

/** $1,234.50, with cents only where they help. */
export const usd = (x: number, cents = 2) =>
  `${x < 0 && Number(x.toFixed(cents)) !== 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`
export const signed = (x: number, show: (n: number) => string = String) => (x > 0 ? '+' : x < 0 ? '−' : '') + show(Math.abs(x))

export const planColor = (p: PlanKey) => (p === 'A' ? 'var(--plan-a)' : 'var(--plan-b)')

const TONES: Record<Status, string> = { good: 'bg-good-bg text-good', watch: 'bg-warn-bg text-warn', alert: 'bg-bad-bg text-bad' }
export const toneText: Record<Status, string> = { good: 'text-good', watch: 'text-warn', alert: 'text-bad' }
export const Pill = ({ tone, children }: { tone: Status; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>
)

/** The best price is only the highest one searched, so the gap to it is not a finding. */
export const gapUnclear = (m: Metrics) => m.warnings.includes('optimal_price_at_search_limit')
export function gapTone(m: Metrics): Status {
  const gap = -m.drift_gap
  if (gap < Math.max(5, 0.02 * Math.abs(m.net_daily_profit))) return 'good'
  return gapUnclear(m) || gap <= 0.3 * m.optimal_daily_profit ? 'watch' : 'alert'
}

const ICONS: Record<string, LucideIcon> = {
  'circle-dollar-sign': CircleDollarSign, 'chart-line': ChartLine, megaphone: Megaphone, 'hard-hat': HardHat, 'shield-alert': ShieldAlert,
  package: Package, 'heart-handshake': HeartHandshake, gavel: Gavel,
}
export const BotIcon = ({ bot, size = 16 }: { bot: Bot; size?: number }) => {
  const Icon = ICONS[bot.icon] ?? MessageCircle
  return <Icon size={size} aria-hidden className="shrink-0 text-bot" />
}
/** Put this with className="bot" so `text-bot` and friends use the bot's own colour. */
export const botStyle = (bot: Bot) => ({ '--bot-raw': bot.color }) as CSSProperties

/** Titles short enough for the switcher. */
export const SHORT_ROLE: Record<string, string> = {
  finance_bot: 'Finance', analyst_bot: 'Analyst', marketing_bot: 'Marketing', ops_bot: 'Operations', risk_bot: 'Risk', supply_chain_bot: 'Supply',
  cx_bot: 'Customers', cfo_bot: 'CFO',
}
