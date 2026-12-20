/**
 * HARNESS test for the 100-test battery. A scripted stand-in (origin "fixture") answers each prompt
 * type correctly, proving the plan, bookkeeping, pass rules and site capture. It says nothing about
 * real model quality — that is what the battery measures on a real GPU.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { IntelligenceProvider, RunEvent, RunRequest } from '../../src/intelligence/contracts.ts'
import { getModel } from '../../src/intelligence/modelRegistry.ts'
import { runModel } from '../../src/intelligence/dev/batteryCore.ts'
import { bikeDoc } from './helpers.ts'

class ScriptedModel implements IntelligenceProvider {
  readonly origin = 'fixture' as const
  calls = 0
  async prepare() {}
  async dispose() {}
  private answer(req: RunRequest): string {
    const user = req.messages[req.messages.length - 1].content
    if (req.task === 'advisor') return 'Send a thank-you note after each visit and remember regulars by name. Ask for feedback at checkout so people feel heard.'
    const request = (user.split('New request (data):\n')[1] ?? '').split('\n\nReply')[0]
    const hasSite = user.includes('There is a current site')
    if (!hasSite) {
      if (!/site for|website for|make a website|^a site|site for/i.test(request) && request.length < 40) return JSON.stringify({ kind: 'clarify', question: 'What is the business called, and what does it do?' })
      const doc = bikeDoc()
      doc.name = request.match(/for ([A-Z][\w&' ]+?)[,.:]/)?.[1]?.slice(0, 60) ?? 'Business'
      return JSON.stringify({ kind: 'create', document: doc, assumptions: ['Copy is suggested.'] })
    }
    if (/only change the headline/i.test(request)) return JSON.stringify({ kind: 'edit', operations: [{ op: 'replaceText', targetId: 'intro', field: 'heading', value: 'Made for you, close to home' }], assumptions: [] })
    if (/\?$/.test(request.trim())) return JSON.stringify({ kind: 'answer', reply: 'The page has a hero, services and questions.', evidenceNodeIds: ['intro', 'repairs'] })
    return JSON.stringify({ kind: 'unsupported', reason: 'A static draft cannot take payments, logins, bookings or publish.' })
  }
  async *generate(req: RunRequest): AsyncGenerator<RunEvent> {
    this.calls++
    const text = this.answer(req)
    yield { kind: 'delta', text }
    yield { kind: 'complete', text, finishReason: 'stop', modelId: req.modelId, origin: 'fixture' }
  }
}

describe('battery harness (scripted stand-in, not a quality result)', () => {
  test('runs exactly 100 tests in the planned mix, applies the pass rules and keeps websites', async () => {
    const model = getModel('qwen35-9b-f16')!
    const logs: string[] = []
    const report = await runModel(new ScriptedModel(), model, 100, { log: m => logs.push(m) })
    assert.equal(report.status, 'done')
    assert.equal(report.tests, 100)
    const totals = Object.fromEntries(Object.entries(report.byKind!).map(([k, v]) => [k, v.total]))
    assert.deepEqual(totals, { create: 48, edit: 16, question: 12, vague: 8, out_of_scope: 8, advisor: 8 })
    const failed = report.results.filter(r => !r.pass).map(r => `${r.kind}:${r.outcome}:${r.detail}`)
    assert.deepEqual(failed, [])
    assert.equal(report.normalTaskRate, 1)
    assert.ok(report.sites.length >= 3, 'at least three websites captured')
    assert.equal(new Set(report.sites.map(s => s.business)).size, report.sites.length, 'one site per business')
    for (const s of report.sites) assert.match(s.html, /^<!doctype html>/)
    assert.ok(logs.some(l => l.includes('[qwen35-9b-f16 100/100]')))
  })
  test('a model that does not load is reported, not faked', async () => {
    const broken = new ScriptedModel()
    broken.prepare = async () => {
      throw new Error('The model does not fit in this device\u2019s GPU memory.')
    }
    const report = await runModel(broken, getModel('qwen35-9b-f16')!, 100, { log: () => undefined })
    assert.equal(report.status, 'did_not_load')
    assert.equal(report.tests, 0)
    assert.deepEqual(report.sites, [])
  })
  test('a model that writes bad JSON fails those tests honestly', async () => {
    const bad = new ScriptedModel()
    bad.generate = async function* (req: RunRequest): AsyncGenerator<RunEvent> {
      yield { kind: 'complete', text: req.task === 'advisor' ? 'ok' : '{"kind":"create"', finishReason: 'stop', modelId: req.modelId, origin: 'fixture' }
    }
    const report = await runModel(bad, getModel('qwen35-4b-f16')!, 20, { log: () => undefined })
    assert.equal(report.results.filter(r => r.kind === 'create' && r.pass).length, 0)
    assert.equal(report.sites.length, 0)
  })
})
