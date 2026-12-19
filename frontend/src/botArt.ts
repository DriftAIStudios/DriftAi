/**
 * The eight advisors, drawn as vector art. A drawing stays sharp at any size, and its eyes, glasses
 * and bow tie are separate parts that bot-avatar.css can move.
 *
 * Everything here is fixed text written in this file. The only outside values are the specialist id,
 * an instance id (letters and digits only) and a whole-number hue, so the markup is safe to inline.
 * The drawing uses gradients only: no filters, no images and nothing loaded from elsewhere.
 */
import type { BotId } from './types.ts'

/** Light, base, deep and shadow tone of the clay body. */
type Tones = readonly [string, string, string, string]

const TONES: Record<BotId, Tones> = {
  cfo_bot: ['#6be2ff', '#1cc3ef', '#0aa2d4', '#04658f'],
  supply_chain_bot: ['#ffffff', '#f4f5f9', '#d9dce7', '#8b92a8'],
  analyst_bot: ['#ffdc63', '#ffc21a', '#f1a300', '#ad6200'],
  marketing_bot: ['#e57af8', '#cb4ee8', '#ab2ecf', '#66128a'],
  risk_bot: ['#ff9149', '#ff6b1c', '#ea5005', '#992b00'],
  finance_bot: ['#cdf763', '#a6e730', '#84cc16', '#467f04'],
  cx_bot: ['#ff97c6', '#fb66a6', '#ea4590', '#9e1b56'],
  ops_bot: ['#62a8ff', '#2f7ff6', '#1b62de', '#0c3893'],
}

export const BOT_ART_IDS = Object.keys(TONES) as BotId[]

/** Each character blinks on its own beat, so a row of them never blinks together. */
const BEAT: Record<BotId, number> = {
  cfo_bot: 0, supply_chain_bot: 1.3, analyst_bot: 2.9, marketing_bot: 0.7,
  risk_bot: 3.6, finance_bot: 2.1, cx_bot: 4.4, ops_bot: 1.8,
}

const INK = '#141418'

export function tonesFor(id: BotId, hue: number | null): Tones {
  if (hue === null) return TONES[id]
  return [`hsl(${hue} 96% 70%)`, `hsl(${hue} 92% 56%)`, `hsl(${hue} 88% 45%)`, `hsl(${hue} 84% 27%)`]
}

/** Stroke widths of the rim. Many faint steps read as one smooth falloff. */
const RIM = [44, 38, 32, 27, 22, 17, 13, 9, 6, 3]

const n = (x: number) => String(Math.round(x * 10) / 10)

function defs(u: string, t: Tones) {
  return `<defs>
<radialGradient id="${u}b" gradientUnits="userSpaceOnUse" cx="88" cy="48" r="150"><stop offset="0" stop-color="${t[0]}"/><stop offset=".42" stop-color="${t[1]}"/><stop offset="1" stop-color="${t[2]}"/></radialGradient>
<linearGradient id="${u}s" gradientUnits="userSpaceOnUse" x1="0" y1="92" x2="0" y2="184"><stop offset="0" stop-color="${t[3]}" stop-opacity="0"/><stop offset="1" stop-color="${t[3]}" stop-opacity=".24"/></linearGradient>
<radialGradient id="${u}h" gradientUnits="userSpaceOnUse" cx="72" cy="46" r="64"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<radialGradient id="${u}l" cx=".44" cy=".4" r=".6"><stop offset=".6" stop-color="${t[3]}" stop-opacity="0"/><stop offset="1" stop-color="${t[3]}" stop-opacity=".17"/></radialGradient>
<linearGradient id="${u}k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4d4d57"/><stop offset=".42" stop-color="#1d1d22"/><stop offset="1" stop-color="#060607"/></linearGradient>
<radialGradient id="${u}e" cx=".36" cy=".26" r=".85"><stop offset="0" stop-color="#5a5a65"/><stop offset=".38" stop-color="#19191d"/><stop offset="1" stop-color="#040405"/></radialGradient>
<radialGradient id="${u}g"><stop offset="0" stop-color="#000" stop-opacity=".4"/><stop offset=".6" stop-color="#000" stop-opacity=".14"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
</defs>`
}

/** One clay shape: base colour, a darker underside, a soft top light and a rim that darkens toward the edge. */
function clay(u: string, t: Tones, d: string, key = 'c') {
  return `<clipPath id="${u}${key}"><path d="${d}"/></clipPath>` +
    `<path d="${d}" fill="url(#${u}b)"/><path d="${d}" fill="url(#${u}s)"/><path d="${d}" fill="url(#${u}h)"/>` +
    `<g clip-path="url(#${u}${key})" fill="none" stroke="${t[3]}" opacity=".03">${RIM.map(w => `<path d="${d}" stroke-width="${w}"/>`).join('')}</g>`
}

