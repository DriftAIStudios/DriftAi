// Who answers "Diagnose my move", in order: the Drift API, Claude through the page's host, the built-in rules.
import prompt from '../../coach.md?raw'
import model from '../../model.json'
import { diagnose, RANGES, simulate } from './fallbackEngine'
import type { Category, DiagnoseRequest, Diagnosis, Levers, Simulation, SimulateRequest } from './types'

const API = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '')
export const hasApi = Boolean(API)

async function post<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const res = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!res.ok) {
    const detail = await res.json().then(b => b?.detail, () => null)
    throw new Error(typeof detail === 'string' ? detail : `The API returned an error (${res.status}).`)
  }
  return res.json()
}

export async function simulateRemote(req: SimulateRequest, signal: AbortSignal): Promise<Simulation> {
  const sim = await post<Simulation>('/api/simulate', req, signal)
  if (!Number.isFinite(sim?.profit) || !Array.isArray(sim.curve) || !sim.optimal) throw new Error('The API sent an unexpected reply.')
  return sim
}

/* ───────── Claude through a hosted artifact page ───────── */

interface Sample { json(input: string, opts?: { signal?: AbortSignal; cache?: boolean }): Promise<unknown> }
declare global { interface Window { claude?: { use(name: 'sample'): Promise<Sample | null> } } }
const samplePromise: Promise<Sample | null> = window.claude?.use('sample').catch(() => null) ?? Promise.resolve(null)

const CATEGORIES: Category[] = ['At the Peak', 'Labor Step Cliff', 'Overpriced', 'Underpriced', 'Ad Overspend', 'Ad Underspend', 'Cost Not Passed On', 'Growth Squeeze']
const round = (x: number) => Math.round(x * 100) / 100

/** Same facts as api/coach.py, so both routes give Claude the same picture. */
function facts({ scenario, levers, history }: DiagnoseRequest) {
  const sim = simulate(scenario, levers)
  const sc: { unitCost: number; unitCostBefore?: number; days?: number; fairPrice?: number } = model.scenarios[scenario]
  const profitAt = (l: Levers) => simulate(scenario, l).profit
  let ad = { adSpend: levers.adSpend, profit: sim.profit }
  for (let a = RANGES.adSpend.min; a <= RANGES.adSpend.max; a += RANGES.adSpend.step) {
    const profit = profitAt({ ...levers, adSpend: a })
    if (profit > ad.profit) ad = { adSpend: a, profit }
  }
  const moves: [string, Levers][] = [
    ['best price for this ad spend and wage', { ...levers, price: sim.optimal.price }],
    ['best ad spend for this price and wage', { ...levers, adSpend: ad.adSpend }],
  ]
  const cliff = sim.cliffs.find(c => c.price >= levers.price)
  if (cliff) {
    const price = round((Math.floor(cliff.price / RANGES.price.step) + 1) * RANGES.price.step)
    if (price <= RANGES.price.max) moves.push(['lowest price that needs one barista fewer', { ...levers, price }])
  }
  if (levers.wage + 1 <= RANGES.wage.max) moves.push(['wage up by $1', { ...levers, wage: levers.wage + 1 }])
  return {
    scenario, levers, unitCost: sc.unitCost, unitCostBefore: sc.unitCostBefore ?? null,
    cupsPerBarista: model.shared.cupsPerBarista, shiftCostPerBarista: model.shared.shiftHours * levers.wage,
    days: sc.days ?? null, fairPrice: sc.fairPrice ?? null, runway: sim.runway,
    profit: sim.profit, cups: sim.cups, baristas: sim.baristas, optimal: sim.optimal, driftGap: sim.driftGap,
    testedMoves: moves.map(([what, l]) => ({ what, levers: l, profit: profitAt(l) })), history,
  }
}

function parseReply(value: unknown, scenario: DiagnoseRequest['scenario']): Diagnosis {
  const bad = new Error("The coach's answer could not be read.")
  const r = value as { category?: Category; headline?: unknown; explanation?: unknown; nextMove?: { text?: unknown; levers?: Record<string, unknown> } } | null
  if (!r || !CATEGORIES.includes(r.category!) || typeof r.headline !== 'string' || typeof r.explanation !== 'string' || typeof r.nextMove?.text !== 'string') throw bad
  const snap = (key: keyof Levers) => {
    const v = r.nextMove?.levers?.[key], g = RANGES[key]
    if (typeof v !== 'number' || !(v >= g.min && v <= g.max)) throw bad
    return round(g.min + Math.round((v - g.min) / g.step) * g.step)
  }
  const levers = { price: snap('price'), adSpend: snap('adSpend'), wage: snap('wage') }
  return {
    category: r.category!, headline: r.headline, explanation: r.explanation, source: 'claude',
    nextMove: { text: r.nextMove.text, levers, expectedProfit: simulate(scenario, levers).profit },
  }
}

const FORMAT = `Reply with only a JSON object: {"category": one of ${JSON.stringify(CATEGORIES)}, "headline": string, "explanation": string, "nextMove": {"text": string, "levers": {"price": number, "adSpend": number, "wage": number}}}`

/* ───────── Entry point ───────── */

export interface CoachResult { diagnosis: Diagnosis; note: string | null }

export async function askCoach(req: DiagnoseRequest, signal: AbortSignal): Promise<CoachResult> {
  const rules = (note: string | null): CoachResult => ({ diagnosis: diagnose(req.scenario, req.levers, req.history), note })
  try {
    if (hasApi) {
      const timeout = AbortSignal.timeout(60_000)
      return { diagnosis: await post<Diagnosis>('/api/diagnose', req, AbortSignal.any([signal, timeout])), note: null }
    }
    const sample = await samplePromise
    if (!sample) return rules(null)
    const answer = await sample.json(`${prompt}\n\n${FORMAT}\n\n${JSON.stringify(facts(req))}`, { signal })
    return { diagnosis: parseReply(answer, req.scenario), note: null }
  } catch (e) {
    if (signal.aborted) throw e
    const err = e as { code?: string; message?: string; name?: string }
    const why = err.code === 'not_granted' ? 'Claude was not allowed on this page.'
      : err.code === 'rate_limited' ? 'Claude is busy. Try again in a minute.'
      : err.name === 'TimeoutError' ? 'Claude took too long.'
      : err.name === 'TypeError' ? 'The API could not be reached.'
      : err.message || 'Claude could not answer.'
    return rules(why)
  }
}
