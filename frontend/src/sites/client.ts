// Same-origin client for /api/sites/v1. Identity is the HttpOnly session cookie; this file never sees or stores it.
// Every write carries one Idempotency-Key for its whole life, so a retry after a lost response cannot run twice.
// Written in type-strippable TypeScript so Node can run its tests without a build step.

export const MESSAGE_LIMIT = 650
export const API_BASE = '/api/sites/v1'

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export interface ClientOptions {
  base?: string
  fetch?: Fetch
  newKey?: () => string
  sleep?: (ms: number) => Promise<void>
  sha256?: (bytes: ArrayBuffer) => Promise<string>
}

export interface Capabilities {
  enabled: boolean
  modes: string[]
  status: string
  reasons: string[]
  readiness: { provider: string, lastSuccessAt: string | null }
  limits: { messageChars: number }
  publish: false
  retention: string | null
  /** Absent on a server that has no photo support at all. */
  photos?: { available: boolean, perProject: number, maxBytes: number, minSide: number, maxSide: number, descriptionChars: number, format: string }
}

/** One of the draft's own photos. The description is what the owner typed; it becomes the picture's alt text. */
export interface PhotoView {
  photoId: string, description: string, width: number, height: number, bytes: number,
  shape: 'landscape' | 'portrait' | 'square', onPage: boolean, sha256: string, createdAt: string
}

/** A part of the page that can show a photo, and the photo it shows now. */
export interface PhotoPlace { node: string, label: string, photo: string | null }

export interface JobStatus {
  jobId: string
  state: string
  terminal: boolean
  origin: string | null
  events: { seq: number, stage: string, label: string | null }[]
  cursor: number
  snapshot: boolean
  retryAfterMs: number | null
  reply: string | null
  replyMessageId: string | null
  versionId: string | null
  verified: boolean | null
  headVersion: string | null
  revision: number
  published: false
  error: { code: string, message: string, retryable: boolean } | null
}

export interface Artifact { bytes: ArrayBuffer, sha256: string, versionId: string }

export interface MessageView {
  id: string, seq: number, actor: 'user' | 'assistant' | 'system', kind: string, text: string, origin: string | null,
  versionId: string | null, jobId: string | null, clientMessageId: string | null
}

export interface ProjectView {
  projectId: string, displayName: string, headVersion: string | null, headNumber: number | null, revision: number,
  activeJob: { jobId: string, state: string } | null, messages?: MessageView[],
  pendingClarification: { messageId: string, question: string } | null
}

export interface VersionView {
  versionId: string, number: number, parent: string | null, origin: string, published: false,
  artifact: { sha256: string, bytes: number, filename: string },
  outline?: { id: string, kind: string, heading: string }[], photoPlaces?: PhotoPlace[], diff?: { path: string, group: string, change: string }[],
  constraints?: { rule: string, label: string }[], sources?: { node: string, field: string, sourceType: string }[]
}

export class SiteError extends Error {
  status: number
  code: string
  retryable: boolean
  retryAfterMs: number | null
  requestId: string | null
  detail: Record<string, unknown> | null

  constructor(status: number, code: string, message: string, retryable = false, retryAfterMs: number | null = null,
    requestId: string | null = null, detail: Record<string, unknown> | null = null) {
    super(message)
    this.name = 'SiteError'
    this.status = status
    this.code = code
    this.retryable = retryable
    this.retryAfterMs = retryAfterMs
    this.requestId = requestId
    this.detail = detail
  }
}

/** JavaScript string length is already counted in UTF-16 units, which is what the server limits. */
export function validateMessage(text: string): string | null {
  if (!text.trim()) return 'Write a message first.'
  if (text.length > MESSAGE_LIMIT) return 'Messages can be up to 650 characters.'
  return null
}

