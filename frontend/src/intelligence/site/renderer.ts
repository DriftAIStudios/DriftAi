/**
 * Trusted static renderer: typed document → self-contained HTML. Model text is escaped exactly
 * once; every attribute value comes from a validated token or id; CSS comes only from this file.
 * The artifact carries its own CSP, has no scripts, no forms, no remote anything.
 */
import { LIMITS } from '../contracts.ts'
import type { Section, SiteDocument, Theme } from './document.ts'

export const RENDERER_VERSION = 'drift-site-renderer/1'

export const ARTIFACT_CSP =
  "default-src 'none'; script-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; media-src 'none'"

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ESC[c])
}
const ID_RE = /^[a-z][a-z0-9-]{0,31}$/
function safeId(id: string): string {
  if (!ID_RE.test(id)) throw new Error('renderer received an invalid id')
  return id
}

const PALETTE: Record<Theme['palette'], Record<string, string>> = {
  paper: { bg: '#f7f4ee', surface: '#fffdf8', ink: '#1d1b18', muted: '#57524a', accent: '#a8451f', accentInk: '#ffffff', line: '#e2dbcd', art1: '#e9b48f', art2: '#8fb3a6', art3: '#d8c7a3' },
  midnight: { bg: '#0d1117', surface: '#161b22', ink: '#eef1f5', muted: '#a3adbb', accent: '#8ab4ff', accentInk: '#0d1117', line: '#2a3342', art1: '#3b5bdb', art2: '#7048e8', art3: '#1098ad' },
  ocean: { bg: '#f2f8fb', surface: '#ffffff', ink: '#0f2a37', muted: '#46606e', accent: '#0e6e8c', accentInk: '#ffffff', line: '#d1e3eb', art1: '#7cc4d8', art2: '#2a8fb0', art3: '#bfe3d6' },
  warm: { bg: '#fff7ef', surface: '#ffffff', ink: '#2b1a12', muted: '#6a5043', accent: '#b23c0b', accentInk: '#ffffff', line: '#efd9c7', art1: '#f4a261', art2: '#e76f51', art3: '#e9c46a' },
  forest: { bg: '#f3f6f1', surface: '#ffffff', ink: '#14261b', muted: '#4a5d50', accent: '#2f6b3f', accentInk: '#ffffff', line: '#d6e2d6', art1: '#8fbf8f', art2: '#3f7f56', art3: '#d9c98f' },
  rose: { bg: '#fdf4f5', surface: '#ffffff', ink: '#2e1418', muted: '#6b4b51', accent: '#a3324a', accentInk: '#ffffff', line: '#f0d6dc', art1: '#f2a7b8', art2: '#c96480', art3: '#f6d2a8' },
  ink: { bg: '#f5f5f2', surface: '#ffffff', ink: '#111111', muted: '#4f4f4f', accent: '#1f3a93', accentInk: '#ffffff', line: '#dededa', art1: '#c9cfe0', art2: '#1f3a93', art3: '#e3c46b' },
  ember: { bg: '#16110e', surface: '#211915', ink: '#f6ede6', muted: '#c2ae9f', accent: '#ff9a4d', accentInk: '#1a120d', line: '#3a2c24', art1: '#ff9a4d', art2: '#d9480f', art3: '#ffd8a8' },
}

function hashNum(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return Math.abs(h)
}

function paragraphs(text: string | undefined, cls = ''): string {
  if (!text) return ''
  return text
    .split(/\n{1,}/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => `<p${cls ? ` class="${cls}"` : ''}>${escapeHtml(p)}</p>`)
    .join('')
}

function art(kind: 'abstract' | 'geometry', seed: string): string {
  const n = hashNum(seed)
  const variant = n % 3
  return `<div class="art art-${kind} v${variant}" aria-hidden="true"><span></span><span></span><span></span></div>`
}

function linkHtml(s: Section, cls: string): string {
  if (!s.link) return ''
  return `<a class="${cls}" href="#${safeId(s.link.targetId)}">${escapeHtml(s.link.label)}</a>`
}

