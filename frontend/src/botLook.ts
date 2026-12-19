/**
 * Lets the advisors look at the pointer. One listener serves every character on the page and writes
 * two numbers (--lx and --ly, each from -1 to 1) that bot-avatar.css turns into movement.
 * Nothing runs on touch screens or when the visitor has asked for reduced motion.
 */
export interface Box { left: number; top: number; width: number; height: number }

const round = (x: number) => Math.round(x * 1000) / 1000

/** Where a character at `box` should look to face the point (x, y). A pointer close by pulls less, so small moves stay calm. */
export function lookAt(box: Box, x: number, y: number): [number, number] {
  if (!(box.width > 0) || !(box.height > 0)) return [0, 0]
  const dx = x - (box.left + box.width / 2)
  const dy = y - (box.top + box.height / 2)
  const far = Math.hypot(dx, dy)
  if (!far) return [0, 0]
  const pull = Math.min(1, far / (Math.max(box.width, box.height) * 1.6))
  return [round(dx / far * pull), round(dy / far * pull)]
}

const watched = new Set<HTMLElement>()
let frame = 0
let px = 0
let py = 0
let away = true
let stop: (() => void) | null = null

function paint() {
  frame = 0
  // Measure everything first, then write, so the browser lays the page out once.
  const items = [...watched]
  const looks = items.map(el => away ? [0, 0] : lookAt(el.getBoundingClientRect(), px, py))
  items.forEach((el, i) => {
    el.style.setProperty('--lx', String(looks[i][0]))
    el.style.setProperty('--ly', String(looks[i][1]))
  })
}

function queue() {
  if (!frame) frame = requestAnimationFrame(paint)
}

function start() {
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)')
  const still = window.matchMedia('(prefers-reduced-motion: reduce)')
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || !fine.matches || still.matches) return
    px = e.clientX
    py = e.clientY
    away = false
    queue()
  }
  const leave = () => { away = true; queue() }
  window.addEventListener('pointermove', move, { passive: true })
  document.documentElement.addEventListener('pointerleave', leave)
  window.addEventListener('blur', leave)
  return () => {
    window.removeEventListener('pointermove', move)
    document.documentElement.removeEventListener('pointerleave', leave)
    window.removeEventListener('blur', leave)
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    away = true
  }
}

/** Start following the pointer for one character. Returns the function that stops it. */
export function follow(el: HTMLElement): () => void {
  if (typeof window === 'undefined') return () => {}
  watched.add(el)
  stop ??= start()
  return () => {
    watched.delete(el)
    el.style.removeProperty('--lx')
    el.style.removeProperty('--ly')
    if (!watched.size && stop) { stop(); stop = null }
  }
}
