import '@fontsource-variable/plus-jakarta-sans'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/bricolage-grotesque/opsz.css' // optical sizes: tighter, punchier cuts at heading sizes
import { animate, stagger } from 'motion'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { calm, exit, fluid, tactile } from './motion.ts'
import { calendarTexts, importWindow, parseIcs } from './ics.ts'
import { burst, freeze, kinetic, liquidInk, morphClose, morphOpen, morphReset, settleFx, startPointerFx } from './kinetic.ts'
import { choose, enhance, refresh } from './menu.ts'
import { fit, gaps } from './gaps.ts'
import './style.css'
import tokens from '../../shared/tokens.json'
import { delay, MIN_LENGTH, type Answer, type Mode } from './shift.ts'
import type { Status } from './sync.ts'
import { merge } from './merge.ts'

interface Block {
  id: string; date: string; start: number; end: number; mode: Mode
  title: string; cat: string; approx: boolean; tbd: boolean; todo: boolean; done: boolean; skipped: boolean
  note?: string
  src?: string // where an imported event came from, so importing again doesn't duplicate it
}
interface Task { id: string; title: string; cat: string; dur: number; done: boolean }
interface Cat { id: string; name: string; color: string }
type Theme = keyof typeof tokens.themes
interface Settings { remind?: number; dayStart: number; dayEnd: number; theme: Theme; accent: string; hidden?: string[]; railClosed?: boolean; seenGuide?: boolean }
type Slot = Pick<Block, 'title' | 'cat' | 'start' | 'end' | 'mode' | 'note'>
interface Data { blocks: Block[]; tasks: Task[]; cats: Cat[]; settings: Settings; copied?: { from: string; items: Slot[] }; updated?: number; gone?: Record<string, number> }
type View = 'day' | 'week' | 'month' | 'year'
type Page = 'settings' | 'account'

const KEY = 'fengshui:v1'
const HOUR = 80 // px per hour on the timeline
const SNAP = 5 // minutes
const DURS = [15, 30, 45, 60, 90, 120]
// The usual lengths plus `m`, so a typed length like 1h 20m can still show as picked.
const dursWith = (m: number) => [...new Set([...DURS, m])].sort((a, b) => a - b)

// ---------- helpers ----------
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const iso = (d: Date) => d.toLocaleDateString('en-CA')
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const weekStart = (d: Date) => addDays(d, -((d.getDay() + 6) % 7)) // Monday
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
const clock = (m: number) => new Date(2000, 0, 1, 0, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const fromHhmm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
const snap = (m: number, to = SNAP) => Math.round(m / to) * to
const span = (m: number) => m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
const px = (m: number) => m / 60 * HOUR
const weekNo = (d: Date) => { // ISO 8601: the week containing Thursday decides the year
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7)
}
// Plain words for the three late-running modes, as people see them on blocks.
const MODE_LABEL: Record<Mode, string> = { shift: 'Flexible', pinned: 'Fixed', ask: 'Asks me' }
const MODE_HINT: Record<Mode, string> = {
  shift: 'Moves later on its own if something before it runs over',
  pinned: 'Stays at this time, even if things run over',
  ask: 'Asks you what to do if something before it runs over',
}

// ---------- motion ----------
// New view content arrives from the direction you moved; a month ripples in cell by cell.
function enter(dir: number, fast = false) {
  const els = [...$('#main').children] as HTMLElement[]
  if (calm.matches) return void animate(els, { opacity: [0, 1] }, { duration: 0.12 })
  if (fast) return void animate(els, { opacity: [0.6, 1], x: [dir * 10, 0] }, { duration: 0.16, ease: [0.22, 1, 0.36, 1] })
  // The cell-by-cell ripple greets the month when you open it; paging months slides it as one piece.
  if (view === 'month' && !dir) {
    animate(els, { opacity: [0, 1], x: [dir * 24, 0] }, fluid)
    const cells = [...document.querySelectorAll<HTMLElement>('.cells > .cell')]
    // Hand the transform back to CSS afterwards: it carries the cursor tilt.
    return void animate(cells, { opacity: [0, 1], y: [8, 0] }, { ...tactile, delay: stagger(0.015) })
      .then(() => { for (const c of cells) c.style.transform = '' })
  }
  animate(els, { opacity: [0, 1], x: [dir * 32, 0], y: [dir ? 0 : 6, 0] }, fluid)
}

// FLIP: blocks that moved (running late, start next, drag, a filter) glide to their new place
// instead of jumping, and ones that just appeared grow in.
const FLIPPED = '.block[data-id], .chip-ev[data-id]'
function withFlip(fn: () => void) {
  const before = new Map([...document.querySelectorAll<HTMLElement>(FLIPPED)].map(el => [el.dataset.id!, el.getBoundingClientRect()]))
  fn()
  if (calm.matches) return
  // Measure every element first, then start animations, so the browser lays out once.
  const after = [...document.querySelectorAll<HTMLElement>(FLIPPED)].map(el => [el, before.get(el.dataset.id!), el.getBoundingClientRect()] as const)
  for (const [el, a, b] of after) {
    if (!a) { if (before.size) animate(el, { opacity: [0, 1], scale: [0.94, 1] }, tactile); continue }
    const dx = a.left - b.left, dy = a.top - b.top
    if (Math.abs(dx) + Math.abs(dy) > 1) animate(el, { x: [dx, 0], y: [dy, 0] }, fluid)
  }
}

const moveInk = () => liquidInk($('.views-ink'), $(`.views [data-view="${view}"]`), $('.views'))

// Dialogs morph out of the exact card that opened them and back into it when they close.
// The card is looked up again on close, since the calendar may have re-rendered meanwhile.
const origins = new WeakMap<HTMLElement, string | null>()
function originOf(from?: Element | DOMRect | null) {
  if (!(from instanceof HTMLElement)) return null
  const { id, edit, day } = from.dataset
  return id || edit ? `#main .block[data-id="${id || edit}"], #main .chip-ev[data-id="${id || edit}"]` : day ? `#main .cell[data-day="${day}"]` : null
}
function openDialog(d: HTMLDialogElement, from?: Element | DOMRect | null) {
  d.returnValue = ''
  morphReset(d)
  d.showModal()
  origins.set(d, originOf(from))
  morphOpen(d, from)
}
// Closing is instant, so the page answers the very next tap; a frozen copy of the panel plays
// the shrink back into its card on top.
function closeDialog(d: HTMLDialogElement, value: string) {
  const sel = origins.get(d)
  const copy = freeze(d)
  d.close(value)
  morphReset(d)
  morphClose(copy, sel ? document.querySelector(sel) : null).then(() => copy.remove())
}
// Dialog forms and Escape close through the animation instead of snapping shut.
for (const d of document.querySelectorAll('dialog')) {
  d.querySelector('form')!.addEventListener('submit', e => {
    e.preventDefault()
    closeDialog(d, ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? '')
  })
  d.addEventListener('cancel', e => { e.preventDefault(); closeDialog(d, '') })
}

// Tactile press on everything you can press: springs down, then back on release.
// Big surfaces (blocks, month days) give less, so they compress rather than shrink.
document.addEventListener('pointerdown', e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button:not(:disabled):not(.cell), .task, .block, label:has(> input[type=checkbox])')
  if (!b || calm.matches || b.matches('.lifted') || (e.target as HTMLElement).matches('.grip, .tick')) return
  animate(b, { scale: b.matches('.block, .cell') ? 0.985 : 0.96 }, tactile)
  const up = () => { animate(b, { scale: 1 }, tactile); removeEventListener('pointerup', up); removeEventListener('pointercancel', up) }
  addEventListener('pointerup', up)
  addEventListener('pointercancel', up)
})

// ---------- data ----------
function seed(): Data {
  const date = iso(new Date())
  const b = (title: string, cat: string, s: string, e: string, extra: Partial<Block> = {}): Block => ({
    id: `sample-${uid()}`, date, start: fromHhmm(s), end: fromHhmm(e), mode: 'shift', title, cat,
    approx: false, tbd: false, todo: false, done: false, skipped: false, ...extra,
  })
  return {
    cats: structuredClone(tokens.categories),
    blocks: [
      b('Wake up', 'routine', '07:00', '07:10'),
      b('Get ready for work', 'routine', '07:10', '07:40', { approx: true }),
      b('Get to work', 'travel', '07:51', '08:40'),
      b('Work', 'work', '08:50', '15:15', { note: 'Leave on time if you can.' }),
      b('Head home, or out with mates', 'social', '15:15', '16:30', { approx: true, tbd: true, mode: 'ask' }),
    ],
    tasks: [
      { id: `sample-${uid()}`, title: 'Pick up groceries', cat: 'routine', dur: 30, done: false },
      { id: `sample-${uid()}`, title: 'Gym', cat: 'health', dur: 60, done: false },
    ],
    settings: { dayStart: 6, dayEnd: 23, theme: 'fengshui', accent: '' },
  }
}

function load(): Data {
  try { const d = JSON.parse(localStorage.getItem(KEY) ?? ''); if (d?.blocks) return d } catch { /* first run */ }
  return seed()
}

