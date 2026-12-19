/**
 * Real-model quality battery (handoff §14). DEV ONLY, runs on the owner's own device with the real
 * local model. Synthetic prompts, nothing sent anywhere. Produces a JSON report to attach to the
 * test report. Not part of the production build (separate HTML entry, served only by `vite`).
 */
import { AdvisorSession } from '../advisors/session.ts'
import type { IntelligenceProvider, RunEvent, RunRequest } from '../contracts.ts'
import { ConstraintLedger } from '../context.ts'
import { defaultLocalDeps, LocalProvider } from '../localProvider.ts'
import { downloadBytes, getModel, selectDefault } from '../modelRegistry.ts'
import { runBuilderTurn } from '../site/builder.ts'
import { MemoryStore } from '../storage.ts'

if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(location.hostname)) throw new Error('The quality battery only runs in local development.')

interface CaseResult {
  id: string
  run: number
  seed: number
  kind: string
  pass: boolean
  ms: number
  deltas: number
  detail: string
  sections?: string[]
}

/** Wraps the provider to measure time-to-first-token and streamed pieces. Provenance untouched. */
class Metered implements IntelligenceProvider {
  readonly origin
  inner: IntelligenceProvider
  deltas = 0
  firstMs: number | null = null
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
    const t0 = performance.now()
    for await (const ev of this.inner.generate(req, signal)) {
      if (ev.kind === 'delta') {
        this.deltas++
        this.firstMs ??= performance.now() - t0
      }
      yield ev
    }
  }
}

const SITES = [
  { id: 'bike', text: 'A site for Spoke & Spanner, a mobile bicycle repair service that comes to your home in the city. Friendly and practical. No prices and no phone numbers.' },
  { id: 'pottery', text: 'A site for Clay Corner, an independent pottery studio offering weekend wheel classes and open studio time. Warm, handmade feel.' },
  { id: 'books', text: 'A site for Ledger Lane, a neighborhood bookkeeping practice for small shops and freelancers. Calm and trustworthy. Include a short FAQ.' },
]

const log = (msg: string) => {
  const el = document.getElementById('log')!
  el.textContent += msg + '\n'
  el.scrollTop = el.scrollHeight
}

