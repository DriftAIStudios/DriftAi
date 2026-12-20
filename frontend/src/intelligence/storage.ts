/**
 * Local project storage. IndexedDB for "keep on this device", memory for "session only".
 *
 * Commits are optimistic compare-and-swap inside ONE read/write transaction: a stale tab or a
 * deleted project gets a conflict instead of overwriting or resurrecting anything.
 * Scope keys separate guests and signed-in users on this device. They are NOT server authorisation.
 */
import { LIMITS, type Origin } from './contracts.ts'
import type { Constraint } from './context.ts'
import type { SiteDocument } from './site/document.ts'

export interface ProjectRecord {
  id: string
  scope: string
  name: string
  headRevisionId: string | null
  headVersion: number
  nextVersion: number
  constraints: Constraint[]
  createdAt: number
  updatedAt: number
}

export interface Provenance {
  origin: Origin
  modelId?: string
  runId?: string
  rendererVersion: string
  restoredFrom?: string
}

export interface RevisionRecord {
  id: string
  projectId: string
  scope: string
  version: number
  parentId: string | null
  kind: 'create' | 'edit' | 'restore' | 'manual' | 'starter'
  document: SiteDocument
  html: string
  sha256: string
  bytes: number
  constraints: Constraint[]
  provenance: Provenance
  summary: string
  assumptions: string[]
  createdAt: number
}

export interface MessageRecord {
  id: string
  projectId: string
  scope: string
  role: 'user' | 'assistant'
  text: string
  origin: Origin | null
  status: 'ok' | 'error' | 'interrupted'
  createdAt: number
}

export interface RunRecord {
  id: string
  projectId: string
  scope: string
  status: 'pending' | 'done' | 'failed' | 'canceled' | 'interrupted'
  startedAt: number
  endedAt?: number
}

export class StoreConflict extends Error {
  readonly reason: 'stale_base' | 'project_missing' | 'wrong_scope'
  constructor(reason: 'stale_base' | 'project_missing' | 'wrong_scope') {
    super(reason === 'stale_base' ? 'This draft changed in another tab. Reload it before saving.' : reason === 'project_missing' ? 'This project was deleted.' : 'Not your project.')
    this.name = 'StoreConflict'
    this.reason = reason
  }
}

export type NewRevision = Omit<RevisionRecord, 'id' | 'version' | 'projectId' | 'scope' | 'createdAt' | 'parentId'>

export interface ProjectStore {
  readonly persistent: boolean
  listProjects(scope: string): Promise<ProjectRecord[]>
  createProject(scope: string, name: string): Promise<ProjectRecord>
  getProject(scope: string, id: string): Promise<ProjectRecord | null>
  commit(scope: string, projectId: string, baseVersion: number, rev: NewRevision): Promise<RevisionRecord>
  head(scope: string, projectId: string): Promise<RevisionRecord | null>
  listRevisions(scope: string, projectId: string): Promise<RevisionRecord[]>
  getRevision(scope: string, id: string): Promise<RevisionRecord | null>
  saveConstraints(scope: string, projectId: string, constraints: Constraint[]): Promise<void>
  addMessage(scope: string, msg: Omit<MessageRecord, 'scope'>): Promise<boolean>
  listMessages(scope: string, projectId: string): Promise<MessageRecord[]>
  startRun(scope: string, projectId: string, runId: string): Promise<void>
  finishRun(scope: string, runId: string, status: RunRecord['status']): Promise<void>
  recoverInterrupted(scope: string): Promise<RunRecord[]>
  deleteProject(scope: string, id: string): Promise<void>
  clearMessages(scope: string, projectId: string): Promise<void>
}

export function randomId(prefix: string): string {
  const b = new Uint8Array(12)
  crypto.getRandomValues(b)
  return prefix + [...b].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 18)
}

