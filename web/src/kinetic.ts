// The bold layer: headers that roll character by character, panels that morph out of the card
// that opened them, cards that tilt under the cursor, magnetic controls, a liquid tab pill and
// a little burst when something gets ticked off. Transforms and opacity only.
import { animate, stagger, type AnimationPlaybackControls } from 'motion'
import { calm, exit, fluid, tactile } from './motion.ts'

/** Overshoot spring for characters snapping into place. */
const roll = { type: 'spring', stiffness: 380, damping: 22 } as const

const chars = (s: string) => [...s].map(c => `<span class="ch">${c === ' ' ? '&nbsp;' : c.replace(/[&<>]/g, x => `&#${x.charCodeAt(0)};`)}</span>`).join('')

/** Sets `el`'s text. When it changes, old characters whip out and new ones roll in from the
 *  direction of travel (dir 1 = forward in time = up, -1 = back = down, 0 = a plain swap). */
export function kinetic(el: HTMLElement, text: string, dir = 0, quick = false) {
  if (el.dataset.text === text) return
  const old = el.dataset.text
  el.dataset.text = text
  el.setAttribute('aria-label', text)
  if (old === undefined || calm.matches || quick) { el.innerHTML = `<span class="kin" aria-hidden="true">${chars(text)}</span>`; return }
  el.querySelectorAll('.kin-out').forEach(n => n.remove())
  el.querySelector('.kin')?.classList.replace('kin', 'kin-out')
  el.insertAdjacentHTML('beforeend', `<span class="kin" aria-hidden="true">${chars(text)}</span>`)
  const d = dir || 1
  const out = el.querySelector('.kin-out')
  // Spread the HTMLCollections: Motion skips a live collection, leaving both words in place.
  if (out) animate([...out.children], { y: [0, `${-d * 110}%`], opacity: [1, 0] }, { ...exit, delay: stagger(0.008) }).then(() => out.remove())
  animate([...el.querySelector('.kin')!.children], { y: [`${d * 110}%`, 0] }, { ...roll, delay: stagger(0.025) })
}

// ---------- shared-element morph ----------
const box = (el: Element | DOMRect | null) => { const r = el instanceof DOMRect ? el : el?.getBoundingClientRect(); return r && r.width && r.height ? r : null }

/** Background grid sinks back while a panel is up. */
function depth(on: boolean) {
  if (calm.matches) return
  animate('#main', on ? { scale: 0.97, opacity: 0.55 } : { scale: 1, opacity: 1 }, fluid)
}

/** Grows `panel` (already shown and positioned) out of `from`, the exact card that opened it. */
export function morphOpen(panel: HTMLElement, from?: Element | DOMRect | null) {
  depth(true)
  if (calm.matches) return
  const a = box(from ?? null), b = box(panel)
  const kids = [...panel.children] as HTMLElement[]
  if (!a || !b) return void animate(panel, { opacity: [0, 1], scale: [0.96, 1], y: [8, 0] }, fluid)
  panel.style.transformOrigin = '0 0'
  animate(panel, { x: [a.left - b.left, 0], y: [a.top - b.top, 0], scaleX: [a.width / b.width, 1], scaleY: [a.height / b.height, 1], opacity: [0.6, 1] }, fluid)
  animate(kids, { opacity: [0, 1] }, { duration: 0.22, delay: 0.1 })
}

/** Shrinks `panel` back into `to` (found again after any re-render), then resolves. */
export async function morphClose(panel: HTMLElement, to?: Element | null) {
  depth(false)
  if (calm.matches) return
  const a = box(to ?? null), b = box(panel)
  const kids = [...panel.children] as HTMLElement[]
  animate(kids, { opacity: 0 }, { duration: 0.1 })
  if (!a || !b) return void await animate(panel, { opacity: 0, scale: 0.97 }, exit)
  panel.style.transformOrigin = '0 0'
  await animate(panel, { x: a.left - b.left, y: a.top - b.top, scaleX: a.width / b.width, scaleY: a.height / b.height, opacity: 0.4 },
    { type: 'spring', stiffness: 460, damping: 40 })
}
/** Clears what a morph left on the panel so the next open starts clean. */
export function morphReset(panel: HTMLElement) {
  panel.style.transform = panel.style.opacity = panel.style.transformOrigin = ''
  for (const k of panel.children as HTMLCollectionOf<HTMLElement>) k.style.opacity = ''
}

/** An inert, fixed copy of a panel exactly where it sits now, typed values and all. */
export function freeze(panel: HTMLElement) {
  const r = panel.getBoundingClientRect()
  const copy = panel.cloneNode(true) as HTMLElement
  for (const x of [copy, ...copy.querySelectorAll('[id]')]) x.removeAttribute('id')
  copy.removeAttribute('popover')
  copy.inert = true
  const from = panel.querySelectorAll<HTMLInputElement>('input, select, textarea'), to = copy.querySelectorAll<HTMLInputElement>('input, select, textarea')
  from.forEach((x, i) => { to[i].value = x.value; to[i].checked = x.checked })
  Object.assign(copy.style, { position: 'fixed', inset: 'auto', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '60' })
  if (calm.matches) copy.hidden = true
  document.body.append(copy)
  return copy
}

// ---------- tilt, sheen and magnetic pull (mouse only) ----------
const MAGNETS = '.today-btn, .send, .views, .nav .icon-btn, .dock-btn, .page-back'
let tilted: HTMLElement | null = null

function tilt(el: HTMLElement | null, x: number, y: number, r = el?.getBoundingClientRect()) {
  if (tilted && tilted !== el) for (const p of ['--rx', '--ry']) tilted.style.removeProperty(p)
  tilted = el
  if (!el || !r) return
  const px = (x - r.left) / r.width - 0.5, py = (y - r.top) / r.height - 0.5
  // Tall or wide cards tilt less, so their far edges never swing far.
  const maxX = Math.min(7, 900 / r.height), maxY = Math.min(7, 1400 / r.width)
  el.style.setProperty('--rx', `${(-py * maxX).toFixed(2)}deg`)
  el.style.setProperty('--ry', `${(px * maxY).toFixed(2)}deg`)
  el.style.setProperty('--mx', `${x - r.left}px`)
  el.style.setProperty('--my', `${y - r.top}px`)
}

// Magnetic pull. A smoothstep falloff over RANGE px from the control's edge: full pull on the
// control, easing to nothing at the edge of the range, so there's no step where the pull kicks
// in. Small controls move less (6% of their short side, at most 5px), so icons stay crisp.
// ponytail: the return is a CSS transition with overshoot standing in for the `tactile` spring;
// a Motion spring per control per frame costs more than it gives back.
const RANGE = 36, PULL = 0.18
function magnets(x: number, y: number) {
  // All reads, then all writes: one layout per frame however many controls there are.
  const els = [...document.querySelectorAll<HTMLElement>(MAGNETS)].filter(el => !el.matches(':disabled'))
  const boxes = els.map(el => el.getBoundingClientRect())
  els.forEach((el, i) => {
    const r = boxes[i]
    // Distance from the pointer to the control's edge; inside it counts as zero.
    const d = r.width ? Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)) : RANGE
    if (d >= RANGE) { if (el.style.translate) { el.style.translate = ''; el.classList.remove('pulled') } return }
    const t = d / RANGE, w = 1 - t * t * (3 - 2 * t)
    const cap = el.matches('.views') ? 2 : Math.min(5, Math.min(r.width, r.height) * 0.06)
    const clamp = (v: number) => Math.max(-cap, Math.min(cap, v * PULL * w))
    el.classList.add('pulled')
    el.style.translate = `${clamp(x - (r.left + r.width / 2)).toFixed(1)}px ${clamp(y - (r.top + r.height / 2)).toFixed(1)}px`
  })
}

