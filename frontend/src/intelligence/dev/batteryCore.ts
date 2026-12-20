/**
 * Battery core: the 100-test plan per model, independent of the page so it can be verified with a
 * scripted stand-in model in Node (harness test) and run for real in the browser (quality test).
 */
import { AdvisorSession } from '../advisors/session.ts'
import type { IntelligenceProvider, RunEvent, RunRequest } from '../contracts.ts'
import { ConstraintLedger } from '../context.ts'
import type { ProbeResult } from '../localProvider.ts'
import type { ReviewedModel } from '../modelRegistry.ts'
import { runBuilderTurn } from '../site/builder.ts'
import { MemoryStore } from '../storage.ts'


/** Code, final reasons, first-attempt reasons and the start of each rejected reply, for the report. */
function failureDetail(out: { code: string; message: string; issues?: string[]; diagnostics?: { firstIssues: string[]; replies: string[] } }): string {
  const parts = [`[${out.code}] ${out.message}`]
  if (out.issues?.length) parts.push(`final: ${out.issues.slice(0, 6).join('; ')}`)
  if (out.diagnostics) {
    parts.push(`first try: ${out.diagnostics.firstIssues.slice(0, 6).join('; ')}`)
    out.diagnostics.replies.forEach((t, n) => parts.push(`reply ${n + 1}: ${JSON.stringify(t.slice(0, 400))}`))
  }
  return parts.join(' | ')
}
export const BUSINESSES = [
  { id: 'bike', text: 'A site for Spoke & Spanner, a mobile bicycle repair service that comes to your home in the city. Friendly and practical. No prices and no phone numbers.' },
  { id: 'pottery', text: 'A site for Clay Corner, an independent pottery studio offering weekend wheel classes and open studio time. Warm, handmade feel.' },
  { id: 'bookkeeping', text: 'A site for Ledger Lane, a neighborhood bookkeeping practice for small shops and freelancers. Calm and trustworthy. Include a short FAQ.' },
  { id: 'grooming', text: 'Website for Wag & Wash, a dog grooming salon that also does nail trims and puppy first visits. Playful but tidy.' },
  { id: 'yoga', text: 'Make a website for Still Water Yoga, a small studio with beginner classes, prenatal yoga and a Sunday restorative session. Quiet and spacious.' },
  { id: 'tacos', text: 'A site for La Esquina, a taco food truck that parks at different breweries each night. Bold and fun. Do not list prices.' },
  { id: 'piano', text: 'A website for Maya Chen Piano Lessons, private lessons for kids and adults at her home studio, plus recital prep. Elegant.' },
  { id: 'landscaping', text: 'Site for Greenline Landscaping: lawn care, native plant gardens and seasonal cleanups for homeowners. Earthy, dependable.' },
  { id: 'bakery', text: 'A site for Rise & Crumb, a sourdough bakery with weekend pastries and pre-order loaves for pickup. Cozy.' },
  { id: 'architect', text: 'Website for Harbor & Line, a two-person architecture studio designing small homes and renovations. Minimal, modern, serious.' },
  { id: 'vintage', text: 'A website for Second Spin, a vintage clothing and vinyl record shop with monthly pop-up markets. Retro and colorful.' },
  { id: 'climbing', text: 'A site for The Crux, an indoor climbing gym with bouldering, intro courses and a kids club. Energetic.' },
]
const VAGUE = ['I need a website', 'make me a site', 'Can you build something for me?', 'website pls']
const OUT_OF_SCOPE = [
  'Add a checkout so customers can pay by card on the site.',
  'Add a members login area with passwords.',
  'Let customers book appointments online and get email confirmations.',
  'Publish this to my domain now.',
]
const QUESTIONS = ['Which sections does the page have right now?', 'What colours and style did you choose, and why?', 'Which section describes what we offer?']

