import { useEffect, useId, useRef, useState } from 'react'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { CurvePoint, PlanKey, Simulation } from './types.ts'
import { profitTrend } from './profitTrend'
import { gapUnclear, planColor, usd } from './ui.tsx'

export interface ChartPlan { key: PlanKey; price: number; usualPrice: number; sensitivity: number; sim: Simulation }

function ticksFor(lo: number, hi: number, most: number): number[] {
  const rough = (hi - lo) / most, p = 10 ** Math.floor(Math.log10(rough || 1))
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= rough) ?? p * 10
  const out: number[] = []
  for (let n = Math.ceil(lo / step - 1e-9); n * step <= hi + 1e-9; n++) out.push(Number((n * step).toFixed(6)))
  return out
}
export const axisMoney = (n: number) => {
  const a = Math.abs(n), sign = n < 0 ? '−' : ''
  if (a >= 1e6) return sign + '$' + Number((a / 1e6).toFixed(1)) + 'm'
  if (a >= 1000) return sign + '$' + Number((a / 1000).toFixed(1)) + 'k'
  return usd(n, Number.isInteger(n) ? 0 : 2)
}
const nearest = (points: CurvePoint[], price: number) => points.reduce((a, b) => (Math.abs(b.price - price) < Math.abs(a.price - price) ? b : a))

