/**
 * Drift's financial engine in the browser, used when there is no server.
 * It mirrors backend/engine.py and backend/templates.py exactly.
 */
import type { BusinessType, Comparison, CurvePoint, Inputs, LaborCliff, Metrics, Simulation, Template, Warning } from './types.ts'

/** Same limits as backend/models.py. */
export const LIMITS: Record<keyof Inputs, [number, number]> = {
  monthly_rent: [0, 1_000_000], hourly_wage: [0, 500], shift_hours: [0.5, 24], capacity_per_worker: [1, 10_000], avg_price: [0.01, 2_500], unit_cost: [0, 2_500],
  baseline_daily_demand: [0, 100_000], baseline_price: [0.5, 500], price_elasticity: [0, 10], daily_ad_spend: [0, 100_000], ad_sensitivity: [0, 1_000],
}

const template = (business_type: BusinessType, name: string, unit: string, n: number[]): Template => ({
  business_type, name, unit,
  inputs: {
    monthly_rent: n[0], hourly_wage: n[1], shift_hours: n[2], capacity_per_worker: n[3], avg_price: n[4], baseline_price: n[4], unit_cost: n[5],
    baseline_daily_demand: n[6], price_elasticity: n[7], daily_ad_spend: n[8], ad_sensitivity: n[9],
  },
})
export const TEMPLATES: Template[] = [
  template('cafe', 'Café or bakery', 'cup', [3600, 15, 8, 65, 5.5, 1.1, 150, 2.2, 20, 1.5]),
  template('retail_shop', 'Retail shop', 'sale', [5400, 16, 8, 30, 38, 19, 48, 2.4, 40, 0.5]),
  template('salon_service', 'Salon or personal service', 'appointment', [4200, 22, 8, 8, 65, 8, 18, 2, 25, 0.25]),
  template('fitness_studio', 'Gym or fitness studio', 'class visit', [7500, 28, 6, 45, 20, 2, 75, 1.8, 35, 0.6]),
]

/**
 * Decimal-exact banker's rounding (ROUND_HALF_EVEN), matching Python's
 * Decimal(str(x)).quantize(..., rounding=ROUND_HALF_EVEN).
 */
export function round(x: number, digits = 0): number {
  if (!Number.isFinite(x)) return x
  const neg = x < 0
  const s = String(Math.abs(x))
  // Convert to decimal digits string without scientific notation
  let coeff: string
  let exp = 0
  const eIdx = s.search(/[eE]/)
  if (eIdx >= 0) {
    coeff = s.slice(0, eIdx)
    exp = Number(s.slice(eIdx + 1))
  } else {
    coeff = s
  }
  const dotIdx = coeff.indexOf('.')
  if (dotIdx >= 0) {
    exp -= coeff.length - dotIdx - 1
    coeff = coeff.slice(0, dotIdx) + coeff.slice(dotIdx + 1)
  }
  coeff = coeff.replace(/^0+/, '') || '0'
  // Target exponent is -digits
  const shift = exp + digits
  if (shift >= 0) {
    const out = Number(Math.abs(x).toFixed(digits))
    return neg && out !== 0 ? -out : out
  }
  const drop = -shift
  if (drop > coeff.length) return 0
  const keepLen = coeff.length - drop
  const keptStr = keepLen > 0 ? coeff.slice(0, keepLen) : '0'
  const dropped = coeff.slice(keepLen).padStart(drop, '0')
  const firstDrop = dropped[0]
  const restNonZero = /[1-9]/.test(dropped.slice(1))

  // Use JS string-based exact integer increment via BigInt
  let kept = BigInt(keptStr)
  let roundUp = false
  if (firstDrop > '5') roundUp = true
  else if (firstDrop === '5') {
    if (restNonZero) roundUp = true
    else roundUp = (kept & 1n) === 1n // half to even
  }
  if (roundUp) kept += 1n

  const keptOut = kept.toString()
  if (digits === 0) {
    const out = Number(keptOut)
    return neg && out !== 0 ? -out : out
  }
  const padded = keptOut.padStart(digits + 1, '0')
  const out = Number(`${padded.slice(0, -digits)}.${padded.slice(-digits)}`)
  return neg && out !== 0 ? -out : out
}