let data = load()
// Accounts and sync (Supabase, most of the download) load in their own file after the calendar
// has drawn, so the app opens at full speed and works offline without them.
const auth = import('./sync.ts')
let sync: { changed(): void; signOut(): Promise<void> } | undefined
const save = () => {
  data.updated = Date.now()
  // Storage full (a huge import) must not stop the change reaching the screen or the account.
  try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { console.warn('Feng Shui: this device’s storage is full; changes still sync to your account.') }
  sync?.changed()
}
const commit = () => { save(); withFlip(render) }
// Remember deletions so a device that still has the item can't bring it back through sync.
const bury = (id: string) => { (data.gone ??= {})[id] = Date.now() }
const find = (id: string) => data.blocks.find(b => b.id === id)!
const cat = (id: string): Cat => {
  const c = data.cats.find(c => c.id === id)
  // colour lands in style attributes, so only accept plain hex
  return c && /^#[0-9a-f]{6}$/i.test(c.color) ? c : { id, name: c?.name ?? '', color: '#8D95A8' }
}
const shown = (b: Block) => !data.settings.hidden?.includes(b.cat)
const blocksOn = (date: string) => data.blocks.filter(b => b.date === date && shown(b)).sort((a, b) => a.start - b.start)

// ---------- state ----------
let view: View = 'day'
let cursor = new Date()
let miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
let range = { from: 6, to: 23 } // hours shown on the current timeline
let armed: string | null = null // task picked up by tap, waiting to be placed
let navDir = 0 // direction of the current move through time, for the header roll
let page: Page | null = null // Settings or Account, shown in place of the calendar
// Tapping through days quickly: within this window each step skips the big transitions and just
// swaps, so the app keeps up with the finger instead of queueing animations.
let lastNav = 0, navQuick = false
const rapid = () => performance.now() - lastNav < 450

// Weighted, inertial scrolling for the timeline and the task list. Touch keeps the phone's own
// momentum. The hour labels lean with scroll speed, so fast scrolling has a feel to it.
let measuring = 0
// Lenis re-reads the scroll height; doing that mid-render forces an extra layout, so wait a frame.
const remeasure = () => { measuring ||= requestAnimationFrame(() => { measuring = 0; lenis.resize() }) }
// Lenis honours prefers-reduced-motion by itself, live: smoothing off, scrollTo jumps.
const lenis = new Lenis({ wrapper: $('#main'), content: $('#main'), autoRaf: true, lerp: 0.12 })
const poolLenis = new Lenis({ wrapper: $('#pool'), content: $('#pool'), autoRaf: true, lerp: 0.12 })
lenis.on('scroll', ({ velocity }: Lenis) => {
  if (document.querySelector('.pulled')) settleFx() // scrolling: magnets let go
  const g = document.querySelector<HTMLElement>('#main .gutter')
  if (g && !calm.matches) g.style.transform = velocity ? `skewY(${Math.max(-4, Math.min(4, velocity * 0.12)).toFixed(2)}deg)` : ''
})
let draft = { dur: 30, cat: data.cats[0]?.id ?? 'routine' } // quick-add chips

// ---------- theme ----------
function applyTheme() {
  const t = tokens.themes[data.settings.theme] ?? tokens.themes.fengshui
  const s = document.documentElement.style
  for (const [k, v] of Object.entries(t)) s.setProperty(`--${k}`, v)
  if (data.settings.accent) s.setProperty('--accent', data.settings.accent)
  document.documentElement.dataset.theme = data.settings.theme
  document.body.classList.toggle('rail-closed', !!data.settings.railClosed)
  $('meta[name=theme-color]').setAttribute('content', t.bg)
}

// ---------- render ----------
function render() {
  const main = $('#main')
  main.className = `view-${view}`
  main.innerHTML =
    view === 'day' ? timeline([cursor]) :
    view === 'week' ? timeline(Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i))) :
    view === 'month' ? month() : year()
  remeasure()
  renderHeader()
  renderDock()
  renderPool()
  renderRail()
  poolLenis.resize()
}

function renderHeader() {
  const ws = weekStart(cursor), we = addDays(ws, 6)
  const opt = (o: Intl.DateTimeFormatOptions, d = cursor) => d.toLocaleDateString([], o)
  const [num, top, sub] =
    page === 'settings' ? ['', 'Settings', 'Make it yours'] :
    page === 'account' ? ['', 'Account', 'Your calendar on every device'] :
    view === 'day' ? [String(cursor.getDate()).padStart(2, '0'), opt({ weekday: 'long' }), opt({ month: 'long', year: 'numeric' })] :
    view === 'week' ? [`W${weekNo(ws)}`, iso(ws) === iso(weekStart(new Date())) ? 'This week' : `Week of ${opt({ day: 'numeric', month: 'short' }, ws)}`, opt({ month: 'long', year: 'numeric' }, we)] :
    view === 'month' ? [opt({ month: 'short' }), opt({ month: 'long' }), String(cursor.getFullYear())] :
    [String(cursor.getFullYear()).slice(2), String(cursor.getFullYear()), `${data.blocks.filter(b => b.date.startsWith(`${cursor.getFullYear()}-`)).length} planned`]
  const title = $('#title')
  // In day view the header opens this day's quick menu (add, copy, paste).
  const dayMenu = view === 'day' && !page
  if (dayMenu) Object.assign(title.dataset, { day: iso(cursor) }); else delete title.dataset.day
  title.tabIndex = dayMenu ? 0 : -1
  title.title = dayMenu ? 'Tap to add, copy or paste this day' : ''
  title.setAttribute('role', dayMenu ? 'button' : 'heading')
  if (!title.firstChild) title.innerHTML = '<span class="num"></span><span class="sub"><b></b><span></span></span>'
  kinetic(title.querySelector('.num')!, num, navDir, navQuick)
  kinetic(title.querySelector('.sub b')!, top, navDir, navQuick)
  kinetic(title.querySelector('.sub > span')!, sub, navDir, navQuick)
  document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)))
  $('#pool-toggle').textContent = `Tasks ${data.tasks.filter(t => !t.done).length}`
  if (!page) moveInk() // the tabs are hidden on a page; measuring them there would throw the pill off
}

function timeline(days: Date[]) {
  const dates = days.map(iso)
  const bs = data.blocks.filter(b => dates.includes(b.date) && shown(b))
  const { dayStart, dayEnd } = data.settings
  const from = Math.min(dayStart, ...bs.map(b => Math.floor(b.start / 60)))
  const to = Math.min(24, Math.max(dayEnd, ...bs.map(b => Math.ceil(b.end / 60))))
  range = { from, to }
  const today = iso(new Date())
  const heads = days.length > 1 ? `<div class="col-heads">${days.map(d => {
    const n = blocksOn(iso(d)).length
    return `<button class="col-head${iso(d) === today ? ' is-today' : ''}" data-goto="${iso(d)}">
      <span>${d.toLocaleDateString([], { weekday: 'short' })}</span><b>${d.getDate()}</b>
      <i class="dots">${'<em></em>'.repeat(Math.min(n, 4))}</i>
    </button>`
  }).join('')}</div>` : ''
  const lines = Array.from({ length: to - from }, (_, i) =>
    `<i class="hr" style="top:${px(i * 60)}px"></i><i class="half" style="top:${px(i * 60 + 30)}px"></i>`).join('')
  return `${heads}
  <div class="grid" style="--cols:${days.length};height:${px((to - from) * 60)}px">
    <div class="lines" aria-hidden="true">${lines}</div>
    <div class="gutter">${Array.from({ length: to - from }, (_, i) =>
      `<span style="top:${px(i * 60)}px">${hourLabel(from + i)}</span>`).join('')}</div>
    ${dates.map(d => column(d, bs.filter(b => b.date === d), d === today, days.length === 1)).join('')}
  </div>${days.length === 1 ? summary(dates[0]) : ''}`
}

const PIN = '<svg class="pin" viewBox="0 0 16 16" aria-label="Fixed time"><path d="M10 1l5 5-2 1-3 3 .5 3.5L9 15 6 12l-4 4-1-1 4-4-3-3 1.5-1.5L6 7l3-3z"/></svg>'
// Every block says how it reacts to lateness, even when too small for the mode label.
const GLYPH: Record<Mode, string> = {
  pinned: PIN,
  ask: '<svg class="pin glyph" viewBox="0 0 16 16" aria-label="Asks you"><path d="M6 6a2 2 0 1 1 3 1.7c-.6.4-1 .8-1 1.6M8 12v.01"/></svg>',
  shift: '<svg class="pin glyph" viewBox="0 0 16 16" aria-label="Flexible"><path d="M8 3.5v8M4.5 8.5 8 12l3.5-3.5"/></svg>',
}

// Under the day: how much open time is left and where, each gap one tap from holding a task.
function summary(date: string) {
  const bs = data.blocks.filter(b => b.date === date)
  const isToday = date === iso(new Date())
  const free = gaps(bs, dayFrom(date), data.settings.dayEnd * 60).filter(([s, e]) => e - s >= 15)
  const total = free.reduce((n, [s, e]) => n + e - s, 0)
  const planned = bs.filter(b => !b.skipped).length, done = bs.filter(b => b.done).length, skipped = bs.length - planned
  const facts = [planned && `${planned} planned`, done && `${done} done`, skipped && `${skipped} skipped`].filter(Boolean).join(' · ')
  const open = data.tasks.filter(t => !t.done)
  return `<section class="summary" aria-label="Open time">
    <header><h2>${isToday ? 'Rest of today' : 'Open time'}</h2><p>${total ? `<b>${span(total)}</b> free` : '<b>Fully booked</b>'}${facts ? ` · ${facts}` : ''}</p></header>
    ${free.length ? `<ul class="gaps">${free.map(([s, e]) => `<li>
      <span class="b-time">${clock(s)} – ${clock(e)}</span><em>${span(e - s)}</em>
      ${open.some(t => t.dur <= e - s) ? `<button class="gap-fit" data-gap="${s}" data-len="${e - s}" data-date="${date}">Fit a task</button>` : ''}
    </li>`).join('')}</ul>` : `<p class="empty">No open time left${isToday ? ' today' : ''}. Running over? The dock shifts your flexible plans.</p>`}
  </section>`
}
// Free time starts at the day's start, or now if that's later today (rounded to 5 minutes).
const dayFrom = (date: string) => Math.max(data.settings.dayStart * 60, date === iso(new Date()) ? Math.ceil(nowMin() / 5) * 5 : 0)

