// Optional. Needs Playwright and the dev server: VITE_DRIFT_INTELLIGENCE_ENABLED=true npx vite --host 127.0.0.1
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: process.env.CHROME_NO_SANDBOX ? ['--no-sandbox'] : [] })
  const p = await b.newPage()
  const ext = []
  p.on('request', r => { if (!r.url().startsWith('http://127.0.0.1')) ext.push(r.url()) })
  await p.goto('http://127.0.0.1:5173/intelligence-battery.html')
  await p.click('#start')
  await p.waitForFunction(() => /NOT RUN|ERROR|Model:/.test(document.getElementById('log').textContent), null, { timeout: 30000 })
  console.log((await p.textContent('#log')).trim().split('\n').map(l => l.slice(0, 160)).join('\n'))
  console.log('external requests:', ext.length ? ext : 'none')
  await b.close()
})()