const PRICE_STEP_CENTS = 5
const MAX_SWEEP_POINTS = 400
const MAX_CURVE_POINTS = 400
const MAX_CLIFFS = 60
const AD_SATURATION_FACTOR = 3.0
const MAX_MODELED_DEMAND = 1_000_000

/** The parts of the inputs that do not change with price, and one day's result at any price. */
function shopOf(i: Inputs) {
  const fixed = i.monthly_rent / 30
  const shift = i.hourly_wage * i.shift_hours
  const rawAdDemand = i.ad_sensitivity * Math.sqrt(i.daily_ad_spend)
  const adDemand = i.baseline_daily_demand <= 0
    ? 0
    : Math.min(rawAdDemand, i.baseline_daily_demand * AD_SATURATION_FACTOR)
  const combinedBase = i.baseline_daily_demand + adDemand

  const rawDemand = (price: number) => combinedBase * (price / i.baseline_price) ** -i.price_elasticity
  const demandAt = (price: number) => {
    const n = Math.max(0, Math.min(MAX_MODELED_DEMAND, rawDemand(price)))
    const floor = Math.floor(n), fraction = n - floor
    return floor + (fraction > .5 || (fraction === .5 && floor % 2 !== 0) ? 1 : 0)
  }
  const at = (price: number) => {
    const demand = demandAt(price)
    const workers = Math.max(1, Math.ceil(demand / i.capacity_per_worker))
    const cost = fixed + workers * shift + demand * i.unit_cost + i.daily_ad_spend
    const revenue = round(price * demand, 2)
    return { demand, workers, revenue, cost, net: round(revenue - cost, 2) }
  }
  return { fixed, shift, adDemand, combinedBase, rawDemand, demandAt, at }
}
type Shop = ReturnType<typeof shopOf>
interface Row { price: number; workers: number; raw: number }

/** Adaptive price sweep bounds relative to baseline_price, capped at ~400 points. */
function sweepBounds(i: Inputs): [number, number, number] {
  const loPrice = Math.max(0.01, Math.min(i.avg_price, i.baseline_price * 0.5))
  const hiPrice = Math.max(i.avg_price, i.baseline_price * 2.5)
  const loC = Math.max(1, round(loPrice * 100, 0))
  const hiC = Math.max(loC + 1, round(hiPrice * 100, 0))
  const spanC = hiC - loC
  const rawStep = Math.ceil(spanC / MAX_SWEEP_POINTS)
  const stepC = Math.max(PRICE_STEP_CENTS, Math.ceil(rawStep / PRICE_STEP_CENTS) * PRICE_STEP_CENTS)
  return [loC, hiC, stepC]
}

/** Profit curve across adaptive price sweep bounds. */
function gridOf(i: Inputs, shop: Shop, loC: number, hiC: number, stepC: number): Row[] {
  const rows: Row[] = []
  const flat = shop.fixed + i.daily_ad_spend
  for (let c = loC; c <= hiC; c += stepC) {
    const price = c / 100
    const demand = shop.demandAt(price)
    const workers = Math.ceil(demand / i.capacity_per_worker) || 1
    rows.push({ price, workers, raw: (price - i.unit_cost) * demand - workers * shop.shift - flat })
  }
  if (!rows.length || rows[rows.length - 1].price < hiC / 100) {
    const price = hiC / 100
    const demand = shop.demandAt(price)
    const workers = Math.ceil(demand / i.capacity_per_worker) || 1
    rows.push({ price, workers, raw: (price - i.unit_cost) * demand - workers * shop.shift - flat })
  }
  return rows
}

/** Rows where the team size changes, evenly sampled across the full range. */
function cliffRows(grid: Row[]): number[] {
  const rows = grid.flatMap((r, n) => (n && grid[n - 1].workers !== r.workers ? [n] : []))
  if (rows.length <= MAX_CLIFFS) return rows
  return Array.from({ length: MAX_CLIFFS }, (_, k) => rows[round((k * (rows.length - 1)) / (MAX_CLIFFS - 1), 0)])
}

