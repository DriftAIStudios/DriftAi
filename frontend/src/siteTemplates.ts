import {artwork} from './siteArtwork.ts'

export type Genre='bakery'|'florist'|'barber'|'fitness'|'design'|'services'
// Each template controls its own structure, color and artwork. Only text nodes are editable.
export const templates = [
  {
    id:'ember', name:'Ember Coffee', prompt:'Make a café website with a menu and opening hours.',
    palette:['#fff5e5','#402217','#b04420','#ffc98e'],
    headline:'Coffee for slow mornings.', intro:'Single origins, tiny cakes and a sunny window seat in the East Quarter.',
    offer:'Menu', items:[
      ['House filter','A light roast with notes of apricot and honey.'],
      ['Oat flat white','Double espresso under silky oat milk.'],
      ['Olive oil cake','A slice of lemon cake with a sugar crust.']
    ],
    about:'Our table', story:'It started with a borrowed grinder and a Saturday stall. Now there’s room for the whole neighborhood. Grab a book from the shelf and stay for another cup.',
    visit:'Visit the café', details:'12 Lantern Lane, East Quarter\nTuesday to Sunday, 8 am to 3 pm'
  },
  {
    id:'forma', name:'Forma Clay', prompt:'Showcase a ceramics collection and an open studio.',
    palette:['#f5f2ff','#252041','#50419a','#b6aff6'],
    headline:'Small rituals, in stoneware.', intro:'A collection of quiet objects, hand thrown in a two-person studio.',
    offer:'Collection', items:[
      ['Dawn cups','Satin porcelain with a softly rounded lip.'],
      ['River bowls','Broad forms with a speckled cobalt glaze.'],
      ['Still vases','Tall, narrow silhouettes for single stems.']
    ],
    about:'From clay to kiln', story:'We throw in short runs and let the pots dry slowly between firings. A brush leaves its own mark on each rim, so even a matching set has a little variation.',
    visit:'Open studio', details:'6 Foundry Row, East Quarter\nSaturdays, 11 am to 4 pm'
  },
  {
    id:'solstice', name:'Solstice Studio', prompt:'Introduce a photography studio and its portrait sessions.',
    palette:['#fffaef','#31271e','#925225','#ffd270'],
    headline:'Portraits in natural light.', intro:'Quiet portraits and editorial photography, on location and in our daylight studio.',
    offer:'Sessions', items:[
      ['Portraits','A relaxed hour by the studio window.'],
      ['Editorial','On-location stories for independent publications.'],
      ['Families','Unhurried afternoons in familiar places.']
    ],
    about:'How we work', story:'First we talk about where you feel at home. Then we plan the light, setting and pace together. A walk, a kitchen table or a favorite chair can be the start of a portrait.',
    visit:'Session inquiries', details:'Weekdays by appointment\nhello@solstice.example'
  }
] as const

export type SiteId = typeof templates[number]['id']
export const fields = [
  ['name','Business name',60],['headline','Headline',110],['intro','Introduction',280],
  ['item1','First offering',80],['body1','First description',200],
  ['item2','Second offering',80],['body2','Second description',200],
  ['item3','Third offering',80],['body3','Third description',200],
  ['story','Story',480],['details','Visitor information',240]
] as const
export type Copy = Record<typeof fields[number][0],string>

function template(id:SiteId){
  const t=templates.find(item=>item.id===id)
  if(!t) throw new Error('Unknown website template.')
  return t
}
// Thumbnails reuse only built-in art and colors. Never interpolate edited text.
export function thumbnail(id:SiteId){
  const t=template(id)
  return 'data:image/svg+xml,'+encodeURIComponent(artwork(t.id,t.palette))
}
export function initialCopy(id:SiteId):Copy{
  const {name,headline,intro,story,details,items:[[item1,body1],[item2,body2],[item3,body3]]}=template(id)
  return {name,headline,intro,story,details,item1,body1,item2,body2,item3,body3}
}
function escapeText(value:string){
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'","&#39;")
}

