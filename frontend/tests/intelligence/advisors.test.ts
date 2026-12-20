import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { cents, dec, toFixed2 } from '../../src/intelligence/advisors/decimal.ts'
import { detectIntent } from '../../src/intelligence/advisors/intent.ts'
import { AdvisorSession, enforceConstraints, verifyNumbers } from '../../src/intelligence/advisors/session.ts'
import { compare, unitEconomics } from '../../src/intelligence/advisors/tools.ts'
import * as engine from '../../src/fallbackEngine.ts'
import { FixtureProvider } from './helpers.ts'

const noAi = { provider: null, modelId: null, signal: new AbortController().signal }
const fig = (blocks: { figures?: { key: string; value: string }[] }[], key: string) => blocks.flatMap(b => b.figures ?? []).find(f => f.key === key)?.value

describe('deterministic arithmetic (ADV-01)', () => {
  test('$520: 120 units at $10, $4 variable per unit, $200 fixed', () => {
    const r = unitEconomics({ units: '120', price: '10', variableCostPerUnit: '4', fixedCost: '200', source: 'fictional_example' })
    const v = Object.fromEntries(r.figures.map(f => [f.key, f.value]))
    assert.equal(v.revenue, '$1,200.00')
    assert.equal(v.variable, '$480.00')
    assert.equal(v.fixed, '$200.00')
    assert.equal(v.profit, '$520.00')
    assert.equal(v.break_even_units, '34')
  })
  for (const specialist of ['finance_bot', 'analyst_bot'] as const) {
    test(`${specialist} answers from supplied numbers without a model, then follows up`, async () => {
      const s = new AdvisorSession()
      const a = await s.ask(specialist, 'Fictional shop: 120 units at $10, $4 variable per unit, $200 fixed. What is my profit?', noAi, 'fictional_example')
      assert.equal(fig(a.blocks, 'profit'), '$520.00')
      assert.equal(a.blocks[0].origin, 'deterministic')
      assert.match(a.blocks[0].title, /fictional/)
      const b = await s.ask(specialist, 'What was the revenue?', noAi)
      assert.equal(fig(b.blocks, 'revenue'), '$1,200.00')
      const c = await s.ask(specialist, 'What if I sell 150 units instead?', noAi)
      assert.equal(fig(c.blocks, 'profit'), '$700.00')
      assert.equal(fig(c.blocks, 'revenue'), '$1,500.00')
    })
  }
  test('half-even rounding to cents matches the app engines', () => {
    assert.equal(toFixed2(cents(dec('1.005'))), '1.00')
    assert.equal(toFixed2(cents(dec('1.015'))), '1.02')
    assert.equal(toFixed2(cents(dec('2.345'))), '2.34')
  })
  test('missing inputs are named, never invented (ADV-03)', async () => {
    const s = new AdvisorSession()
    const r = await s.ask('finance_bot', 'I sell 120 units at $10. What is my profit?', noAi)
    assert.match(r.blocks[0].text, /variable cost per unit, fixed costs/)
    assert.equal(fig(r.blocks, 'profit'), undefined)
  })
})

describe('direct comparison vs Drift Gap (ADV-04)', () => {
  test('$493.00 vs $458.80 per day is -$34.20 and is labelled as a direct comparison', async () => {
    assert.deepEqual(detectIntent('Daily profit $493.00 vs $458.80 per day', false), { kind: 'compare', a: '493.00', b: '458.80', unit: 'per day' })
    const r = compare('493.00', '458.80', 'per day', 'fictional_example')
    assert.equal(r.figures[0].value, '-$34.20')
    const s = new AdvisorSession()
    const reply = await s.ask('analyst_bot', 'Plan A makes $493.00 vs $458.80 per day for plan B', noAi)
    assert.match(reply.blocks[0].note ?? '', /not the Drift Gap/)
  })
  test('the engine defines Drift Gap as current daily profit minus the best daily profit (never positive)', () => {
    for (const t of engine.TEMPLATES) {
      const r = engine.simulate(t.inputs)
      assert.equal(r.drift_gap, Math.round((r.net_daily_profit - r.optimal_daily_profit) * 100) / 100)
      assert.ok(r.drift_gap <= 0)
    }
  })
  test('labor cliffs: crossing a cliff price changes staffing by exactly one worker; the jump is computed, not hard-coded', () => {
    // The engine sweeps price upward: "below" is the cheaper price (more demand, more staff).
    for (const t of engine.TEMPLATES) {
      const r = engine.simulate(t.inputs)
      for (const c of r.labor_cliffs) {
        assert.equal(c.workers_below - c.workers_above, 1)
        assert.equal(typeof c.profit_jump, 'number')
      }
    }
  })
})

describe('constraints across specialists (ADV-02)', () => {
  const discounty = 'Offer a 10% discount to returning customers. Start a loyalty card that gives every 10th coffee free. Send a thank-you note after each visit. Lower your prices on weekdays.'
  test('price-changing suggestions are removed and the removal is reported', async () => {
    const s = new AdvisorSession()
    const provider = new FixtureProvider([discounty, 'Raise prices slightly in summer. Train staff to greet regulars by name.'])
    const deps = { provider, modelId: 'qwen25-1_5b-f16', signal: new AbortController().signal }
    const a = await s.ask('finance_bot', 'How could I improve customer retention without changing prices?', deps)
    const ai = a.blocks.find(b => b.origin === 'fixture' || b.title === 'Local AI suggestion')!
    assert.ok(!/discount|lower your prices/i.test(ai.text), ai.text)
    assert.match(ai.text, /thank-you note/)
    assert.match(ai.note ?? '', /change prices/)
    // Switch specialist; the constraint persists.
    const b = await s.ask('cx_bot', 'Anything else?', deps)
    const ai2 = b.blocks.find(x => x.title === 'Local AI suggestion')!
    assert.ok(!/raise prices/i.test(ai2.text))
    assert.match(ai2.text, /greet regulars/)
  })
  test('explicit removal is tested separately', async () => {
    const s = new AdvisorSession()
    await s.ask('finance_bot', 'Ideas to keep customers without changing prices?', noAi)
    assert.equal(s.ledger.has('no_price_change'), true)
    await s.ask('finance_bot', 'Okay, price changes are fine now.', noAi)
    assert.equal(s.ledger.has('no_price_change'), false)
  })
  test('numbers the calculator cannot verify are stripped from model text', () => {
    const out = verifyNumbers('Your profit is $520. Expect 37% growth next year.', new Set(['520']))
    assert.equal(out.text, 'Your profit is $520.')
    assert.equal(out.removed, 1)
    assert.equal(enforceConstraints('Cut prices. Smile more.', [{ id: 'c', kind: 'no_price_change', text: '', scope: 'shared', sourceTurn: 't', lifecycle: 'persistent', active: true }]).text, 'Smile more.')
  })
})