/** Scope key for a signed-in user: a hash, so no identity text lands in keys or logs. */
export async function scopeForUser(provider: string, sub: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${provider}:${sub}`))
  return 'user:' + [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('')
}

// ───────── In-memory (session only) ─────────

export class MemoryStore implements ProjectStore {
  readonly persistent = false
  private projects = new Map<string, ProjectRecord>()
  private revisions = new Map<string, RevisionRecord>()
  private messages = new Map<string, MessageRecord>()
  private runs = new Map<string, RunRecord>()

  async listProjects(scope: string) {
    return [...this.projects.values()].filter(p => p.scope === scope).sort((a, b) => b.updatedAt - a.updatedAt).map(p => structuredClone(p))
  }
  async createProject(scope: string, name: string) {
    const now = Date.now()
    const p: ProjectRecord = { id: randomId('p_'), scope, name: name.slice(0, LIMITS.maxName), headRevisionId: null, headVersion: 0, nextVersion: 1, constraints: [], createdAt: now, updatedAt: now }
    this.projects.set(p.id, p)
    return structuredClone(p)
  }
  async getProject(scope: string, id: string) {
    const p = this.projects.get(id)
    return p && p.scope === scope ? structuredClone(p) : null
  }
  async commit(scope: string, projectId: string, baseVersion: number, rev: NewRevision) {
    // Synchronous body: no await between read and write, so this is atomic in JS.
    const p = this.projects.get(projectId)
    if (!p) throw new StoreConflict('project_missing')
    if (p.scope !== scope) throw new StoreConflict('wrong_scope')
    if (p.headVersion !== baseVersion) throw new StoreConflict('stale_base')
    const record: RevisionRecord = { ...structuredClone(rev), id: randomId('r_'), version: p.nextVersion, projectId, scope, parentId: p.headRevisionId, createdAt: Date.now() }
    this.revisions.set(record.id, record)
    p.headRevisionId = record.id
    p.headVersion = record.version
    p.nextVersion += 1
    p.updatedAt = record.createdAt
    const all = [...this.revisions.values()].filter(r => r.projectId === projectId).sort((a, b) => a.version - b.version)
    for (const old of all.slice(0, Math.max(0, all.length - LIMITS.maxRevisions))) if (old.id !== p.headRevisionId) this.revisions.delete(old.id)
    return structuredClone(record)
  }
  async head(scope: string, projectId: string) {
    const p = await this.getProject(scope, projectId)
    return p?.headRevisionId ? this.getRevision(scope, p.headRevisionId) : null
  }
  async listRevisions(scope: string, projectId: string) {
    return [...this.revisions.values()].filter(r => r.scope === scope && r.projectId === projectId).sort((a, b) => b.version - a.version).map(r => structuredClone(r))
  }
  async getRevision(scope: string, id: string) {
    const r = this.revisions.get(id)
    return r && r.scope === scope ? structuredClone(r) : null
  }
  async saveConstraints(scope: string, projectId: string, constraints: Constraint[]) {
    const p = this.projects.get(projectId)
    if (!p || p.scope !== scope) throw new StoreConflict('project_missing')
    p.constraints = structuredClone(constraints)
  }
  async addMessage(scope: string, msg: Omit<MessageRecord, 'scope'>) {
    if (this.messages.has(msg.id)) return false
    const p = this.projects.get(msg.projectId)
    if (!p || p.scope !== scope) throw new StoreConflict('project_missing')
    this.messages.set(msg.id, { ...structuredClone(msg), scope })
    const list = [...this.messages.values()].filter(m => m.projectId === msg.projectId).sort((a, b) => a.createdAt - b.createdAt)
    for (const old of list.slice(0, Math.max(0, list.length - LIMITS.maxMessages))) this.messages.delete(old.id)
    return true
  }
  async listMessages(scope: string, projectId: string) {
    return [...this.messages.values()].filter(m => m.scope === scope && m.projectId === projectId).sort((a, b) => a.createdAt - b.createdAt).map(m => structuredClone(m))
  }
  async startRun(scope: string, projectId: string, runId: string) {
    this.runs.set(runId, { id: runId, projectId, scope, status: 'pending', startedAt: Date.now() })
  }
  async finishRun(scope: string, runId: string, status: RunRecord['status']) {
    const r = this.runs.get(runId)
    if (r && r.scope === scope) Object.assign(r, { status, endedAt: Date.now() })
  }
  async recoverInterrupted(scope: string) {
    const out: RunRecord[] = []
    for (const r of this.runs.values()) if (r.scope === scope && r.status === 'pending') {
      r.status = 'interrupted'
      out.push(structuredClone(r))
    }
    return out
  }
  async deleteProject(scope: string, id: string) {
    const p = this.projects.get(id)
    if (!p || p.scope !== scope) return
    this.projects.delete(id)
    for (const [k, r] of this.revisions) if (r.projectId === id) this.revisions.delete(k)
    for (const [k, m] of this.messages) if (m.projectId === id) this.messages.delete(k)
    for (const [k, r] of this.runs) if (r.projectId === id) this.runs.delete(k)
  }
  async clearMessages(scope: string, projectId: string) {
    for (const [k, m] of this.messages) if (m.projectId === projectId && m.scope === scope) this.messages.delete(k)
  }
}

// ───────── IndexedDB (keep on this device) ─────────

const DB_NAME = 'drift-intelligence'
const DB_VERSION = 1

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new DOMException('aborted', 'AbortError'))
  })
}

export function openIdb(name = DB_NAME, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = factory.open(name, DB_VERSION)
    r.onupgradeneeded = () => {
      const db = r.result
      const projects = db.createObjectStore('projects', { keyPath: 'id' })
      projects.createIndex('scope', 'scope')
      const revisions = db.createObjectStore('revisions', { keyPath: 'id' })
      revisions.createIndex('projectId', 'projectId')
      const messages = db.createObjectStore('messages', { keyPath: 'id' })
      messages.createIndex('projectId', 'projectId')
      const runs = db.createObjectStore('runs', { keyPath: 'id' })
      runs.createIndex('scope', 'scope')
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.onblocked = () => reject(new Error('Storage is open in an older tab; close it and retry.'))
  })
}

export class IdbStore implements ProjectStore {
  readonly persistent = true
  private db: IDBDatabase
  constructor(db: IDBDatabase) {
    this.db = db
  }
  static async open(name?: string): Promise<IdbStore> {
    return new IdbStore(await openIdb(name))
  }

  async listProjects(scope: string) {
    const tx = this.db.transaction('projects', 'readonly')
    const list = (await req(tx.objectStore('projects').index('scope').getAll(scope))) as ProjectRecord[]
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  }
  async createProject(scope: string, name: string) {
    const now = Date.now()
    const p: ProjectRecord = { id: randomId('p_'), scope, name: name.slice(0, LIMITS.maxName), headRevisionId: null, headVersion: 0, nextVersion: 1, constraints: [], createdAt: now, updatedAt: now }
    const tx = this.db.transaction('projects', 'readwrite')
    tx.objectStore('projects').add(p)
    await done(tx)
    return p
  }
  async getProject(scope: string, id: string) {
    const p = (await req(this.db.transaction('projects', 'readonly').objectStore('projects').get(id))) as ProjectRecord | undefined
    return p && p.scope === scope ? p : null
  }
  commit(scope: string, projectId: string, baseVersion: number, rev: NewRevision): Promise<RevisionRecord> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['projects', 'revisions'], 'readwrite')
      const projects = tx.objectStore('projects')
      const revisions = tx.objectStore('revisions')
      let result: RevisionRecord | null = null
      let conflict: StoreConflict | null = null
      const get = projects.get(projectId)
      get.onsuccess = () => {
        const p = get.result as ProjectRecord | undefined
        if (!p) conflict = new StoreConflict('project_missing')
        else if (p.scope !== scope) conflict = new StoreConflict('wrong_scope')
        else if (p.headVersion !== baseVersion) conflict = new StoreConflict('stale_base')
        if (conflict) {
          tx.abort()
          return
        }
        const record: RevisionRecord = { ...rev, id: randomId('r_'), version: p!.nextVersion, projectId, scope, parentId: p!.headRevisionId, createdAt: Date.now() }
        revisions.add(record)
        const updated: ProjectRecord = { ...p!, headRevisionId: record.id, headVersion: record.version, nextVersion: p!.nextVersion + 1, updatedAt: record.createdAt }
        projects.put(updated)
        const all = revisions.index('projectId').getAll(projectId)
        all.onsuccess = () => {
          const list = (all.result as RevisionRecord[]).sort((a, b) => a.version - b.version)
          for (const old of list.slice(0, Math.max(0, list.length - LIMITS.maxRevisions))) if (old.id !== record.id) revisions.delete(old.id)
        }
        result = record
      }
      tx.oncomplete = () => (result ? resolve(result) : reject(new Error('commit did not complete')))
      tx.onabort = () => reject(conflict ?? tx.error ?? new Error('commit aborted'))
      tx.onerror = () => undefined
    })
  }
  async head(scope: string, projectId: string) {
    const p = await this.getProject(scope, projectId)
    return p?.headRevisionId ? this.getRevision(scope, p.headRevisionId) : null
  }
  async listRevisions(scope: string, projectId: string) {
    const list = (await req(this.db.transaction('revisions', 'readonly').objectStore('revisions').index('projectId').getAll(projectId))) as RevisionRecord[]
    return list.filter(r => r.scope === scope).sort((a, b) => b.version - a.version)
  }
  async getRevision(scope: string, id: string) {
    const r = (await req(this.db.transaction('revisions', 'readonly').objectStore('revisions').get(id))) as RevisionRecord | undefined
    return r && r.scope === scope ? r : null
  }
  async saveConstraints(scope: string, projectId: string, constraints: Constraint[]) {
    const tx = this.db.transaction('projects', 'readwrite')
    const store = tx.objectStore('projects')
    const p = (await req(store.get(projectId))) as ProjectRecord | undefined
    if (!p || p.scope !== scope) {
      tx.abort()
      throw new StoreConflict('project_missing')
    }
    store.put({ ...p, constraints })
    await done(tx)
  }
  async addMessage(scope: string, msg: Omit<MessageRecord, 'scope'>) {
    const tx = this.db.transaction(['projects', 'messages'], 'readwrite')
    const p = (await req(tx.objectStore('projects').get(msg.projectId))) as ProjectRecord | undefined
    if (!p || p.scope !== scope) {
      tx.abort()
      throw new StoreConflict('project_missing')
    }
    const store = tx.objectStore('messages')
    const existing = await req(store.get(msg.id))
    if (existing) {
      await done(tx)
      return false
    }
    store.add({ ...msg, scope })
    const list = ((await req(store.index('projectId').getAll(msg.projectId))) as MessageRecord[]).sort((a, b) => a.createdAt - b.createdAt)
    for (const old of list.slice(0, Math.max(0, list.length - LIMITS.maxMessages))) store.delete(old.id)
    await done(tx)
    return true
  }
  async listMessages(scope: string, projectId: string) {
    const list = (await req(this.db.transaction('messages', 'readonly').objectStore('messages').index('projectId').getAll(projectId))) as MessageRecord[]
    return list.filter(m => m.scope === scope).sort((a, b) => a.createdAt - b.createdAt)
  }
  async startRun(scope: string, projectId: string, runId: string) {
    const tx = this.db.transaction('runs', 'readwrite')
    tx.objectStore('runs').put({ id: runId, projectId, scope, status: 'pending', startedAt: Date.now() } satisfies RunRecord)
    await done(tx)
  }
  async finishRun(scope: string, runId: string, status: RunRecord['status']) {
    const tx = this.db.transaction('runs', 'readwrite')
    const store = tx.objectStore('runs')
    const r = (await req(store.get(runId))) as RunRecord | undefined
    if (r && r.scope === scope) store.put({ ...r, status, endedAt: Date.now() })
    await done(tx)
  }
  async recoverInterrupted(scope: string) {
    const tx = this.db.transaction('runs', 'readwrite')
    const store = tx.objectStore('runs')
    const list = ((await req(store.index('scope').getAll(scope))) as RunRecord[]).filter(r => r.status === 'pending')
    for (const r of list) store.put({ ...r, status: 'interrupted' })
    await done(tx)
    return list.map(r => ({ ...r, status: 'interrupted' as const }))
  }
  async deleteProject(scope: string, id: string) {
    const tx = this.db.transaction(['projects', 'revisions', 'messages', 'runs'], 'readwrite')
    const p = (await req(tx.objectStore('projects').get(id))) as ProjectRecord | undefined
    if (!p || p.scope !== scope) {
      await done(tx)
      return
    }
    tx.objectStore('projects').delete(id)
    for (const name of ['revisions', 'messages'] as const) {
      const keys = await req(tx.objectStore(name).index('projectId').getAllKeys(id))
      for (const k of keys) tx.objectStore(name).delete(k)
    }
    const runs = ((await req(tx.objectStore('runs').index('scope').getAll(scope))) as RunRecord[]).filter(r => r.projectId === id)
    for (const r of runs) tx.objectStore('runs').delete(r.id)
    await done(tx)
  }
  async clearMessages(scope: string, projectId: string) {
    const tx = this.db.transaction('messages', 'readwrite')
    const store = tx.objectStore('messages')
    const list = (await req(store.index('projectId').getAll(projectId))) as MessageRecord[]
    for (const m of list) if (m.scope === scope) store.delete(m.id)
    await done(tx)
  }
}

/** Delete the whole Drift Intelligence database (does not touch auth, notes or calendar storage). */
export function deleteAllLocalProjects(): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(DB_NAME)
    r.onsuccess = () => resolve()
    r.onerror = () => reject(r.error)
    r.onblocked = () => resolve()
  })
}
