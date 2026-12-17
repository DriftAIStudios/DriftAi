import { Bar, BarChart, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { outcome, round } from './fallbackEngine.ts'
import type { Inputs, Metrics } from './types.ts'
import { signed, usd } from './ui.tsx'

/** Revenue, then each cost taken off it, down to what is left. */
export function MoneyFlow({ m, ads }: { m: Metrics; ads: number }) {
  const costs: [string, number][] = [['Supplies', m.daily_variable_cost], ['Wages', m.daily_labor_cost], ['Rent', m.daily_fixed_cost], ['Ads', ads]]
  let left = m.daily_revenue
  const rows = [
    { label: 'Sales', from: 0, to: m.daily_revenue, text: usd(m.daily_revenue), color: 'var(--plan-a)' },
    ...costs.map(([label, cost]) => ({ label, from: (left -= cost), to: left + cost, text: cost ? `−${usd(cost)}` : usd(0), color: 'var(--cost)' })),
    { label: m.net_daily_profit < 0 ? 'Loss' : 'Profit', from: Math.min(0, m.net_daily_profit), to: Math.max(0, m.net_daily_profit), text: usd(m.net_daily_profit), color: m.net_daily_profit < 0 ? 'var(--bad)' : 'var(--good)' },
  ]
  const lo = Math.min(...rows.map(r => r.from)), span = Math.max(...rows.map(r => r.to)) - lo || 1
  return (
    <section aria-labelledby="flow" className="rounded-[20px] border border-line bg-panel p-4">
      <h2 id="flow" className="font-medium">Where each day's money goes</h2>
      <dl className="mt-4 space-y-2.5">
        {rows.map((r, n) => (
          <div key={n} className={`grid grid-cols-[60px_1fr_92px] items-center gap-3 ${n === rows.length - 1 ? 'border-t border-line pt-2.5 font-semibold' : ''}`}>
            <dt className={n === rows.length - 1 ? '' : 'text-soft'}>{r.label}</dt>
            <dd aria-hidden className="relative h-4">
              <span className="absolute inset-y-0 rounded-[4px] transition-[left,width] duration-200" style={{ left: `${((r.from - lo) / span) * 100}%`, width: `${Math.max(0.6, ((r.to - r.from) / span) * 100)}%`, background: r.color }} />
            </dd>
            <dd className="num text-right text-[13px]">{r.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

interface Step { change: string; up: number | null; down: number | null; net: number; demand: number; workers: number }

/** Profit if fewer or more people buy, with staff adjusted to match. */
export function SalesSwing({ inputs, demand }: { inputs: Inputs; demand: number }) {
  const data: Step[] = [-30, -20, -10, 0, 10, 20, 30].map(pct => {
    const d = outcome(inputs, round((demand * (100 + pct)) / 100)), net = d.net_daily_profit
    return { change: pct ? signed(pct, n => `${n}%`) : 'Now', up: net >= 0 ? net : null, down: net < 0 ? net : null, net, demand: d.demand, workers: d.workers }
  })
  const short = (v: unknown) => (typeof v === 'number' ? usd(v, 0) : '')
  const bars = [['up', 'var(--good)', 'top'], ['down', 'var(--bad)', 'bottom']] as const
  return (
    <section aria-labelledby="swing" className="rounded-[20px] border border-line bg-panel p-4">
      <h2 id="swing" className="font-medium">Daily profit if sales rise or fall</h2>
      <div className="mt-2 h-[214px]" role="img" aria-label={data.map(d => `${d.change}: ${usd(d.net)}`).join(', ')}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 20, right: 0, bottom: 0, left: 0 }} barCategoryGap="22%" accessibilityLayer={false}>
            <XAxis dataKey="change" tickLine={false} axisLine={false} tick={{ fill: 'var(--soft)', fontSize: 12 }} interval={0} />
            <YAxis hide domain={[(min: number) => Math.min(0, min * 1.18), (max: number) => Math.max(0, max * 1.02)]} />
            <ReferenceLine y={0} stroke="var(--rail)" />
            <Tooltip isAnimationActive={false} cursor={{ fill: 'var(--zone)' }} content={({ active, payload }) => {
              const d = active ? (payload?.[0]?.payload as Step | undefined) : undefined
              return d ? (
                <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs shadow-lg">
                  <p className="num text-[13px] font-medium">{usd(d.net)} a day</p>
                  <p className="mt-0.5 text-soft">{d.demand.toLocaleString()} sales, {d.workers} {d.workers === 1 ? 'worker' : 'workers'}</p>
                </div>
              ) : null
            }} />
            {bars.map(([key, fill, position]) => (
              <Bar key={key} dataKey={key} stackId="net" fill={fill} radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                <LabelList dataKey={key} position={position} formatter={short} fill="var(--ink)" fontSize={11.5} fontFamily="var(--font-mono)" />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-xs text-faint">Assumes you add or cut shifts to match.</p>
    </section>
  )
}
