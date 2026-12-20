/**
 * Regressions from the first real-GPU run (Qwen2.5 1.5B on a MacBook Air, 2026-12-20):
 *  - bike:        cta with `items` and no `link`, hero not first
 *  - bookkeeping: services / faq sections without `items`
 *  - pottery:     repair prompt (with the whole rejected draft) overflowed the 4096-token window
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTurnShape, parseBuilderTurn } from '../../src/intelligence/site/document.ts'
import { builderTurnSchema } from '../../src/intelligence/site/schema.ts'
import { bikeDoc } from './helpers.ts'

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))

test('bike-style draft: cta with items + no link, hero second → tidied and valid', () => {
  const doc = clone(bikeDoc()) as any
  const hero = doc.page.sections.find((s: any) => s.kind === 'hero')
  const rest = doc.page.sections.filter((s: any) => s !== hero)
  doc.page.sections = [{ id: 'book', kind: 'cta', heading: 'Book a visit', layout: 'centered', items: [{ title: 'x', body: 'y' }] }, hero, ...rest]
  const turn = { kind: 'create', document: doc, assumptions: [] }
  assert.equal(parseBuilderTurn(clone(turn)).ok, false)
  const notes = normalizeTurnShape(turn)
  const r = parseBuilderTurn(turn)
  assert.equal(r.ok, true, JSON.stringify(!r.ok && r.issues))
  assert.equal((turn.document as any).page.sections[0].kind, 'hero')
  const cta = (turn.document as any).page.sections.find((s: any) => s.kind === 'cta')
  assert.equal(cta.items, undefined)
  assert.ok(cta.link && cta.link.targetId !== 'book')
  assert.ok(notes.some(n => /banner to the top/.test(n)))
})

test('bookkeeping-style draft: services/faq without items are left out, rest kept', () => {
  const doc = clone(bikeDoc()) as any
  doc.page.sections.push({ id: 'svc2', kind: 'services', heading: 'What we do', layout: 'cards' }, { id: 'faq2', kind: 'faq', heading: 'Questions', layout: 'rows' })
  const turn = { kind: 'create', document: doc, assumptions: [] }
  const notes = normalizeTurnShape(turn)
  const r = parseBuilderTurn(turn)
  assert.equal(r.ok, true, JSON.stringify(!r.ok && r.issues))
  assert.ok(!(turn.document as any).page.sections.some((s: any) => s.id === 'svc2' || s.id === 'faq2'))
  assert.ok(notes.some(n => /Left out 2/.test(n)))
})

test('tidy-up never invents content: a draft with no hero still fails', () => {
  const doc = clone(bikeDoc()) as any
  doc.page.sections = doc.page.sections.filter((s: any) => s.kind !== 'hero')
  const turn = { kind: 'create', document: doc, assumptions: [] }
  normalizeTurnShape(turn)
  assert.equal(parseBuilderTurn(turn).ok, false)
})

test('grammar schema is per section kind (cta has no items and requires link)', () => {
  const s = JSON.parse(builderTurnSchema(false))
  const create = s.anyOf.find((k: any) => k.properties.kind.const === 'create')
  const kinds = create.properties.document.properties.page.properties.sections.items.anyOf
  const cta = kinds.find((k: any) => k.properties.kind.const === 'cta')
  assert.equal(cta.properties.items, undefined)
  assert.ok(cta.required.includes('link'))
  const faq = kinds.find((k: any) => k.properties.kind.const === 'faq')
  assert.ok(faq.required.includes('items'))
})
