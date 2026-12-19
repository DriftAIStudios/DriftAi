import type { CurvePoint } from './types'

// Integrate over price, not point count. The engine deliberately includes
// extra samples near staffing boundaries, the chosen price and the optimum.
export function profitTrend(points: CurvePoint[]) {
  const span = points.length ? points[points.length-1].price - points[0].price : 0
  if (span <= 0 || points.length < 4) return points.map(p=>p.net_profit)
  const sigma = span * .037
  const widths = points.map((p,i) => ((points[i+1] ?? p).price - (points[i-1] ?? p).price)/2)
  let start = 0
  return points.map(p => {
    while (points[start].price < p.price - 4*sigma) start++
    let sum = 0, weight = 0
    for (let j=start; j<points.length && points[j].price <= p.price + 4*sigma; j++) {
      const distance = (points[j].price-p.price)/sigma
      const w = widths[j] * Math.exp(-.5*distance*distance)
      sum += w*points[j].net_profit
      weight += w
    }
    return weight ? sum/weight : p.net_profit
  })
}
