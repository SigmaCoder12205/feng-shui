// Custom dropdown menus. Two ways in:
// - `enhance(select)` dresses a native <select>. The select stays in the form, hidden, as the
//   source of truth: forms read it, `input`/`change` events still come from it, and code that sets
//   `select.value` calls `refresh()` afterwards. Options can carry `data-color` (a dot),
//   `data-hint` (a second line) and `data-short` (shorter text for the button).
// - `choose(anchor, options)` pops the same menu next to any button and resolves with the pick.
// All option text goes in through textContent, never HTML.
import { animate } from 'motion'
import { calm, exit, tactile } from './motion.ts'
import { freeze } from './kinetic.ts'

export interface Opt { value: string; text: string; hint?: string; color?: string; selected?: boolean }
interface Open { btn: HTMLElement; opts: Opt[]; pick: (o: Opt | undefined) => void; choice?: Opt }

const labels = new WeakMap<Element, () => void>()
let n = 0

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}) => Object.assign(document.createElement(tag), props)
const dot = (color: string) => { const i = el('i', { className: 'menu-dot' }); i.style.setProperty('--c', color); return i }

/** A popover listbox, wired once. Which options it shows and who hears the pick come per open. */
function makeList() {
  const list = el('div', { id: `menu-${++n}`, className: 'menu', tabIndex: -1 })
  list.popover = 'auto'
  list.dataset.lenisPrevent = '' // a long list scrolls itself, not the smooth-scrolled page under it
  list.setAttribute('role', 'listbox')
  const items = () => [...list.children] as HTMLElement[]
  let shown: Open | undefined // what the menu shows right now, and who hears the pick
  let active = -1
  const activate = (i: number) => {
    const all = items()
    if (!all.length) return
    active = (i + all.length) % all.length
    all.forEach((x, j) => x.classList.toggle('active', j === active))
    list.setAttribute('aria-activedescendant', all[active].id)
    all[active].scrollIntoView({ block: 'nearest' })
  }
  // The pick is reported when the menu has closed (see `toggle`), so every way out takes one path.
  const pick = (i: number) => {
    if (shown) shown.choice = shown.opts[i]
    list.hidePopover()
  }
  list.addEventListener('click', e => {
    const o = (e.target as HTMLElement).closest<HTMLElement>('[role=option]')
    if (o) pick(items().indexOf(o))
  })
  list.addEventListener('pointermove', e => {
    const o = (e.target as HTMLElement).closest<HTMLElement>('[role=option]')
    if (o && !o.classList.contains('active')) activate(items().indexOf(o))
  })
  let typed = '', typedAt = 0
  list.addEventListener('keydown', e => {
    const k = e.key
    if (k === 'ArrowDown' || k === 'ArrowUp') activate(active + (k === 'ArrowDown' ? 1 : -1))
    else if (k === 'Home' || k === 'End') activate(k === 'Home' ? 0 : -1)
    else if (k === 'Enter' || k === ' ') pick(active)
    else if (k === 'Tab') return void list.hidePopover()
    else if (k.length === 1) {
      // Typeahead: letters typed within half a second build one search.
      typed = (performance.now() - typedAt < 500 ? typed : '') + k.toLowerCase()
      typedAt = performance.now()
      const hit = shown?.opts.findIndex(o => o.text.toLowerCase().startsWith(typed)) ?? -1
      if (hit >= 0) activate(hit)
    } else return
    e.preventDefault()
  })
  // Closing is instant, so the next tap always lands; a frozen copy plays the fade on top.
  list.addEventListener('beforetoggle', e => {
    if ((e as ToggleEvent).newState !== 'closed') return
    shown?.btn.setAttribute('aria-expanded', 'false')
    if (calm.matches) return
    const copy = freeze(list)
    list.after(copy) // same container: inside a modal dialog it must stay in the dialog to be seen
    animate(copy, { opacity: 0, scale: 0.97 }, exit).then(() => copy.remove())
  })
  list.addEventListener('toggle', e => {
    if ((e as ToggleEvent).newState !== 'closed') return
    const s = shown
    shown = undefined
    // Focus goes back to the button, unless a click outside already put it somewhere else.
    const f = document.activeElement
    if (s && (!f || f === document.body || list.contains(f))) s.btn.focus({ preventScroll: true })
    s?.pick(s.choice)
  })
  const open = (btn: HTMLElement, opts: Opt[], onPick: Open['pick']) => {
    if (list.matches(':popover-open')) list.hidePopover()
    shown = { btn, opts, pick: onPick }
    list.setAttribute('aria-labelledby', btn.id || '')
    list.replaceChildren(...opts.map((o, i) => {
      const row = el('div', { id: `${list.id}-${i}` })
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(!!o.selected))
      const text = el('span', { className: 'menu-text' })
      text.append(el('b', { textContent: o.text }))
      if (o.hint) text.append(el('small', { textContent: o.hint }))
      row.append(...(o.color ? [dot(o.color)] : []), text)
      return row
    }))
    list.showPopover()
    // Under the button, or above it when the window runs out; kept inside the window sideways.
    const r = btn.getBoundingClientRect()
    list.style.minWidth = `${Math.max(r.width, 160)}px`
    const w = list.offsetWidth, h = list.offsetHeight
    const below = r.bottom + 6 + h <= innerHeight - 8 || r.top - 6 - h < 8
    list.style.left = `${Math.min(Math.max(8, r.left), innerWidth - w - 8)}px`
    list.style.top = `${below ? Math.min(r.bottom + 6, innerHeight - h - 8) : r.top - 6 - h}px`
    list.style.transformOrigin = below ? 'top left' : 'bottom left'
    btn.setAttribute('aria-expanded', 'true')
    activate(Math.max(0, opts.findIndex(o => o.selected)))
    list.focus({ preventScroll: true })
    if (calm.matches) animate(list, { opacity: [0, 1] }, { duration: 0.12 })
    else animate(list, { opacity: [0, 1], y: [below ? -6 : 6, 0], scale: [0.96, 1] }, tactile)
  }
  return { list, open }
}