// No user values in CSS, SVG, attributes, URLs, file names, or executable contexts.
export const colors = {
  dark:['#161625','#f7f5ff','#c3b5ff','#353055'],
  light:['#fffcf7','#242134','#574388','#e1dafa'],
  blue:['#f3f7ff','#112853','#2d5494','#bad8ff'],
  pink:['#fff5f8','#4c1933','#992764','#ffcce0'],
  violet:['#f6f3ff','#251749','#6642ac','#d7c3ff'],
  orange:['#fff5e5','#402217','#a3411e','#ffc98e'],
  black:['#111111','#ffffff','#f0d786','#494442'],
  red:['#fff6f2','#4f1414','#a42a1d','#ffc4ba']
} as const
export type Shade=keyof typeof colors|'original'
const genres={
  bakery:{offer:'Bakes',about:'Our kitchen',visit:'Visit us',palette:['#fff7e9','#492113','#9f3519','#f1bf70']},
  florist:{offer:'Flowers',about:'The studio',visit:'Get in touch',palette:['#fff8f8','#381632','#98205c','#f8b6bf']},
  barber:{offer:'Services',about:'The shop',visit:'Visit us',palette:['#fcf8ed','#142637','#a52b1f','#acd3e6']},
  fitness:{offer:'Training',about:'Our approach',visit:'Get in touch',palette:['#221b24','#fff7ea','#ff9460','#554150']},
  design:{offer:'Services',about:'The practice',visit:'Get in touch',palette:['#f5f2eb','#161315','#243cba','#d7d1fc']},
  services:{offer:'Services',about:'About us',visit:'Get in touch',palette:['#f7faff','#14223c','#105696','#b7dafc']},
} as const

export function siteHTML(id:SiteId,copy:Copy,shade:Shade='original',general=false,genre:Genre='services'):string{
  const original=template(id)
  if(typeof genre!=='string'||!Object.hasOwn(genres,genre))throw Error('Unknown website style.')
  if(typeof shade!=='string'||(shade!=='original'&&!Object.hasOwn(colors,shade)))throw Error('Unknown palette.')
  const t=general?genres[genre]:original
  const kind=general?genre:id
  const palette=shade==='original'?t.palette:colors[shade]
  const [paper,ink,accent,tint]=palette
  const safe={} as Copy
  for(const [key,label,limit] of fields){
    const text=copy[key]
    if(typeof text!=='string'||!text.trim()||text.length>limit||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))
      throw new Error(`Enter 1–${limit} characters for ${label.toLowerCase()}.`)
    safe[key]=escapeText(text)
  }
  const cards=([1,2,3] as const).map(i=>`
    <article><span aria-hidden="true">0${i}</span>
      <h3 dir="auto">${safe[`item${i}`]}</h3>
      <p dir="auto">${safe[`body${i}`]}</p>
    </article>`).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe.name} · Fictional Drift template</title>