/** A body built from round puffs, with a soft crease wherever two puffs meet. */
function puffs(u: string, lobes: readonly (readonly [number, number, number])[], core: readonly [number, number, number]) {
  const circles = lobes.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')
  const [cx, cy, cr] = core
  return `<clipPath id="${u}c">${circles}<circle cx="${cx}" cy="${cy}" r="${cr}"/></clipPath>` +
    `<radialGradient id="${u}m" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${cr}"><stop offset=".7" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `<mask id="${u}q" maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200"><circle cx="${cx}" cy="${cy}" r="${cr}" fill="url(#${u}m)"/></mask>` +
    `<g clip-path="url(#${u}c)"><rect width="200" height="200" fill="url(#${u}b)"/>` +
    `<g fill="url(#${u}l)">${circles}</g>` +
    `<rect width="200" height="200" fill="url(#${u}b)" mask="url(#${u}q)"/>` +
    `<rect width="200" height="200" fill="url(#${u}s)"/><rect width="200" height="200" fill="url(#${u}h)"/></g>`
}

/** A glossy black eye. It sits in its own group so it can blink. */
function eye(u: string, cx: number, cy: number, rx: number, ry: number) {
  return `<g class="ba-eye"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#${u}e)"/>` +
    `<ellipse cx="${n(cx - rx * 0.3)}" cy="${n(cy - ry * 0.4)}" rx="${n(rx * 0.3)}" ry="${n(ry * 0.22)}" fill="#fff" opacity=".62"/></g>`
}

function bow(u: string, cx: number, cy: number, w: number, h: number) {
  const wing = (s: number) =>
    `<path d="M${cx + s * 6} ${cy - 3.5}L${cx + s * (w - 4)} ${cy - h + 4}Q${cx + s * (w + 2)} ${cy} ${cx + s * (w - 4)} ${cy + h - 4}L${cx + s * 6} ${cy + 3.5}Z" fill="url(#${u}k)" stroke="url(#${u}k)" stroke-width="7" stroke-linejoin="round"/>` +
    `<path d="M${cx + s * 9} ${cy - 1}Q${n(cx + s * w * 0.55)} ${cy - 3} ${cx + s * (w - 7)} ${n(cy - h * 0.45)}" fill="none" stroke="#777783" stroke-width="1.5" stroke-linecap="round" opacity=".38"/>`
  return `<g class="ba-d1"><g class="ba-bow">${wing(-1)}${wing(1)}` +
    `<rect x="${cx - 7.5}" y="${cy - 10}" width="15" height="20" rx="6" fill="url(#${u}k)"/>` +
    `<rect x="${cx - 4.5}" y="${cy - 7.5}" width="9" height="5" rx="2.5" fill="#fff" opacity=".14"/></g></g>`
}

/** The moving streak of light that crosses dark lenses when the character is greeted. */
function glint(u: string, lenses: string) {
  return `<clipPath id="${u}n">${lenses}</clipPath><g clip-path="url(#${u}n)"><path class="ba-glint" d="M0 60h13l-22 62h-13Z" fill="#fff"/></g>`
}

const TRIANGLE_A = 'M99 20C111 20 120 27 127 39L177 117C191 140 181 170 153 170L47 170C19 170 9 140 23 117L71 39C78 27 87 20 99 20Z'
const TRIANGLE_B = 'M98 23C111 23 121 30 128 43L173 116C188 140 178 168 150 168L50 168C22 168 12 140 27 116L70 43C77 30 86 23 98 23Z'
const HEART = 'M100 54C88 30 56 22 36 40C12 62 18 100 44 126L88 164C95 171 105 171 112 164L156 126C182 100 188 62 164 40C144 22 112 30 100 54Z'
const FROG = 'M19 116C19 84 32 68 47 60C42 40 54 27 68 27C82 27 92 36 95 47Q100 44 105 47C108 36 118 27 132 27C146 27 158 40 153 60C168 68 181 84 181 116C181 150 146 170 100 170C54 170 19 150 19 116Z'
const HEAD = 'M100 46A61 61 0 1 1 100 168A61 61 0 1 1 100 46Z'
const PEBBLE = 'M52 70C80 52 130 52 152 66C170 78 180 104 176 126C172 150 158 172 136 177C110 183 76 180 56 172C38 164 26 140 27 118C28 98 36 80 52 70Z'

const CLOUD = [[92, 52, 34], [140, 66, 30], [156, 104, 30], [132, 140, 34], [92, 146, 30], [58, 138, 30], [44, 100, 30], [58, 68, 30]] as const
const COOKIE = Array.from({ length: 12 }, (_, i) => {
  const a = (i * 30 - 90) * Math.PI / 180
  return [Math.round(100 + 62 * Math.cos(a)), Math.round(98 + 62 * Math.sin(a)), 19] as const
})

type Draw = (u: string, t: Tones) => { back?: string; body: string; front: string; shadow?: number }

const ART: Record<BotId, Draw> = {
  // Cyan triangle, square sunglasses, bow tie.
  cfo_bot: (u, t) => {
    const lenses = '<path d="M42 75H97V89C97 102 88 111 76 111H62C50 111 42 102 42 90Z"/><path d="M160 75H105V89C105 102 114 111 126 111H140C152 111 160 102 160 90Z"/>'
    return {
      body: clay(u, t, TRIANGLE_A),
      front: `<g class="ba-d2"><g><g fill="url(#${u}k)">${lenses}<rect x="37" y="69" width="128" height="7.5" rx="3.75"/></g>` +
        `<rect x="42" y="70.4" width="118" height="1.8" rx=".9" fill="#fff" opacity=".22"/><path d="M45 94C46 103 53 108.5 62 108.5H76C85 108.5 92 103 94.5 94M157 94C156 103 149 108.5 140 108.5H126C117 108.5 110 103 107.5 94" fill="none" stroke="#6c6c78" stroke-width="1.2" stroke-linecap="round" opacity=".45"/>` +
        `<path d="M50 82C58 80 72 80 82 81M114 81C124 80 138 80 150 82" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".13"/>` +
        glint(u, lenses) + `</g></g>` + bow(u, 101, 153, 38, 19),
    }
  },
  // White cloud with two tall eyes.
  supply_chain_bot: (u) => ({
    body: puffs(u, CLOUD, [100, 100, 62]),
    front: `<g class="ba-d2">${eye(u, 83, 90, 8, 11.5)}${eye(u, 116, 90, 8, 11.5)}</g>`,
    shadow: 58,
  }),
  // Yellow triangle, round wire glasses, eyes closed until someone says hello.
  analyst_bot: (u, t) => ({
    body: clay(u, t, TRIANGLE_B),
    front: `<g class="ba-d2"><g class="ba-closed" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"><path d="M58 81Q68 91 79 82"/><path d="M104 82Q115 91 125 81"/></g>` +
      `<g class="ba-open">${eye(u, 68, 84, 5.6, 7.6)}${eye(u, 114, 84, 5.6, 7.6)}</g>` +
      `<g><circle cx="68" cy="83" r="20" fill="#fff" opacity=".1"/><circle cx="114" cy="83" r="20" fill="#fff" opacity=".1"/>` +
      `<g fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"><circle cx="68" cy="83" r="20"/><circle cx="114" cy="83" r="20"/><path d="M87.5 79Q91 76 94.5 79"/><path d="M134 83H143"/></g>` +
      `<path d="M53 72A20 20 0 0 1 72 63.5M99 72A20 20 0 0 1 118 63.5" fill="none" stroke="#8a8a96" stroke-width="1" stroke-linecap="round" opacity=".7"/></g></g>` +
      bow(u, 97, 154, 36, 17),
  }),
  // Purple heart with round sunglasses.
  marketing_bot: (u, t) => {
    const lenses = '<circle cx="72" cy="98" r="17"/><circle cx="132" cy="98" r="17"/>'
    return {
      body: clay(u, t, HEART),
      front: `<g class="ba-d2"><g><path d="M87 93Q102 86 117 93M56 95L47 92M148 95L157 92" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>` +
        `<g fill="url(#${u}e)" stroke="#2b2b31" stroke-width="1.6">${lenses}</g>` +
        `<path d="M61 91A12 12 0 0 1 71 85M121 91A12 12 0 0 1 131 85" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".2"/>` +
        glint(u, lenses) + `</g></g>`,
      shadow: 40,
    }
  },
  // Orange cookie with a monocle.
  risk_bot: (u) => ({
    body: puffs(u, COOKIE, [100, 98, 72]),
    front: `<g class="ba-d2">${eye(u, 85, 84, 10, 10)}${eye(u, 122, 82, 10, 10)}` +
      `<g class="ba-monocle"><circle cx="123" cy="82" r="21" fill="#fff" fill-opacity=".14" stroke="${INK}" stroke-width="4.4"/>` +
      `<path d="M108 70A19 19 0 0 1 127 62" fill="none" stroke="#85858f" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>` +
      `<path d="M133 95A16 16 0 0 0 139 84" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" opacity=".5"/>` +
      `<path d="M138 98C146 108 150 117 167 117" fill="none" stroke="${INK}" stroke-width="3.8" stroke-linecap="round"/></g></g>`,
    shadow: 54,
  }),
  // Green frog with a bow tie.
  finance_bot: (u, t) => {
    const ball = (x: number) => `<g class="ba-eye"><circle cx="${x}" cy="52" r="17" fill="url(#${u}w)"/><g class="ba-d3"><circle cx="${x}" cy="53" r="12" fill="url(#${u}e)"/><ellipse cx="${x - 4}" cy="48" rx="3.6" ry="2.6" fill="#fff" opacity=".7"/></g></g>`
    return {
      body: `<radialGradient id="${u}w" cx=".42" cy=".36" r=".7"><stop offset=".55" stop-color="#fbf8e6"/><stop offset="1" stop-color="#cfc8a2"/></radialGradient>` + clay(u, t, FROG),
      front: `<g class="ba-d1">${ball(68)}${ball(132)}</g>` + bow(u, 100, 146, 40, 20),
      shadow: 64,
    }
  },
  // Pink bunny wearing headphones, eyes closed.
  cx_bot: (u, t) => {
    const ear = (cls: string, cx: number, cy: number, turn: number) =>
      `<g class="${cls}"><g transform="rotate(${turn} ${cx} ${cy})"><ellipse cx="${cx}" cy="${cy}" rx="19.5" ry="27" fill="url(#${u}b)"/><ellipse cx="${cx}" cy="${cy}" rx="19.5" ry="27" fill="url(#${u}l)"/></g></g>`
    const cup = (s: number) => {
      const x = 100 + s * 66
      return `<ellipse cx="${x}" cy="111" rx="15.5" ry="31" fill="url(#${u}k)"/><ellipse cx="${x - s * 6}" cy="111" rx="9" ry="27" fill="#26262c"/>` +
        `<path d="M${x + s * 7} 90Q${x + s * 12} 111 ${x + s * 7} 132" fill="none" stroke="#6c6c78" stroke-width="1.6" stroke-linecap="round" opacity=".45"/>`
    }
    return {
      back: ear('ba-ear-l', 82, 46, -9) + ear('ba-ear-r', 122, 47, 11),
      body: clay(u, t, HEAD),
      front: `<g class="ba-phones"><path d="M40 96A62 62 0 0 1 160 96" fill="none" stroke="#18181c" stroke-width="8.5" stroke-linecap="round"/>` +
        `<path d="M52 66A60 60 0 0 1 148 66" fill="none" stroke="#6c6c78" stroke-width="1.5" stroke-linecap="round" opacity=".45" transform="translate(0 -2.6)"/>${cup(-1)}${cup(1)}</g>` +
        `<g class="ba-d2" fill="none" stroke="${INK}" stroke-width="3.1" stroke-linecap="round"><path d="M61 102Q77 116 94 105M61 102L56 98"/><path d="M139 102Q123 116 106 105M139 102L144 98"/></g>`,
    }
  },
  // Blue pebble in a beret.
  ops_bot: (u, t) => ({
    body: clay(u, t, PEBBLE),
    front: `<g class="ba-d2">${eye(u, 87, 99, 7, 10.5)}${eye(u, 120, 99, 7, 10.5)}</g>` +
      `<g class="ba-d1"><g class="ba-hat"><path d="M26 80C22 62 44 40 84 30C118 22 146 30 145 46C144 58 118 66 88 76C60 86 30 96 26 80Z" fill="url(#${u}k)"/>` +
      `<path d="M34 72C40 54 62 42 90 35C112 30 132 32 138 40" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".09"/>` +
      `<path d="M30 84C44 90 74 80 96 72C120 64 140 56 144 49" fill="none" stroke="#000" stroke-width="3" stroke-linecap="round" opacity=".35"/>` +
      `<path d="M83 30L82 25" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><circle cx="82" cy="22" r="6.5" fill="url(#${u}e)"/></g></g>`,
    shadow: 56,
  }),
}

/**
 * The drawing for one advisor. `uid` keeps gradient names apart when the same character is on a page
 * more than once. `hue` (0 to 359) repaints the body; the glasses, hat and bow tie keep their colour.
 */
export function botSvg(id: BotId, uid: string, hue: number | null = null): string {
  const u = 'ba' + uid.replace(/[^a-zA-Z0-9]/g, '')
  const t = tonesFor(id, hue)
  const art = ART[id](u, t)
  const beat = BEAT[id]
  return `<svg class="ba" data-bot="${id}" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="--ba-beat:-${beat}s">${defs(u, t)}` +
    `<ellipse class="ba-shadow" cx="100" cy="181" rx="${art.shadow ?? 66}" ry="8" fill="url(#${u}g)"/>` +
    `<g class="ba-float"><g class="ba-rig"><g class="ba-lean">${art.back ?? ''}${art.body}${art.front}</g></g></g></svg>`
}