const cliffsOf = (shop: Shop, grid: Row[]): LaborCliff[] => cliffRows(grid).map(n => {
  let low = Math.round(grid[n - 1].price * 100) + 1, high = Math.round(grid[n].price * 100)
  const initial = grid[n - 1].workers
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (shop.at(mid / 100).workers < initial) high = mid
    else low = mid + 1
  }
  const before = shop.at((low - 1) / 100), after = shop.at(low / 100)
  return { price: low / 100, workers_below: before.workers, workers_above: after.workers,
    profit_jump: round(after.net - before.net, 2) }
})

function curveOf(shop: Shop, grid: Row[], current: number, optimal: number): CurvePoint[] {
  const stride = Math.ceil(grid.length / MAX_CURVE_POINTS) || 1
  const prices = new Set([current, optimal, ...grid.filter((_, n) => n % stride === 0).map(r => r.price), ...grid.slice(-1).map(r => r.price)])
  for (const cliff of cliffsOf(shop, grid)) prices.add(cliff.price).add((Math.round(cliff.price * 100) - 1) / 100)
  return [...prices].sort((a, b) => a - b).map(price => {
    const d = shop.at(price)
    return { price, demand: d.demand, workers: d.workers, revenue: d.revenue, total_cost: round(d.cost, 2), net_profit: d.net }
  })
}

/** Exact cent search using monotonic integer-demand runs; matches backend _best. */
function bestAtCent(shop: Shop, lo: number, hi: number, current: number): [number, number] {
  let bestPrice = current, bestProfit = shop.at(current).net, c = lo
  while (c <= hi) {
    const demand = shop.demandAt(c / 100)
    let end = c, jump = 1
    while (end < hi) {
      const probe = Math.min(hi, c + jump)
      if (shop.demandAt(probe / 100) !== demand) {
        let left = end + 1, right = probe - 1
        while (left <= right) {
          const mid = Math.floor((left + right) / 2)
          if (shop.demandAt(mid / 100) === demand) { end = mid; left = mid + 1 }
          else right = mid - 1
        }
        break
      }
      end = probe
      jump *= 2
    }
    const profit = shop.at(end / 100).net
    if (profit > bestProfit) {
      let left = c, right = end
      while (left < right) {
        const mid = Math.floor((left + right) / 2)
        if (shop.at(mid / 100).net >= profit) right = mid
        else left = mid + 1
      }
      bestPrice = left / 100; bestProfit = profit
    }
    c = end + 1
  }
  return [bestPrice, bestProfit]
}

// Exact decimal ratios avoid a spurious extra sale at whole-unit thresholds.
function breakEvenSales(i: Inputs, workers: number) {
  const values = [i.monthly_rent,i.hourly_wage,i.shift_hours,i.daily_ad_spend,i.avg_price,i.unit_cost]
  const parts = values.map(v=>{
    const [m,e] = String(v).split('e')
    return {n:BigInt(m.replace('.','')),places:(m.split('.')[1]?.length ?? 0)-Number(e ?? 0)}
  })
  const digits = Math.max(0,...parts.map(p=>p.places))
  const scale = 10n ** BigInt(digits)
  const [rent,wage,hours,ads,price,cost] = parts.map(p=>p.n*10n**BigInt(digits-p.places))
  const top = rent*scale+30n*(BigInt(workers)*wage*hours+ads*scale)
  const bottom = 30n*(price-cost)*scale
  return Number((top+bottom-1n)/bottom)
}