/** Redraws an enhanced select's button after code changed its value or options. */
export const refresh = (sel: Element) => labels.get(sel)?.()

export function enhance(sel: HTMLSelectElement) {
  const btn = el('button', { type: 'button', className: `menu-btn ${sel.className}`, title: sel.title, id: `${sel.id || `sel-${++n}`}-btn` })
  const { list, open } = makeList()
  btn.setAttribute('aria-haspopup', 'listbox')
  btn.setAttribute('aria-expanded', 'false')
  btn.setAttribute('aria-controls', list.id)
  const aria = sel.getAttribute('aria-label')
  if (aria) btn.setAttribute('aria-label', aria)
  // The button goes first so a wrapping <label> points at it (its first labelable child).
  sel.before(btn)
  // The list sits after the <label>, not in it: a click inside a label would re-click the button.
  ;(sel.closest('label') ?? sel).after(list)
  sel.hidden = true
  const label = () => {
    const o = sel.selectedOptions[0]
    btn.replaceChildren(...(o?.dataset.color ? [dot(o.dataset.color)] : []), el('span', { textContent: o?.dataset.short ?? o?.text ?? '' }))
    btn.disabled = sel.disabled
  }
  labels.set(sel, label)
  label()
  const show = () => open(btn, [...sel.options].map(o => ({ value: o.value, text: o.text, hint: o.dataset.hint, color: o.dataset.color, selected: o.selected })), o => {
    if (!o || sel.value === o.value) return
    sel.value = o.value
    label()
    for (const type of ['input', 'change']) sel.dispatchEvent(new Event(type, { bubbles: true }))
  })
  btn.addEventListener('click', () => list.matches(':popover-open') ? list.hidePopover() : show())
  btn.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show() } })
  return btn
}

let shared: ReturnType<typeof makeList> | undefined
/** Pops a menu by `anchor` and resolves with the picked value, or undefined if dismissed. */
export function choose(anchor: HTMLElement, opts: Opt[]): Promise<string | undefined> {
  if (!shared) { shared = makeList(); document.body.append(shared.list) }
  const { open } = shared
  anchor.setAttribute('aria-haspopup', 'listbox')
  return new Promise(res => open(anchor, opts, o => res(o?.value)))
}
