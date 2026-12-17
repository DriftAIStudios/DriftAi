import { useEffect, useRef, useState } from 'react'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { CurvePoint, PlanKey, Simulation } from './types.ts'
import { gapUnclear, planColor, usd } from './ui.tsx'

export interface ChartPlan { key: PlanKey; price: number; usualPrice: number; sensitivity: number; sim: Simulation }

function ticksFor(lo: number, hi: number, most: number): number[] {
  const rough = (hi - lo) / most, p = 10 ** Math.floor(Math.log10(rough || 1))
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= rough)!
  const out: number[] = []
  for (let n = Math.ceil(lo / step - 1e-9); n * step <= hi + 1e-9; n++) out.push(Number((n * step).toFixed(6)))
  return out
}
/** Cents only when a tick needs them, so $2.50 is never labelled $3. */
const centsFor = (ticks: number[]) => (ticks.every(Number.isInteger) ? 0 : 2)
const nearest = (points: CurvePoint[], price: number) => points.reduce((a, b) => (Math.abs(b.price - price) < Math.abs(a.price - price) ? b : a))

/** Text with a halo in the panel colour, so lines behind it never cut through. */
const Tag = ({ x, y, text, anchor, fill = 'var(--ink)' }: { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end'; fill?: string }) => (
  <text x={x} y={y} textAnchor={anchor} fill={fill} stroke="var(--panel)" strokeWidth={5} paintOrder="stroke" strokeLinejoin="round" fontSize={12} fontWeight={500}>{text}</text>
)
type DotProps = { cx?: number; cy?: number }

export default function SimulationChart({ plans, active }: { plans: ChartPlan[]; active: PlanKey }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const small = width < 560, comparing = plans.length > 1
  const main = plans.find(p => p.key === active) ?? plans[0]
  const { sim } = main, unclear = gapUnclear(sim)

  // Very low prices lose so much that they would flatten the rest, so the view starts near half the usual price.
  const lo = Math.max(1, Math.min(...plans.map(p => Math.min(p.usualPrice * 0.5, p.price * 0.9, p.sim.optimal_price * 0.9))))
  const hi = Math.max(lo + 1, ...plans.map(p => Math.max(p.usualPrice * 2.5, p.price)))
  const inView = plans.map(p => ({ ...p, points: p.sim.curve_points.filter(c => c.price >= lo && c.price <= hi) }))
  const profits = inView.flatMap(p => p.points.map(c => c.net_profit)), now = plans.map(p => p.sim.net_daily_profit)
  const top = Math.max(...profits, ...now, 0), lowNow = Math.min(...now, 0)
  const floor = Math.max(Math.min(...profits, lowNow), lowNow - 0.45 * (top - lowNow || 1))
  const pad = (top - floor) * 0.14 || 1
  const y0 = floor - pad * 0.4, y1 = top + pad * 1.6 // room for the worker counts above the best-price label

  const at = new Map<number, Record<string, number>>()
  for (const p of inView) for (const c of p.points) at.set(c.price, { ...at.get(c.price), price: c.price, [p.key]: c.net_profit })
  const rows = [...at.values()].sort((a, b) => a.price - b.price)

  const cliffs = sim.labor_cliffs.filter(c => c.price > lo && c.price < hi)
  const edges = [lo, ...cliffs.map(c => c.price), hi]
  const zones = !comparing && cliffs.length && cliffs.length <= 12 ? edges.slice(1).map((x2, n) => ({ x1: edges[n], x2, staff: n ? cliffs[n - 1].workers_above : cliffs[0].workers_below })) : []
  const anchor = (price: number) => { const t = (price - lo) / (hi - lo); return t < 0.14 ? 'start' : t > 0.86 ? 'end' : 'middle' }
  const atPeak = sim.drift_gap > -1
  const xTicks = ticksFor(lo, hi, small ? 5 : 9), yTicks = ticksFor(y0, y1, 6)
  const peakText = unclear ? `Highest price checked ${usd(sim.optimal_price)}` : `Best price ${usd(sim.optimal_price)}`

  return (
    <div ref={box}>
      <div className="h-[300px] sm:h-[380px]" role="img" aria-label={plans.map(p =>
        `${comparing ? `Plan ${p.key}` : 'Today'}: at ${usd(p.price)} you make ${usd(p.sim.net_daily_profit)} a day. The model's best is ${usd(p.sim.optimal_daily_profit)} at ${usd(p.sim.optimal_price)}.`).join(' ')}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 4, right: 10, bottom: 2, left: 0 }} accessibilityLayer={false}>
            {zones.map((z, n) => (
              <ReferenceArea key={z.x1} x1={z.x1} x2={z.x2} y1={y0} y2={y1} fill={n % 2 ? 'transparent' : 'var(--zone)'} stroke="none"
                label={{ value: ((z.x2 - z.x1) / (hi - lo)) * width < (small ? 22 : 66) ? '' : small ? `${z.staff}` : `${z.staff} ${z.staff === 1 ? 'worker' : 'workers'}`, position: 'insideTop', fill: 'var(--faint)', fontSize: 12 }} />
            ))}
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis dataKey="price" type="number" domain={[lo, hi]} allowDataOverflow ticks={xTicks} tickFormatter={v => usd(v, centsFor(xTicks))} tickLine={false}
              axisLine={{ stroke: 'var(--rail)' }} tick={{ fill: 'var(--faint)', fontSize: 12 }} tickMargin={8} />
            <YAxis domain={[y0, y1]} allowDataOverflow ticks={yTicks} tickFormatter={v => usd(v, centsFor(yTicks))} tickLine={false} axisLine={false} width={62} tick={{ fill: 'var(--faint)', fontSize: 12 }} />
            <ReferenceLine y={0} stroke="var(--soft)" strokeDasharray="6 4" label={{ value: 'Break-even', position: 'insideBottomRight', fill: 'var(--soft)', fontSize: 12 }} />
            <ReferenceLine x={sim.optimal_price} stroke={unclear ? 'var(--warn)' : 'var(--peak)'} strokeDasharray="2 5" strokeWidth={1.5} />

            <defs>
              <linearGradient id="under-curve" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={planColor(main.key)} stopOpacity={0.26} /><stop offset="1" stopColor={planColor(main.key)} stopOpacity={0} />
              </linearGradient>
            </defs>
            <Area dataKey={main.key} connectNulls baseValue={y0} fill="url(#under-curve)" stroke="none" activeDot={false} isAnimationActive={false} />
            {/* The plan not being edited goes underneath as a wide soft band, so it still shows where both lines run together. */}
            {[...inView].sort(p => (p.key === active ? 1 : -1)).map(p => (
              <Line key={p.key} dataKey={p.key} connectNulls stroke={planColor(p.key)} strokeWidth={p.key === main.key ? 2.25 : 6} strokeOpacity={p.key === main.key ? 1 : 0.45}
                strokeLinejoin="round" dot={false} activeDot={false} isAnimationActive={false} />
            ))}

            <Tooltip isAnimationActive={false} cursor={{ stroke: 'var(--soft)', strokeWidth: 1 }}
              content={({ active: on, label }) => on && label !== undefined ? (
                <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs shadow-lg">
                  <p className="num text-soft">At {usd(Number(label))}</p>
                  {inView.filter(p => p.points.length).map(p => {
                    const c = nearest(p.points, Number(label))
                    return (
                      <p key={p.key} className="mt-1">
                        <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: planColor(p.key) }} />
                        {comparing && `Plan ${p.key}: `}<span className="num text-[13px] font-medium">{usd(c.net_profit)}</span> a day
                        <span className="block text-faint">{c.demand.toLocaleString()} sales, {c.workers} {c.workers === 1 ? 'worker' : 'workers'}</span>
                      </p>
                    )
                  })}
                </div>
              ) : null} />

            {!atPeak && (
              <ReferenceDot x={sim.optimal_price} y={sim.optimal_daily_profit} shape={({ cx = 0, cy = 0 }: DotProps) => (
                <g>
                  <circle cx={cx} cy={cy} r={5.5} fill={unclear ? 'var(--warn)' : 'var(--peak)'} stroke="var(--panel)" strokeWidth={2} />
                  <Tag x={cx} y={cy - 12} anchor={anchor(sim.optimal_price)} text={peakText} />
                </g>
              )} />
            )}
            {[...plans].sort(p => (p.key === active ? 1 : -1)).map(p => {
              const net = p.sim.net_daily_profit, nearBottom = (net - y0) / (y1 - y0) < 0.16
              // Two dots close together would print their names on top of each other, so the higher one goes above.
              const other = plans.find(q => q.key !== p.key), above = nearBottom || (other ? net > other.sim.net_daily_profit || (net === other.sim.net_daily_profit && p.key === 'B') : false)
              return (
                <ReferenceDot key={p.key} x={p.price} y={net} shape={({ cx = 0, cy = 0 }: DotProps) => (
                  <g>
                    <circle cx={cx} cy={cy} r={14} fill={planColor(p.key)} opacity={p.key === main.key ? 0.25 : 0} />
                    <circle cx={cx} cy={cy} r={7} fill={planColor(p.key)} stroke="var(--panel)" strokeWidth={2} />
                    <Tag x={cx} y={above ? cy - 19 : cy + 28} anchor={anchor(p.price)} text={comparing ? `Plan ${p.key}, ${usd(p.price)}` : atPeak ? 'You, at the best price' : `You, ${usd(p.price)}`} />
                  </g>
                )} />
              )
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-[13px] text-soft">
        {unclear
          ? `${main.sensitivity <= 1 ? 'With price sensitivity this low, the model loses few customers as prices rise' : 'Even with price-elastic ad demand, the curve is still rising at the upper search bound'}, so the best price is just the highest one checked. Treat it as unknown and test small steps.`
          : sim.break_even_units === null ? 'Break-even: N/A (selling below cost). Raise the price above unit cost before scaling demand.' : 'The line jumps because sales and workers come in whole numbers. The biggest jumps are usually where you need one more or one fewer worker.'}
      </p>

      <details className="text-[13px]">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-soft hover:text-ink">Show the numbers</summary>
        <table className="num w-full max-w-lg text-left">
          <thead><tr className="text-faint"><th className="py-1 font-normal">Price</th>{plans.map(p => <th key={p.key} className="font-normal">{comparing ? `Plan ${p.key} a day` : 'Profit a day'}</th>)}</tr></thead>
          <tbody>
            {xTicks.map(t => (
              <tr key={t} className="border-t border-line"><td className="py-1.5">{usd(t)}</td>{inView.map(p => <td key={p.key}>{p.points.length ? usd(nearest(p.points, t).net_profit) : ''}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}