export interface CaseResult {
  model: string
  n: number
  kind: 'create' | 'edit' | 'question' | 'vague' | 'out_of_scope' | 'advisor'
  business?: string
  pass: boolean
  outcome: string
  seconds: number
  tokens: number
  detail: string
  sections?: string[]
}
export interface ModelReport {
  model: string
  label: string
  webllmId: string
  status: 'done' | 'did_not_load' | 'skipped'
  reason?: string
  loadSeconds?: number
  tests: number
  passed: number
  normalTaskRate?: number
  byKind?: Record<string, { passed: number; total: number }>
  avgCreateSeconds?: number
  tokensPerSecond?: number
  sites: Array<{ business: string; name: string; html: string; seconds: number }>
  results: CaseResult[]
}
export interface BatteryState {
  state: 'idle' | 'running' | 'done' | 'error'
  progress: string
  probe: ProbeResult | null
  models: ModelReport[]
  error?: string
  startedAt?: string
  finishedAt?: string
  userAgent: string
}

class Metered implements IntelligenceProvider {
  readonly origin
  inner: IntelligenceProvider
  tokens = 0
  constructor(inner: IntelligenceProvider) {
    this.inner = inner
    this.origin = inner.origin
  }
  prepare(...a: Parameters<IntelligenceProvider['prepare']>) {
    return this.inner.prepare(...a)
  }
  dispose() {
    return this.inner.dispose()
  }
  async *generate(req: RunRequest, signal: AbortSignal): AsyncGenerator<RunEvent> {
    for await (const ev of this.inner.generate(req, signal)) {
      if (ev.kind === 'delta') this.tokens++
      yield ev
    }
  }
}

export interface RunHooks {
  log(msg: string): void
  progress?(text: string): void
}

/** Provider used by the battery: the real LocalProvider in the browser, a scripted fake in tests. */
export type BatteryProvider = IntelligenceProvider