function sectionHtml(s: Section, index: number): string {
  const id = safeId(s.id)
  const layout = escapeHtml(s.layout)
  const h = index === 0 ? 'h1' : 'h2'
  const heading = `<${h} id="${id}-title">${escapeHtml(s.heading)}</${h}>`
  const body = paragraphs(s.body)
  const items = s.items ?? []
  switch (s.kind) {
    case 'hero': {
      const visual = s.artwork && s.artwork !== 'none' ? art(s.artwork, s.id) : ''
      return `<section id="${id}" class="sec hero ${layout}${visual ? ' has-art' : ''}" aria-labelledby="${id}-title"><div class="hero-copy">${heading}${paragraphs(s.body, 'lead')}${linkHtml(s, 'button')}</div>${visual}</section>`
    }
    case 'text':
      return `<section id="${id}" class="sec text ${layout}" aria-labelledby="${id}-title">${heading}<div class="prose">${body}</div>${linkHtml(s, 'textlink')}</section>`
    case 'services':
      return `<section id="${id}" class="sec services ${layout}" aria-labelledby="${id}-title"><div class="sec-head">${heading}${body}</div><ul class="items" role="list">${items
        .map(it => `<li class="item"><h3>${escapeHtml(it.title)}</h3>${paragraphs(it.body)}</li>`)
        .join('')}</ul>${linkHtml(s, 'textlink')}</section>`
    case 'faq':
      return `<section id="${id}" class="sec faq ${layout}" aria-labelledby="${id}-title"><div class="sec-head">${heading}${body}</div><div class="qa">${items
        .map(it => `<details><summary>${escapeHtml(it.title)}</summary>${paragraphs(it.body)}</details>`)
        .join('')}</div></section>`
    case 'gallery': {
      const kind = s.artwork === 'geometry' ? 'geometry' : 'abstract'
      const tiles = (items.length ? items : [{ title: '', body: '' }, { title: '', body: '' }, { title: '', body: '' }])
        .map((it, n) => `<figure class="tile">${art(kind, `${s.id}-${n}`)}${it.title ? `<figcaption><strong>${escapeHtml(it.title)}</strong>${it.body ? ` ${escapeHtml(it.body)}` : ''}</figcaption>` : ''}</figure>`)
        .join('')
      return `<section id="${id}" class="sec gallery ${layout}" aria-labelledby="${id}-title"><div class="sec-head">${heading}${body}</div><div class="tiles">${tiles}</div></section>`
    }
    case 'cta':
      return `<section id="${id}" class="sec cta ${layout}" aria-labelledby="${id}-title"><div>${heading}${body}</div>${linkHtml(s, 'button')}</section>`
    case 'contact':
      return `<section id="${id}" class="sec contact ${layout}" aria-labelledby="${id}-title">${heading}<div class="prose">${body}</div></section>`
  }
}

