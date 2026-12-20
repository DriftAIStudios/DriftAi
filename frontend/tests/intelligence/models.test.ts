/**
 * Stronger models: tier selection, Qwen3.5 settings (thinking off, stop tokens, grammar-constrained
 * JSON) and the schema itself. Mock engine only — real-model quality still needs a GPU (GPU-01).
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { grammarSchema, LocalProvider, stripThinking, type ChunkLike, type EngineLike, type WorkerLike } from '../../src/intelligence/localProvider.ts'
import { buildAppConfig, getModel, MODEL_REGISTRY, nextSmaller, recommendedTier, selectDefault } from '../../src/intelligence/modelRegistry.ts'
import { parseBuilderTurn } from '../../src/intelligence/site/document.ts'
import { builderTurnSchema } from '../../src/intelligence/site/schema.ts'
import { bikeDoc } from './helpers.ts'

const GiB = 1024 ** 3
const strong = { features: ['shader-f16'], maxBufferSize: 4 * GiB, isFallbackAdapter: false }
const mid = { features: ['shader-f16'], maxBufferSize: 2 * GiB, isFallbackAdapter: false }

describe('model tiers', () => {
  test('a strong GPU gets the most powerful model; smaller GPUs step down; software GPUs get light', () => {
    assert.equal(recommendedTier(strong), 'powerful')
    assert.equal(selectDefault(strong)!.id, 'qwen35-9b-f16')
    assert.equal(selectDefault(mid)!.id, 'qwen35-4b-f16')
    assert.equal(selectDefault({ features: ['shader-f16'], maxBufferSize: 256 * 1024 ** 2 })!.id, 'qwen25-1_5b-f16')
    assert.equal(selectDefault({ ...strong, isFallbackAdapter: true })!.id, 'qwen25-1_5b-f16')
    assert.equal(selectDefault({ features: [], maxBufferSize: 4 * GiB })!.id, 'qwen25-1_5b-f32')
  })
  test('"did not fit" offers the next smaller reviewed model, never an experimental one', () => {
    assert.equal(nextSmaller('qwen35-9b-f16', strong)!.id, 'qwen35-4b-f16')
    assert.equal(nextSmaller('qwen35-4b-f16', strong)!.id, 'qwen25-1_5b-f16')
    const last = nextSmaller('qwen25-1_5b-f16', strong)
    assert.ok(last === null || last.status !== 'experimental')
  })
  test('Qwen3.5 entries are pinned, licence-checked, and carry their stop tokens into the engine config', async () => {
    const webllm = await import('@mlc-ai/web-llm')
    for (const id of ['qwen35-9b-f16', 'qwen35-4b-f16']) {
      const m = getModel(id)!
      const upstream = webllm.prebuiltAppConfig.model_list.find((r: { model_id: string }) => r.model_id === m.webllmId) as { overrides: Record<string, unknown>; model_lib: string }
      assert.ok(upstream, `${m.webllmId} exists in WebLLM`)
      assert.ok(upstream.model_lib.endsWith(m.lib.file))
      assert.equal(m.upstream.license, 'apache-2.0')
      assert.equal(m.upstream.licenseVerified, true)
      assert.match(m.artifact.revision!, /^[0-9a-f]{40}$/)
      const rec = buildAppConfig([m]).model_list[0]
      assert.deepEqual((rec.overrides as { conv_config: unknown }).conv_config, upstream.overrides.conv_config)
      assert.equal((rec.overrides as { context_window_size: number }).context_window_size, 8192)
      assert.deepEqual(rec.required_features, ['shader-f16'])
    }
    assert.equal(MODEL_REGISTRY.filter(m => m.status === 'default').map(m => m.tier).join(), 'powerful,balanced')
  })
})

function worker(): WorkerLike {
  const ls = new Set<(e: { data?: unknown }) => void>()
  return {
    postMessage: (m: unknown) => (m as { driftProbe?: boolean }).driftProbe && queueMicrotask(() => ls.forEach(f => f({ data: { driftProbeResult: { secureContext: true, webgpu: true, adapter: true, features: ['shader-f16'], maxBufferSize: 4 * GiB, maxStorageBufferBindingSize: GiB } } }))),
    addEventListener: (_t, f) => ls.add(f),
    removeEventListener: (_t, f) => ls.delete(f),
    terminate() {},
  }
}
function engine(output: string, rejectSchema = false) {
  const requests: Record<string, unknown>[] = []
  const e: EngineLike & { requests: typeof requests } = {
    requests,
    chat: {
      completions: {
        async create(req) {
          requests.push(req)
          const rf = req.response_format as { type?: string; schema?: unknown } | undefined
          // Like WebLLM 0.2.89: json_object always compiles a schema and fails without a string one.
          if (rf?.type === 'json_object' && typeof rf.schema !== 'string') throw new Error('GrammarMatcherInitError: Cannot pass non-string to std::string')
          if (rejectSchema && rf) throw new Error('xgrammar: unsupported json_schema keyword')
          return (async function* (): AsyncGenerator<ChunkLike> {
            yield { choices: [{ delta: { content: output } }] }
            yield { choices: [{ delta: {}, finish_reason: 'stop' }] }
          })()
        },
      },
    },
    interruptGenerate() {},
    async unload() {},
  }
  return e
}
const deps = (e: EngineLike) => ({ createWorker: worker, createEngine: async () => e, acquireLease: async () => ({ release() {} }), probeTimeoutMs: 500 })

describe('Qwen3.5 generation settings', () => {
  test('thinking is turned off and the site schema constrains decoding', async () => {
    const e = engine('{"kind":"clarify","question":"What is the business called?"}')
    const p = new LocalProvider(deps(e))
    await p.prepare('qwen35-9b-f16', new AbortController().signal)
    const schema = builderTurnSchema(false)
    let done = ''
    for await (const ev of p.generate({ runId: 'r', task: 'site', modelId: 'qwen35-9b-f16', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 1536, deadlineMs: 5000, jsonMode: true, jsonSchema: schema }, new AbortController().signal)) if (ev.kind === 'complete') done = ev.text
    assert.deepEqual(e.requests[0].extra_body, { enable_thinking: false })
    assert.deepEqual(e.requests[0].response_format, { type: 'json_object', schema: grammarSchema(schema) })
    assert.match(done, /clarify/)
  })
  test('the local grammar drops only the string length caps (real GPU: with them the light model stalled for 120 s)', () => {
    const full = builderTurnSchema(false)
    const g = grammarSchema(full)
    assert.ok(full.includes('"maxLength"'))
    assert.ok(!g.includes('"maxLength"'))
    const strip = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => (k === 'maxLength' ? undefined : x)))
    assert.deepEqual(JSON.parse(g), strip(JSON.parse(full)))
    // Everything else that shapes the output stays: kinds, enums, patterns, required fields, item counts.
    for (const kept of ['"enum"', '"pattern"', '"required"', '"minItems"', '"maxItems"', '"minLength"', '"const"']) assert.ok(g.includes(kept), kept)
    // A too-long field is still refused afterwards by Drift's own checks.
    assert.equal(parseBuilderTurn({ kind: 'clarify', question: 'x'.repeat(5000) }).ok, false)
  })
  test('if the grammar engine rejects the schema, the same local model retries once in plain JSON mode', async () => {
    const e = engine('{"kind":"clarify","question":"Which city?"}', true)
    const p = new LocalProvider(deps(e))
    await p.prepare('qwen35-4b-f16', new AbortController().signal)
    const kinds: string[] = []
    for await (const ev of p.generate({ runId: 'r', task: 'site', modelId: 'qwen35-4b-f16', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 768, deadlineMs: 5000, jsonMode: true, jsonSchema: builderTurnSchema(true) }, new AbortController().signal)) kinds.push(ev.kind)
    assert.equal(e.requests.length, 2)
    assert.equal(e.requests[1].response_format, undefined)
    assert.equal(kinds.at(-1), 'complete')
  })
  test('older models get no thinking flag', async () => {
    const e = engine('ok')
    const p = new LocalProvider(deps(e))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal)
    for await (const _ of p.generate({ runId: 'r', task: 'advisor', modelId: 'qwen25-1_5b-f16', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 64, deadlineMs: 5000 }, new AbortController().signal)) void _
    assert.equal(e.requests[0].extra_body, undefined)
  })
  test('a stray <think> block is removed before validation', () => {
    assert.equal(stripThinking('<think>\nplan\n</think>\n{"kind":"clarify"}'), '{"kind":"clarify"}')
    assert.equal(stripThinking('<think>never closed'), '')
    assert.equal(stripThinking('{"a":1}'), '{"a":1}')
  })
})

// ───────── The grammar schema must accept every valid turn (else it would force bad output) ─────────

type S = Record<string, unknown>
function conforms(v: unknown, s: S): boolean {
  if (s.anyOf) return (s.anyOf as S[]).some(x => conforms(v, x))
  if ('const' in s) return v === s.const
  if (s.enum) return (s.enum as unknown[]).includes(v)
  if (s.type === 'null') return v === null
  if (s.type === 'string') {
    if (typeof v !== 'string') return false
    if (s.minLength !== undefined && v.length < (s.minLength as number)) return false
    if (s.maxLength !== undefined && v.length > (s.maxLength as number)) return false
    return !s.pattern || new RegExp(s.pattern as string).test(v)
  }
  if (s.type === 'array') {
    if (!Array.isArray(v)) return false
    if (s.minItems !== undefined && v.length < (s.minItems as number)) return false
    if (s.maxItems !== undefined && v.length > (s.maxItems as number)) return false
    return v.every(x => conforms(x, s.items as S))
  }
  if (s.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false
    const o = v as S
    const props = (s.properties ?? {}) as Record<string, S>
    if (((s.required ?? []) as string[]).some(k => !(k in o))) return false
    if (s.additionalProperties === false && Object.keys(o).some(k => !(k in props))) return false
    return Object.entries(o).every(([k, x]) => !props[k] || conforms(x, props[k]))
  }
  return true
}

describe('builder turn schema', () => {
  test('accepts valid create, edit, answer, clarify and unsupported turns', () => {
    const noSite = JSON.parse(builderTurnSchema(false))
    const withSite = JSON.parse(builderTurnSchema(true))
    const turns = [
      { kind: 'create', document: bikeDoc(), assumptions: ['Copy is suggested.'] },
      { kind: 'clarify', question: 'Which city?' },
      { kind: 'unsupported', reason: 'Payments are not supported in a static draft.' },
    ]
    for (const t of turns) {
      assert.ok(parseBuilderTurn(t).ok, 'valid per Drift')
      assert.ok(conforms(t, noSite), `schema accepts ${t.kind}`)
    }
    const edits = [
      { kind: 'edit', operations: [{ op: 'replaceText', targetId: 'intro', field: 'heading', value: 'New' }, { op: 'setTheme', theme: { palette: 'ocean', display: 'serif', density: 'compact', corners: 'square' } }, { op: 'moveSection', targetId: 'questions', afterId: 'intro' }, { op: 'insertSection', afterId: null, section: { id: 'more', kind: 'text', heading: 'More', body: 'Text.', layout: 'editorial' } }, { op: 'removeSection', targetId: 'questions' }], assumptions: [] },
      { kind: 'answer', reply: 'Three sections.', evidenceNodeIds: ['intro'] },
    ]
    for (const t of edits) assert.ok(conforms(t, withSite), `schema accepts ${t.kind}`)
    assert.equal(conforms({ kind: 'edit', operations: [{ op: 'replaceText', targetId: 'intro', field: 'heading', value: 'x' }], assumptions: [] }, noSite), false, 'no edits before a site exists')
  })
  test('rejects shapes Drift would reject: extra fields, unknown kinds, bad ids', () => {
    const s = JSON.parse(builderTurnSchema(true))
    assert.equal(conforms({ kind: 'publish' }, s), false)
    assert.equal(conforms({ kind: 'clarify', question: 'x', html: '<b>' }, s), false)
    assert.equal(conforms({ kind: 'edit', operations: [{ op: 'replaceText', targetId: 'Bad Id', field: 'heading', value: 'x' }], assumptions: [] }, s), false)
  })
})

describe('real prompts fit the models (regression: an over-strict budget refused every request)', () => {
  test('create and edit turns, with history and rules, fit the 8,192-token context with their output budgets', async () => {
    const { buildSiteMessages } = await import('../../src/intelligence/site/builder.ts')
    const { upperBoundPromptTokens } = await import('../../src/intelligence/context.ts')
    const { OUTPUT_BUDGET } = await import('../../src/intelligence/contracts.ts')
    const brief = 'A site for Clay Corner, an independent pottery studio offering weekend wheel classes and open studio time in the old mill. Warm, handmade feel. No prices and no phone numbers.'
    const history = [{ role: 'user' as const, text: brief }, { role: 'assistant' as const, text: 'Created a 6-section draft for “Clay Corner”.' }, { role: 'user' as const, text: 'Make the FAQ friendlier' }, { role: 'assistant' as const, text: 'Rewrote the text in “Questions”.' }]
    const big = bikeDoc()
    for (let n = 0; n < 4; n++) big.page.sections.push({ id: `extra-${n}`, kind: 'text', heading: 'Why riders choose us', body: 'We arrive with a fully stocked van, explain every fix in plain words, and test ride before we leave. '.repeat(3), layout: 'editorial' })
    const create = upperBoundPromptTokens(buildSiteMessages(null, brief, '- No prices on the site\n- No phone numbers', [])) + OUTPUT_BUDGET.siteCreate
    const edit = upperBoundPromptTokens(buildSiteMessages(big, 'Only change the headline to mention weekends', '- No prices on the site', history)) + OUTPUT_BUDGET.siteEdit
    for (const m of MODEL_REGISTRY.filter(x => x.status !== 'pending_review')) {
      assert.ok(create <= m.contextWindow, `create ${create} > ${m.contextWindow} for ${m.id}`)
      assert.ok(edit <= m.contextWindow, `edit ${edit} > ${m.contextWindow} for ${m.id}`)
    }
  })
})
