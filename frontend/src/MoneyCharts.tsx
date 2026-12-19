import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { outcome, round } from './fallbackEngine.ts'
import type { Inputs, Metrics } from './types.ts'
import { signed, usd } from './ui.tsx'
import { axisMoney } from './SimulationChart.tsx'

/** Revenue, then each cost taken off it, down to what is left. */
export function MoneyFlow({ m, ads }: { m: Metrics; ads: number }) {
  const costs: [string, number][] = [['Supplies', m.daily_variable_cost], ['Wages', m.daily_labor_cost], ['Rent', m.daily_fixed_cost], ['Ads', ads]]
  const [mode,setMode]=useState<'flow'|'mix'>('mix')
  const colors=['var(--chart-a)','var(--orchid)','var(--apricot)','var(--soft)']
  const total=costs.reduce((sum,[,cost])=>sum+cost,0)
  let offset=0
  const stops=costs.map(([,cost],i)=>{
    const start=offset
    offset+=total ? cost/total*100 : 0
    return colors[i]+' '+start+'% '+offset+'%'
  })
  const rows = [
    { label: 'Revenue', amount: m.daily_revenue, text: usd(m.daily_revenue), color: 'var(--chart-a)' },
    ...costs.map(([label, cost]) => ({ label, amount: cost, text: cost ? `−${usd(cost)}` : usd(0), color: 'var(--cost)' })),
    { label: m.net_daily_profit < 0 ? 'Net loss' : 'Net profit', amount: Math.abs(m.net_daily_profit), text: usd(m.net_daily_profit), color: m.net_daily_profit < 0 ? 'var(--bad)' : 'var(--good)' },
  ]
  const max = Math.max(1, ...rows.map(r => r.amount))
  return (
    <section aria-labelledby="flow" className="workspace-card">
      <h2 id="flow" className="workspace-card-title">Daily profit breakdown</h2><div role="group" aria-label="Breakdown view" className="workspace-segment mix-switch">
        <button aria-pressed={mode==='flow'} onClick={()=>setMode('flow')}>Breakdown</button>
        <button aria-pressed={mode==='mix'} onClick={()=>setMode('mix')}>Cost mix</button>
      </div>
      {mode==='mix' ? <div className="cost-mix">
        <div className="cost-wheel" style={{background:total?'conic-gradient('+stops.join(',')+')':'var(--rail)'}}>
          <div><span>Daily costs</span><strong>{usd(total)}</strong></div>
        </div>
        <dl>{costs.map(([name,cost],i)=><div key={name}><dt><i style={{background:colors[i]}}/>{name}</dt><dd>{usd(cost)}</dd><dd>{total?(cost/total*100).toFixed(1)+'%':'—'}</dd></div>)}</dl>
      </div> :
      <dl className="mt-5 space-y-3">
        {rows.map((r, n) => (
          <div key={n} className={`grid grid-cols-[70px_minmax(0,1fr)_auto] items-center gap-3 ${n === rows.length - 1 ? 'border-t border-line pt-2.5 font-semibold' : ''}`}>
            <dt className={n === rows.length - 1 ? '' : 'text-soft'}>{r.label}</dt>
            <dd aria-hidden className="relative h-2.5 rounded-full bg-raised">
              <span className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-200" style={{ width: `${r.amount / max * 100}%`, background: r.color }} />
            </dd>
            <dd className="num text-right text-xs">{r.text}</dd>
          </div>
        ))}
      </dl>}
    </section>
  )
}

interface Step { change: string; net: number; demand: number; workers: number }

/** Profit if fewer or more people buy, with staff adjusted to match. */
export function SalesSwing({ inputs, demand }: { inputs: Inputs; demand: number }) {
  const data: Step[] = [-30, -20, -10, 0, 10, 20, 30].map(pct => {
    const d = outcome(inputs, round((demand * (100 + pct)) / 100)), net = d.net_daily_profit
    return { change: pct ? signed(pct, n => `${n}%`) : 'Now', net, demand: d.demand, workers: d.workers }
  })
  const low = Math.min(0, ...data.map(d => d.net)), high = Math.max(0, ...data.map(d => d.net))
  const rough = (high - low) / 4 || 1
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= rough) ?? 10 * power
  const minTick = Math.floor(low / step), maxTick = Math.max(minTick + 1, Math.ceil(high / step))
  const ticks = Array.from({ length: maxTick - minTick + 1 }, (_, i) => Number(((minTick + i) * step).toFixed(6)))
  return (
    <section aria-labelledby="swing" className="workspace-card">
      <h2 id="swing" className="workspace-card-title">Sales sensitivity</h2><p className="mt-1 text-xs text-faint">Daily profit if sales change</p>
      <div className="workspace-sensitivity-plot mt-4" role="img" aria-label={data.map(d => `${d.change}: ${usd(d.net)}`).join(', ')}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 12, right: 5, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer={false}>
            <XAxis dataKey="change" tickLine={false} axisLine={false} tick={{ fill: 'var(--soft)', fontSize: 10 }} interval={0} />
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" /><YAxis width={58} tickFormatter={axisMoney} tick={{fill: 'var(--soft)', fontSize: 11}} axisLine={false} tickLine={false} domain={[ticks[0], ticks[ticks.length-1]]} ticks={ticks} />
            <ReferenceLine y={0} stroke="var(--rail)" />
            <Tooltip isAnimationActive={false} cursor={{ fill: 'var(--zone)' }} content={({ active, payload }) => {
              const d = active ? (payload?.[0]?.payload as Step | undefined) : undefined
              return d ? (
                <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs shadow-lg">
                  <p className="num text-[13px] font-medium">{usd(d.net, 2)} a day</p>
                  <p className="mt-0.5 text-soft">{d.demand.toLocaleString()} sales, {d.workers} {d.workers === 1 ? 'worker' : 'workers'}</p>
                </div>
              ) : null
            }} />
            <Bar dataKey="net" radius={[7, 7, 7, 7]} maxBarSize={27} isAnimationActive={false}>
              {data.map(d => <Cell key={d.change} fill={d.net < 0 ? 'var(--bad)' : d.change === 'Now' ? 'var(--apricot)' : 'var(--chart-a)'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-xs text-faint">Modeled scenarios, not forecasts. Staffing adjusts with demand.</p>
    </section>
  )
}