<style>
:root{--paper:${paper};--ink:${ink};--accent:${accent};--tint:${tint};--display:Georgia,"Times New Roman",serif;--edge:clamp(18px,5vw,84px);--space:clamp(30px,4.8vw,80px)}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:clamp(16px,1.3vw,20px)/1.56 system-ui,sans-serif;overflow-wrap:anywhere}
main,header,footer{max-width:1600px;margin:auto;padding-inline:var(--edge)}
a{display:inline-flex;gap:16px;align-items:center;min-height:44px;color:inherit;text-underline-offset:5px}
a:focus-visible{outline:3px solid var(--accent);outline-offset:4px}
header,nav,footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:2px clamp(12px,2.6vw,44px)}
header{padding-block:clamp(10px,1.3vw,22px);position:relative}
header:after{content:"";position:absolute;bottom:0;left:var(--edge);right:var(--edge);height:1px;background:currentColor}
header b{max-width:100%;font:700 clamp(22px,2.2vw,38px)/1.15 var(--display);letter-spacing:-.045em}
nav,footer,.cta{font-size:clamp(14px,1.15vw,17px);font-weight:550}
nav a{text-decoration:none}
nav a:hover,footer a:hover{color:var(--accent);text-decoration:underline}
h1,h2,h3,p{margin:0;white-space:pre-line}
h1,h2,h3{font:normal clamp(42px,6.3vw,102px)/1 var(--display);letter-spacing:-.055em;text-wrap:balance}
h2{font-size:clamp(34px,4.2vw,70px)}
h3{font-size:clamp(25px,2.45vw,40px);letter-spacing:-.035em;line-height:1.14}
p{max-width:52ch;text-wrap:pretty}
.hero{display:grid;grid-template-columns:46fr 54fr;align-items:center;gap:var(--space);padding-block:var(--space)}
.hero>*{min-width:0}
.hero small{display:flex;align-items:center;gap:10px;margin-bottom:14px;color:var(--accent);font-size:12px;font-weight:650;letter-spacing:.08em;text-transform:uppercase}
.hero small:before{content:"";width:26px;height:1px;background:currentColor}
.hero p{max-width:41ch;margin:1em 0 1.4em}
.hero svg{display:block;width:100%;height:auto}
.cta{background:var(--ink);color:var(--paper);border-radius:40px;padding:11px 22px;text-decoration:none}
.cta:hover{background:var(--accent)}
.cta span{font:normal 20px/1 system-ui,sans-serif}
#offer{border-top:1px solid;padding-block:var(--space)}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(20px,3vw,54px);margin-top:calc(.65 * var(--space))}
article{border-top:1px solid var(--accent);padding-top:14px}
article span{color:var(--accent);font:600 14px/1.5 ui-monospace,monospace}
article h3{margin:12px 0}
article p{font-size:.96em}
.info{display:grid;grid-template-columns:3fr 2fr}
.info section{min-width:0;padding:calc(.8 * var(--space));background:var(--tint)}
.info h2{margin-bottom:.55em}
#visit{background:var(--ink);color:var(--paper)}
footer{padding-block:24px}
footer small{font-size:13px;color:var(--accent)}
.ember .hero svg,.bakery .hero svg{border-radius:45% 45% 4% 4% / 52% 52% 5% 5%}
.ember h1,.bakery h1{font-weight:bold;letter-spacing:-.065em}
.ember #offer,.bakery #offer,.barber #offer{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,3fr);gap:var(--space)}
:is(.ember,.bakery,.barber) .cards{display:block;margin:0}
:is(.ember,.bakery,.barber) article{display:grid;grid-template-columns:auto minmax(0,4fr) minmax(0,6fr);align-items:baseline;gap:20px;padding-block:18px}
:is(.ember,.bakery,.barber) article:first-child{border:0;padding-top:0}
:is(.ember,.bakery,.barber) article:last-child{padding-bottom:0}
:is(.ember,.bakery,.barber) h3{margin:0}
.forma .hero svg,.services .hero svg{border-radius:4%}
.forma h1,.florist h1{font-style:italic;line-height:1.05}
.florist .hero svg{border-radius:50%}
.solstice h1{letter-spacing:-.04em}
.solstice .hero svg{border:5px solid var(--paper);outline:1px solid var(--ink)}
:is(.design,.fitness,.services,.barber){--display:Arial,Helvetica,sans-serif}
:is(.design,.fitness,.services,.barber) :is(h1,h2,h3){font-weight:700}
:is(.fitness,.barber) :is(h1,h2,header b){text-transform:uppercase;font-weight:900;line-height:.97}
.fitness h1{font-style:italic}
:is(.design,.fitness,.barber,.solstice) .cta{border-radius:0}
:is(.forma,.design,.services) article{border:0;padding:clamp(16px,2vw,32px);background:var(--tint)}
:is(.forma,.design,.services) article span{color:inherit}
:is(.forma,.design,.services) #story{background:transparent;border:1px solid}
@media(min-width:1000px){
  :is(.forma,.barber) .hero{grid-template-columns:54fr 46fr}
  :is(.forma,.barber) .hero svg{grid-row:1;grid-column:1}
}
@media(max-width:700px){
  header{gap:6px 14px;padding-block:14px 6px}
  nav{flex:1 0 100%;justify-content:flex-start;gap:0 22px}
  nav a{min-height:44px}
  .hero,.cards,.info,.ember #offer,.bakery #offer,.barber #offer{grid-template-columns:minmax(0,1fr)}
  .hero{gap:24px;padding-top:24px}
  h1{font-size:clamp(36px,11.5vw,68px)}
  .hero svg{max-width:500px;justify-self:center}
  .hero p{margin:14px 0 18px}
  :is(.ember,.bakery,.barber) article{grid-template-columns:auto minmax(0,1fr);gap:6px 14px}
  :is(.ember,.bakery,.barber) article p{grid-column:2}
  .info section{padding:24px}
}
@media(prefers-reduced-motion:no-preference){
  html{scroll-behavior:smooth}
  a{transition:color .16s,background-color .16s}
}
@media(forced-colors:active){.cta{border:1px solid}}
</style></head>
<body id="top" class="${kind}">
<header><b dir="auto">${safe.name}</b>
<nav aria-label="Main"><a href="#offer">${t.offer}</a><a href="#story">Story</a><a href="#visit">Contact</a></nav></header>
<main>
<section class="hero">
  <div><small>Fictional template</small><h1 dir="auto">${safe.headline}</h1><p dir="auto">${safe.intro}</p>
  <a class="cta" href="#offer">View ${t.offer.toLowerCase()} <span aria-hidden="true">↓</span></a></div>
  ${artwork(kind,palette)}
</section>
<section id="offer" tabindex="-1"><h2>${t.offer}</h2><div class="cards">${cards}
</div></section>
<div class="info">
  <section id="story" tabindex="-1"><h2>${t.about}</h2><p dir="auto">${safe.story}</p></section>
  <section id="visit" tabindex="-1"><h2>${t.visit}</h2><p dir="auto">${safe.details}</p></section>
</div></main>
<footer><small>Fictional example · Drift template</small><a href="#top">Back to top ↑</a></footer></body></html>`
}
