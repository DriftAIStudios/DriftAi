// Optional browser checks. Needs Playwright (not a project dependency; install only if you approve):
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node tests/intelligence/browser/browser-smoke.cjs http://127.0.0.1:4173 ./browser-out
// Serve a flag-on build first: VITE_DRIFT_INTELLIGENCE_ENABLED=true npx vite build --outDir /tmp/drift-intel && npx vite preview --outDir /tmp/drift-intel --host 127.0.0.1
// Browser smoke checks for Drift Intelligence (no GPU here; no model download is attempted).
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fs = require('fs')
const crypto = require('crypto')
const path = require('path')

const BASE = process.argv[2] || 'http://127.0.0.1:4173'
const OUT = process.argv[3] || '/home/claude/checks/out'
fs.mkdirSync(OUT, { recursive: true })
const results = []
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

async function openStudio(page, mobile) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.locator('button:visible', { hasText: /^(Simulator|Start Now)/ }).first().click()
  if (mobile) await page.getByRole('button', { name: 'Open the menu' }).click()
  await page.getByRole('button', { name: 'Drift Intelligence' }).click()
  await page.getByRole('heading', { name: /Drift Intelligence/ }).waitFor()
}

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: process.env.CHROME_NO_SANDBOX ? ['--no-sandbox'] : [] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const requests = []
  ctx.on('request', r => requests.push(r.url()))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))

  await openStudio(page, false)
  ok('studio opens from sidebar behind feature flag', true)

  // Capability check: no WebGPU adapter in this headless environment → honest unsupported state.
  await page.getByRole('button', { name: 'Check this device' }).click()
  const unsupported = page.getByText('This device can’t run the local model.')
  await unsupported.waitFor({ timeout: 15000 })
  const reason = await page.locator('section[aria-label="Local AI model"] p.text-sm').first().innerText()
  ok('GPU-02 unsupported device shows typed reason, no fallback to cloud', true, reason)
  ok('GPU-02 no model artifact requested', !requests.some(u => /huggingface|raw\.githubusercontent/.test(u)))

  // Model-free flow: plain local template, labelled not-AI.
  await page.getByRole('button', { name: /plain template/ }).click()
  await page.getByLabel('Business name').fill('Clay Corner <script>')
  await page.getByLabel('What you do').fill('Independent pottery studio')
  await page.getByRole('button', { name: 'Create draft' }).click()
  const frame = page.locator('iframe[title^="Preview of"]')
  await frame.waitFor()
  ok('preview iframe has an EMPTY sandbox attribute', (await frame.getAttribute('sandbox')) === '')
  ok('preview is a data: URL in the sandbox, app did not navigate', (await frame.getAttribute('src')).startsWith('data:text/html') && page.url().startsWith(BASE))
  const fh = await frame.elementHandle()
  const f = await fh.contentFrame()
  const heading = await f.locator('h1').innerText()
  ok('model-free starter rendered with escaped text', heading.includes('Clay Corner') && !(await f.locator('script').count()), heading)
  // Internal anchor navigation works inside the sandbox without scripts.
  await f.locator('a.button').click()
  await page.waitForTimeout(300)
  const nav = await (await fh.contentFrame()).evaluate(() => [scrollY, !!document.querySelector('#about'), location.protocol])
  ok('internal #section link scrolls inside the sandboxed draft (no app load, no navigation out)', nav[0] > 0 && nav[1] && nav[2] === 'data:', JSON.stringify(nav))

  // Manual edit → new version; undo restores bytes.
  await page.getByRole('button', { name: 'Edit text' }).click()
  await page.locator('#intel-manual').fill('Wheel-thrown pottery, made slowly')
  await page.getByRole('button', { name: 'Save as new version' }).click()
  await page.getByText('Version 2').waitFor()
  ok('direct field edit creates version 2', true)
  await page.getByRole('button', { name: 'Versions' }).click()
  const versionRows = await page.locator('ol[aria-label="Versions"] li').count()
  ok('versions list shows history with origin labels', versionRows >= 3, `${versionRows - 1} versions`)
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByText('Version 3').waitFor()
  ok('undo restores as a new version (v3)', true)

  // Download = exact stored bytes; reload offline and check it is inert.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download HTML' }).click()])
  const file = path.join(OUT, dl.suggestedFilename())
  await dl.saveAs(file)
  const bytes = fs.readFileSync(file, 'utf8')
  ok('WEB-06 safe file name', /^[a-z0-9-]+-v3\.html$/.test(dl.suggestedFilename()), dl.suggestedFilename())
  const offline = await browser.newContext({ offline: true })
  const op = await offline.newPage()
  const offReq = []
  op.on('request', r => offReq.push(r.url()))
  await op.goto('file://' + file)
  const navLinks = await op.locator('nav a').evaluateAll(as => as.map(a => a.getAttribute('href')))
  ok('WEB-06 exported page loads offline with internal nav only', navLinks.length > 0 && navLinks.every(h => h.startsWith('#')), navLinks.join(' '))
  ok('WEB-06 exported page makes no requests beyond itself', offReq.every(u => u.startsWith('file://')), offReq.length + ' requests')
  ok('exported bytes contain CSP and no script', bytes.includes("default-src 'none'") && !/<script/i.test(bytes))
  const sha = crypto.createHash('sha256').update(bytes).digest('hex')
  fs.writeFileSync(path.join(OUT, 'export.sha256'), sha + '\n')
  await offline.close()

  // Specialists without AI: deterministic $520.
  await page.getByRole('tab', { name: 'Specialists' }).click()
  await page.locator('#intel-adv-input').fill('Fictional shop: 120 units at $10, $4 variable per unit, $200 fixed. What is my profit?')
  await page.getByRole('button', { name: 'Ask' }).click()
  await page.getByText('$520.00').first().waitFor()
  ok('ADV-01 $520 profit from calculator with AI off', true)
  await page.getByRole('radio', { name: /Customers/ }).click()
  await page.locator('#intel-adv-input').fill('How could I improve customer retention without changing prices?')
  await page.getByRole('button', { name: 'Ask' }).click()
  await page.getByText('Turn on the local model').last().waitFor()
  ok('advice without AI says so honestly (no fake AI text)', true)
  ok('ADV-02 constraint chip shown across specialists', await page.getByText('Do not change prices').count() > 0)

  // Screenshots: desktop, tablet, phone; reduced motion; light theme.
  await page.getByRole('tab', { name: 'Website' }).click()
  await page.screenshot({ path: path.join(OUT, 'desktop-1440.png') })
  for (const [name, vp] of [['tablet-768', { width: 768, height: 1024 }], ['phone-375', { width: 375, height: 812 }], ['phone-320', { width: 320, height: 640 }]]) {
    const c = await browser.newContext({ viewport: vp, reducedMotion: 'reduce', hasTouch: true, isMobile: vp.width < 500, colorScheme: name === 'tablet-768' ? 'light' : 'dark' })
    const p = await c.newPage()
    await openStudio(p, vp.width < 1280)
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ok(`UI-01 ${name}: no horizontal page overflow`, overflow <= 0, `overflow ${overflow}px`)
    const small = await p.evaluate(() => [...document.querySelectorAll('main button, main select, main textarea, header button')].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 40 }).map(el => (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)))
    ok(`UI-01 ${name}: touch targets ≥ 40px tall`, small.length === 0, small.join(', '))
    await p.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false })
    await c.close()
  }

  // Keyboard: tab order reaches the composer with a visible focus ring.
  const kc = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const kp = await kc.newPage()
  await openStudio(kp, false)
  let reached = false
  for (let n = 0; n < 40 && !reached; n++) {
    await kp.keyboard.press('Tab')
    reached = await kp.evaluate(() => document.activeElement?.id === 'intel-site-input')
  }
  ok('UI-01 keyboard-only: composer reachable by Tab', reached)
  await kc.close()

  const external = [...new Set(requests.filter(u => !u.startsWith(BASE) && !u.startsWith('blob:') && !u.startsWith('data:')).map(u => new URL(u).host))]
  ok('COST-05 no AI/provider network traffic in the whole session', external.every(h => h === 'accounts.google.com'), `external hosts: ${external.join(', ') || 'none'} (accounts.google.com = existing sign-in script in index.html)`)
  ok('no uncaught page errors', errors.length === 0, errors.join(' | '))

  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
  await browser.close()
  const failed = results.filter(r => !r.pass).length
  console.log(`\n${results.length - failed}/${results.length} browser checks passed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