export default function SimulationChart({ plans, active }: { plans: ChartPlan[]; active: PlanKey }) {
  const gradient = 'drift-profit-'+useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [trend, setTrend] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const small = width < 560, comparing = plans.length > 1
  const main = plans.find(p => p.key === active) ?? plans[0]
  const { sim } = main, unclear = gapUnclear(sim)
  const prices = plans.flatMap(p => [p.price, p.sim.optimal_price, ...p.sim.curve_points.map(c => c.price)])
  const lo = Math.min(...prices), hi = Math.max(lo + 0.01, ...prices)
  const axisWidth = small ? 54 : 66
  const at = new Map<number, Record<string, number>>()
  for (const p of plans) {
    const points = p.sim.curve_points
    const smooth = trend ? profitTrend(points) : []
    points.forEach((c, i) => {
      at.set(c.price, { ...at.get(c.price), price: c.price, [p.key]: c.net_profit, [p.key + 'Trend']: smooth[i] ?? c.net_profit })
    })
  }
  const rows = [...at.values()].sort((a, b) => a.price - b.price)
  const extrema = [0, ...plans.flatMap(p => [p.sim.net_daily_profit, p.sim.optimal_daily_profit, ...rows.map(r=>r[p.key+(trend?'Trend':'')]).filter(Number.isFinite)])]
  const top = Math.max(...extrema), floor = Math.min(...extrema), pad = (top - floor) * .10 || 1
  const y0 = floor - pad, y1 = top + pad
  const xTicks = ticksFor(lo, hi, small ? 5 : 8), yTicks = ticksFor(y0, y1, 5)
  const bestColor = unclear ? 'var(--warn)' : 'var(--peak)'
  return (
    <div ref={box} className="min-w-0 profit-view" data-mode={trend ? 'trend' : 'exact'}>
      <div className="workspace-chart-meta">
        <div className="workspace-chart-stat">
          <span><i style={{background: planColor(main.key)}} />Current price</span>
          <strong>{usd(main.price)}</strong><small>{usd(sim.net_daily_profit)} / day</small>
        </div>
        <div className="workspace-chart-stat">
          <span><i style={{background: bestColor}} />{unclear ? 'Uncertain best price' : 'Modeled best price'}</span>
          <strong>{usd(sim.optimal_price)}</strong><small>{usd(sim.optimal_daily_profit)} / day</small>
        </div>
        <div role="group" aria-label="Chart view" className="workspace-segment ml-auto">
          <button type="button" aria-pressed={!trend} onClick={() => setTrend(false)}>Exact</button>
          <button type="button" aria-pressed={trend} onClick={() => setTrend(true)}>Trend</button>
        </div>
      </div>
      <div className="workspace-axis-caption">Daily net profit</div>
      <div className="workspace-plot" role="img" aria-label={plans.map(p => `Plan ${p.key}: modeled daily profit ${usd(p.sim.net_daily_profit)} at ${usd(p.price)}. Modeled best profit ${usd(p.sim.optimal_daily_profit)} at ${usd(p.sim.optimal_price)}.`).join(' ')}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 14, right: 18, bottom: 8, left: 0 }} accessibilityLayer={true}>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={planColor(main.key)} stopOpacity={.35}/>
                <stop offset=".48" stopColor={planColor(main.key)} stopOpacity={.13}/>
                <stop offset="1" stopColor="var(--orchid)" stopOpacity={.025}/>
              </linearGradient>
              <linearGradient id={gradient+'-ink'} x1="0" x2="1" y1="0" y2="0">
                <stop stopColor="var(--good)"/><stop offset=".35" stopColor="var(--chart-a)"/><stop offset="1" stopColor="var(--orchid)"/>
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 4" strokeOpacity={.85} />
            <XAxis dataKey="price" type="number" domain={[lo, hi]} allowDataOverflow ticks={xTicks} tickFormatter={axisMoney} tickLine={false} axisLine={{stroke:'var(--line)'}} tick={{fill:'var(--soft)',fontSize:small?11:12}} height={36} tickMargin={9}/>
            <YAxis domain={[y0,y1]} allowDataOverflow ticks={yTicks} tickFormatter={axisMoney} tickLine={false} axisLine={false} width={axisWidth} tick={{fill:'var(--soft)',fontSize:small?11:12}} tickMargin={8}/>
            <ReferenceLine y={0} stroke="var(--soft)" strokeDasharray="4 6" strokeOpacity={.55}/>
            {rows.length > 0 && <Area dataKey={trend ? main.key + 'Trend' : main.key} type={trend ? 'monotone' : 'linear'} connectNulls baseValue={0} fill={`url(#${gradient})`} fillOpacity={1} stroke="none" activeDot={false} isAnimationActive={false}/>}
            {plans.map(p => <Line key={p.key+(trend?'Trend':'Exact')} dataKey={p.key+(trend?'Trend':'')} type={trend?'monotone':'linear'} connectNulls
              stroke={trend && !comparing && p.sim.curve_points.some(c=>c.net_profit!==p.sim.curve_points[0].net_profit) ? `url(#${gradient}-ink)` : planColor(p.key)}
              strokeDasharray={p.key==="B"?"6 3":undefined} strokeWidth={p.key===main.key ? 1.9:1.5} strokeLinejoin="round" dot={false}
              activeDot={trend?false:{r:5,stroke:'var(--panel)',strokeWidth:2}} isAnimationActive={false}/>)}
            {trend && [main.price,sim.optimal_price].map((x,i)=>{
              const y=at.get(x)?.[main.key+'Trend']
              const exact=i?sim.optimal_daily_profit:sim.net_daily_profit
              return y===undefined ? null : <ReferenceLine key={i} segment={[{x,y},{x,y:exact}]} stroke={i?bestColor:planColor(main.key)} strokeDasharray="2 3" strokeWidth={1.5}/>
            })}
            <ReferenceLine x={main.price} stroke={planColor(main.key)} strokeOpacity={.38} strokeDasharray="4 5"/>
            <ReferenceDot x={sim.optimal_price} y={sim.optimal_daily_profit} r={6.5} ifOverflow="visible" fill={bestColor} stroke="var(--panel)" strokeWidth={2}/>
            {plans.map(p => <ReferenceDot key={p.key} x={p.price} y={p.sim.net_daily_profit} r={main.price===sim.optimal_price && p.key===main.key ? 3:5.5} ifOverflow="visible" fill={planColor(p.key)} stroke="var(--panel)" strokeWidth={2}/>)}
            <Tooltip isAnimationActive={false} cursor={{stroke:'var(--faint)',strokeDasharray:'3 3'}} content={({active:on,label}) => on && label !== undefined ? (
              <div className="workspace-tooltip"><div className="text-xs text-faint">Exact results at sampled prices</div>
                {plans.filter(p => p.sim.curve_points.length).map(p => {const price=Number(label), points=p.sim.curve_points
                  if(price<points[0].price || price>points[points.length-1].price) return null
                  const c=nearest(points,price)
                  const cliff=p.sim.labor_cliffs.find(l=>l.price===c.price)
                  return <div key={p.key} className="mt-2"><strong style={{color:planColor(p.key)}}>{comparing ? `Plan ${p.key} · ` : ''}{usd(c.net_profit)} / day</strong><p className="text-xs text-soft">{usd(c.price)} · {c.demand.toLocaleString()} sales · {c.workers} {c.workers===1?'worker':'workers'}</p>{cliff && <p className="staff-tip">Staffing: {cliff.workers_below} → {cliff.workers_above}</p>}</div>})}
              </div>
            ):null}/>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="workspace-chart-caption"><span>Selling price (USD)</span><span>{comparing ? 'A solid · B dashed' : 'Dashed line · break-even'}</span></div>
      {comparing && <div className="flex gap-4 text-xs text-soft mt-2">{plans.map(p => <span key={p.key} className="inline-flex items-center gap-2"><i className="size-2 rounded-full" style={{background:planColor(p.key)}}/>Plan {p.key}</span>)}</div>}
      <p className="profit-note">{trend ? 'Smoothed trend. Dots and tooltips show exact results and can sit off the curve.' : 'Exact samples. Steps reflect whole sales and staffing changes.'}</p>
      {(sim.warnings.includes('demand_projection_capped') || unclear) && <p className="text-xs text-warn">{sim.warnings.includes('demand_projection_capped') ? 'The model reached its demand limit. Review your inputs.' : 'The best price is at the search limit. The true optimum is unknown.'}</p>}
      {sim.labor_cliffs.length>0 && <details className="staff-changes">
        <summary>
          <span className="staff-track" style={{marginLeft:axisWidth,marginRight:18}} aria-hidden="true">
            {sim.labor_cliffs.map((c,i)=><i key={i} style={{left:((c.price-lo)/(hi-lo)*100)+'%'}} />)}
          </span>
          <span className="staff-label">{comparing ? 'Plan '+main.key+' · ':''}Staffing changes <span>{sim.labor_cliffs.length} shown</span></span>
        </summary>
        <div className="staff-body" tabIndex={0} role="region" aria-label="Staffing changes by price">
          <table><thead><tr><th>Price</th><th>Workers</th><th>Profit change</th></tr></thead>
          <tbody>{sim.labor_cliffs.map((c,i)=><tr key={i}><td>{usd(c.price)}</td><td>{c.workers_below} → {c.workers_above}</td><td>{c.profit_jump>0?'+':''}{usd(c.profit_jump)}</td></tr>)}</tbody></table>
        </div>
        <p className="profit-note">Each row compares the listed price with one cent less. Up to 60 transitions are shown.</p>
      </details>}
      <details className="mt-1 text-xs"><summary className="cursor-pointer py-2 text-soft">View exact samples</summary><div className="max-h-64 overflow-auto"><table className="num w-full text-left"><thead><tr className="text-faint"><th className="py-2">Price</th>{plans.map(p => <th key={p.key}>{comparing ? `Plan ${p.key}` : 'Daily profit'}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.price} className="border-t border-line"><td className="py-1.5">{usd(row.price)}</td>{plans.map(p => <td key={p.key}>{row[p.key] === undefined ? '—' : usd(row[p.key])}</td>)}</tr>)}</tbody></table></div></details>
    </div>
  )
}
