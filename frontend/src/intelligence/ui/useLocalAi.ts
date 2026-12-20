import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { clearModelCache, modelCacheState, type LocalProvider, type ProbeResult, type ProviderStatus } from '../localProvider.ts'
import { localProvider } from '../shared.ts'
import { getModel, MODEL_REGISTRY, nextSmaller, recommendedTier, selectable, selectDefault, type ModelTier, type ReviewedModel } from '../modelRegistry.ts'

export { localProvider }

const CONSENT_KEY = 'drift-intel-local-consent'
const MODEL_KEY = 'drift-intel-model'

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writePref(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* private mode: preference simply is not remembered */
  }
}

export interface LocalAi {
  provider: LocalProvider
  status: ProviderStatus
  probe: ProbeResult | null
  probing: boolean
  supported: boolean | null
  model: ReviewedModel | null
  choices: ReviewedModel[]
  recommended: ModelTier | null
  /** Next smaller model to offer when the chosen one did not fit this device. */
  smaller: ReviewedModel | null
  consented: boolean
  cached: boolean | null
  ready: boolean
  runProbe(): Promise<void>
  chooseModel(id: string): void
  start(signal: AbortSignal): Promise<void>
  unload(): Promise<void>
  clearCache(): Promise<void>
  forgetConsent(): void
}

export function useLocalAi(): LocalAi {
  const provider = localProvider()
  const status = useSyncExternalStore(
    fn => provider.subscribe(fn),
    () => provider.status,
  )
  const [probe, setProbe] = useState<ProbeResult | null>(provider.lastProbe)
  const [probing, setProbing] = useState(false)
  const [modelId, setModelId] = useState<string | null>(readPref(MODEL_KEY))
  const [consented, setConsented] = useState(readPref(CONSENT_KEY) === 'yes')
  const [cached, setCached] = useState<boolean | null>(null)

  const supported = probe ? probe.adapter : null
  const choices = useMemo(() => (probe?.adapter ? selectable(probe).filter(m => m.status !== 'experimental') : []), [probe])
  const recommended = probe?.adapter ? recommendedTier(probe) : null
  const model = useMemo(() => {
    if (!probe?.adapter) return null
    const chosen = modelId ? getModel(modelId) : undefined
    if (chosen && choices.includes(chosen)) return chosen
    return selectDefault(probe) ?? null
  }, [probe, modelId, choices])

  useEffect(() => {
    if (!model) return
    let live = true
    modelCacheState(model.id).then(v => live && setCached(v)).catch(() => live && setCached(null))
    return () => {
      live = false
    }
  }, [model, status.state])

  const didNotFit = status.state === 'error' && ['capacity', 'gpu_lost', 'storage_full', 'deadline'].includes(status.code)
  const smaller = didNotFit && model && probe ? nextSmaller(model.id, probe) : null

  return {
    provider,
    status,
    probe,
    probing,
    supported,
    model,
    choices,
    recommended,
    smaller,
    consented,
    cached,
    ready: status.state === 'ready' || status.state === 'generating',
    async runProbe() {
      setProbing(true)
      try {
        setProbe(await provider.probe())
      } catch {
        setProbe({ secureContext: isSecureContext, webgpu: false, adapter: false, features: [], maxBufferSize: null, maxStorageBufferBindingSize: null, reason: 'The model worker could not start in this browser.' })
      } finally {
        setProbing(false)
      }
    },
    chooseModel(id: string) {
      if (!MODEL_REGISTRY.some(m => m.id === id)) return
      setModelId(id)
      writePref(MODEL_KEY, id)
    },
    async start(signal: AbortSignal) {
      if (!model) return
      writePref(CONSENT_KEY, 'yes')
      setConsented(true)
      await provider.prepare(model.id, signal)
    },
    async unload() {
      await provider.dispose()
      setProbe(null)
    },
    async clearCache() {
      if (!model) return
      if (provider.readyModelId === model.id) await provider.dispose()
      await clearModelCache(model.id)
      setCached(false)
    },
    forgetConsent() {
      writePref(CONSENT_KEY, null)
      setConsented(false)
    },
  }
}