function column(date: string, bs: Block[], isToday: boolean, single = false) {
  const pos = lanes(bs)
  const base = range.from * 60
  const n = nowMin()
  return `<div class="col" data-date="${date}">
    ${bs.map(b => {
      const p = pos.get(b.id)!
      const len = b.end - b.start
      const size = len < 25 ? 'pill' : len < 60 ? 'compact' : 'rich'
      const isLive = isToday && !b.skipped && b.start <= n && n < b.end
      const cls = ['block', size, b.approx && 'approx', b.tbd && 'tbd', b.done && 'done', b.skipped && 'skipped', isLive && 'live'].filter(Boolean).join(' ')
      const prog = Math.round((n - b.start) / len * 100)
      const title = `<strong>${esc(b.title) || 'Open time'}</strong>`
      const time = `<span class="b-time">${b.approx ? '~' : ''}${clock(b.start)} – ${b.approx ? '~' : ''}${clock(b.end)}</span>`
      const status = b.tbd ? '<span class="status">Undecided</span>' : isLive ? '<span class="status live-pill">Now</span>' : ''
      const tick = b.todo ? `<input type="checkbox" class="tick" ${b.done ? 'checked' : ''} aria-label="Done">` : ''
      const body =
        size === 'pill' ? `<div class="b-row">${tick}${title}${time}</div>` :
        size === 'compact' ? (len < 45 ? `<div class="b-row">${tick}${title}${status}${time}</div>` : `<div class="b-row">${tick}${title}${status}</div>${time}`) :
        `<div class="b-row">${tick}${title}${status}<span class="badge">${span(len)}</span></div>${time}
         ${len < 75 ? '' : `<div class="b-foot">${b.note && len >= 105 ? `<p class="note">${esc(b.note)}</p>` : ''}<span class="meta"><span class="mode m-${b.mode}" title="${MODE_HINT[b.mode]}">${MODE_LABEL[b.mode]}</span>${esc(cat(b.cat).name)}</span></div>`}`
      return `<div class="${cls}" data-id="${b.id}" data-cat="${b.cat}" title="${esc(b.title) || 'Open time'}, ${MODE_LABEL[b.mode].toLowerCase()}. Click to edit, drag to move." style="--c:${cat(b.cat).color};--p:${prog}%;top:${px(b.start - base)}px;height:${px(len)}px;left:${p.lane / p.of * 100}%;width:${100 / p.of}%">
        <div class="b-body">${body}</div>
        ${size !== 'rich' || len < 75 ? GLYPH[b.mode] : ''}
        <i class="grip" aria-hidden="true"></i>
      </div>`
    }).join('')}
    ${single && !bs.length ? `<p class="day-empty" style="top:${px(Math.max(isToday ? n : 0, data.settings.dayStart * 60) - base) + 24}px">Nothing planned. Tap any time to add a plan.</p>` : ''}
    ${isToday && n >= base && n < range.to * 60 ? `<div class="now" style="top:${px(n - base)}px"><span>${clock(n)}</span></div>` : ''}
  </div>`
}

// Overlapping blocks sit side by side in lanes. Short blocks claim their drawn height (a pill is
// taller than ten minutes), so a pill never hides under the block that follows it.
const PILL_MIN = 26 / HOUR * 60
function lanes(bs: Block[]) {
  const pos = new Map<string, { lane: number; of: number }>()
  let group: Block[] = [], ends: number[] = [], groupEnd = -1
  const flush = () => { for (const b of group) pos.get(b.id)!.of = ends.length; group = []; ends = [] }
  for (const b of [...bs].sort((a, b) => a.start - b.start)) {
    if (b.start >= groupEnd) flush()
    let lane = ends.findIndex(e => e <= b.start)
    if (lane < 0) lane = ends.push(0) - 1
    const end = Math.max(b.end, b.start + PILL_MIN)
    ends[lane] = end
    pos.set(b.id, { lane, of: 0 })
    group.push(b)
    groupEnd = Math.max(groupEnd, end)
  }
  flush()
  return pos
}

function month() {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const start = weekStart(first)
  const today = iso(new Date())
  const dow = Array.from({ length: 7 }, (_, i) => `<span>${addDays(start, i).toLocaleDateString([], { weekday: 'short' })}</span>`)
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i), k = iso(d)
    const bs = blocksOn(k).filter(b => !b.skipped)
    return `<button class="cell${d.getMonth() !== first.getMonth() ? ' out' : ''}${k === today ? ' is-today' : ''}" data-day="${k}" aria-haspopup="dialog" aria-label="${d.toDateString()}, ${bs.length} planned">
      <b>${d.getDate()}</b>
      ${bs.slice(0, 3).map(b => `<span class="chip-ev" data-id="${b.id}" data-cat="${b.cat}" title="${clock(b.start)} – ${clock(b.end)}" style="--c:${cat(b.cat).color}"><i></i>${esc(b.title) || 'Open time'}</span>`).join('')}
      ${bs.length > 3 ? `<span class="more">+${bs.length - 3} more</span>` : ''}
    </button>`
  })
  return `<div class="month"><div class="dow">${dow.join('')}</div><div class="cells">${cells.join('')}</div></div>`
}

function year() {
  const y = cursor.getFullYear(), today = iso(new Date())
  const counts = new Map<string, number>()
  for (const b of data.blocks) if (b.date.startsWith(`${y}-`) && !b.skipped && shown(b)) counts.set(b.date, (counts.get(b.date) ?? 0) + 1)
  return `<div class="year">${Array.from({ length: 12 }, (_, m) => {
    const first = new Date(y, m, 1), start = weekStart(first)
    const days = Array.from({ length: 42 }, (_, i) => addDays(start, i)).map(d => {
      if (d.getMonth() !== m) return '<span></span>'
      const k = iso(d), n = counts.get(k) ?? 0
      return `<button data-goto="${k}" class="${k === today ? 'is-today' : ''}" style="--n:${Math.min(n, 6) / 6}" aria-label="${d.toDateString()}, ${n} planned">${d.getDate()}</button>`
    })
    return `<section class="mini"><button class="mini-title" data-month="${m}">${first.toLocaleDateString([], { month: 'long' })}</button><div class="mini-grid">${days.join('')}</div></section>`
  }).join('')}</div>`
}

function renderRail() {
  const first = miniMonth, start = weekStart(first)
  const today = iso(new Date()), sel = iso(cursor)
  $('#mini-title').textContent = first.toLocaleDateString([], { month: 'long', year: 'numeric' })
  $('#mini-grid').innerHTML =
    Array.from({ length: 7 }, (_, i) => `<span class="dow-s">${addDays(start, i).toLocaleDateString([], { weekday: 'narrow' })}</span>`).join('') +
    Array.from({ length: 42 }, (_, i) => {
      const d = addDays(start, i), k = iso(d)
      const busy = data.blocks.some(b => b.date === k && shown(b))
      return `<button data-goto="${k}" class="${[d.getMonth() !== first.getMonth() && 'out', k === today && 'is-today', k === sel && 'is-sel', busy && 'busy'].filter(Boolean).join(' ')}" aria-label="${d.toDateString()}">${d.getDate()}</button>`
    }).join('')
  const hidden = data.settings.hidden ?? []
  $('#legend').innerHTML = data.cats.map(c => {
    const n = data.blocks.filter(b => b.cat === c.id && b.date === sel).length
    return `<li><button data-filter="${c.id}" aria-pressed="${!hidden.includes(c.id)}" style="--c:${cat(c.id).color}">
      <i class="sw"></i><span>${esc(c.name)}</span><em>${n || ''}</em></button></li>`
  }).join('')
}

function live() {
  const n = nowMin()
  const bs = blocksOn(iso(new Date())).filter(b => !b.skipped)
  return { cur: bs.find(b => b.start <= n && n < b.end), next: bs.find(b => b.start > n) }
}

function renderDock() {
  const { cur, next } = live()
  const name = (b: Block) => `<b>${esc(b.title) || 'open time'}</b>`
  const left = cur ? cur.end - nowMin() : 0
  $('#dock').innerHTML = `
    ${cur ? `<i class="progress" style="--c:${cat(cur.cat).color};--p:${(nowMin() - cur.start) / (cur.end - cur.start) * 100}%"></i>` : ''}
    <p class="dock-text">${cur ? `<i class="dot" style="--c:${cat(cur.cat).color}"></i>` : ''}<span>${
      cur ? `${name(cur)} <em>${span(left)} left</em>` :
      next ? `Free until <em>${clock(next.start)}</em>` : 'Nothing else today'}</span></p>
    <i class="sep"></i>
    <div class="late" role="group" aria-label="Running late: push your flexible plans back">
      <span title="Push your flexible plans back">Running late?</span>${[5, 10, 15].map(m => `<button data-late="${m}" title="${cur ? `Push the rest of today back ${m} minutes` : 'Works while something is happening'}" ${cur ? '' : 'disabled'}>+${m}m</button>`).join('')}<button data-late-more title="Push back by more" ${cur ? '' : 'disabled'}>More</button>
    </div>
    <i class="sep"></i>
    <button data-act="next" class="dock-btn" title="Finish what’s on now and start the next thing" ${next ? '' : 'disabled'}>Start next now</button>
    <button data-act="skip" class="dock-btn" title="Skip ${cur ? "what’s on now" : 'the next thing'}" ${cur || next ? '' : 'disabled'}>Skip</button>`
}

