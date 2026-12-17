// The whole simulator and a rule-based coach, in the browser. Mirrors api/engine.py line for line;
// both read their numbers from model.json, and api/tests checks that they agree.
import model from '../../model.json'
import type { Category, Cliff, CurvePoint, Diagnosis, Levers, Move, Runway, ScenarioId, Simulation } from './types'

const S = model.shared
export const RANGES = model.ranges
export const DEFAULTS: Record<ScenarioId, Levers> = {
  cafe: model.scenarios.cafe.defaults,
  supply: model.scenarios.supply.defaults,
  runway: model.scenarios.runway.defaults,
}
export const RUNWAY_DAYS = model.scenarios.runway.days

const cents = (x: number) => Math.floor(x * 100 + 0.5) / 100
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const steps = (r: { min: number; max: number; step: number }) =>
  Array.from({ length: Math.round((r.max - r.min) / r.step) + 1 }, (_, i) => cents(r.min + i * r.step))
const PRICES = steps(RANGES.price)
const ADS = steps(RANGES.adSpend)

const adMultiplier = (ad: number) => 1 + S.adLiftMax * (1 - Math.exp(-ad / S.adLiftScale))
const demand = (price: number, ad: number) => Math.max(0, S.baseDemand - S.demandSlope * price) * adMultiplier(ad)
const staffFor = (cups: number) => Math.max(1, Math.ceil(cups / S.cupsPerBarista))
const dayProfit = (cups: number, staff: number, l: Levers, unitCost: number) =>
  cups * (l.price - unitCost) - staff * S.shiftHours * l.wage - l.adSpend - S.fixedCost

interface Outcome { profit: number; cups: number; baristas: number; runway: Runway | null }

function evaluate(scenario: ScenarioId, l: Levers, unitCost = model.scenarios[scenario].unitCost): Outcome {
  const q = demand(l.price, l.adSpend)
  const cups = Math.floor(q + 1e-9)
  const baristas = staffFor(cups)
  if (scenario !== 'runway') return { profit: cents(dayProfit(cups, baristas, l, unitCost)), cups, baristas, runway: null }

  // Prices under the fair price win regulars every day; prices over it lose them.
  const R = model.scenarios.runway
  const growth = clamp(R.growthPerDollar * (R.fairPrice - l.price), -R.growthCap, R.growthCap)
  let cash = R.startCash, brokeOnDay: number | null = null, scale = 1
  for (let day = 1; day <= R.days; day++) {
    const c = Math.floor(q * scale + 1e-9)
    cash += dayProfit(c, staffFor(c), l, unitCost)
    if (cash < 0 && brokeOnDay === null) brokeOnDay = day
    scale = Math.min(R.demandCap, scale * (1 + growth))
  }
  return { profit: cents((cash - R.startCash) / R.days), cups, baristas, runway: { endCash: cents(cash), brokeOnDay, dailyGrowth: growth } }
}

/** Exact prices where demand reaches one cup more than a crew can serve. */
function findCliffs(l: Levers, unitCost: number): Cliff[] {
  const m = adMultiplier(l.adSpend), out: Cliff[] = []
  for (let staff = 1; staff < 20; staff++) {
    const cups = staff * S.cupsPerBarista + 1
    const price = (S.baseDemand - cups / m) / S.demandSlope
    if (price <= RANGES.price.min) break
    if (price >= RANGES.price.max) continue
    const at = { ...l, price }
    const drop = dayProfit(cups - 1, staff, at, unitCost) - dayProfit(cups, staff + 1, at, unitCost)
    out.push({ price, staffBelow: staff + 1, staffAbove: staff, drop: cents(drop) })
  }
  return out.reverse()
}

function buildCurve(scenario: ScenarioId, l: Levers, unitCost: number, cliffs: Cliff[]): CurvePoint[] {
  const pts: CurvePoint[] = PRICES.map(price => ({ price, profit: evaluate(scenario, { ...l, price }, unitCost).profit }))
  // Two points at one price draw a true vertical step.
  for (const c of cliffs) {
    const at = { ...l, price: c.price }, cups = c.staffAbove * S.cupsPerBarista
    pts.push({ price: c.price, profit: cents(dayProfit(cups + 1, c.staffBelow, at, unitCost)) })
    pts.push({ price: c.price, profit: cents(dayProfit(cups, c.staffAbove, at, unitCost)) })
  }
  return pts.map((p, i) => ({ p, i })).sort((a, b) => a.p.price - b.p.price || a.i - b.i).map(x => x.p)
}

export function simulate(scenario: ScenarioId, levers: Levers): Simulation {
  const unitCost = model.scenarios[scenario].unitCost
  const now = evaluate(scenario, levers)
  let optimal = { price: 0, profit: -Infinity, cups: 0, baristas: 0 }
  for (const price of PRICES) {
    const o = evaluate(scenario, { ...levers, price })
    if (o.profit > optimal.profit) optimal = { price, profit: o.profit, cups: o.cups, baristas: o.baristas }
  }
  // In Compound Runway staffing changes day by day, so there is no single cliff price.
  const cliffs = scenario === 'runway' ? [] : findCliffs(levers, unitCost)
  const before = scenario === 'supply' ? model.scenarios.supply.unitCostBefore : null
  return {
    scenario, levers, profit: now.profit, cups: now.cups, baristas: now.baristas, optimal,
    driftGap: cents(Math.min(0, now.profit - optimal.profit)),
    curve: buildCurve(scenario, levers, unitCost, cliffs), cliffs,
    curveBefore: before === null ? null : buildCurve(scenario, levers, before, findCliffs(levers, before)),
    runway: now.runway,
  }
}

/* ───────── Rule-based coach ───────── */

