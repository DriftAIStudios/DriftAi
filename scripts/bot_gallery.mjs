// Writes one page that shows the eight advisors at several sizes, so the drawings can be checked
// in a browser without building the app. It reads the same drawing, styles and pointer code the app ships.
//   node scripts/bot_gallery.mjs      then open .site-dev/bots.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BOT_ART_IDS, botSvg } from '../frontend/src/botArt.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const css = readFileSync(join(root, 'frontend/src/bot-avatar.css'), 'utf8')
const look = stripTypeScriptTypes(readFileSync(join(root, 'frontend/src/botLook.ts'), 'utf8')).replaceAll('export ', '')

let count = 0
const one = (id, size, { hue = null, state = '', tag = 'span' } = {}) => {
  const face = `<span class="drift-avatar drift-photo" data-specialist="${id}"${state ? ` data-state="${state}"` : ''}${size >= 64 ? ' data-roomy' : ''} style="width:${size}px;height:${size}px"><span class="portrait-art">${botSvg(id, 'g' + count++, hue)}</span></span>`
  return tag === 'button' ? `<button type="button">${face}</button>` : face
}
const row = (title, cells, cls = '') => `<section class="${cls}"><h2>${title}</h2><div class="row">${cells.join('')}</div></section>`

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Drift advisors</title>
<style>${css}
body{margin:0;font:14px/1.4 system-ui,sans-serif;background:#0b0d17;color:#c9cde0}
section{padding:22px 28px}section.light{background:#f5f6fa;color:#30344a}
h2{margin:0 0 14px;font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;opacity:.7}
.row{display:flex;flex-wrap:wrap;gap:26px;align-items:center}
button{all:unset;cursor:pointer;padding:10px;border-radius:18px;background:#ffffff0d}button:focus-visible{outline:2px solid #8ab4ff}
</style></head><body>
${row('Large', BOT_ART_IDS.map(id => one(id, 190)))}
${row('On a light page', BOT_ART_IDS.map(id => one(id, 96)), 'light')}
${row('Inside buttons (hover or tab to say hello)', BOT_ART_IDS.map(id => one(id, 72, { tag: 'button' })))}
${row('Small', [...BOT_ART_IDS.map(id => one(id, 40)), ...BOT_ART_IDS.map(id => one(id, 26))])}
${row('Thinking', BOT_ART_IDS.map(id => one(id, 72, { state: 'thinking' })))}
${row('Recoloured', BOT_ART_IDS.map((id, i) => one(id, 72, { hue: i * 45 + 10 })))}
<script>${look}
document.querySelectorAll('.drift-photo').forEach(el => follow(el))</script>
</body></html>`

mkdirSync(join(root, '.site-dev'), { recursive: true })
writeFileSync(join(root, '.site-dev/bots.html'), html)
console.log('Wrote .site-dev/bots.html with', count, 'drawings')
