/// <reference lib="webworker" />
/**
 * Dedicated inference worker. Hosts WebLLM's documented WebWorkerMLCEngineHandler and adds:
 *  - a capability probe run inside the worker itself (WebGPU can differ between window and worker);
 *  - a fetch guard so the only network traffic is pinned model artifacts.
 */
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm'
import { guardFetch } from './egress.ts'
import { allowedArtifactPrefixes } from './modelRegistry.ts'

declare const self: DedicatedWorkerGlobalScope

const blocked: string[] = []
self.fetch = guardFetch(self.fetch.bind(self), allowedArtifactPrefixes(), url => {
  blocked.push(url.slice(0, 200))
})

export interface ProbeResult {
  secureContext: boolean
  webgpu: boolean
  adapter: boolean
  features: string[]
  maxBufferSize: number | null
  maxStorageBufferBindingSize: number | null
  isFallbackAdapter?: boolean
  vendor?: string
  architecture?: string
  reason?: string
}

async function probe(): Promise<ProbeResult> {
  const base: ProbeResult = { secureContext: self.isSecureContext, webgpu: false, adapter: false, features: [], maxBufferSize: null, maxStorageBufferBindingSize: null }
  if (!self.isSecureContext) return { ...base, reason: 'This page is not a secure context (HTTPS or localhost is required).' }
  type Adapter = { features: Set<string>; limits: Record<string, number>; isFallbackAdapter?: boolean; info?: { vendor?: string; architecture?: string; isFallbackAdapter?: boolean } }
  const gpu = (self.navigator as unknown as { gpu?: { requestAdapter(o?: object): Promise<Adapter | null> } }).gpu
  if (!gpu) return { ...base, reason: 'WebGPU is not available in a worker in this browser.' }
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return { ...base, webgpu: true, reason: 'The browser exposes WebGPU but no GPU adapter was granted.' }
    return {
      ...base,
      webgpu: true,
      adapter: true,
      features: [...adapter.features],
      maxBufferSize: adapter.limits.maxBufferSize ?? null,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize ?? null,
      isFallbackAdapter: adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false,
      vendor: adapter.info?.vendor?.slice(0, 40),
      architecture: adapter.info?.architecture?.slice(0, 40),
    }
  } catch (e) {
    return { ...base, webgpu: true, reason: `GPU adapter request failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

const handler = new WebWorkerMLCEngineHandler()
self.onmessage = (msg: MessageEvent) => {
  const data = msg.data as { driftProbe?: boolean; driftBlocked?: boolean } | undefined
  if (data && data.driftProbe === true) {
    void probe().then(result => self.postMessage({ driftProbeResult: result }))
    return
  }
  if (data && data.driftBlocked === true) {
    self.postMessage({ driftBlockedResult: blocked.slice(-20) })
    return
  }
  handler.onmessage(msg)
}