function css(t: Theme): string {
  const p = PALETTE[t.palette]
  const pad = t.density === 'airy' ? 'clamp(56px, 9vw, 112px)' : 'clamp(36px, 6vw, 64px)'
  const radius = t.corners === 'soft' ? '16px' : '2px'
  const font = t.display === 'serif'
    ? `ui-serif, "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, Cambria, "Times New Roman", serif`
    : `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`
  return `:root{--bg:${p.bg};--surface:${p.surface};--ink:${p.ink};--muted:${p.muted};--accent:${p.accent};--accent-ink:${p.accentInk};--line:${p.line};--a1:${p.art1};--a2:${p.art2};--a3:${p.art3};--pad:${pad};--r:${radius};--display:${font};--body:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
*{box-sizing:border-box}html{scroll-behavior:smooth}@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 var(--body);-webkit-text-size-adjust:100%;overflow-x:hidden}
.skip{position:absolute;left:-999px;top:8px;background:var(--ink);color:var(--bg);padding:8px 12px;border-radius:8px;z-index:9}.skip:focus{left:8px}
header.top{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 92%,transparent);border-bottom:1px solid var(--line);backdrop-filter:blur(8px)}
.bar{max-width:1120px;margin:0 auto;padding:12px 20px;display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.brand{font:600 18px/1.2 var(--display);color:var(--ink);text-decoration:none}
nav ul{display:flex;flex-wrap:wrap;gap:4px 18px;list-style:none;margin:0;padding:0}nav a{color:var(--muted);text-decoration:none;font-size:15px;padding:10px 0;display:inline-block}nav a:hover,nav a:focus-visible{color:var(--ink)}
main{max-width:1120px;margin:0 auto;padding:0 20px}
.sec{padding:var(--pad) 0;border-bottom:1px solid var(--line);scroll-margin-top:72px}.sec:last-child{border-bottom:0}
h1,h2,h3{font-family:var(--display);line-height:1.15;margin:0 0 .5em;letter-spacing:-.01em}h1{font-size:clamp(34px,6vw,64px)}h2{font-size:clamp(26px,3.6vw,40px)}h3{font-size:20px}
p{margin:0 0 1em;max-width:68ch}.lead{font-size:clamp(18px,2vw,21px);color:var(--muted)}
a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.button{display:inline-flex;align-items:center;min-height:44px;padding:10px 22px;border-radius:var(--r);background:var(--accent);color:var(--accent-ink);text-decoration:none;font-weight:600;margin-top:8px}
.textlink{color:var(--accent);font-weight:600;text-underline-offset:3px;display:inline-block;padding:10px 0}
.hero.split.has-art{display:grid;grid-template-columns:1.15fr .85fr;gap:48px;align-items:center}.hero.centered{text-align:center}.hero.centered p{margin-left:auto;margin-right:auto}.hero.centered .art{margin:40px auto 0;max-width:520px}
.text.editorial{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:40px}.text.centered{text-align:center}.text.centered p{margin-left:auto;margin-right:auto}
.sec-head{margin-bottom:28px}.items{list-style:none;margin:0;padding:0}
.services.cards .items{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px}.services.cards .item{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:24px}
.services.rows .item{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:24px;padding:20px 0;border-top:1px solid var(--line)}
.qa details{border-top:1px solid var(--line);padding:6px 0}.qa summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center}.qa details p{color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:18px}.gallery.editorial .tiles{grid-template-columns:2fr 1fr 1fr}.tile{margin:0}.tile figcaption{margin-top:10px;color:var(--muted);font-size:15px}
.cta{text-align:center;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:var(--pad) 24px;margin:32px 0}.cta.split{display:flex;justify-content:space-between;align-items:center;gap:24px;text-align:left}.cta p{margin-left:auto;margin-right:auto}.cta.split p{margin-left:0}
.contact.editorial{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:40px}.contact.centered{text-align:center}.contact.centered p{margin-left:auto;margin-right:auto}
.art{position:relative;aspect-ratio:4/3;border-radius:var(--r);overflow:hidden;background:var(--surface);border:1px solid var(--line)}.art span{position:absolute;display:block}
.art-abstract span:nth-child(1){width:70%;height:70%;left:-10%;top:-12%;border-radius:50%;background:radial-gradient(circle at 30% 30%,var(--a1),transparent 70%)}
.art-abstract span:nth-child(2){width:65%;height:65%;right:-12%;bottom:-15%;border-radius:50%;background:radial-gradient(circle at 60% 60%,var(--a2),transparent 70%)}
.art-abstract span:nth-child(3){width:40%;height:40%;left:35%;top:30%;border-radius:50%;background:radial-gradient(circle,var(--a3),transparent 70%)}
.art-geometry span:nth-child(1){width:46%;height:62%;left:8%;top:18%;background:var(--a1);border-radius:var(--r)}
.art-geometry span:nth-child(2){width:38%;aspect-ratio:1;right:10%;top:12%;background:var(--a2);border-radius:50%}
.art-geometry span:nth-child(3){width:54%;height:16%;right:6%;bottom:12%;background:var(--a3);border-radius:var(--r)}
.art.v1 span:nth-child(1){transform:translate(10%,8%)}.art.v2 span:nth-child(2){transform:translate(-12%,6%)}.art.v1 span:nth-child(3){transform:translate(-8%,-10%)}
footer.foot{max-width:1120px;margin:0 auto;padding:28px 20px 40px;color:var(--muted);font-size:14px}
@media (max-width:760px){body{font-size:16px}.hero.split.has-art,.text.editorial,.contact.editorial,.services.rows .item{grid-template-columns:1fr;gap:16px}.gallery.editorial .tiles{grid-template-columns:1fr}.cta.split{flex-direction:column;text-align:center}nav ul{gap:0 14px}.bar{padding:8px 16px}main{padding:0 16px}}`
}

