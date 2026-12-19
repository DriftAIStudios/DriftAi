/**
 * Deterministic intent detection for specialists. Explicit arithmetic with supplied numbers always
 * goes to the calculator, whether or not a model is loaded. No numbers → scoped advice, never
 * invented values.
 */
import type { FactSource, UnitEconomicsInput } from './tools.ts'

const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)`
const MONEY = String.raw`\$\s?${NUM}`

export type AdvisorIntent =
  | { kind: 'unit_economics'; input: UnitEconomicsInput }
  | { kind: 'unit_economics_partial'; found: Partial<UnitEconomicsInput>; missing: string[] }
  | { kind: 'change_units'; units: string }
  | { kind: 'recall'; key: 'revenue' | 'profit' | 'variable' | 'fixed' | 'break_even_units' }
  | { kind: 'compare'; a: string; b: string; unit: string }
  | { kind: 'advice' }

const clean = (s: string) => s.replace(/[$,\s]/g, '')

function grab(text: string, res: RegExp[]): string | undefined {
  for (const re of res) {
    const m = re.exec(text)
    if (m) return clean(m[1])
  }
  return undefined
}

export function detectIntent(text: string, hasPrior: boolean, source: FactSource = 'user_supplied'): AdvisorIntent {
  const t = text.replace(/\s+/g, ' ')

  const cmp = new RegExp(`${MONEY}\\s*(?:vs\\.?|versus|compared (?:to|with)|against)\\s*${MONEY}(?:\\s*(?:a|per|/)\\s*(day|week|month|year))?`, 'i').exec(t)
  if (cmp) return { kind: 'compare', a: clean(cmp[1]), b: clean(cmp[2]), unit: cmp[3] ? `per ${cmp[3].toLowerCase()}` : /\b(daily|a day|per day)\b/i.test(t) ? 'per day' : '' }

  const units = grab(t, [new RegExp(`${NUM}\\s*(?:units?|items?|cups?|sales|orders|products|pieces|customers|meals|tickets)\\b`, 'i'), new RegExp(`\\bsell(?:s|ing)?\\s+${NUM}\\b`, 'i')])
  const variable = grab(t, [
    new RegExp(`${MONEY}\\s*(?:in\\s+)?variable`, 'i'),
    new RegExp(`variable(?:\\s+costs?)?(?:\\s+(?:of|is|are|at))?\\s*${MONEY}`, 'i'),
    new RegExp(`${MONEY}\\s*(?:cost\\s+)?(?:per unit|each|a unit)\\s*(?:to make|to produce|in cost|cost)`, 'i'),
    new RegExp(`(?:costs?|cost me)\\s*${MONEY}\\s*(?:per unit|each|a unit)\\b`, 'i'),
  ])
  const fixed = grab(t, [new RegExp(`${MONEY}\\s*(?:in\\s+)?fixed`, 'i'), new RegExp(`fixed(?:\\s+costs?)?(?:\\s+(?:of|is|are|at))?\\s*${MONEY}`, 'i'), new RegExp(`(?:rent|overhead)(?:\\s+(?:of|is))?\\s*${MONEY}`, 'i')])
  const price = grab(t, [
    new RegExp(`\\bat\\s*${MONEY}(?!\\s*(?:variable|fixed))`, 'i'),
    new RegExp(`(?:price|priced|sell(?:ing)? price|charge)(?:\\s+(?:of|is|at))?\\s*${MONEY}`, 'i'),
    new RegExp(`${MONEY}\\s*(?:each|apiece|per (?:unit|item|cup))(?!\\s*(?:variable|to make|in cost|cost))`, 'i'),
  ])

  const found: Partial<UnitEconomicsInput> = { ...(units && { units }), ...(price && { price }), ...(variable && { variableCostPerUnit: variable }), ...(fixed && { fixedCost: fixed }) }
  const count = Object.keys(found).length
  if (units && price && variable && fixed) return { kind: 'unit_economics', input: { units, price, variableCostPerUnit: variable, fixedCost: fixed, source } }
  if (count >= 2) {
    const missing = [!units && 'number of units', !price && 'price per unit', !variable && 'variable cost per unit', !fixed && 'fixed costs'].filter(Boolean) as string[]
    return { kind: 'unit_economics_partial', found, missing }
  }
  if (hasPrior) {
    const change = new RegExp(`(?:what if|if (?:i|we)|instead|change(?: the)? (?:quantity|units?) to|(?:sell|sold))\\D{0,20}${NUM}\\b`, 'i').exec(t)
    if (change && units) return { kind: 'change_units', units }
    if (change) return { kind: 'change_units', units: clean(change[1]) }
    if (/\brevenue\b/i.test(t) && /\b(what|how much|was|is)\b/i.test(t)) return { kind: 'recall', key: 'revenue' }
    if (/\bprofit\b/i.test(t) && /\b(what|how much|was|is)\b/i.test(t)) return { kind: 'recall', key: 'profit' }
    if (/\bbreak[- ]?even\b/i.test(t)) return { kind: 'recall', key: 'break_even_units' }
  }
  return { kind: 'advice' }
}