export const usd = (x: number, digits = 0) =>
  (x < 0 ? '−' : '') + '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

export function diagnose(scenario: ScenarioId, levers: Levers, _history: Pick<Move, 'levers' | 'profit'>[] = []): Diagnosis {
  const sim = simulate(scenario, levers)
  const { optimal, cups, baristas, profit } = sim
  const result = (category: Category, headline: string, explanation: string, text: string, next: Levers): Diagnosis => ({
    category, headline, explanation, source: 'rules',
    nextMove: { text, levers: next, expectedProfit: evaluate(scenario, next).profit },
  })

  let bestAd = levers.adSpend, bestAdProfit = profit
  for (const adSpend of ADS) {
    const p = evaluate(scenario, { ...levers, adSpend }).profit
    if (p > bestAdProfit) { bestAd = adSpend; bestAdProfit = p }
  }
  const priceGain = -sim.driftGap, adGain = bestAdProfit - profit
  const toAd = { ...levers, adSpend: bestAd }, toPrice = { ...levers, price: optimal.price }

  if (priceGain < 5) {
    if (adGain >= 10) {
      return result(bestAd < levers.adSpend ? 'Ad Overspend' : 'Ad Underspend', 'Your price is right. Your ad budget is not.',
        `At ${usd(levers.price, 2)} you are at the top of this curve. Changing ad spend from ${usd(levers.adSpend)} to ${usd(bestAd)} reshapes the curve and adds about ${usd(adGain)} a day.`,
        `Set ad spend to ${usd(bestAd)} and watch the peak move.`, toAd)
    }
    return result('At the Peak', 'You found the peak.',
      `No other price earns more with this ad budget and wage. ${cups} cups keeps ${baristas} ${baristas === 1 ? 'barista' : 'baristas'} busy, and the next dollar of price would cost more in lost customers than it earns.`,
      `Raise the wage by $1 and see whether ${usd(levers.price, 2)} is still the best price.`, { ...levers, wage: Math.min(RANGES.wage.max, levers.wage + 1) })
  }

  // Just past a staffing threshold: a small price rise sheds one barista.
  const cliff = sim.cliffs.find(c => c.price >= levers.price && c.staffBelow === baristas)
  if (cliff) {
    const price = cents(Math.floor(cliff.price / RANGES.price.step + 1) * RANGES.price.step)
    const next = { ...levers, price }
    const gain = evaluate(scenario, next).profit - profit
    const extra = cups - cliff.staffAbove * S.cupsPerBarista
    if (price <= RANGES.price.max && price - levers.price <= 0.4 && gain > 0) {
      return result('Labor Step Cliff', `You hired a whole barista for ${extra} ${extra === 1 ? 'cup' : 'cups'}.`,
        `${cliff.staffAbove} ${cliff.staffAbove === 1 ? 'barista' : 'baristas'} can serve ${cliff.staffAbove * S.cupsPerBarista} cups. You sell ${cups}, so you pay ${usd(levers.wage * S.shiftHours)} for another shift that is mostly idle. Labor comes in whole people, which is why the curve drops straight down here.`,
        `Raise the price to ${usd(price, 2)} to get back over the cliff.`, next)
    }
  }

  if (adGain > priceGain) {
    const over = bestAd < levers.adSpend
    return result(over ? 'Ad Overspend' : 'Ad Underspend', over ? 'Your ads cost more than they bring in.' : 'A little more advertising would pay for itself.',
      over ? `Each extra ad dollar brings fewer new customers than the last. Cutting from ${usd(levers.adSpend)} to ${usd(bestAd)} keeps most of the demand and adds about ${usd(adGain)} a day.`
        : `You have room for more customers at this price. Going from ${usd(levers.adSpend)} to ${usd(bestAd)} adds about ${usd(adGain)} a day after paying for the ads.`,
      `Set ad spend to ${usd(bestAd)}.`, toAd)
  }

  const low = levers.price < optimal.price
  const size = usd(priceGain)
  if (scenario === 'supply' && low) {
    return result('Cost Not Passed On', 'Costs jumped, but your price did not.',
      `Each cup now costs ${usd(model.scenarios.supply.unitCost, 2)} to make, up from ${usd(model.scenarios.supply.unitCostBefore, 2)}. At ${usd(levers.price, 2)} you absorb the whole increase. A higher price sells fewer cups, but each one earns enough to leave you ${size} a day better off.`,
      `Raise the price to ${usd(optimal.price, 2)} and compare.`, toPrice)
  }
  if (scenario === 'runway' && !low) {
    return result('Growth Squeeze', 'Good margin today, fewer customers tomorrow.',
      `${usd(levers.price, 2)} earns more per cup, but regulars drift away each day at this price. Over ${RUNWAY_DAYS} days that averages ${size} a day less than the best price.`,
      `Lower the price to ${usd(optimal.price, 2)} and let demand build.`, toPrice)
  }
  return low
    ? result('Underpriced', 'Busy shop, thin margin.',
      `At ${usd(levers.price, 2)} you sell ${cups} cups with ${baristas} ${baristas === 1 ? 'barista' : 'baristas'}, but each cup earns too little. ${optimal.baristas < baristas ? `At ${usd(optimal.price, 2)} you would sell ${optimal.cups} cups with only ${optimal.baristas} and` : `At ${usd(optimal.price, 2)} you would sell ${optimal.cups} cups and`} keep about ${size} more a day.`,
      `Raise the price to ${usd(optimal.price, 2)}.`, toPrice)
    : result('Overpriced', 'Great margin, too few customers.',
      `At ${usd(levers.price, 2)} you only sell ${cups} cups. The extra margin does not make up for the customers who walk away, which costs about ${size} a day.`,
      `Lower the price to ${usd(optimal.price, 2)}.`, toPrice)
}
