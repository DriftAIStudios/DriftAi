/**
 * Drift's financial engine in the browser, used when there is no server.
 * It mirrors backend/engine.py and backend/templates.py. backend/tests/test_frontend_parity.py checks that they agree.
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
  template('salon_service', 'Salon or personal service', 'appointment', [4200, 22, 8, 7, 65, 8, 18, 2, 25, 0.25]),
  template('fitness_studio', 'Gym or fitness studio', 'class visit', [7500, 28, 6, 40, 20, 2, 75, 1.8, 35, 0.6]),
]

/** Rounds like Python: an exact half goes to the even neighbour. */
export function round(x: number, digits = 0): number {
  const a = Math.abs(x)
  let out: number
  if ((a * 2 ** (digits + 1)) % 2 === 1) {
    const below = Math.floor(a * 10 ** digits)
    out = Number(((below % 2 ? below + 1 : below) / 10 ** digits).toFixed(digits))
  } else out = Number(a.toFixed(digits))
  return x < 0 && out !== 0 ? -out : out
}

const PRICE_STEP_CENTS = 5
const MAX_CURVE_POINTS = 400

/** The parts of the inputs that do not change with price, and one day's result at any price. */
function shopOf(i: Inputs) {
  const fixed = i.monthly_rent / 30
  const shift = i.hourly_wage * i.shift_hours
  const adDemand = i.ad_sensitivity * Math.sqrt(i.daily_ad_spend)
  const at = (price: number) => {
    const demand = Math.max(0, round(i.baseline_daily_demand * (price / i.baseline_price) ** -i.price_elasticity + adDemand))
    const workers = Math.max(1, Math.ceil(demand / i.capacity_per_worker))
    const cost = fixed + workers * shift + demand * i.unit_cost + i.daily_ad_spend
    const revenue = round(price * demand, 2)
    return { demand, workers, revenue, cost, net: round(revenue - cost, 2) }
  }
  return { fixed, shift, adDemand, at }
}
type Shop = ReturnType<typeof shopOf>
interface Row { price: number; workers: number; raw: number }

/** Every price from $1.00 up, with profit before rounding to cents, because rounding is the slow part. */
function gridOf(i: Inputs, shop: Shop, top: number): Row[] {
  const rows: Row[] = []
  const flat = shop.fixed + i.daily_ad_spend
  for (let c = 100; c <= top; c += PRICE_STEP_CENTS) {
    const price = c / 100
    const demand = round(i.baseline_daily_demand * (price / i.baseline_price) ** -i.price_elasticity + shop.adDemand)
    const workers = Math.ceil(demand / i.capacity_per_worker) || 1
    rows.push({ price, workers, raw: (price - i.unit_cost) * demand - workers * shop.shift - flat })
  }
  return rows
}

const cliffRows = (grid: Row[]) => grid.flatMap((r, n) => (n && grid[n - 1].workers !== r.workers ? [n] : [])).slice(-60)

const cliffsOf = (shop: Shop, grid: Row[]): LaborCliff[] => cliffRows(grid).map(n => ({
  price: grid[n].price, workers_below: grid[n - 1].workers, workers_above: grid[n].workers,
  profit_jump: round(shop.at(grid[n].price).net - shop.at(grid[n - 1].price).net, 2),
}))

function curveOf(shop: Shop, grid: Row[], current: number, optimal: number): CurvePoint[] {
  const stride = Math.ceil(grid.length / MAX_CURVE_POINTS) || 1
  const prices = new Set([current, optimal, ...grid.filter((_, n) => n % stride === 0).map(r => r.price), ...grid.slice(-1).map(r => r.price)])
  for (const n of cliffRows(grid)) prices.add(grid[n - 1].price).add(grid[n].price)
  return [...prices].sort((a, b) => a - b).map(price => {
    const d = shop.at(price)
    return { price, demand: d.demand, workers: d.workers, revenue: d.revenue, total_cost: round(d.cost, 2), net_profit: d.net }
  })
}

export function simulate(i: Inputs): Simulation {
  const shop = shopOf(i), price = i.avg_price
  const { demand, workers, revenue, cost, net } = shop.at(price)
  const labor = workers * shop.shift, margin = price - i.unit_cost
  const utilization = round(demand / (workers * i.capacity_per_worker), 2)
  const breakEven = Math.ceil((shop.fixed + labor + i.daily_ad_spend) / Math.max(0.01, margin))

  const grid = gridOf(i, shop, round(i.baseline_price * 250))
  let bestPrice = price, bestProfit = net
  const close = grid.reduce((m, r) => Math.max(m, r.raw), grid.length ? -Infinity : net) - 0.03
  for (const r of grid) {
    if (r.raw < close) continue
    const profit = shop.at(r.price).net
    if (profit > bestProfit) { bestPrice = r.price; bestProfit = profit }
  }
  const atLimit = grid.length > 0 && bestPrice === grid[grid.length - 1].price && bestPrice !== price

  // The best price within 10% of today's: a step an owner can actually try.
  const lo = Math.ceil((price * 90) / PRICE_STEP_CENTS) * PRICE_STEP_CENTS, hi = Math.trunc(price * 110 + 1e-9)
  let testPrice = price, testProfit = net
  for (let c = Math.max(lo, PRICE_STEP_CENTS); c <= hi; c += PRICE_STEP_CENTS) {
    const profit = shop.at(c / 100).net
    if (profit > testProfit) { testPrice = c / 100; testProfit = profit }
  }

  const warnings: Warning[] = []
  if (margin <= 0) warnings.push('price_below_unit_cost')
  else if (breakEven > workers * i.capacity_per_worker) warnings.push('break_even_above_team_capacity')
  if (atLimit) warnings.push('optimal_price_at_search_limit')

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
  const ra = summary(simulate(a)), rb = summary(simulate(b))
  return {
    plan_a: ra,
    plan_b: rb,
    delta: {
      monthly_profit_delta: round(rb.monthly_net_profit - ra.monthly_net_profit, 2),
      daily_volume_delta: rb.demand - ra.demand,
      workers_delta: rb.workers_needed - ra.workers_needed,
      break_even_delta: rb.break_even_units - ra.break_even_units,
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