function renderPool() {
  const open = data.tasks.filter(t => !t.done), done = data.tasks.filter(t => t.done)
  const row = (t: Task) => `
    <li class="task${t.done ? ' done' : ''}${armed === t.id ? ' armed' : ''}" draggable="true" data-task="${t.id}" style="--c:${cat(t.cat).color}">
      <input type="checkbox" ${t.done ? 'checked' : ''} aria-label="Done">
      <span class="t-title">${esc(t.title)}</span>
      <button class="t-dur" data-dur aria-label="${span(t.dur)}, change how long it takes">${span(t.dur)}</button>
      ${t.done ? '' : `<button class="t-fit" title="Put it in the next open time">Fit</button>`}
      <button class="t-del" aria-label="Delete ${esc(t.title)}"><svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
    </li>`
  const group = (label: string, ts: Task[]) => ts.length ? `<section class="group"><h3>${label}<em>${ts.length}</em></h3><ul>${ts.map(row).join('')}</ul></section>` : ''
  $('#tasks').innerHTML =
    group('Quick, 30 min or less', open.filter(t => t.dur <= 30)) +
    group('Longer', open.filter(t => t.dur > 30)) +
    group('Done', done) || '<p class="empty">No tasks yet. Add things you want to get to, then drag one onto your day or press Fit.</p>'
  $('#pool-count').textContent = `${open.length} to do`
  renderChips()
}

// The quick-add chips are menus over hidden selects; typed "1h #gym" moves them too.
function renderChips() {
  const dur = $<HTMLSelectElement>('#q-dur'), qc = $<HTMLSelectElement>('#q-cat')
  dur.innerHTML = dursWith(draft.dur).map(m => `<option value="${m}"${m === draft.dur ? ' selected' : ''}>${span(m)}</option>`).join('')
  qc.innerHTML = catOptions(draft.cat)
  refresh(dur)
  refresh(qc)
}

function catOptions(selected?: string) {
  return data.cats.map(c => `<option value="${c.id}" data-color="${esc(c.color)}"${c.id === selected ? ' selected' : ''}>${esc(c.name)}</option>`).join('')
}

function focusNow() {
  lenis.resize() // #main may just have come back from behind a page, with Lenis holding its hidden size
  if (view !== 'day' && view !== 'week') return lenis.scrollTo(0, { immediate: true, force: true })
  const today = iso(new Date())
  const inView = view === 'day' ? iso(cursor) === today : iso(weekStart(cursor)) === iso(weekStart(new Date()))
  const m = inView ? nowMin() : data.settings.dayStart * 60
  lenis.scrollTo(Math.max(0, px(m - range.from * 60) - 160), { immediate: true, force: true })
}

// ---------- actions ----------
async function runDelay(id: string, minutes: number) {
  const b = find(id)
  const same = data.blocks.filter(x => x.date === b.date && !x.skipped)
  const answers: Record<string, Answer> = {}
  for (;;) {
    const r = delay(same, id, minutes, answers)
    if (!r.needs) {
      for (const s of r.slots) Object.assign(find(s.id), { start: s.start, end: s.end })
      return commit()
    }
    answers[r.needs] = await ask(find(r.needs), b)
  }
}

function ask(b: Block, cause: Block): Promise<Answer> {
  const dlg = $<HTMLDialogElement>('#ask')
  $('#ask-text').innerHTML = `${esc(cause.title) || 'This'} now runs into <b>${esc(b.title) || 'open time'}</b> at ${clock(b.start)}. What should happen to it?`
  openDialog(dlg)
  return new Promise(res => dlg.addEventListener('close', () => res((dlg.returnValue || 'leave') as Answer), { once: true }))
}

function placeTask(id: string, date: string, start: number) {
  const t = data.tasks.find(x => x.id === id)
  if (!t) return
  data.blocks.push({ id: uid(), date, start, end: start + t.dur, mode: 'shift', title: t.title, cat: t.cat,
    approx: false, tbd: false, todo: true, done: t.done, skipped: false })
  data.tasks = data.tasks.filter(x => x !== t); bury(t.id)
  armed = null
  document.body.classList.remove('pool-open')
  save()
  render()
  const el = $(`.block[data-id="${data.blocks.at(-1)!.id}"]`)
  if (el && !calm.matches) animate(el, { opacity: [0, 1], scale: [0.96, 1] }, fluid)
}

// "Fit": the task goes into the first open time long enough for it, on the day on screen (or
// today, from now on, when the screen shows more than one day).
function fitTask(id: string) {
  const t = data.tasks.find(x => x.id === id)
  if (!t) return
  const date = view === 'day' ? iso(cursor) : iso(new Date())
  const at = fit(data.blocks.filter(b => b.date === date), t.dur, dayFrom(date), data.settings.dayEnd * 60)
  if (at === undefined) return poolNote(`No ${span(t.dur)} gap left ${date === iso(new Date()) ? 'today' : 'that day'}.`)
  if (view !== 'day') { view = 'day'; cursor = parse(date) }
  placeTask(id, date, at)
  const el = document.querySelector<HTMLElement>(`#main .block[data-id="${data.blocks.at(-1)!.id}"]`)
  if (el) lenis.scrollTo(el, { offset: -160 })
}
let noteTimer = 0
function poolNote(msg: string) {
  const p = $('#pool-note')
  p.textContent = msg
  clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => { p.textContent = '' }, 4000)
}

const minuteAt = (col: HTMLElement, y: number) =>
  Math.max(0, range.from * 60 + Math.floor((y - col.getBoundingClientRect().top) / HOUR * 60 / 15) * 15)

// Drop preview: shows where a dragged or tapped task will land.
function ghost(col: HTMLElement | null, y = 0, taskId = armed) {
  document.querySelector('.ghost')?.remove()
  const t = data.tasks.find(x => x.id === taskId)
  if (!col || !t) return
  const m = minuteAt(col, y)
  col.insertAdjacentHTML('beforeend', `<div class="ghost" style="--c:${cat(t.cat).color};top:${px(m - range.from * 60)}px;height:${px(t.dur)}px">
    <strong>${esc(t.title)}</strong><span class="b-time">${clock(m)} – ${clock(m + t.dur)}</span></div>`)
}

// ---------- quick add ----------
const quick = $<HTMLFormElement>('#quick')
const qInput = quick.elements.namedItem('title') as HTMLInputElement

// "Gym 1h #health" or "Call mum 15m": duration and category come from the text, chips follow along.
function readQuick() {
  let text = qInput.value
  const d = text.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(h|hr|hrs|m|min|mins)\b/i)
  if (d) { draft.dur = Math.max(5, Math.round(+d[1] * (d[2][0].toLowerCase() === 'h' ? 60 : 1))); text = text.replace(d[0], ' ') }
  const c = text.match(/(?:^|\s)#(\S+)/)
  const hit = c && data.cats.find(x => x.name.toLowerCase().replace(/\s+/g, '').startsWith(c[1].toLowerCase()))
  if (hit) { draft.cat = hit.id; text = text.replace(c![0], ' ') }
  renderChips()
  return text.replace(/\s+/g, ' ').trim()
}
qInput.addEventListener('input', readQuick)
quick.addEventListener('submit', e => {
  e.preventDefault()
  const title = readQuick()
  if (!title) return
  data.tasks.push({ id: uid(), title, cat: draft.cat, dur: draft.dur, done: false })
  quick.reset()
  commit()
  const li = $(`[data-task="${data.tasks.at(-1)!.id}"]`)
  if (li && !calm.matches) animate(li, { opacity: [0, 1], y: [-6, 0] }, fluid)
})
$('#q-dur').addEventListener('change', e => { draft.dur = +(e.target as HTMLSelectElement).value })
$('#q-cat').addEventListener('change', e => { draft.cat = (e.target as HTMLSelectElement).value })

// ---------- editor ----------
const editor = $<HTMLDialogElement>('#editor')
const edForm = editor.querySelector('form')!
const field = (n: string) => edForm.elements.namedItem(n) as HTMLInputElement
let editing: Block | null = null

function openEditor(b: Block, from?: Element | DOMRect | null) {
  editing = b
  const isNew = !data.blocks.includes(b)
  $('#ed-heading').textContent = isNew ? 'New block' : 'Edit block'
  $('#ed-delete').hidden = isNew
  field('cat').innerHTML = catOptions(b.cat)
  field('title').value = b.title
  field('start').value = hhmm(b.start)
  field('end').value = hhmm(Math.min(b.end, 24 * 60 - 1))
  field('date').value = b.date
  field('mode').value = b.mode
  field('note').value = b.note ?? ''
  for (const n of ['cat', 'mode']) refresh(field(n))
  for (const k of ['approx', 'tbd', 'todo', 'skipped'] as const) field(k).checked = b[k]
  openDialog(editor, from)
}