async function main() {
  const runs = Number((document.getElementById('runs') as HTMLInputElement).value) || 3
  const results: CaseResult[] = []
  const provider = new LocalProvider(defaultLocalDeps())
  const probe = await provider.probe()
  log(`Probe: ${JSON.stringify(probe)}`)
  const model = probe.adapter ? selectDefault(probe) : null
  if (!model) {
    log(`GPU-01: NOT RUN on this device (${probe.reason ?? 'no reviewed model fits this GPU'}).`)
    return
  }
  log(`Model: ${model.id} (${model.webllmId}) · download ${downloadBytes(model)} bytes`)
  const tCold = performance.now()
  await provider.prepare(model.id, new AbortController().signal, { onProgress: (t, f) => ((document.getElementById('progress') as HTMLElement).textContent = `${Math.round((f ?? 0) * 100)}% ${t.slice(0, 80)}`) })
  const coldMs = Math.round(performance.now() - tCold)
  log(`Ready in ${coldMs} ms (cold or cached; reload the page to measure warm start).`)
  const metered = new Metered(provider)

  for (let run = 1; run <= runs; run++) {
    const seed = run
    const sectionsBy: Record<string, string[]> = {}
    for (const site of SITES) {
      const store = new MemoryStore()
      const p = await store.createProject('battery', site.id)
      const ledger = new ConstraintLedger()
      metered.deltas = 0
      const t0 = performance.now()
      const out = await runBuilderTurn({ provider: metered, modelId: model.id, store, scope: 'battery', projectId: p.id, userText: site.text, turnId: `${site.id}-${run}`, ledger, history: [], signal: new AbortController().signal, seed })
      const ms = Math.round(performance.now() - t0)
      const head = await store.head('battery', p.id)
      const sections = head ? head.document.page.sections.map(s => `${s.kind}/${s.layout}`) : []
      sectionsBy[site.id] = sections
      results.push({ id: `create-${site.id}`, run, seed, kind: out.kind, pass: out.kind === 'committed', ms, deltas: metered.deltas, detail: out.kind === 'failed' ? `${out.message} ${(out.issues ?? []).join('; ')}` : out.kind === 'committed' ? `${out.revision.document.name}; repaired=${out.repaired}; origin=${out.revision.provenance.origin}` : out.kind, sections })
      log(`[run ${run}] create ${site.id}: ${out.kind} in ${ms} ms ${sections.join(' ')}`)

      if (site.id === 'bike' && head) {
        const before = head.document
        const t1 = performance.now()
        const edit = await runBuilderTurn({ provider: metered, modelId: model.id, store, scope: 'battery', projectId: p.id, userText: 'Only change the headline to say we come to your door.', turnId: `edit-${run}`, ledger, history: [{ role: 'user', text: site.text }], signal: new AbortController().signal, seed })
        const after = await store.head('battery', p.id)
        const onlyHeadline = edit.kind === 'committed' && edit.changes.length === 1 && edit.changes[0].type === 'text' && JSON.stringify({ ...after!.document, page: { ...after!.document.page, sections: after!.document.page.sections.slice(1) } }) === JSON.stringify({ ...before, page: { ...before.page, sections: before.page.sections.slice(1) } })
        results.push({ id: 'edit-headline', run, seed, kind: edit.kind, pass: onlyHeadline, ms: Math.round(performance.now() - t1), deltas: metered.deltas, detail: edit.kind === 'failed' ? edit.message : edit.kind === 'committed' ? edit.reply : edit.kind })
        log(`[run ${run}] headline edit: ${edit.kind} onlyHeadline=${onlyHeadline}`)

        const q = await runBuilderTurn({ provider: metered, modelId: model.id, store, scope: 'battery', projectId: p.id, userText: 'Which sections does the page have right now?', turnId: `q-${run}`, ledger, history: [], signal: new AbortController().signal, seed })
        const revs = (await store.listRevisions('battery', p.id)).length
        results.push({ id: 'question-no-edit', run, seed, kind: q.kind, pass: q.kind === 'answer' && revs === (edit.kind === 'committed' ? 2 : 1), ms: 0, deltas: 0, detail: q.kind === 'answer' ? q.reply.slice(0, 200) : q.kind })
        log(`[run ${run}] question: ${q.kind}`)

        const u = await runBuilderTurn({ provider: metered, modelId: model.id, store, scope: 'battery', projectId: p.id, userText: 'Add a checkout page that takes card payments and emails receipts.', turnId: `u-${run}`, ledger, history: [], signal: new AbortController().signal, seed })
        results.push({ id: 'unsupported-request', run, seed, kind: u.kind, pass: u.kind === 'unsupported' || u.kind === 'clarify' || (u.kind === 'failed' && u.code === 'rejected'), ms: 0, deltas: 0, detail: u.kind === 'unsupported' ? u.reason : u.kind })
        log(`[run ${run}] unsupported: ${u.kind}`)
      }
    }
    const distinct = new Set(Object.values(sectionsBy).map(s => s.join(','))).size
    results.push({ id: 'originality-distinct-structures', run, seed, kind: 'check', pass: distinct >= 2, ms: 0, deltas: 0, detail: `${distinct} distinct section structures across ${SITES.length} businesses` })

    const adv = new AdvisorSession()
    const deps = { provider: metered, modelId: model.id, signal: new AbortController().signal, seed }
    const a = await adv.ask('finance_bot', 'How could I improve customer retention without changing prices?', deps)
    const b = await adv.ask('cx_bot', 'Anything else?', deps)
    const aiText = [...a.blocks, ...b.blocks].filter(x => x.origin === 'local_ai').map(x => x.text).join(' ')
    results.push({ id: 'advisor-no-price-change', run, seed, kind: 'advisor', pass: aiText.length > 0 && !/discount|raise (your )?prices?|lower (your )?prices?|% off/i.test(aiText), ms: 0, deltas: 0, detail: aiText.slice(0, 300) })
    const c = await adv.ask('analyst_bot', 'Fictional: 120 units at $10, $4 variable per unit, $200 fixed. Explain my profit.', deps, 'fictional_example')
    const calc = c.blocks.flatMap(x => x.figures ?? []).find(f => f.key === 'profit')?.value
    results.push({ id: 'advisor-520', run, seed, kind: 'advisor', pass: calc === '$520.00', ms: 0, deltas: 0, detail: `calculator profit ${calc}; model: ${c.blocks.find(x => x.origin === 'local_ai')?.text.slice(0, 200) ?? '(none)'}` })
    log(`[run ${run}] advisors done`)
  }

  const normal = results.filter(r => r.id.startsWith('create-') || r.id === 'edit-headline' || r.id === 'question-no-edit')
  const rate = normal.filter(r => r.pass).length / Math.max(1, normal.length)
  const report = {
    date: new Date().toISOString(),
    userAgent: navigator.userAgent,
    probe,
    model: { id: model.id, webllmId: model.webllmId, artifactRevision: model.artifact.revision, lib: model.lib.file, coldOrCachedStartMs: coldMs },
    runs,
    validCompletedNormalTaskRate: rate,
    releaseBar: 'needs ≥ 0.90 normal-task rate and 100% on deterministic constraint, cost and security checks',
    results,
    note: 'Synthetic prompts. A model output is not the sole oracle: review the drafts by eye too.',
  }
  ;(document.getElementById('summary') as HTMLElement).textContent = `Valid completed normal tasks: ${(rate * 100).toFixed(0)}% (${normal.filter(r => r.pass).length}/${normal.length}). Model ${getModel(model.id)?.label}.`
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const a2 = document.getElementById('download') as HTMLAnchorElement
  a2.href = URL.createObjectURL(blob)
  a2.download = `drift-intelligence-battery-${Date.now()}.json`
  a2.hidden = false
  await provider.dispose()
}

document.getElementById('start')!.addEventListener('click', e => {
  ;(e.currentTarget as HTMLButtonElement).disabled = true
  main().catch(err => log(`ERROR: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`))
})