export function renderSite(doc: SiteDocument): string {
  const sections = doc.page.sections
  const navItems = sections
    .slice(1)
    .map(s => `<li><a href="#${safeId(s.id)}">${escapeHtml(s.heading.length > 28 ? `${s.heading.slice(0, 26)}…` : s.heading)}</a></li>`)
    .join('')
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.page.title)}</title>
<meta name="description" content="${escapeHtml(doc.page.description)}">
<meta name="generator" content="${RENDERER_VERSION}">
<style>${css(doc.theme)}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="bar"><a class="brand" href="#${safeId(sections[0]?.id ?? 'main')}">${escapeHtml(doc.name)}</a>${navItems ? `<nav aria-label="Sections"><ul>${navItems}</ul></nav>` : ''}</div></header>
<main id="main">
${sections.map(sectionHtml).join('\n')}
</main>
<footer class="foot"><p>${escapeHtml(doc.name)} · Draft made with Drift. Not published.</p></footer>
</body>
</html>
`
  const issues = staticArtifactIssues(html)
  if (issues.length) throw new Error(`renderer produced an unsafe artifact: ${issues.join('; ')}`)
  return html
}

/** Defence in depth: the bytes we ship must not contain any of these, whatever produced them. */
export function staticArtifactIssues(html: string): string[] {
  const issues: string[] = []
  const bytes = new TextEncoder().encode(html).length
  if (bytes > LIMITS.maxRenderedHtmlBytes) issues.push(`artifact larger than ${LIMITS.maxRenderedHtmlBytes} bytes`)
  const forbidden: Array<[RegExp, string]> = [
    [/<script\b/i, 'script tag'],
    [/<(iframe|object|embed|form|input|button|textarea|select|svg|math|link|base|img|video|audio|source)\b/i, 'active or remote element'],
    [/\son[a-z]+\s*=/i, 'event handler attribute'],
    [/url\s*\(/i, 'CSS url()'],
    [/@import/i, 'CSS @import'],
    [/\b(?:https?|ftp|javascript|data|vbscript|file|blob):/i, 'URL scheme'],
    [/http-equiv\s*=\s*"?refresh/i, 'meta refresh'],
    [/\bsrcdoc\b|\bsrc\s*=/i, 'src attribute'],
  ]
  // Scan everything except our own CSP declaration (it legitimately names `img-src data:`).
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">`
  const scanned = html.split(cspTag).join('')
  if (scanned.length !== html.length - cspTag.length) issues.push('CSP declaration missing or repeated')
  for (const [re, label] of forbidden) if (re.test(scanned)) issues.push(label)
  for (const m of scanned.matchAll(/\bhref\s*=\s*"([^"]*)"/gi)) if (!/^#[a-z][a-z0-9-]{0,31}$/.test(m[1]) && m[1] !== '#main') issues.push(`non-internal link ${m[1].slice(0, 40)}`)
  const metaCsp = html.indexOf('Content-Security-Policy')
  const firstBody = html.indexOf('<body')
  if (metaCsp < 0 || metaCsp > firstBody) issues.push('CSP must come before content')
  return issues
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Safe download file name: letters, digits, hyphens only. */
export function safeFileName(name: string, version: number): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40)
  return `${slug || 'drift-site'}-v${version}.html`
}