editor.addEventListener('close', () => {
  // Look the block up again by id: a sync may have swapped in a fresh copy of the calendar while
  // the editor was open, leaving `editing` pointing at the old one.
  const b = editing && (data.blocks.find(x => x.id === editing!.id) ?? editing)
  editing = null
  if (!b) return
  if (editor.returnValue === 'delete') { data.blocks = data.blocks.filter(x => x.id !== b.id); bury(b.id); return commit() }
  if (editor.returnValue !== 'save') return
  const start = fromHhmm(field('start').value)
  let end = fromHhmm(field('end').value)
  if (end <= start) end = start + 15
  Object.assign(b, {
    title: field('title').value.trim(), start, end, date: field('date').value, cat: field('cat').value,
    mode: field('mode').value as Mode, approx: field('approx').checked, tbd: field('tbd').checked,
    todo: field('todo').checked, skipped: field('skipped').checked, note: field('note').value.trim() || undefined,
  })
  if (!data.blocks.some(x => x.id === b.id)) data.blocks.push(b)
  commit()
})

// ---------- settings ----------
const settings = $('#settings')
const stForm = settings.querySelector('form')!
stForm.addEventListener('submit', e => e.preventDefault()) // Enter in a field must not reload the app
const sField = (n: string) => stForm.elements.namedItem(n) as HTMLInputElement

function renderCats() {
  $('#cat-list').innerHTML = data.cats.map(c => `
    <li data-cat="${c.id}">
      <input type="color" value="${esc(c.color)}" aria-label="Colour for ${esc(c.name)}">
      <input value="${esc(c.name)}" aria-label="Category name">
      <button type="button" class="t-del" aria-label="Delete ${esc(c.name)}" ${data.cats.length < 2 ? 'disabled' : ''}><svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
    </li>`).join('')
}

function remindNote(msg = '') {
  const p = $('#remind-note')
  p.textContent = msg || (!('Notification' in window) ? 'This browser can’t show reminders. On iPhone, add Feng Shui to your Home Screen first.'
    : data.settings.remind ? 'Works while Feng Shui is open or in the background.' : '')
}
async function setRemind(lead: number) {
  if (lead && 'Notification' in window && Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
    sField('remind').checked = false
    return remindNote('Notifications are blocked. Allow them for this site in your browser settings, then try again.')
  }
  data.settings.remind = lead
  save()
  remindNote()
  checkReminders()
}
function openSettings() {
  const s = data.settings
  const hours = (sel: number, min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i)
    .map(h => `<option value="${h}"${h === sel ? ' selected' : ''}>${hourLabel(h % 24)}</option>`).join('')
  sField('theme').value = s.theme
  sField('accent').value = s.accent || tokens.themes[s.theme].accent
  sField('dayStart').innerHTML = hours(s.dayStart, 0, 12)
  sField('dayEnd').innerHTML = hours(s.dayEnd, 13, 24)
  sField('remind').checked = !!s.remind
  $('#import-note').textContent = ''
  remindNote()
  renderCats()
  for (const n of ['theme', 'dayStart', 'dayEnd']) refresh(sField(n))
  openPage('settings')
}

stForm.addEventListener('input', e => {
  const t = e.target as HTMLInputElement
  const li = t.closest<HTMLElement>('[data-cat]')
  if (li) {
    const c = cat(li.dataset.cat!)
    if (t.type === 'color') c.color = t.value; else c.name = t.value
  } else if (t.name === 'theme') { data.settings.theme = t.value as Theme; data.settings.accent = ''; sField('accent').value = tokens.themes[data.settings.theme].accent }
  else if (t.name === 'accent') data.settings.accent = t.value
  else if (t.name === 'dayStart' || t.name === 'dayEnd') data.settings[t.name] = +t.value
  else if (t.name === 'remind') return void setRemind(t.checked ? 10 : 0)
  applyTheme()
  save()
  render()
})

stForm.addEventListener('click', e => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('button')
  if (!t) return
  if (t.id === 'accent-reset') { data.settings.accent = ''; sField('accent').value = tokens.themes[data.settings.theme].accent }
  else if (t.id === 'cat-add') data.cats.push({ id: uid(), name: 'New category', color: '#7AA6A1' })
  else if (t.matches('[data-cat] .t-del')) {
    const id = t.closest<HTMLElement>('[data-cat]')!.dataset.cat!
    data.cats = data.cats.filter(c => c.id !== id); bury(id)
    for (const x of [...data.blocks, ...data.tasks]) if (x.cat === id) x.cat = data.cats[0].id
    if (draft.cat === id) draft.cat = data.cats[0].id
  } else return
  renderCats()
  applyTheme()
  save()
  render()
})

// ---------- pages ----------
// Settings and Account take the calendar's place, with a back button that matches the browser's
// and the phone's own Back.
const pageEls: Record<Page, HTMLElement> = { settings, account: $('#account-page') }
const pageLenis = new Map<Page, Lenis>()
function showPage(p: Page | null) {
  page = p
  if (p) document.body.dataset.page = p; else delete document.body.dataset.page
  for (const [k, el] of Object.entries(pageEls)) el.hidden = k !== p
  $('#page-back').hidden = !p
}
function openPage(p: Page) {
  if (page === p) return
  const fast = rapid()
  lastNav = performance.now()
  if (dayPop.matches(':popover-open')) dayPop.hidePopover()
  history[page ? 'replaceState' : 'pushState']({ page: p }, '', `#${p}`)
  showPage(p)
  navDir = 1; navQuick = fast
  renderHeader()
  navDir = 0; navQuick = false
  const el = pageEls[p]
  if (!pageLenis.has(p)) pageLenis.set(p, new Lenis({ wrapper: el, content: el.firstElementChild as HTMLElement, autoRaf: true, lerp: 0.12 }))
  pageLenis.get(p)!.scrollTo(0, { immediate: true, force: true })
  if (calm.matches) animate(el, { opacity: [0, 1] }, { duration: 0.12 })
  else if (!fast) animate(el, { opacity: [0, 1], x: [32, 0] }, fluid)
}
/** Back to the calendar. When the page added a history entry, this goes through history so the
 *  browser's Back stays in step; the `popstate` that follows lands back here. */
function closePage() {
  if (!page) return
  if (history.state?.page) return history.back()
  const fast = rapid()
  lastNav = performance.now()
  showPage(null)
  navDir = -1; navQuick = fast
  render()
  navDir = 0; navQuick = false
  focusNow()
  enter(-1, fast)
}
// A link or typed address ending #settings or #account opens that page, with Back leading home.
function openFromHash() {
  const p = location.hash.slice(1)
  if (p !== 'settings' && p !== 'account') return false
  history.replaceState(null, '', location.pathname + location.search)
  if (p === 'settings') openSettings(); else openPage('account')
  return true
}
addEventListener('popstate', () => {
  const p = history.state?.page as Page | undefined
  if (!p) return void (openFromHash() || closePage())
  showPage(p)
  renderHeader()
})
$('#page-back').addEventListener('click', closePage)
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && page && !document.querySelector('dialog[open], :popover-open')) closePage()
})

// "Today" lands with a small bounce on today's marker, so you see where you jumped to.
function n0(el: HTMLElement) {
  const dir = +el.dataset.nav!
  if (dir === 0 && !calm.matches) requestAnimationFrame(() =>
    animate('#title .num, .is-today b, .mini-days .is-today', { scale: [0.7, 1] }, tactile))
  return dir
}

