import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { renderSite, sha256Hex } from '../../src/intelligence/site/renderer.ts'
import { MemoryStore, scopeForUser, StoreConflict } from '../../src/intelligence/storage.ts'
import { bikeDoc } from './helpers.ts'

async function rev() {
  const html = renderSite(bikeDoc())
  return { kind: 'manual' as const, document: bikeDoc(), html, sha256: await sha256Hex(html), bytes: html.length, constraints: [], provenance: { origin: 'deterministic' as const, rendererVersion: 'x' }, summary: '', assumptions: [] }
}

describe('project store (MemoryStore; IndexedDB variant is exercised in the browser check)', () => {
  test('scopes are isolated (SEC-03)', async () => {
    const s = new MemoryStore()
    const a = await s.createProject('guest:a', 'A')
    assert.equal(await s.getProject('user:b', a.id), null)
    await assert.rejects(s.commit('user:b', a.id, 0, await rev()), StoreConflict)
    assert.deepEqual(await s.listProjects('user:b'), [])
  })
  test('keeps at most 16 revisions and never evicts the head', async () => {
    const s = new MemoryStore()
    const p = await s.createProject('g', 'P')
    let v = 0
    for (let n = 0; n < 20; n++) v = (await s.commit('g', p.id, v, await rev())).version
    const list = await s.listRevisions('g', p.id)
    assert.equal(list.length, 16)
    assert.equal(list[0].version, 20)
    assert.equal((await s.head('g', p.id))!.version, 20)
  })
  test('duplicate message ids are idempotent and messages are bounded to 40 (DATA-02)', async () => {
    const s = new MemoryStore()
    const p = await s.createProject('g', 'P')
    const m = { id: 'm1', projectId: p.id, role: 'user' as const, text: 'hi', origin: null, status: 'ok' as const, createdAt: 1 }
    assert.equal(await s.addMessage('g', m), true)
    assert.equal(await s.addMessage('g', m), false)
    for (let n = 2; n < 50; n++) await s.addMessage('g', { ...m, id: `m${n}`, createdAt: n })
    assert.equal((await s.listMessages('g', p.id)).length, 40)
  })
  test('a project deleted mid-run cannot be resurrected by a late commit (DATA-02)', async () => {
    const s = new MemoryStore()
    const p = await s.createProject('g', 'P')
    await s.startRun('g', p.id, 'run1')
    await s.deleteProject('g', p.id)
    await assert.rejects(s.commit('g', p.id, 0, await rev()), (e: unknown) => e instanceof StoreConflict && e.reason === 'project_missing')
    assert.deepEqual(await s.listProjects('g'), [])
  })
  test('pending runs become "interrupted" on recovery (DATA-01)', async () => {
    const s = new MemoryStore()
    const p = await s.createProject('g', 'P')
    await s.startRun('g', p.id, 'r1')
    const rec = await s.recoverInterrupted('g')
    assert.equal(rec[0].status, 'interrupted')
  })
  test('deleting chat only removes messages; deleting a project only removes that project (DATA-03)', async () => {
    const s = new MemoryStore()
    const a = await s.createProject('g', 'A')
    const b = await s.createProject('g', 'B')
    await s.commit('g', a.id, 0, await rev())
    await s.commit('g', b.id, 0, await rev())
    await s.addMessage('g', { id: 'x', projectId: a.id, role: 'user', text: 't', origin: null, status: 'ok', createdAt: 1 })
    await s.clearMessages('g', a.id)
    assert.equal((await s.listMessages('g', a.id)).length, 0)
    assert.ok(await s.head('g', a.id))
    await s.deleteProject('g', a.id)
    assert.ok(await s.head('g', b.id))
  })
  test('user scope keys are hashed, never raw identity', async () => {
    const k = await scopeForUser('google', 'person@example.com')
    assert.match(k, /^user:[0-9a-f]{24}$/)
    assert.ok(!k.includes('example'))
  })
})