export function randomKey(): string {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return 'k' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

async function webSha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

/** Base64 of raw bytes, built in pieces so a large picture does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

const TRANSIENT = new Set(['network', 'storage_unavailable', 'unavailable', 'identity_unavailable'])
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/

function id(value: string): string {
  if (!SAFE_ID.test(value)) throw new SiteError(0, 'invalid_id', 'That draft is not available.')
  return value
}

const PHOTO_ID = /^photo_[1-9][0-9]?$/
function photoId(value: string): string {
  if (!PHOTO_ID.test(value)) throw new SiteError(0, 'invalid_id', 'That photo is not available.')
  return value
}

export function createSiteClient(options: ClientOptions = {}) {
  const base = options.base ?? API_BASE
  const fetcher: Fetch = options.fetch ?? ((input, init) => fetch(input, init))
  const newKey = options.newKey ?? randomKey
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const sha256 = options.sha256 ?? webSha256
  let csrf: string | null = null

  async function raw(method: string, path: string, body: unknown, key: string | null): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (key) {
      headers['Idempotency-Key'] = key
      if (csrf) headers['X-Drift-CSRF'] = csrf
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    try {
      return await fetcher(base + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      })
    } catch {
      throw new SiteError(0, 'network', 'Drift could not be reached. Check your connection; your last saved version is unchanged.', true)
    }
  }

  async function errorFrom(res: Response): Promise<SiteError> {
    let err: { code?: unknown, message?: unknown, retryable?: unknown, requestId?: unknown, detail?: unknown } | undefined
    try {
      if ((res.headers.get('content-type') || '').includes('application/json')) err = (await res.json())?.error
    } catch { err = undefined }
    const after = Number(res.headers.get('retry-after'))
    const retryAfterMs = Number.isFinite(after) && after >= 0 && res.headers.get('retry-after') !== null ? after * 1000 : null
    if (!err || typeof err.code !== 'string' || typeof err.message !== 'string') {
      // Not our API's error shape (a proxy page, a gateway). Say what happened without showing its body.
      const unavailable = res.status >= 500 || res.status === 429
      return new SiteError(res.status, unavailable ? 'unavailable' : 'unexpected_response',
        unavailable ? 'The website builder is not available right now. Your last saved version is unchanged.' : 'Drift returned an unexpected answer.',
        unavailable, retryAfterMs)
    }
    return new SiteError(res.status, err.code, err.message, err.retryable === true, retryAfterMs,
      typeof err.requestId === 'string' ? err.requestId : null,
      err.detail && typeof err.detail === 'object' ? err.detail as Record<string, unknown> : null)
  }

  async function json<T>(res: Response): Promise<T> {
    if (!res.ok) throw await errorFrom(res)
    if (!(res.headers.get('content-type') || '').includes('application/json')) {
      throw new SiteError(res.status, 'unexpected_response', 'Drift returned an unexpected answer.')
    }
    return await res.json() as T
  }

  async function read<T>(path: string): Promise<T> {
    return json<T>(await raw('GET', path, undefined, null))
  }

  /** One logical write: one key, reused for every retry of a transient failure and once after a CSRF refresh. */
  async function write<T>(method: string, path: string, body: unknown, key = newKey()): Promise<T> {
    let refreshed = false
    for (let attempt = 0; ; attempt++) {
      if (!csrf) await session()
      try {
        return await json<T>(await raw(method, path, body, key))
      } catch (e) {
        const err = e as SiteError
        if (err.code === 'csrf_invalid' && !refreshed) {
          refreshed = true
          csrf = null
          continue
        }
        if (attempt < 2 && TRANSIENT.has(err.code)) {
          await sleep(Math.min(err.retryAfterMs ?? 400 * 2 ** attempt, 5000)) // a long Retry-After is reported, not waited out
          continue
        }
        throw err
      }
    }
  }

  async function session(): Promise<{ authenticated: boolean, expiresAt: number }> {
    const s = await read<{ authenticated: boolean, csrfToken: string, expiresAt: number }>('/session')
    csrf = s.csrfToken
    return { authenticated: s.authenticated, expiresAt: s.expiresAt }
  }

  return {
    capabilities: () => read<Capabilities>('/capabilities'),
    session,
    createProject: (consentVersion: string, displayName?: string) =>
      write<{ projectId: string, revision: number, headVersion: string | null }>('POST', '/projects', displayName ? { consentVersion, displayName } : { consentVersion }),
    /** The signed-in user's own projects, most recently changed first. The server decides whose they are. */
    projects: () => read<{ projects: ProjectView[], next: string | null }>('/projects'),
    project: async (projectId: string) => read<ProjectView>(`/projects/${id(projectId)}`),
    messages: async (projectId: string, after = 0) => read<{ messages: MessageView[], cursor: number }>(`/projects/${id(projectId)}/messages?after=${Math.max(0, after | 0)}`),
    async send(projectId: string, turn: { clientMessageId: string, message: string, baseVersion: string | null, expectedRevision: number, replyTo?: string | null, selectedNodeId?: string | null }, key?: string) {
      const problem = validateMessage(turn.message)
      if (problem) throw new SiteError(0, 'invalid_message', problem)
      return write<{ jobId: string, messageId: string, cursor: number }>('POST', `/projects/${id(projectId)}/messages`,
        { replyTo: null, selectedNodeId: null, ...turn }, key)
    },
    async literalEdit(projectId: string, turn: { clientMessageId: string, baseVersion: string, expectedRevision: number, edit: { node: string, field: string, text: string } }, key?: string) {
      return write<{ jobId: string }>('POST', `/projects/${id(projectId)}/messages`, turn, key)
    },
    job: async (projectId: string, jobId: string, after = 0) => read<JobStatus>(`/projects/${id(projectId)}/jobs/${id(jobId)}?after=${Math.max(0, after | 0)}`),
    cancel: async (projectId: string, jobId: string, key?: string) =>
      write<{ result: string, state: string, versionId: string | null, revision: number }>('POST', `/projects/${id(projectId)}/jobs/${id(jobId)}/cancel`, {}, key),
    versions: async (projectId: string) => read<{ versions: { versionId: string, number: number, origin: string }[] }>(`/projects/${id(projectId)}/versions`),
    version: async (projectId: string, versionId: string) => read<VersionView>(`/projects/${id(projectId)}/versions/${id(versionId)}`),
    restore: async (projectId: string, targetVersion: string, expectedHead: string, expectedRevision: number, key?: string) =>
      write<{ headVersion: string, revision: number }>('POST', `/projects/${id(projectId)}/restore`, { targetVersion, expectedHead, expectedRevision }, key),
    /** Marks the project deleted at once; the server erases it after its grace period. */
    deleteProject: async (projectId: string, expectedRevision: number, key?: string) =>
      write<{ projectId: string, status: string, purgeAfter: string }>('DELETE', `/projects/${id(projectId)}`, { confirm: 'delete', expectedRevision }, key),
    /** Applied as written, with no model: put one of the draft's photos on a part of the page, or 'none' to take it off. */
    async placePhoto(projectId: string, turn: { clientMessageId: string, baseVersion: string, expectedRevision: number, place: { node: string, photo: string } }, key?: string) {
      if (turn.place.photo !== 'none') photoId(turn.place.photo)
      return write<{ jobId: string }>('POST', `/projects/${id(projectId)}/messages`, turn, key)
    },
    photos: async (projectId: string) => read<{ photos: PhotoView[], limit: number }>(`/projects/${id(projectId)}/photos`),
    /** `jpeg` is a picture this browser has already resized and saved again as a JPEG. The server checks and rewrites it. */
    async addPhoto(projectId: string, description: string, jpeg: Uint8Array, key?: string) {
      return write<{ photo: PhotoView }>('POST', `/projects/${id(projectId)}/photos`, { description, data: toBase64(jpeg) }, key)
    },
    removePhoto: async (projectId: string, photo: string, key?: string) =>
      write<{ photoId: string, removed: true, keptInEarlierVersions: boolean }>('POST', `/projects/${id(projectId)}/photos/${photoId(photo)}/remove`, {}, key),
    /** A stored photo's bytes for a thumbnail, checked against the hash the photo list gave. */
    async photoBytes(projectId: string, photo: string, expectedSha256: string): Promise<ArrayBuffer> {
      const res = await raw('GET', `/projects/${id(projectId)}/photos/${photoId(photo)}`, undefined, null)
      if (!res.ok) throw await errorFrom(res)
      const bytes = await res.arrayBuffer()
      if (await sha256(bytes) !== expectedSha256) throw new SiteError(res.status, 'photo_mismatch', 'That photo could not be verified, so it is not shown.')
      return bytes
    },
    /** The exact stored bytes, checked against the version's hash before anything shows them. */
    async artifact(projectId: string, versionId: string, expectedSha256: string, kind: 'artifact' | 'export' = 'artifact'): Promise<Artifact> {
      const res = await raw('GET', `/projects/${id(projectId)}/versions/${id(versionId)}/${kind}`, undefined, null)
      if (!res.ok) throw await errorFrom(res)
      const declared = res.headers.get('x-artifact-sha256')
      const bytes = await res.arrayBuffer()
      const actual = await sha256(bytes)
      if (actual !== expectedSha256 || (declared !== null && declared !== actual)) {
        throw new SiteError(res.status, 'artifact_mismatch', 'This version could not be verified, so it is not shown.')
      }
      return { bytes, sha256: actual, versionId }
    },
  }
}

export type SiteClient = ReturnType<typeof createSiteClient>