const fine = matchMedia('(hover: hover) and (pointer: fine)')
/** Puts every tilted card and pulled control back. */
export const settleFx = () => { tilt(null, 0, 0); magnets(-1e4, -1e4) }

/** `busy` is true while something else owns the pointer (a drag, a scroll); the effects rest then. */
export function startPointerFx(busy: () => boolean) {
  let frame = 0, last: PointerEvent | null = null
  document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !fine.matches) return
    last = e
    frame ||= requestAnimationFrame(() => {
      frame = 0
      // Held button, a text selection in progress, reduced motion or a drag/scroll: no pull, no
      // tilt, so nothing slides out from under the cursor while it's doing real work.
      if (calm.matches || busy() || last!.buttons || !document.getSelection()?.isCollapsed) return settleFx()
      const t = last!.target as HTMLElement, { clientX: x, clientY: y } = last!
      const card = t.closest<HTMLElement>('.block')?.querySelector<HTMLElement>('.b-body') ?? t.closest<HTMLElement>('.cell')
      const box = card?.getBoundingClientRect() // read before magnets() starts writing
      magnets(x, y)
      tilt(card, x, y, box)
    })
  })
  document.addEventListener('pointerleave', settleFx)
  calm.addEventListener('change', settleFx)
}

// ---------- liquid tab pill ----------
// The pill is a clipped layer across the whole switcher. The edge leading the move runs on a
// stiff spring and the trailing edge on a loose one, so the pill stretches as it travels and
// snaps back together on arrival: squash and stretch from real velocity, not a fixed keyframe.
let edges = { l: 0, r: 0 }, runs: AnimationPlaybackControls[] = []
export function liquidInk(ink: HTMLElement, btn: HTMLElement, wrap: HTMLElement) {
  const w = wrap.clientWidth - 6
  const to = { l: btn.offsetLeft - 3, r: w - (btn.offsetLeft - 3 + btn.offsetWidth) }
  const paint = () => { ink.style.clipPath = `inset(0 ${edges.r}px 0 ${edges.l}px round 8px)` }
  runs.forEach(r => r.stop())
  if (calm.matches || !ink.style.clipPath) { edges = to; return paint() }
  const right = to.l > edges.l
  const lead = { type: 'spring', stiffness: 700, damping: 38 } as const
  const tail = { type: 'spring', stiffness: 240, damping: 24 } as const
  runs = [
    animate(edges.l, to.l, { ...(right ? tail : lead), onUpdate: v => { edges.l = v; paint() } }),
    animate(edges.r, to.r, { ...(right ? lead : tail), onUpdate: v => { edges.r = v; paint() } }),
  ]
}

// ---------- completion burst ----------
export function burst(at: Element, color: string, card?: Element | null) {
  if (calm.matches) return
  animate(at, { scale: [0.3, 1] }, { type: 'spring', stiffness: 520, damping: 11 })
  if (card) animate(card, { scale: [1.035, 1] }, tactile)
  const r = at.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.random() * 0.4, dist = 16 + Math.random() * 12
    const s = document.createElement('i')
    s.className = 'spark'
    s.style.cssText = `left:${cx}px;top:${cy}px;background:${color}`
    document.body.append(s)
    animate(s, { x: [0, Math.cos(a) * dist], y: [0, Math.sin(a) * dist], scale: [1, 0], opacity: [1, 0] },
      { duration: 0.5, ease: [0.22, 1, 0.36, 1] }).then(() => s.remove())
  }
}
