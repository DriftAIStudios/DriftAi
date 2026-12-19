// Optional. Needs Playwright and the dev server: VITE_DRIFT_INTELLIGENCE_ENABLED=true npx vite --host 127.0.0.1
// Real IndexedDB checks in Chrome (DATA-01, DATA-02, DATA-03, SEC-03) via the Vite dev server,
// which serves the actual TypeScript module. Two tabs share one database, as in real use.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const DEV = 'http://127.0.0.1:5173'
const results = []
const ok = (n, pass, d = '') => { results.push({ n, pass }); console.log(`${pass ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`) }

;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: process.env.CHROME_NO_SANDBOX ? ['--no-sandbox'] : [] })
  const ctx = await b.newContext()
  const tabA = await ctx.newPage()
  const tabB = await ctx.newPage()
  for (const t of [tabA, tabB]) await t.goto(DEV)

  const setup = await tabA.evaluate(async () => {
    const s = await import('/src/intelligence/storage.ts')
    const r = await import('/src/intelligence/site/renderer.ts')
    const b = await import('/src/intelligence/site/builder.ts')
    const store = await s.IdbStore.open('drift-intel-test')
    const p = await store.createProject('guest:a', 'Pottery')
    const doc = b.starterDocument('Clay Corner', 'Pottery')
    const html = r.renderSite(doc)
    const rev = { kind: 'starter', document: doc, html, sha256: await r.sha256Hex(html), bytes: html.length, constraints: [], provenance: { origin: 'deterministic', rendererVersion: r.RENDERER_VERSION }, summary: '', assumptions: [] }
    const v1 = await store.commit('guest:a', p.id, 0, rev)
    window.__rev = rev
    return { projectId: p.id, v1: v1.version, sha: v1.sha256 }
  })
  ok('commit v1 into real IndexedDB', setup.v1 === 1)

  // Both tabs read base version 1, then race to commit.
  const race = async t => t.evaluate(async pid => {
    const s = await import('/src/intelligence/storage.ts')
    const r = await import('/src/intelligence/site/renderer.ts')
    const b = await import('/src/intelligence/site/builder.ts')
    const store = await s.IdbStore.open('drift-intel-test')
    const doc = b.starterDocument('Clay Corner ' + Math.random().toString(36).slice(2, 6), 'Pottery')
    const html = r.renderSite(doc)
    const rev = { kind: 'manual', document: doc, html, sha256: await r.sha256Hex(html), bytes: html.length, constraints: [], provenance: { origin: 'deterministic', rendererVersion: r.RENDERER_VERSION }, summary: '', assumptions: [] }
    try {
      const out = await store.commit('guest:a', pid, 1, rev)
      return 'ok:' + out.version
    } catch (e) {
      return 'conflict:' + (e.reason || e.message)
    }
  }, setup.projectId)
  const [ra, rb] = await Promise.all([race(tabA), race(tabB)])
  const outcomes = [ra, rb].sort()
  ok('DATA-02 two tabs with the same stale base: exactly one commits, the other conflicts', outcomes[0] === 'conflict:stale_base' && outcomes[1] === 'ok:2', outcomes.join(' / '))

  // Persistence across reload, scope isolation, idempotent messages, scoped deletion.
  await tabA.reload()
  const after = await tabA.evaluate(async pid => {
    const s = await import('/src/intelligence/storage.ts')
    const store = await s.IdbStore.open('drift-intel-test')
    const head = await store.head('guest:a', pid)
    const other = await store.getProject('user:b', pid)
    const m = { id: 'msg-1', projectId: pid, role: 'user', text: 'hi', origin: null, status: 'ok', createdAt: 1 }
    const first = await store.addMessage('guest:a', m)
    const second = await store.addMessage('guest:a', m)
    let crossWrite = 'allowed'
    try { await store.addMessage('user:b', { ...m, id: 'msg-x' }) } catch (e) { crossWrite = e.reason }
    await store.startRun('guest:a', pid, 'run-1')
    return { headVersion: head && head.version, otherScope: other, first, second, crossWrite }
  }, setup.projectId)
  ok('DATA-01 head survives reload', after.headVersion === 2)
  ok('SEC-03 another scope cannot read or write the project', after.otherScope === null && after.crossWrite === 'project_missing')
  ok('DATA-02 duplicate message id is idempotent', after.first === true && after.second === false)

  await tabA.reload()
  const rec = await tabA.evaluate(async pid => {
    const s = await import('/src/intelligence/storage.ts')
    const store = await s.IdbStore.open('drift-intel-test')
    const interrupted = await store.recoverInterrupted('guest:a')
    const p2 = await store.createProject('guest:a', 'Other')
    await store.clearMessages('guest:a', pid)
    const msgs = await store.listMessages('guest:a', pid)
    const headStill = await store.head('guest:a', pid)
    await store.deleteProject('guest:a', pid)
    let resurrect = 'committed'
    try { await store.commit('guest:a', pid, 2, window.__rev || { kind: 'manual' }) } catch (e) { resurrect = e.reason }
    const remaining = (await store.listProjects('guest:a')).map(p => p.id)
    return { interrupted: interrupted.map(r => r.status), msgs: msgs.length, headStill: !!headStill, resurrect, otherKept: remaining.includes(p2.id), deletedGone: !remaining.includes(pid) }
  }, setup.projectId)
  ok('DATA-01 a run pending at reload is marked interrupted', rec.interrupted.join() === 'interrupted')
  ok('DATA-03 clearing chat keeps the draft', rec.msgs === 0 && rec.headStill)
  ok('DATA-02 a deleted project cannot be resurrected by a late commit', rec.resurrect === 'project_missing')
  ok('DATA-03 deleting one project keeps the others', rec.otherKept && rec.deletedGone)

  await tabA.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('drift-intel-test'); q.onsuccess = q.onerror = q.onblocked = () => r() }))
  await b.close()
  const failed = results.filter(r => !r.pass).length
  console.log(`\n${results.length - failed}/${results.length} IndexedDB checks passed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
