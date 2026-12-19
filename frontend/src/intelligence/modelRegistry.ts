/**
 * Reviewed local models. This list, not WebLLM's built-in list, is the only source of models:
 * no runtime discovery, no user-supplied models, no gated repos, no access tokens.
 *
 * Every released entry is pinned to an exact upstream revision (Hugging Face commit SHA) and an
 * exact WebGPU library commit with a Subresource-Integrity hash that WebLLM verifies on download.
 *
 * Sizes are actual bytes from the Hugging Face file listing at the pinned revision, not parameter
 * counts. Quantised weight size is NOT total GPU memory; `vramMB` is WebLLM's own estimate.
 *
 * Reviewed 2026-12-19 against @mlc-ai/web-llm 0.2.89 (pinned in package.json).
 * Nothing here has been runtime-tested on a GPU yet: `measured` stays null until someone runs the
 * GPU-01 smoke test on real hardware and records the numbers.
 */
import type { Task } from './contracts.ts'

/** WebLLM runtime release these artifacts were reviewed against. Bump only after re-review. */
export const WEBLLM_VERSION = '0.2.89'
const LIB_COMMIT = 'b8abdcc3cf23f1ad9ad72c865377d246961ffdc4' // github.com/mlc-ai/binary-mlc-llm-libs
const LIB_BASE = `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/${LIB_COMMIT}/web-llm-models/v0_2_87/base/`

export type ModelStatus = 'default' | 'fallback' | 'experimental' | 'pending_review'

export interface Measured {
  device: string
  browser: string
  coldStartMs: number
  warmStartMs: number
  tokensPerSecond: number
  peakNote: string
  date: string
}

export interface ReviewedModel {
  /** Stable internal ID used in Drift storage and UI. */
  id: string
  /** WebLLM model_id. Must exist in the pinned WebLLM release (checked by a test). */
  webllmId: string
  label: string
  tasks: Task[]
  status: ModelStatus
  /** Reason a model is not offered, when status is pending_review. */
  blockedReason?: string
  upstream: { repo: string; revision: string | null; license: string; licenseVerified: boolean; note?: string }
  artifact: { repo: string; revision: string | null; bytes: number | null; listingDate: string | null; note?: string }
  lib: { file: string; sri: string; bytes: number }
  requiredFeatures: string[]
  vramMB: number
  lowResource: boolean
  contextWindow: number
  measured: Measured | null
  reviewDate: string
}

export const MODEL_REGISTRY: ReadonlyArray<ReviewedModel> = [
  {
    id: 'qwen25-1_5b-f16',
    webllmId: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 1.5B (standard)',
    tasks: ['site', 'advisor', 'general'],
    status: 'default',
    upstream: { repo: 'Qwen/Qwen2.5-1.5B-Instruct', revision: '989aa7980e4cf806f80c7fef2b1adb7bc71aa306', license: 'apache-2.0', licenseVerified: true },
    artifact: {
      repo: 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
      revision: '9bd564b064631febf14deadcac492efb761d60c3',
      bytes: 880_289_238,
      listingDate: '2026-12-19',
      note: 'Converted repo declares no license in its card metadata; inherits upstream Apache-2.0. Owner legal review needed before shipping.',
    },
    lib: { file: 'Qwen2-1.5B-Instruct-q4f16_1_cs1k-webgpu.wasm', sri: 'sha256-FV73NZyFn31kb0xa3FSNd5R12j4xlnAcep1LgoJ1Wag=', bytes: 6_225_379 },
    requiredFeatures: ['shader-f16'],
    vramMB: 1629.75,
    lowResource: true,
    contextWindow: 4096,
    measured: null,
    reviewDate: '2026-12-19',
  },
  {
    id: 'qwen25-1_5b-f32',
    webllmId: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    label: 'Qwen2.5 1.5B (for GPUs without 16-bit shaders)',
    tasks: ['site', 'advisor', 'general'],
    status: 'fallback',
    upstream: { repo: 'Qwen/Qwen2.5-1.5B-Instruct', revision: '989aa7980e4cf806f80c7fef2b1adb7bc71aa306', license: 'apache-2.0', licenseVerified: true },
    artifact: {
      repo: 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
      revision: 'a822ee410075710c9673005eafa017b90136b85d',
      bytes: 880_412_341,
      listingDate: '2026-10-13',
      note: 'File listing came from a stored copy dated 2026-10-13; recheck before release. No card license; inherits upstream.',
    },
    lib: { file: 'Qwen2-1.5B-Instruct-q4f32_1_cs1k-webgpu.wasm', sri: 'sha256-jo5he7dldXq4ZVVwVGlnmIDpY22xDCGY0mqg89HujpA=', bytes: 6_103_791 },
    requiredFeatures: [],
    vramMB: 1888.97,
    lowResource: true,
    contextWindow: 4096,
    measured: null,
    reviewDate: '2026-12-19',
  },
  {
    id: 'qwen25-0_5b-f16',
    webllmId: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 0.5B (small, experimental)',
    tasks: ['advisor', 'general', 'site'],
    status: 'experimental',
    upstream: {
      repo: 'Qwen/Qwen2.5-0.5B-Instruct',
      revision: null,
      license: 'apache-2.0',
      licenseVerified: false,
      note: 'Upstream revision and license not yet checked in this review. Likely too weak for site JSON; never auto-selected.',
    },
    artifact: { repo: 'mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC', revision: '32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad', bytes: 289_693_824, listingDate: '2026-12-19' },
    lib: { file: 'Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm', sri: 'sha256-KiA6qSgARP1LbSecLIvz7xHp5FBDW5c+9JTl1GHk8t0=', bytes: 5_742_843 },
    requiredFeatures: ['shader-f16'],
    vramMB: 944.62,
    lowResource: true,
    contextWindow: 4096,
    measured: null,
    reviewDate: '2026-12-19',
  },
  {
    id: 'qwen25-coder-1_5b-f16',
    webllmId: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 Coder 1.5B',
    tasks: ['site'],
    status: 'pending_review',
    blockedReason: 'Converted artifact revision, size and license not yet reviewed. Start with the general 1.5B model for both tasks.',
    upstream: { repo: 'Qwen/Qwen2.5-Coder-1.5B-Instruct', revision: null, license: 'apache-2.0 (per handoff, unverified)', licenseVerified: false },
    artifact: { repo: 'mlc-ai/Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', revision: null, bytes: null, listingDate: null },
    lib: { file: 'Qwen2-1.5B-Instruct-q4f16_1_cs1k-webgpu.wasm', sri: 'sha256-FV73NZyFn31kb0xa3FSNd5R12j4xlnAcep1LgoJ1Wag=', bytes: 6_225_379 },
    requiredFeatures: ['shader-f16'],
    vramMB: 1629.75,
    lowResource: false,
    contextWindow: 4096,
    measured: null,
    reviewDate: '2026-12-19',
  },
  {
    id: 'qwen25-coder-7b-f16',
    webllmId: 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 Coder 7B (capable desktops)',
    tasks: ['site', 'advisor', 'general'],
    status: 'pending_review',
    blockedReason: 'Artifact revision and exact size (several GB) not reviewed; needs measured fit on a real desktop GPU and explicit opt-in.',
    upstream: { repo: 'Qwen/Qwen2.5-Coder-7B-Instruct', revision: null, license: 'apache-2.0 (per handoff, unverified)', licenseVerified: false },
    artifact: { repo: 'mlc-ai/Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC', revision: null, bytes: null, listingDate: null },
    lib: { file: 'Qwen2-7B-Instruct-q4f16_1_cs1k-webgpu.wasm', sri: 'sha256-7x4D3gSqe9BIbum1OR2QIbDyMNemxO+Wps2CLuvs3Sg=', bytes: 6_358_681 },
    requiredFeatures: ['shader-f16'],
    vramMB: 5106.67,
    lowResource: false,
    contextWindow: 4096,
    measured: null,
    reviewDate: '2026-12-19',
  },
]