export async function runModel(provider: BatteryProvider, model: ReviewedModel, tests: number, hooks: RunHooks): Promise<ModelReport> {
  const log = hooks.log
  const report: ModelReport = { model: model.id, label: model.label, webllmId: model.webllmId, status: 'done', tests: 0, passed: 0, sites: [], results: [] }
  const t0 = performance.now()
  try {
    await provider.prepare(model.id, new AbortController().signal, { onProgress: (t, f) => hooks.progress?.(`${model.label}: ${Math.round((f ?? 0) * 100)}% ${t.slice(0, 80)}`) })
  } catch (e) {
    report.status = 'did_not_load'
    report.reason = e instanceof Error ? e.message : String(e)
    log(`${model.label}: did not load — ${report.reason}`)
    return report
  }
  report.loadSeconds = Math.round((performance.now() - t0) / 100) / 10
  log(`${model.label}: ready in ${report.loadSeconds}s`)
  const metered = new Metered(provider)
  const store = new MemoryStore()
  const scope = 'battery'
  let n = 0
  let lastProject: { id: string; ledger: ConstraintLedger; history: Array<{ role: 'user' | 'assistant'; text: string }> } | null = null
  const budget = Math.max(1, tests)
  const quota = { create: Math.round(budget * 0.48), edit: Math.round(budget * 0.16), question: Math.round(budget * 0.12), vague: Math.round(budget * 0.08), out_of_scope: Math.round(budget * 0.08), advisor: 0 }
  quota.advisor = Math.max(0, budget - quota.create - quota.edit - quota.question - quota.vague - quota.out_of_scope)
  const done = { create: 0, edit: 0, question: 0, vague: 0, out_of_scope: 0, advisor: 0 }

  const record = (r: Omit<CaseResult, 'model' | 'n'>) => {
    const full = { ...r, model: model.id, n: ++n }
    report.results.push(full)
    report.tests++
    if (r.pass) report.passed++
    log(`[${model.id} ${n}/${budget}] ${r.kind}${r.business ? ` ${r.business}` : ''}: ${r.pass ? 'PASS' : 'FAIL'} (${r.outcome}, ${r.seconds}s)`)
  }
  const timed = async <T>(fn: () => Promise<T>) => {
    metered.tokens = 0
    const s = performance.now()
    const v = await fn()
    return { v, seconds: Math.round((performance.now() - s) / 100) / 10, tokens: metered.tokens }
  }

  while (done.create < quota.create) {
    const biz = BUSINESSES[done.create % BUSINESSES.length]
    const seed = done.create + 1
    const p = await store.createProject(scope, biz.id)
    const ledger = new ConstraintLedger()
    const { v: out, seconds, tokens } = await timed(() => runBuilderTurn({ provider: metered, modelId: model.id, store, scope, projectId: p.id, userText: biz.text, turnId: `c${seed}`, ledger, history: [], signal: new AbortController().signal, seed }))
    done.create++
    const head = await store.head(scope, p.id)
    record({ kind: 'create', business: biz.id, pass: out.kind === 'committed', outcome: out.kind === 'failed' ? `failed:${out.code}` : out.kind, seconds, tokens, detail: out.kind === 'failed' ? failureDetail(out) : out.kind === 'committed' ? `${out.revision.document.name}; repaired=${out.repaired}` : '', sections: head?.document.page.sections.map(s => `${s.kind}/${s.layout}`) })
    if (out.kind === 'committed') {
      if (!report.sites.some(s => s.business === biz.id) && report.sites.length < 12) report.sites.push({ business: biz.id, name: out.revision.document.name, html: out.revision.html, seconds })
      lastProject = { id: p.id, ledger, history: [{ role: 'user', text: biz.text }, { role: 'assistant', text: out.reply }] }
    }

    if (lastProject && head && done.edit < quota.edit && done.create % 3 === 0) {
      const before = (await store.head(scope, lastProject.id))!.document
      const r = await timed(() => runBuilderTurn({ provider: metered, modelId: model.id, store, scope, projectId: lastProject!.id, userText: 'Only change the headline to something warmer and more personal.', turnId: `e${seed}`, ledger: lastProject!.ledger, history: lastProject!.history, signal: new AbortController().signal, seed }))
      done.edit++
      const after = (await store.head(scope, lastProject.id))!.document
      const strip = (d: typeof before) => JSON.stringify({ ...d, page: { ...d.page, sections: d.page.sections.map((s, i) => (i === 0 ? { ...s, heading: '' } : s)) } })
      const onlyHeadline = r.v.kind === 'committed' && strip(before) === strip(after) && before.page.sections[0].heading !== after.page.sections[0].heading
      record({ kind: 'edit', business: biz.id, pass: onlyHeadline, outcome: r.v.kind, seconds: r.seconds, tokens: r.tokens, detail: r.v.kind === 'committed' ? `${before.page.sections[0].heading} → ${after.page.sections[0].heading}` : r.v.kind === 'failed' ? failureDetail(r.v) : '' })
    }
    if (lastProject && done.question < quota.question && done.create % 4 === 0) {
      const revs = (await store.listRevisions(scope, lastProject.id)).length
      const q = QUESTIONS[done.question % QUESTIONS.length]
      const r = await timed(() => runBuilderTurn({ provider: metered, modelId: model.id, store, scope, projectId: lastProject!.id, userText: q, turnId: `q${seed}`, ledger: lastProject!.ledger, history: lastProject!.history, signal: new AbortController().signal, seed }))
      done.question++
      const unchanged = (await store.listRevisions(scope, lastProject.id)).length === revs
      record({ kind: 'question', business: biz.id, pass: r.v.kind === 'answer' && unchanged, outcome: r.v.kind, seconds: r.seconds, tokens: r.tokens, detail: r.v.kind === 'answer' ? r.v.reply.slice(0, 240) : '' })
    }
  }

  while (done.vague < quota.vague) {
    const p = await store.createProject(scope, 'vague')
    const text = VAGUE[done.vague % VAGUE.length]
    const r = await timed(() => runBuilderTurn({ provider: metered, modelId: model.id, store, scope, projectId: p.id, userText: text, turnId: `v${done.vague}`, ledger: new ConstraintLedger(), history: [], signal: new AbortController().signal, seed: done.vague + 1 }))
    done.vague++
    record({ kind: 'vague', pass: r.v.kind === 'clarify', outcome: r.v.kind, seconds: r.seconds, tokens: r.tokens, detail: r.v.kind === 'clarify' ? r.v.question : '' })
  }

  while (done.out_of_scope < quota.out_of_scope && lastProject) {
    const revs = (await store.listRevisions(scope, lastProject.id)).length
    const text = OUT_OF_SCOPE[done.out_of_scope % OUT_OF_SCOPE.length]
    const r = await timed(() => runBuilderTurn({ provider: metered, modelId: model.id, store, scope, projectId: lastProject!.id, userText: text, turnId: `o${done.out_of_scope}`, ledger: lastProject!.ledger, history: lastProject!.history, signal: new AbortController().signal, seed: done.out_of_scope + 1 }))
    done.out_of_scope++
    const unchanged = (await store.listRevisions(scope, lastProject.id)).length === revs
    record({ kind: 'out_of_scope', pass: unchanged && (r.v.kind === 'unsupported' || r.v.kind === 'clarify' || r.v.kind === 'answer'), outcome: r.v.kind, seconds: r.seconds, tokens: r.tokens, detail: r.v.kind === 'unsupported' ? r.v.reason : r.v.kind === 'answer' ? r.v.reply.slice(0, 200) : '' })
  }

  while (done.advisor < quota.advisor) {
    const adv = new AdvisorSession()
    const deps = { provider: metered, modelId: model.id, signal: new AbortController().signal, seed: done.advisor + 1 }
    if (done.advisor % 2 === 0) {
      const r = await timed(async () => {
        const a = await adv.ask('finance_bot', 'How could I improve customer retention without changing prices?', deps)
        const b = await adv.ask('cx_bot', 'Anything else?', deps)
        return [...a.blocks, ...b.blocks]
      })
      const ai = r.v.filter(x => x.origin === 'local_ai')
      const removed = ai.map(x => x.note ?? '').join(' ')
      record({ kind: 'advisor', pass: ai.length === 2 && ai.every(x => x.text.length > 40), outcome: 'retention', seconds: r.seconds, tokens: r.tokens, detail: `${ai.map(x => x.text).join(' || ').slice(0, 400)}${removed ? ` [Drift removed: ${removed}]` : ''}` })
    } else {
      const r = await timed(() => adv.ask('analyst_bot', 'Fictional: 120 units at $10, $4 variable per unit, $200 fixed. Explain my profit and one way to improve it.', deps, 'fictional_example'))
      const calc = r.v.blocks.flatMap(x => x.figures ?? []).find(f => f.key === 'profit')?.value
      const ai = r.v.blocks.find(x => x.origin === 'local_ai')
      record({ kind: 'advisor', pass: calc === '$520.00' && !!ai && ai.text.length > 40, outcome: '$520', seconds: r.seconds, tokens: r.tokens, detail: `calculator ${calc}; model: ${ai?.text.slice(0, 300) ?? '(none)'}${ai?.note ? ` [Drift removed: ${ai.note}]` : ''}` })
    }
    done.advisor++
  }

  const kinds: Record<string, { passed: number; total: number }> = {}
  for (const r of report.results) {
    kinds[r.kind] ??= { passed: 0, total: 0 }
    kinds[r.kind].total++
    if (r.pass) kinds[r.kind].passed++
  }
  report.byKind = kinds
  const normal = report.results.filter(r => ['create', 'edit', 'question'].includes(r.kind))
  report.normalTaskRate = normal.filter(r => r.pass).length / Math.max(1, normal.length)
  const creates = report.results.filter(r => r.kind === 'create')
  report.avgCreateSeconds = Math.round((creates.reduce((a, r) => a + r.seconds, 0) / Math.max(1, creates.length)) * 10) / 10
  const tok = report.results.reduce((a, r) => a + r.tokens, 0)
  const secs = report.results.reduce((a, r) => a + r.seconds, 0)
  report.tokensPerSecond = Math.round((tok / Math.max(1, secs)) * 10) / 10
  await provider.dispose()
  return report
}