export function simulate(i: Inputs): Simulation {
  const shop = shopOf(i), price = i.avg_price
  const { demand, workers, revenue, cost, net } = shop.at(price)
  const labor = workers * shop.shift, margin = price - i.unit_cost
  const utilization = round(demand / (workers * i.capacity_per_worker), 2)
  // Return null when selling at or below unit cost
  const breakEven: number | null = margin <= 0 ? null : breakEvenSales(i, workers)

  const [loC, hiC, stepC] = sweepBounds(i)
  const grid = gridOf(i, shop, loC, hiC, stepC)
  const [bestPrice, bestProfit] = bestAtCent(shop, loC, hiC, price)
  const atLimit = bestPrice === hiC / 100
  const lo = Math.ceil(price * 90 - 1e-9), hi = Math.min(LIMITS.avg_price[1] * 100, Math.trunc(price * 110 + 1e-9))
  const [testPrice, testProfit] = bestAtCent(shop, Math.max(lo, 1), hi, price)

  const warnings: Warning[] = []
  if (margin <= 0) warnings.push('price_below_unit_cost')
  else if (breakEven !== null && breakEven > workers * i.capacity_per_worker) warnings.push('break_even_above_team_capacity')
  if (atLimit) warnings.push('optimal_price_at_search_limit')
  if (shop.rawDemand(Math.min(price, loC / 100, Math.max(lo, 1) / 100)) > MAX_MODELED_DEMAND) warnings.push('demand_projection_capped')

  return {
    daily_fixed_cost: round(shop.fixed, 2),
    demand,
    workers_needed: workers,
    worker_utilization: utilization,
    daily_labor_cost: round(labor, 2),
    daily_variable_cost: round(demand * i.unit_cost, 2),
    total_daily_cost: round(cost, 2),
    daily_revenue: revenue,
    gross_margin_pct: round((margin / Math.max(0.01, price)) * 100, 1),
    net_daily_profit: net,
    monthly_net_profit: round(net * 30, 2),
    break_even_units: breakEven,
    optimal_price: bestPrice,
    optimal_daily_profit: bestProfit,
    drift_gap: round(net - bestProfit, 2),
    hiring_cliff_warning: Math.ceil((demand * 105) / (100 * i.capacity_per_worker)) > workers,
    strain_warning: utilization > 0.9,
    next_test: { price: testPrice, net_daily_profit: testProfit, daily_gain: round(testProfit - net, 2) },
    warnings,
    labor_cliffs: cliffsOf(shop, grid),
    curve_points: curveOf(shop, grid, price, bestPrice),
  }
}

export function summary({ labor_cliffs: _l, curve_points: _c, ...metrics }: Simulation): Metrics {
  return metrics
}

/** Plan B minus Plan A. */
export function compare(a: Inputs, b: Inputs): Comparison {
  return compareResults(simulate(a), simulate(b))
}

export function compareResults(a: Simulation, b: Simulation): Comparison {
  const ra = summary(a), rb = summary(b)
  return {
    plan_a: ra,
    plan_b: rb,
    delta: {
      monthly_profit_delta: round(rb.monthly_net_profit - ra.monthly_net_profit, 2),
      daily_volume_delta: rb.demand - ra.demand,
      workers_delta: rb.workers_needed - ra.workers_needed,
      break_even_delta: ra.break_even_units === null || rb.break_even_units === null ? null : rb.break_even_units - ra.break_even_units,
      gross_margin_delta: round(rb.gross_margin_pct - ra.gross_margin_pct, 1),
      drift_gap_delta: round(rb.drift_gap - ra.drift_gap, 2),
    },
  }
}

export interface Outcome { demand: number; workers: number; net_daily_profit: number }

/** One day without the price search. Pass `demand` to ask "what if only this many buy?". */
export function outcome(i: Inputs, demand?: number): Outcome {
  const shop = shopOf(i)
  if (demand === undefined) {
    const d = shop.at(i.avg_price)
    return { demand: d.demand, workers: d.workers, net_daily_profit: d.net }
  }
  demand = Math.min(MAX_MODELED_DEMAND, Math.max(0, demand))
  const workers = Math.max(1, Math.ceil(demand / i.capacity_per_worker))
  return { demand, workers, net_daily_profit: round(round(i.avg_price * demand, 2) - (shop.fixed + workers * shop.shift + demand * i.unit_cost + i.daily_ad_spend), 2) }
}

/** Best daily ad spend at today's price, in $5 steps up to twice today's budget (or $100). */
export function bestAdSpend(i: Inputs): { daily_ad_spend: number; net_daily_profit: number } {
  let best = { daily_ad_spend: i.daily_ad_spend, net_daily_profit: outcome(i).net_daily_profit }
  const top = Math.trunc(Math.min(5_000, Math.max(100, i.daily_ad_spend * 2)))
  for (let ad = 0; ad <= top; ad += 5) {
    const { net_daily_profit } = outcome({ ...i, daily_ad_spend: ad })
    if (net_daily_profit > best.net_daily_profit) best = { daily_ad_spend: ad, net_daily_profit }
  }
  return best
}