// ---------- day popover (month view) ----------
const dayPop = $('#day-pop')
let popDate = '', popFrom: HTMLElement | null = null
// Closing (Escape, a click outside, Open day) shrinks a copy of the popover back into its day.
dayPop.addEventListener('beforetoggle', e => {
  if ((e as ToggleEvent).newState !== 'closed') return
  const copy = freeze(dayPop)
  const back = popFrom?.dataset.day ? document.querySelector(`#main .cell[data-day="${popFrom.dataset.day}"]`) : null
  morphClose(copy, back).then(() => copy.remove())
})
function renderDayPop() {
  const d = parse(popDate)
  const bs = blocksOn(popDate)
  dayPop.innerHTML = `
    <header><b>${d.toLocaleDateString([], { weekday: 'long', day: 'numeric' })}</b><span>${d.toLocaleDateString([], { month: 'long' })}</span>
      <button class="link" data-goto="${popDate}">Open day</button></header>
    ${bs.length ? `<ul>${bs.map(b => `<li><button data-edit="${b.id}" style="--c:${cat(b.cat).color}" class="${b.done ? 'done' : ''}">
      <i></i><span class="b-time">${clock(b.start)}</span><span class="t">${esc(b.title) || 'Open time'}</span></button></li>`).join('')}</ul>`
      : '<p class="empty">Nothing planned yet.</p>'}
    <form id="pop-add" autocomplete="off">
      <input name="title" placeholder="Add a plan" aria-label="What" required>
      <input name="start" type="time" value="${hhmm(bs.at(-1)?.end ?? 9 * 60)}" aria-label="Starts at">
      <button class="send" aria-label="Add plan"><svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg></button>
    </form>
    ${bs.length || data.copied ? `<div class="day-tools">
      ${bs.length ? `<button type="button" data-copy>${data.copied?.from === popDate ? 'Copied ✓' : 'Copy this day'}</button>` : ''}
      ${data.copied && data.copied.from !== popDate ? `<button type="button" data-paste>Paste ${parse(data.copied.from).toLocaleDateString([], { weekday: 'long' })}’s plans</button>` : ''}
    </div>` : ''}`
}
$('#title').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && $('#title').dataset.day) { e.preventDefault(); openDay($('#title'), iso(cursor)) } })
const slot = (b: Slot): Slot => ({ title: b.title, cat: b.cat, start: b.start, end: b.end, mode: b.mode, ...(b.note ? { note: b.note } : {}) })
// Copy a day, then paste it onto any other day. The copy is kept (and synced), so a good day can
// be pasted again and again, like a template.
dayPop.addEventListener('click', e => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-copy],[data-paste]')
  if (!t) return
  if (t.dataset.copy !== undefined) data.copied = { from: popDate, items: data.blocks.filter(b => b.date === popDate).sort((a, b) => a.start - b.start).map(slot) }
  else for (const x of data.copied!.items) data.blocks.push({ ...slot(x), id: uid(), date: popDate, approx: false, tbd: false, todo: false, done: false, skipped: false })
  commit()
  renderDayPop()
})
function openDay(cell: HTMLElement, date: string) {
  popDate = date
  renderDayPop()
  dayPop.showPopover()
  // Sit beside the day that opened it, kept inside the window.
  const a = cell.getBoundingClientRect(), w = dayPop.offsetWidth, h = dayPop.offsetHeight
  const left = Math.min(Math.max(8, a.right + 8 + w > innerWidth ? a.left - w - 8 : a.right + 8), innerWidth - w - 8)
  const top = Math.min(Math.max(8, a.top), innerHeight - h - 8)
  Object.assign(dayPop.style, { left: `${left}px`, top: `${top}px` })
  popFrom = cell
  morphOpen(dayPop, cell)
  ;(dayPop.querySelector('input[name=title]') as HTMLInputElement).focus({ preventScroll: true })
}
dayPop.addEventListener('submit', e => {
  e.preventDefault()
  const f = e.target as HTMLFormElement
  const title = (f.elements.namedItem('title') as HTMLInputElement).value.trim()
  const start = fromHhmm((f.elements.namedItem('start') as HTMLInputElement).value || '09:00')
  if (!title) return
  data.blocks.push({ id: uid(), date: popDate, start, end: start + 60, mode: 'shift', title, cat: data.cats[0].id,
    approx: false, tbd: false, todo: false, done: false, skipped: false })
  commit()
  renderDayPop()
  const li = dayPop.querySelector(`[data-edit="${data.blocks.at(-1)!.id}"]`)
  if (li && !calm.matches) animate(li, { opacity: [0, 1], y: [-6, 0] }, tactile)
  ;(dayPop.querySelector('input[name=title]') as HTMLInputElement).focus()
})

// Month days light up around the cursor.
$('#main').addEventListener('pointermove', e => {
  const c = (e.target as HTMLElement).closest<HTMLElement>('.cell')
  if (!c) return
  const r = c.getBoundingClientRect()
  c.style.setProperty('--mx', `${e.clientX - r.left}px`)
  c.style.setProperty('--my', `${e.clientY - r.top}px`)
})

// ---------- events ----------
document.addEventListener('click', e => {
  const t = e.target as HTMLElement
  const go = (fn: () => void, dir = 0) => {
    if (dayPop.matches(':popover-open')) dayPop.hidePopover()
    // Picking a date in the sidebar while Settings is open goes straight to the calendar.
    if (page) { showPage(null); if (history.state?.page) history.back() }
    const fast = rapid()
    lastNav = performance.now()
    fn()
    miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    navDir = dir
    navQuick = fast // flicking through: the header swaps instead of rolling
    render()
    navDir = 0
    navQuick = false
    focusNow()
    enter(dir, fast)
  }
  const el = t.closest<HTMLElement>('[data-view],[data-nav],[data-goto],[data-day],[data-edit],[data-month],[data-mini],[data-filter],[data-late],[data-late-more],[data-gap],[data-act],#settings-open,#settings-open-sm,#account-open,#account-open-sm,#pool-toggle,#rail-toggle')
  if (el?.dataset.day) return openDay(el, el.dataset.day)
  if (el?.dataset.edit) {
    const b = find(el.dataset.edit), from = el.getBoundingClientRect() // measured before the popover goes
    dayPop.hidePopover()
    return openEditor(b, from)
  }
  if (el?.dataset.view) return go(() => { view = el.dataset.view as View })
  if (el?.dataset.nav) return go(() => {
    const n = +el.dataset.nav!
    const d = cursor
    cursor = n === 0 ? new Date() :
      view === 'day' ? addDays(d, n) : view === 'week' ? addDays(d, 7 * n) :
      view === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : new Date(d.getFullYear() + n, d.getMonth(), 1)
  }, n0(el)) // "Today" bounces once it lands
  if (el?.dataset.goto) {
    const to = parse(el.dataset.goto)
    return go(() => { if (!el.closest('#rail') || view === 'year' || view === 'month') view = 'day'; cursor = to }, Math.sign(+to - +cursor))
  }
  if (el?.dataset.month) return go(() => { cursor = new Date(cursor.getFullYear(), +el.dataset.month!, 1); view = 'month' })
  if (el?.dataset.mini) { miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() + +el.dataset.mini, 1); return renderRail() }
  if (el?.dataset.filter) {
    const id = el.dataset.filter, h = new Set(data.settings.hidden ?? [])
    const hiding = !h.has(id)
    if (hiding) h.add(id); else h.delete(id)
    data.settings.hidden = [...h]
    // Hidden ones fade out first, then the rest glide into the space they left.
    const going = hiding && !calm.matches ? [...document.querySelectorAll<HTMLElement>(`#main [data-cat="${id}"]`)] : []
    if (!going.length) return commit()
    return void animate(going, { opacity: 0, scale: 0.94 }, exit).then(commit)
  }
  if (el?.dataset.late) { const { cur } = live(); if (cur) runDelay(cur.id, +el.dataset.late); return }
  if (el?.matches('[data-late-more]')) {
    return void choose(el, [20, 30, 45, 60, 90].map(m => ({ value: String(m), text: `+${span(m)}` })))
      .then(m => { const { cur } = live(); if (m && cur) runDelay(cur.id, +m) })
  }
  if (el?.dataset.gap) {
    // An open gap under the day: pick a task short enough and it lands at the gap's start.
    const { gap, len, date } = el.dataset
    const fits = data.tasks.filter(x => !x.done && x.dur <= +len!)
    return void choose(el, fits.map(x => ({ value: x.id, text: x.title, hint: span(x.dur), color: cat(x.cat).color })))
      .then(id => { if (id) placeTask(id, date!, +gap!) })
  }
  if (el?.dataset.act) {
    const { cur, next } = live(), n = nowMin()
    if (el.dataset.act === 'next' && next) {
      if (cur) cur.end = n
      next.end = n + next.end - next.start
      next.start = n
    }
    if (el.dataset.act === 'skip') (cur ?? next)!.skipped = true
    return commit()
  }
  if (el?.id === 'settings-open' || el?.id === 'settings-open-sm') return openSettings()
  if (el?.id === 'account-open' || el?.id === 'account-open-sm') return openPage('account')
  if (el?.id === 'pool-toggle') return document.body.classList.toggle('pool-open')
  if (el?.id === 'rail-toggle') {
    data.settings.railClosed = !document.body.classList.contains('rail-closed')
    document.body.classList.toggle('rail-closed', data.settings.railClosed)
    save()
    return requestAnimationFrame(moveInk)
  }

  // backlog
  const li = t.closest<HTMLElement>('[data-task]')
  if (li) {
    const id = li.dataset.task!
    if (t.closest('.t-del')) { data.tasks = data.tasks.filter(x => x.id !== id); bury(id); return commit() }
    if (t.closest('.t-fit')) return fitTask(id)
    const durBtn = t.closest<HTMLElement>('[data-dur]')
    if (durBtn) {
      const dur = data.tasks.find(x => x.id === id)?.dur
      return void choose(durBtn, dursWith(dur ?? 30).map(m => ({ value: String(m), text: span(m), selected: m === dur })))
        .then(v => { const task = data.tasks.find(x => x.id === id); if (v && task) { task.dur = +v; commit() } })
    }
    if (t.matches('input')) return
    armed = armed === id ? null : id
    if (armed && matchMedia('(max-width: 760px)').matches) document.body.classList.remove('pool-open')
    return render()
  }

  // empty timeline: place an armed task, or start a new block
  const col = t.closest<HTMLElement>('.col')
  if (col && !t.closest('.block')) {
    const start = minuteAt(col, e.clientY)
    if (armed) return placeTask(armed, col.dataset.date!, start)
    openEditor({ id: uid(), date: col.dataset.date!, start, end: start + 30, mode: 'shift', title: '', cat: data.cats[0].id,
      approx: false, tbd: false, todo: false, done: false, skipped: false })
  }
})

document.addEventListener('change', e => {
  const t = e.target as HTMLInputElement
  const block = t.closest<HTMLElement>('.block')
  if (block && t.matches('.tick')) { find(block.dataset.id!).done = t.checked; commit(); return ticked(`.block[data-id="${block.dataset.id}"]`, t.checked) }
  const li = t.closest<HTMLElement>('[data-task]')
  if (li && t.type === 'checkbox') { data.tasks.find(x => x.id === li.dataset.task)!.done = t.checked; commit(); ticked(`[data-task="${li.dataset.task}"]`, t.checked) }
})

