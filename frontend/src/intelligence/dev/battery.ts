/**
 * Real-model quality battery page (handoff §14). DEV ONLY: runs the reviewed local models in this
 * browser on synthetic prompts; nothing is sent anywhere. Run by hand (button) or unattended
 * (?auto=1&tests=100), driven by scripts/drift-ai-battery.mjs which reads `window.__driftBattery`.
 */
import { defaultLocalDeps, LocalProvider } from '../localProvider.ts'
import { downloadBytes, getModel, isOfferable, MODEL_REGISTRY, selectable, type ReviewedModel } from '../modelRegistry.ts'
import { runModel, type BatteryState } from './batteryCore.ts'

if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(location.hostname)) throw new Error('The quality battery only runs in local development.')

declare global {
  interface Window {
    __driftBattery: BatteryState
  }
}
window.__driftBattery = { state: 'idle', progress: '', probe: null, models: [], userAgent: navigator.userAgent }

const $ = (id: string) => document.getElementById(id)!
function log(msg: string) {
  const el = $('log')
  el.textContent += msg + '\n'
  el.scrollTop = el.scrollHeight
  window.__driftBattery.progress = msg
}

async function main(params: URLSearchParams) {
  const st = window.__driftBattery
  st.state = 'running'
  st.startedAt = new Date().toISOString()
  const tests = Math.min(500, Math.max(1, Number(params.get('tests') ?? ($('tests') as HTMLInputElement).value) || 100))
  const provider = new LocalProvider(defaultLocalDeps())
  const probe = await provider.probe()
  st.probe = probe
  log(`Probe: ${JSON.stringify(probe)}`)
  if (!probe.adapter) throw new Error(`No WebGPU adapter: ${probe.reason ?? 'unknown'}`)
  const wanted = params.get('models')?.split(',').filter(Boolean)
  const supported = selectable(probe).filter(m => m.status !== 'experimental')
  const models = wanted ? wanted.map(id => getModel(id)).filter((m): m is ReviewedModel => !!m && isOfferable(m)) : supported
  for (const m of MODEL_REGISTRY.filter(x => isOfferable(x) && x.status !== 'experimental' && !models.includes(x))) st.models.push({ model: m.id, label: m.label, webllmId: m.webllmId, status: 'skipped', reason: 'not supported on this GPU or not requested', tests: 0, passed: 0, sites: [], results: [] })
  log(`Models: ${models.map(m => `${m.label} (${downloadBytes(m)} bytes)`).join(' · ')} · ${tests} tests each`)
  for (const m of models) {
    const r = await runModel(provider, m, tests, { log, progress: t => ($('progress').textContent = t) })
    st.models.push(r)
    if (r.status === 'done') log(`${m.label}: ${r.passed}/${r.tests} passed · normal tasks ${Math.round((r.normalTaskRate ?? 0) * 100)}% · ${r.avgCreateSeconds}s per site · ~${r.tokensPerSecond} tok/s`)
  }
  st.finishedAt = new Date().toISOString()
  st.state = 'done'
  $('summary').textContent = st.models.map(r => `${r.label}: ${r.status === 'done' ? `${r.passed}/${r.tests}` : r.status}`).join(' · ')
  const blob = new Blob([JSON.stringify(st, null, 2)], { type: 'application/json' })
  const a = $('download') as HTMLAnchorElement
  a.href = URL.createObjectURL(blob)
  a.download = `drift-intelligence-battery-${Date.now()}.json`
  a.hidden = false
}

function start(params: URLSearchParams) {
  ;($('start') as HTMLButtonElement).disabled = true
  main(params).catch(err => {
    window.__driftBattery.state = 'error'
    window.__driftBattery.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    log(`ERROR: ${window.__driftBattery.error}`)
  })
}

const params = new URLSearchParams(location.search)
$('start').addEventListener('click', () => start(params))
if (params.get('auto') === '1') start(params)
