/**
 * Lifecycle tests for LocalProvider with a MOCK engine and MOCK worker. These prove ordering,
 * cancellation, deadlines, leases and error typing. They do NOT prove real inference (GPU-01).
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { RunEvent, RunRequest } from '../../src/intelligence/contracts.ts'
import { LocalProvider, mapEngineError, type ChunkLike, type EngineLike, type LocalProviderDeps, type WorkerLike } from '../../src/intelligence/localProvider.ts'

const GOOD_PROBE = { secureContext: true, webgpu: true, adapter: true, features: ['shader-f16'], maxBufferSize: 1 << 30, maxStorageBufferBindingSize: 1 << 30 }

function mockWorker(probe = GOOD_PROBE) {
  const listeners = new Set<(ev: { data?: unknown }) => void>()
  const w: WorkerLike & { terminated: boolean } = {
    terminated: false,
    postMessage(msg: unknown) {
      if ((msg as { driftProbe?: boolean }).driftProbe) queueMicrotask(() => listeners.forEach(fn => fn({ data: { driftProbeResult: probe } })))
    },
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
    terminate() {
      this.terminated = true
    },
  }
  return w
}

function mockEngine(chunks: string[], opts: { delayMs?: number; finish?: string; hangAfterInterrupt?: boolean } = {}) {
  let interrupted = false
  const e: EngineLike & { interrupts: number; requests: Record<string, unknown>[] } = {
    interrupts: 0,
    requests: [],
    chat: {
      completions: {
        create: async (req: Record<string, unknown>) => {
          e.requests.push(req)
          return (async function* (): AsyncGenerator<ChunkLike> {
            for (const c of chunks) {
              if (opts.delayMs) await new Promise(r => setTimeout(r, opts.delayMs))
              if (interrupted && !opts.hangAfterInterrupt) return
              if (interrupted && opts.hangAfterInterrupt) await new Promise(() => undefined)
              yield { choices: [{ delta: { content: c } }] }
            }
            yield { choices: [{ delta: {}, finish_reason: opts.finish ?? 'stop' }] }
          })()
        },
      },
    },
    interruptGenerate() {
      interrupted = true
      e.interrupts++
    },
    async unload() {},
  }
  return e
}

function deps(engine: EngineLike, overrides: Partial<LocalProviderDeps> = {}, worker = mockWorker()): LocalProviderDeps & { worker: ReturnType<typeof mockWorker> } {
  let held = false
  return {
    worker,
    createWorker: () => worker,
    createEngine: async (_w, _id, init) => {
      init.onProgress('Fetching param cache[1/30]', 0.5)
      return engine
    },
    acquireLease: async () => {
      if (held) return null
      held = true
      return { release: () => (held = false) }
    },
    probeTimeoutMs: 500,
    ...overrides,
  }
}

const req = (over: Partial<RunRequest> = {}): RunRequest => ({ runId: 'r1', task: 'advisor', modelId: 'qwen25-1_5b-f16', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 64, deadlineMs: 5_000, ...over })

async function collect(it: AsyncIterable<RunEvent>) {
  const out: RunEvent[] = []
  for await (const e of it) out.push(e)
  return out
}

describe('LocalProvider lifecycle (mock engine; RUN-01, GPU-02, GPU-03)', () => {
  test('prepare reports progress, then streams deltas and a single complete stamped local_ai', async () => {
    const engine = mockEngine(['Hel', 'lo'])
    const p = new LocalProvider(deps(engine))
    const progress: number[] = []
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal, { onProgress: (_t, f) => progress.push(f) })
    assert.deepEqual(progress, [0.5])
    const ev = await collect(p.generate(req(), new AbortController().signal))
    assert.deepEqual(ev.map(e => e.kind), ['delta', 'delta', 'complete'])
    const done = ev.at(-1) as Extract<RunEvent, { kind: 'complete' }>
    assert.equal(done.text, 'Hello')
    assert.equal(done.origin, 'local_ai')
    assert.equal(done.finishReason, 'stop')
    assert.equal((engine.requests[0] as { stream: boolean }).stream, true)
  })

  test('refuses models outside the reviewed registry and pending-review models', async () => {
    const p = new LocalProvider(deps(mockEngine([])))
    await assert.rejects(p.prepare('Llama-3-70B', new AbortController().signal), /registry/)
    await assert.rejects(p.prepare('qwen25-coder-7b-f16', new AbortController().signal), /registry/)
  })

  test('no adapter → typed unsupported_device, no download attempted (GPU-02)', async () => {
    let created = false
    const p = new LocalProvider(deps(mockEngine([]), { createEngine: async () => { created = true; throw new Error('x') } }, mockWorker({ ...GOOD_PROBE, adapter: false, reason: 'no adapter' } as typeof GOOD_PROBE)))
    await assert.rejects(p.prepare('qwen25-1_5b-f16', new AbortController().signal), (e: { code?: string }) => e.code === 'unsupported_device')
    assert.equal(created, false)
  })

  test('missing shader-f16 rejects the f16 model and accepts the f32 fallback', async () => {
    const p = new LocalProvider(deps(mockEngine([]), {}, mockWorker({ ...GOOD_PROBE, features: [] })))
    await assert.rejects(p.prepare('qwen25-1_5b-f16', new AbortController().signal), (e: { code?: string }) => e.code === 'unsupported_device')
    await p.prepare('qwen25-1_5b-f32', new AbortController().signal)
    assert.equal(p.readyModelId, 'qwen25-1_5b-f32')
  })

  test('not enough storage → storage_full before any download (GPU-03)', async () => {
    const p = new LocalProvider(deps(mockEngine([]), { storageEstimate: async () => ({ quota: 500_000_000, usage: 0 }) }))
    await assert.rejects(p.prepare('qwen25-1_5b-f16', new AbortController().signal), (e: { code?: string }) => e.code === 'storage_full')
  })

  test('canceling a download terminates the worker and never marks ready (GPU-03)', async () => {
    const d = deps(mockEngine([]), { createEngine: () => new Promise(() => undefined) })
    const p = new LocalProvider(d)
    const ctrl = new AbortController()
    const pending = p.prepare('qwen25-1_5b-f16', ctrl.signal)
    setTimeout(() => ctrl.abort(), 20)
    await assert.rejects(pending, (e: { code?: string }) => e.code === 'canceled')
    assert.equal(d.worker.terminated, true)
    assert.equal(p.readyModelId, null)
  })

  test('cancel interrupts the engine and yields canceled; nothing completes (RUN-01)', async () => {
    const engine = mockEngine(['a', 'b', 'c', 'd', 'e'], { delayMs: 30 })
    const p = new LocalProvider(deps(engine))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal)
    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(), 45)
    const ev = await collect(p.generate(req(), ctrl.signal))
    assert.equal(ev.at(-1)!.kind, 'error')
    assert.equal((ev.at(-1) as { code: string }).code, 'canceled')
    assert.ok(!ev.some(e => e.kind === 'complete'))
    assert.equal(engine.interrupts, 1)
  })

  test('deadline interrupts; an engine that ignores interrupt gets its worker recreated', async () => {
    const engine = mockEngine(['a', 'b', 'c'], { delayMs: 40, hangAfterInterrupt: true })
    const d = deps(engine)
    const p = new LocalProvider(d)
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal)
    const ev = await collect(p.generate(req({ deadlineMs: 50 }), new AbortController().signal))
    assert.equal((ev.at(-1) as { code: string }).code, 'deadline')
    assert.equal(d.worker.terminated, true)
    assert.equal(p.readyModelId, null, 'must re-prepare after a forced reset')
  })

  test('finish_reason=length is reported, not hidden', async () => {
    const p = new LocalProvider(deps(mockEngine(['{"kind":'], { finish: 'length' })))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal)
    const ev = await collect(p.generate(req(), new AbortController().signal))
    assert.equal((ev.at(-1) as { finishReason: string }).finishReason, 'length')
  })

  test('prompt too long for the context window is refused before inference', async () => {
    const engine = mockEngine(['x'])
    const p = new LocalProvider(deps(engine))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal)
    const ev = await collect(p.generate(req({ messages: [{ role: 'user', content: 'x'.repeat(18000) }] }), new AbortController().signal))
    assert.equal((ev[0] as { code: string }).code, 'capacity')
    assert.equal(engine.requests.length, 0)
  })

  test('a second concurrent run (or another tab holding the lease) is refused, not queued silently', async () => {
    const engine = mockEngine(['a', 'b'], { delayMs: 30 })
    const p = new LocalProvider(deps(engine))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal)
    const first = collect(p.generate(req(), new AbortController().signal))
    await new Promise(r => setTimeout(r, 5))
    const second = await collect(p.generate(req({ runId: 'r2' }), new AbortController().signal))
    assert.equal((second[0] as { code: string }).code, 'capacity')
    assert.equal((await first).at(-1)!.kind, 'complete')
  })

  test('engine errors map to typed failure codes', () => {
    assert.equal(mapEngineError(Object.assign(new Error('GPU device was lost'), { name: 'DeviceLostError' })).code, 'gpu_lost')
    assert.equal(mapEngineError(new Error('QuotaExceededError')).code, 'storage_full')
    assert.equal(mapEngineError(new Error('Failed to fetch')).code, 'download_failed')
    assert.equal(mapEngineError(new Error('x'), false).code, 'offline')
    assert.equal(mapEngineError(Object.assign(new Error('mismatch'), { name: 'IntegrityError' })).code, 'download_failed')
  })
})

describe('grammar fallback (second real-GPU run: GrammarMatcherInitError on the first chunk)', () => {
  test('a grammar failure on the first streamed chunk retries once in plain JSON mode', async () => {
    const requests: Record<string, unknown>[] = []
    const engine: EngineLike = {
      chat: {
        completions: {
          create: async (r: Record<string, unknown>) => {
            requests.push(r)
            const rf = r.response_format as { schema?: unknown } | undefined
            return (async function* (): AsyncGenerator<ChunkLike> {
              // Like the real GPU: any grammar fails once xgrammar has aborted.
              if (rf) {
                const err = new Error('Failed to initialize the grammar matcher for response format `json_object`: Aborted().')
                err.name = 'GrammarMatcherInitError'
                throw err
              }
              yield { choices: [{ delta: { content: '{"ok":true}' } }] }
              yield { choices: [{ delta: {}, finish_reason: 'stop' }] }
            })()
          },
        },
      },
      interruptGenerate() {},
      async unload() {},
    }
    const p = new LocalProvider(deps(engine))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal, {})
    const ev = await collect(p.generate(req({ task: 'site', jsonMode: true, jsonSchema: '{"type":"object","x":1}' }), new AbortController().signal))
    const done = ev.at(-1) as Extract<RunEvent, { kind: 'complete' }>
    assert.equal(done.kind, 'complete', JSON.stringify(ev))
    assert.equal(done.text, '{"ok":true}')
    assert.equal(requests.length, 2)
    assert.equal((requests[0].response_format as { schema?: string }).schema, '{"type":"object","x":1}')
    assert.equal(requests[1].response_format, undefined)
    // The grammar stays off for the rest of this session: the next JSON request sends none.
    await collect(p.generate(req({ runId: 'r2', task: 'site', jsonMode: true, jsonSchema: '{"type":"object","x":1}' }), new AbortController().signal))
    assert.equal(requests.length, 3)
    assert.equal(requests[2].response_format, undefined)
  })

  test('other errors on the first chunk are not retried', async () => {
    let calls = 0
    const engine: EngineLike = {
      chat: { completions: { create: async () => { calls++; return (async function* (): AsyncGenerator<ChunkLike> { throw new Error('something else broke') })() } } },
      interruptGenerate() {},
      async unload() {},
    }
    const p = new LocalProvider(deps(engine))
    await p.prepare('qwen25-1_5b-f16', new AbortController().signal, {})
    const ev = await collect(p.generate(req({ task: 'site', jsonMode: true, jsonSchema: '{"type":"object"}' }), new AbortController().signal))
    assert.equal(ev.at(-1)!.kind, 'error')
    assert.equal(calls, 1)
  })
})