// Ticking something off: the box bounces, sparks fly in the plan's colour, the card settles and
// a line draws through the title.
function ticked(row: string, done: boolean) {
  const el = document.querySelector<HTMLElement>(row)
  const box = el?.querySelector('input[type=checkbox]')
  if (!el || !box) return
  if (done) el.classList.add('ticked')
  if (done) burst(box, getComputedStyle(el).getPropertyValue('--c').trim() || 'var(--accent)', el)
}

// Desktop: drag tasks from the backlog onto the timeline, with a live landing preview.
let dragTask: string | null = null
document.addEventListener('dragstart', e => {
  const li = (e.target as HTMLElement).closest<HTMLElement>('[data-task]')
  if (!li) return
  dragTask = li.dataset.task!
  e.dataTransfer!.setData('text/plain', dragTask)
  e.dataTransfer!.effectAllowed = 'move'
  document.body.classList.add('dragging-task')
})
document.addEventListener('dragover', e => {
  const col = (e.target as HTMLElement).closest<HTMLElement>('.col')
  if (!col) return
  e.preventDefault()
  ghost(col, e.clientY, dragTask)
})
document.addEventListener('dragend', () => { dragTask = null; ghost(null); document.body.classList.remove('dragging-task') })
document.addEventListener('drop', e => {
  const col = (e.target as HTMLElement).closest<HTMLElement>('.col')
  if (!col) return
  e.preventDefault()
  ghost(null)
  placeTask(e.dataTransfer!.getData('text/plain'), col.dataset.date!, minuteAt(col, e.clientY))
})

// Blocks: drag to move, drag the bottom grip to resize. Touch needs a short hold so swipes still scroll.
let drag: { el: HTMLElement; b: Block; resize: boolean; x0: number; y0: number; active: boolean; moved: boolean; timer?: number } | null = null
const main = $('#main')

main.addEventListener('pointerdown', e => {
  const t = e.target as HTMLElement
  const el = t.closest<HTMLElement>('.block')
  if (!el || t.matches('.tick') || e.button > 0) return
  const d = drag = { el, b: find(el.dataset.id!), resize: t.matches('.grip'), x0: e.clientX, y0: e.clientY, active: e.pointerType !== 'touch', moved: false, timer: 0 }
  const activate = () => {
    d.active = true
    el.setPointerCapture(e.pointerId)
    el.classList.add('lifted')
    lenis.stop()
    // Picked up: the card tips and rises off the grid.
    if (!d.resize && !calm.matches) animate(el, { rotate: 3, scale: 1.04 }, tactile)
  }
  if (d.active) activate(); else d.timer = window.setTimeout(activate, 280)
})

// Empty time shows where a click would land, so it's clear you can add something there.
function slotHint(col: HTMLElement | null, y = 0) {
  const old = document.querySelector<HTMLElement>('.slot-hint')
  if (!col) return old?.remove()
  const m = minuteAt(col, y)
  const top = `${px(m - range.from * 60)}px`
  if (old?.parentElement === col) { old.style.top = top; old.lastElementChild!.textContent = clock(m); return }
  old?.remove()
  col.insertAdjacentHTML('beforeend', `<div class="slot-hint" style="top:${top}" aria-hidden="true"><span>+ Click to schedule</span><span class="b-time">${clock(m)}</span></div>`)
}

main.addEventListener('pointermove', e => {
  if (!drag) {
    const t = e.target as HTMLElement
    const col = t.closest<HTMLElement>('.col')
    if (armed) ghost(col, e.clientY)
    else slotHint(e.pointerType === 'mouse' && !t.closest('.block') ? col : null, e.clientY)
    return
  }
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0
  if (!drag.active) { if (Math.hypot(dx, dy) > 8) { clearTimeout(drag.timer); drag = null } return }
  if (!drag.moved && Math.hypot(dx, dy) < 4) return
  drag.moved = true
  const dm = snap(dy / HOUR * 60)
  if (drag.resize) drag.el.style.height = `${px(Math.max(drag.b.end - drag.b.start + dm, MIN_LENGTH))}px`
  else {
    drag.el.style.translate = `${view === 'week' ? dx : 0}px ${px(dm)}px`
    // Flexible plans in the way slide down to make room, live, as you hover a new time.
    const ahead = view === 'week' && Math.abs(dx) > drag.el.offsetWidth / 2 ? new Map<string, number>() : parting(drag.b, drag.b.start + dm, drag.b.end + dm)
    for (const n of document.querySelectorAll<HTMLElement>('#main .block:not(.lifted)')) {
      const by = ahead.get(n.dataset.id!)
      n.style.translate = by ? `0 ${px(by)}px` : ''
    }
  }
})

// Which flexible plans a block dropped at start–end would push, and by how much. Fixed and
// ask-first plans hold their ground, and the push stops at the first gap.
function parting(b: Block, start: number, end: number) {
  const push = new Map<string, number>()
  let edge = end
  for (const x of data.blocks.filter(x => x.date === b.date && x !== b && !x.skipped && x.start >= start).sort((p, q) => p.start - q.start)) {
    if (x.start >= edge || x.mode !== 'shift') break
    const by = edge - x.start
    push.set(x.id, by)
    edge = x.end + by
  }
  return push
}
main.addEventListener('pointerleave', () => { ghost(null); slotHint(null) })

main.addEventListener('pointerup', e => {
  const d = drag
  drag = null
  if (!d) return
  clearTimeout(d.timer)
  lenis.start()
  if (!d.moved) { d.el.classList.remove('lifted'); if (!(e.target as HTMLElement).matches('.tick')) openEditor(d.b, d.el); return }
  const dm = snap((e.clientY - d.y0) / HOUR * 60)
  if (d.resize) {
    const end = Math.max(d.b.start + MIN_LENGTH, d.b.end + dm)
    if (end > d.b.end) return void runDelay(d.b.id, end - d.b.end)
    d.b.end = end
  } else {
    const shift = Math.max(-d.b.start, dm)
    const col = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.matches('.col')) as HTMLElement | undefined
    // Same day: the plans that parted while you hovered stay parted.
    if (!col || col.dataset.date === d.b.date) for (const [id, by] of parting(d.b, d.b.start + shift, d.b.end + shift)) { const x = find(id); x.start += by; x.end += by }
    d.b.start += shift
    d.b.end += shift
    if (col) d.b.date = col.dataset.date!
  }
  save()
  render()
  // Set down: the card settles flat into its new slot.
  const landed = document.querySelector(`#main .block[data-id="${d.b.id}"]`)
  if (landed && !calm.matches && !d.resize) animate(landed, { rotate: [3, 0], scale: [1.04, 1] }, tactile)
})

main.addEventListener('pointercancel', () => { if (drag) { clearTimeout(drag.timer); drag = null; lenis.start(); render() } })
document.addEventListener('touchmove', e => { if (drag?.active) e.preventDefault() }, { passive: false })
main.addEventListener('contextmenu', e => { if ((e.target as HTMLElement).closest('.block')) e.preventDefault() })
addEventListener('resize', moveInk)

// ---------- first-run guide ----------
const guide = $('#guide')
guide.addEventListener('toggle', e => {
  if ((e as ToggleEvent).newState !== 'closed' || data.settings.seenGuide) return
  data.settings.seenGuide = true
  save()
})

