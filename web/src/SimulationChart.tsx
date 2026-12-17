import { useEffect, useRef, useState } from 'react'
import { CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { RANGES, usd } from './fallbackEngine'
import type { Simulation } from './types'
import { gapTone } from './ui'

interface Row { price: number; profit: number; before?: number }

function niceTicks(lo: number, hi: number): number[] {
  const step = [25, 50, 100, 200, 250, 500, 1000].find(s => (hi - lo) / s <= 6) ?? 2000
  const out: number[] = []
  for (let t = Math.floor(lo / step) * step; t < hi + step; t += step) out.push(t)
  return out
}

/** Text with a halo in the panel colour, so lines behind it never cut through. */
const Tag = ({ x, y, text, anchor = 'middle', fill = 'var(--ink)' }: { x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end'; fill?: string }) => (
  <text x={x} y={y} textAnchor={anchor} fill={fill} stroke="var(--panel)" strokeWidth={5} paintOrder="stroke" strokeLinejoin="round" fontSize={12} fontWeight={500}>{text}</text>
)

type DotProps = { cx?: number; cy?: number }

export default function SimulationChart({ sim }: { sim: Simulation }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const small = width < 560

  const { levers: { price }, profit, optimal, cliffs, curveBefore, driftGap } = sim
  const rows: Row[] = sim.curve.map((p, i) => ({ ...p, before: curveBefore?.[i]?.profit }))
  const values = rows.flatMap(r => (r.before === undefined ? [r.profit] : [r.profit, r.before]))
  const ticks = niceTicks(Math.min(...values), Math.max(...values))
  const top = ticks[ticks.length - 1]
  const atPeak = driftGap > -5
  // Keep the two lines under the dot off the axis when profit is near the bottom.
  const low = (profit - ticks[0]) / (top - ticks[0]) < 0.2
  const gapColor = `var(--${gapTone(driftGap)})`

  const { min, max } = RANGES.price
  const edges = [min, ...cliffs.map(c => c.price), max]
  const zones = cliffs.length ? edges.slice(1).map((x2, i) => ({ x1: edges[i], x2, staff: i === 0 ? cliffs[0].staffBelow : cliffs[i - 1].staffAbove })) : []
  const anchorAt = (p: number) => (p < min + 0.9 ? 'start' : p > max - 0.9 ? 'end' : 'middle') as 'start' | 'middle' | 'end'

  return (
    <div ref={box}>
      <div className="h-[300px] sm:h-[360px]" role="img"
        aria-label={`Profit by price. At ${usd(price, 2)} you make ${usd(profit)} a day. The best price is ${usd(optimal.price, 2)}, which makes ${usd(optimal.profit)}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 4, left: 0 }} accessibilityLayer={false}>
            {zones.map((z, i) => (
              <ReferenceArea key={z.staff} x1={z.x1} x2={z.x2} y1={ticks[0]} y2={top} fill={i % 2 ? 'transparent' : 'var(--zone)'} stroke="none"
                label={{ value: z.x2 - z.x1 < 0.45 ? '' : small ? `${z.staff}` : `${z.staff} ${z.staff === 1 ? 'barista' : 'baristas'}`, position: 'insideTop', fill: 'var(--faint)', fontSize: 11 }} />
            ))}
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis dataKey="price" type="number" domain={[min, max]} ticks={[3, 4, 5, 6, 7, 8]} tickFormatter={v => `$${v}`} tickLine={false}
              axisLine={{ stroke: 'var(--rail)' }} tick={{ fill: 'var(--faint)', fontSize: 12 }} tickMargin={8} />
            <YAxis domain={[ticks[0], top]} ticks={ticks} tickFormatter={v => usd(v)} tickLine={false} axisLine={false} width={58} tick={{ fill: 'var(--faint)', fontSize: 12 }} />
            {ticks[0] < 0 && <ReferenceLine y={0} stroke="var(--soft)" strokeOpacity={0.6} />}

            {!atPeak && <ReferenceArea x1={Math.min(price, optimal.price)} x2={Math.max(price, optimal.price)} y1={profit} y2={optimal.profit} fill={gapColor} fillOpacity={0.12} stroke="none" />}
            {!atPeak && <ReferenceLine segment={[{ x: price, y: profit }, { x: price, y: optimal.profit }]} stroke={gapColor} strokeWidth={2} />}
            <ReferenceLine x={optimal.price} stroke="var(--peak)" strokeDasharray="2 5" strokeWidth={1.5} />

            {curveBefore && <Line dataKey="before" stroke="var(--faint)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={false} isAnimationActive={false} />}
            <Line dataKey="profit" stroke="var(--ink)" strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, fill: 'var(--ink)', stroke: 'var(--panel)', strokeWidth: 2 }} />

            <Tooltip isAnimationActive={false} cursor={{ stroke: 'var(--soft)', strokeWidth: 1 }}
              content={({ active, payload }) => {
                const r = active ? (payload?.[0]?.payload as Row | undefined) : undefined
                return r ? (
                  <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs shadow-lg">
                    <p className="num text-soft">{usd(r.price, 2)} a cup</p>
                    <p className="num mt-0.5 text-sm font-medium">{usd(r.profit)} a day</p>
                    {r.before !== undefined && <p className="num mt-0.5 text-soft">{usd(r.before)} before the shock</p>}
                  </div>
                ) : null
              }} />

            {!atPeak && (
              <ReferenceDot x={optimal.price} y={optimal.profit} shape={({ cx = 0, cy = 0 }: DotProps) => (
                <g>
                  <circle cx={cx} cy={cy} r={6} fill="var(--peak)" stroke="var(--panel)" strokeWidth={2} />
                  <Tag x={cx} y={cy - 13} anchor={anchorAt(optimal.price)} text={`Best price ${usd(optimal.price, 2)}`} />
                </g>
              )} />
            )}
            <ReferenceDot x={price} y={profit} shape={({ cx = 0, cy = 0 }: DotProps) => (
              <g>
                <circle className="you-halo" cx={cx} cy={cy} r={15} fill="var(--you)" opacity={0.28} />
                <circle cx={cx} cy={cy} r={7} fill="var(--you)" stroke="var(--panel)" strokeWidth={2} />
                <Tag x={cx} y={atPeak ? cy - 20 : low ? cy - 37 : cy + 30} anchor={anchorAt(price)} text={atPeak ? 'You are at the peak' : 'You'} />
                {!atPeak && <Tag x={cx} y={low ? cy - 21 : cy + 46} anchor={anchorAt(price)} text={`${usd(driftGap)} a day`} fill={gapColor} />}
              </g>
            )} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <details className="mt-2 text-[13px]">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-soft hover:text-ink">Show the numbers</summary>
        <table className="num w-full max-w-md text-left">
          <thead><tr className="text-faint"><th className="py-1 font-normal">Price</th><th className="font-normal">Profit a day</th>{curveBefore && <th className="font-normal">Before the shock</th>}</tr></thead>
          <tbody>
            {rows.filter((r, i) => Math.abs(r.price * 2 - Math.round(r.price * 2)) < 1e-9 && rows[i - 1]?.price !== r.price).map(r => (
              <tr key={r.price} className="border-t border-line"><td className="py-1.5">{usd(r.price, 2)}</td><td>{usd(r.profit, 2)}</td>{r.before !== undefined && <td>{usd(r.before, 2)}</td>}</tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}
