/** One provider of each kind per tab, shared by the studio and the landing-page chat. */
import { approvedForTurn, CloudProvider, fetchCloudStatus, type CloudStatus } from './cloudProvider.ts'
import type { IntelligenceProvider } from './contracts.ts'
import { defaultLocalDeps, LocalProvider } from './localProvider.ts'
import { readClientFlags } from './router.ts'
import { fetchImageStatus, type ImageStatus } from './images.ts'

let shared: LocalProvider | null = null
export function localProvider(): LocalProvider {
  shared ??= new LocalProvider(defaultLocalDeps())
  return shared
}

const FLAGS = readClientFlags(import.meta.env as Record<string, unknown>)
let cloud: CloudProvider | null = null
let status: Promise<CloudStatus> | null = null
let cloudAlias: string | null = null
const listeners = new Set<() => void>()

/** Whether this build shows the free cloud option AND the server says it's ready. Cached per tab. */
export function cloudStatus(): Promise<CloudStatus> {
  if (!FLAGS.freeCloudDisplay) return Promise.resolve({ ready: false, modelAlias: null })
  status ??= fetchCloudStatus()
  return status
}

/** The person switched the free cloud on (after the disclosure) or off for this tab. Each send is
 *  still approved for exactly the text it sends (approvedForTurn). */
export function setCloudOn(alias: string | null) {
  cloudAlias = alias
  for (const fn of listeners) fn()
}

/** The model alias to use, or null when the cloud is off. */
export function cloudAliasOn(): string | null {
  return cloudAlias
}

export function cloudTurnProvider(): IntelligenceProvider {
  cloud ??= new CloudProvider(FLAGS)
  return approvedForTurn(cloud)
}

export function onCloudChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

let images: Promise<ImageStatus> | null = null
let pictures = false

/** Whether the server can make free AI pictures. Cached per tab. */
export function imageStatus(): Promise<ImageStatus> {
  if (!FLAGS.freeCloudDisplay) return Promise.resolve({ ready: false })
  images ??= fetchImageStatus()
  return images
}

/** The person turned AI pictures on (after the disclosure) or off for this tab. */
export function setPicturesOn(on: boolean) {
  pictures = on
  for (const fn of listeners) fn()
}

export function picturesOn(): boolean {
  return pictures
}