/** A model can be offered only if it is reviewed and pinned. */
export function isOfferable(m: ReviewedModel): boolean {
  return m.status !== 'pending_review' && m.artifact.revision !== null && m.artifact.bytes !== null
}

export function getModel(id: string): ReviewedModel | undefined {
  return MODEL_REGISTRY.find(m => m.id === id)
}

export function artifactBase(m: ReviewedModel): string {
  if (!m.artifact.revision) throw new Error(`model ${m.id} is not pinned`)
  return `https://huggingface.co/${m.artifact.repo}/resolve/${m.artifact.revision}/`
}

export function libUrl(m: ReviewedModel): string {
  return LIB_BASE + m.lib.file
}

/** Total first-download bytes (weights + tokenizer + config + WebGPU library). */
export function downloadBytes(m: ReviewedModel): number | null {
  return m.artifact.bytes === null ? null : m.artifact.bytes + m.lib.bytes
}

export interface DeviceFeatures { features: ReadonlyArray<string> }

/**
 * Pick the default model the device can run, by actual adapter features. Never by user agent,
 * never by navigator.deviceMemory. Experimental/pending entries are never auto-selected.
 */
export function selectDefault(device: DeviceFeatures, task: Task = 'site'): ReviewedModel | null {
  const candidates = MODEL_REGISTRY.filter(m => isOfferable(m) && (m.status === 'default' || m.status === 'fallback') && m.tasks.includes(task))
  const fits = (m: ReviewedModel) => m.requiredFeatures.every(f => device.features.includes(f))
  return candidates.find(m => m.status === 'default' && fits(m)) ?? candidates.find(m => fits(m)) ?? null
}

/** Models the user may choose manually (opt-in), filtered by device features. */
export function selectable(device: DeviceFeatures): ReviewedModel[] {
  return MODEL_REGISTRY.filter(m => isOfferable(m) && m.requiredFeatures.every(f => device.features.includes(f)))
}

/**
 * The only download locations the inference worker may contact. Artifact egress only; there is
 * no generation egress in local mode at all.
 */
export function allowedArtifactPrefixes(): string[] {
  const prefixes = MODEL_REGISTRY.filter(isOfferable).map(artifactBase)
  return [...prefixes, LIB_BASE]
}

/** WebLLM AppConfig built strictly from the registry. */
export function buildAppConfig(models: ReadonlyArray<ReviewedModel> = MODEL_REGISTRY.filter(isOfferable)) {
  return {
    // 'indexeddb' downloads through fetch(), so the worker's egress guard sees every request.
    // The default 'cache' backend uses Cache.add(), which would bypass that guard.
    cacheBackend: 'indexeddb' as const,
    model_list: models.map(m => ({
      model: artifactBase(m),
      model_id: m.webllmId,
      model_lib: libUrl(m),
      vram_required_MB: m.vramMB,
      low_resource_required: m.lowResource,
      required_features: m.requiredFeatures,
      overrides: { context_window_size: m.contextWindow },
      integrity: { model_lib: m.lib.sri, onFailure: 'error' as const },
    })),
  }
}

export function formatBytes(n: number | null): string {
  if (n === null) return 'unknown size'
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`
  return `${Math.round(n / 1e6)} MB`
}