// ---------- account & sync ----------
const acct = $('#account')
const STATUS: Record<Status, string> = { off: '', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline. Changes sync when you’re back.', error: 'Couldn’t sync. Trying again soon.' }
let shownAs: string | undefined | null = null // which account the panel shows; null forces a redraw
let lastSync: number | undefined, acctMode: 'in' | 'up' | 'link' = 'in' // lastSync: minute of the day
const val = (id: string) => ($(`#${id}`) as HTMLInputElement | null)?.value.trim() ?? ''
const say = (html: string) => { $('#acct-msg').innerHTML = html }
const EYE = '<button type="button" class="icon-btn eye" aria-pressed="false" aria-label="Show password"><svg viewBox="0 0 16 16"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/></svg></button>'
const passField = (id: string, label: string, auto: string) => `
  <label>${label}<span class="pw"><input type="password" id="${id}" autocomplete="${auto}" minlength="6" aria-describedby="${id}-err">${EYE}</span></label>
  <small class="field-err" id="${id}-err" aria-live="polite"></small>`
const SUBMIT = { in: 'Sign in', up: 'Create account', link: 'Email me a sign-in link' }

// Only redraw when the account changes, so a sync tick never wipes what someone is typing.
function showAccount(s: Status, email?: string) {
  document.body.dataset.sync = email ? s : 'off'
  if (s === 'synced') lastSync = nowMin()
  if (email !== shownAs) {
    shownAs = email
    acct.innerHTML = email
      ? `<div class="acct-card">
          <p class="acct-state"><i class="sync-dot" aria-hidden="true"></i><b id="acct-status"></b><span id="acct-when"></span></p>
          <p>Signed in as <b>${esc(email)}</b>. Your calendar follows you to every device you sign in on.</p>
          <p id="acct-msg" role="status"></p>
        </div>
        <details class="more acct-card"><summary>Change password</summary>
          <form id="pass-form" novalidate>${passField('acct-new-pass', 'New password', 'new-password')}
          <button class="primary">Save password</button></form>
        </details>
        <button type="button" id="sign-out" class="danger">Sign out</button>`
      : `<div class="acct-card">
          <p class="lead">Sign in to keep your calendar on all your devices. Everything works without an account too.</p>
          <div class="seg" role="group" aria-label="How to sign in">
            <button type="button" data-acct="in">Sign in</button><button type="button" data-acct="up">Create account</button><button type="button" data-acct="link">Email link</button>
          </div>
          <form id="acct-form" novalidate>
            <label>Email <input type="email" id="acct-email" autocomplete="email" aria-describedby="acct-email-err"></label>
            <small class="field-err" id="acct-email-err" aria-live="polite"></small>
            <div id="acct-pass-wrap">${passField('acct-pass', 'Password', 'current-password')}</div>
            <button class="primary" id="acct-submit"></button>
            <p id="acct-msg" role="status"></p>
          </form>
        </div>`
    if (!email) setAcctMode(acctMode)
  }
  const st = document.querySelector('#acct-status')
  if (st) st.textContent = STATUS[s] || 'Signed in'
  const when = document.querySelector('#acct-when')
  if (when) when.textContent = lastSync === undefined ? '' : `Last synced ${clock(lastSync)}`
}
function setAcctMode(m: typeof acctMode) {
  acctMode = m
  for (const b of acct.querySelectorAll<HTMLElement>('[data-acct]')) b.setAttribute('aria-pressed', String(b.dataset.acct === m))
  $('#acct-pass-wrap').hidden = m === 'link'
  $('#acct-pass').setAttribute('autocomplete', m === 'up' ? 'new-password' : 'current-password')
  $('#acct-submit').textContent = SUBMIT[m]
  say('')
}
// Checks one field and says what's wrong right under it. True when it's fine.
function check(input: HTMLInputElement | null) {
  if (!input || input.closest('[hidden]')) return true
  const v = input.value.trim(), email = input.type === 'email'
  const msg =
    email && !v ? 'Enter your email.' :
    email && !/^\S+@\S+\.\S+$/.test(v) ? 'That doesn’t look like an email address.' :
    !email && v.length < 6 ? 'Use at least 6 characters.' : ''
  input.setAttribute('aria-invalid', String(!!msg))
  $(`#${input.id}-err`).textContent = msg
  return !msg
}
const busyBtn = (b: HTMLButtonElement, on: boolean) => { b.disabled = on; b.classList.toggle('loading', on); b.setAttribute('aria-busy', String(on)) }

acct.addEventListener('focusout', e => {
  const t = e.target as HTMLInputElement
  if (t.matches('input') && t.value) check(t)
})
acct.addEventListener('input', e => {
  const t = e.target as HTMLInputElement
  if (t.getAttribute('aria-invalid') === 'true') check(t) // clears the message as soon as it's fixed
})
acct.addEventListener('click', async e => {
  const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
  if (!t) return
  if (t.dataset.acct) return setAcctMode(t.dataset.acct as typeof acctMode)
  if (t.matches('.eye')) {
    const input = t.previousElementSibling as HTMLInputElement, show = input.type === 'password'
    input.type = show ? 'text' : 'password'
    t.setAttribute('aria-pressed', String(show))
    t.setAttribute('aria-label', show ? 'Hide password' : 'Show password')
    return
  }
  if (t.id !== 'sign-out') return
  busyBtn(t, true)
  try { await sync?.signOut() } catch {
    // Nothing is cleared until the account has the latest copy.
    busyBtn(t, false)
    return say('Couldn’t reach your account, so nothing was signed out. Check your connection and try again.')
  }
  data = { ...seed(), blocks: [], tasks: [], settings: data.settings, cats: data.cats }
  save()
  render()
  shownAs = null
  showAccount('off')
  say('Signed out. Your calendar is safe in your account.')
})
acct.addEventListener('submit', async e => {
  e.preventDefault()
  const f = e.target as HTMLFormElement, btn = f.querySelector<HTMLButtonElement>('button.primary')!
  if (f.id === 'pass-form') {
    if (!check($<HTMLInputElement>('#acct-new-pass'))) return
    busyBtn(btn, true)
    const { error } = await (await auth).setPassword(val('acct-new-pass'))
    busyBtn(btn, false)
    if (error?.name === 'AuthSessionMissingError') { shownAs = null; showAccount('off'); return say('Your sign-in on this device has expired. Sign in again.') }
    return say(error ? `Couldn’t set it: ${esc(error.message)}` : 'Password set. Use it to sign in on your other devices.')
  }
  const ok = [check($<HTMLInputElement>('#acct-email')), check($<HTMLInputElement>('#acct-pass'))].every(Boolean)
  if (!ok) return f.querySelector<HTMLInputElement>('[aria-invalid=true]')?.focus()
  const email = val('acct-email'), pass = val('acct-pass')
  busyBtn(btn, true)
  try {
    const a = await auth
    if (acctMode === 'link') {
      const { error } = await a.sendLink(email)
      return say(error ? `Couldn’t send the link: ${esc(error.message)}` : `Check <b>${esc(email)}</b> and tap the link to sign in.`)
    }
    const { data: r, error } = await (acctMode === 'up' ? a.signUp(email, pass) : a.signIn(email, pass))
    if (error) return say(/invalid login/i.test(error.message) ? 'That email and password don’t match. New here? Choose Create account.' : esc(error.message))
    if (!r.session) say(`Check <b>${esc(email)}</b> to confirm your account, then sign in.`)
  } catch {
    say(navigator.onLine ? 'Something went wrong. Try again in a moment.' : 'You’re offline. Connect, then try again.')
  } finally {
    if (btn.isConnected) busyBtn(btn, false)
  }
})
addEventListener('offline', () => { if (shownAs) showAccount('offline', shownAs) })
showAccount('off')
auth.then(a => {
  sync = a.startSync(() => data, d => {
    data = d
    localStorage.setItem(KEY, JSON.stringify(data))
    applyTheme()
    render()
  }, showAccount, merge)
}).catch(() => showAccount('error')) // offline first open: the calendar still works locally

// ---------- import ----------
// Events from another calendar come in as Fixed plans. Importing the same file again only adds
// what's new.
$<HTMLInputElement>('#import-file').addEventListener('change', async e => {
  const input = e.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''
  if (!file) return
  const note = $('#import-note')
  note.textContent = 'Reading your calendar…'
  try {
    const { from, to } = importWindow()
    const have = new Set(data.blocks.map(b => b.src).filter(Boolean))
    let added = 0, allDay = 0, found = 0
    for (const text of await calendarTexts(file)) {
      const r = parseIcs(text, from, to)
      allDay += r.allDay
      found += r.events.length
      for (const ev of r.events) {
        if (have.has(ev.uid)) continue
        have.add(ev.uid)
        data.blocks.push({ id: uid(), src: ev.uid, date: ev.date, start: ev.start, end: ev.end, title: ev.title, ...(ev.note ? { note: ev.note } : {}),
          mode: 'pinned', cat: data.cats[0].id, approx: false, tbd: false, todo: false, done: false, skipped: false })
        added++
      }
    }
    if (!found && !allDay) throw new Error('empty')
    commit()
    note.textContent = added ? `Added ${added} event${added === 1 ? '' : 's'} from the last month and the next year.` : 'Everything in that file is already here.'
    if (allDay) note.textContent += ` ${allDay} all-day event${allDay === 1 ? ' was' : 's were'} left out.`
  } catch {
    note.textContent = 'That file didn’t have any events in it. Pick the .ics or .zip file your calendar exported.'
  }
})

// ---------- reminders ----------
// Notifies a few minutes before each plan today. Runs while the app is open or recently in the
// background; a push server would be needed to wake a closed app.
// ponytail: in-page timer, move to Web Push via a Supabase function if closed-app alerts matter.
const REMINDED = 'fengshui:reminded'
async function notify(title: string, body: string, tag: string) {
  const reg = await navigator.serviceWorker?.getRegistration()
  if (reg) return reg.showNotification(title, { body, tag, icon: 'icon-192.png' })
  new Notification(title, { body, tag, icon: 'icon-192.png' })
}
function checkReminders() {
  const lead = data.settings.remind
  if (!lead || !('Notification' in window) || Notification.permission !== 'granted') return
  const today = iso(new Date()), now = nowMin()
  let sent: string[] = []
  try { sent = (JSON.parse(localStorage.getItem(REMINDED) ?? '[]') as string[]).filter(k => k.includes(`@${today}@`)) } catch { /* corrupt: start the day over */ }
  for (const b of data.blocks) {
    const key = `${b.id}@${b.date}@${b.start}`
    if (b.date !== today || b.done || b.skipped || b.tbd || !b.title || sent.includes(key)) continue
    if (now < b.start - lead || now >= b.start) continue
    sent.push(key)
    const mins = b.start - now
    notify(b.title, `${mins <= 1 ? 'Starting now' : `In ${mins} minutes`} · ${clock(b.start)}`, b.id)
  }
  localStorage.setItem(REMINDED, JSON.stringify(sent))
}
setInterval(checkReminders, 20_000)
document.addEventListener('visibilitychange', checkReminders)

// ---------- boot ----------
for (const o of $<HTMLSelectElement>('#editor [name=mode]').options) { o.text = MODE_LABEL[o.value as Mode]; o.dataset.hint = MODE_HINT[o.value as Mode] }
for (const sel of document.querySelectorAll('select')) enhance(sel)
startPointerFx(() => !!drag?.active || !!lenis.isScrolling || !!poolLenis.isScrolling)
applyTheme()
render()
focusNow()
if (!data.updated) save()
if (!data.settings.seenGuide) guide.showPopover()
openFromHash()
setInterval(() => { if (!drag && !document.querySelector('dialog[open]')) render() }, 30_000)

if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js')
