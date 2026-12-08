// Reads an .ics calendar file (Google, Apple, Outlook export) into plain timed events.
// Times become local wall-clock: UTC ("Z") times are converted, TZID times are taken as written.
// Repeating events are expanded inside [from, to). All-day events are counted, not returned,
// since the calendar is built from timed blocks.

export interface IcsEvent { uid: string; title: string; note?: string; date: string; start: number; end: number }

const DAY = 86_400_000
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const unescape = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim()

/** "20261208T090000Z" or "20261208T090000" or "20261208" → local Date; allDay when there is no time. */
function when(v: string): { at: Date; allDay: boolean } {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(v)
  if (!m) throw new Error(`bad date ${v}`)
  const [, y, mo, d, h, mi, s, z] = m
  if (h === undefined) return { at: new Date(+y, +mo - 1, +d), allDay: true }
  return { at: z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0))) : new Date(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)), allDay: false }
}

/** ISO 8601 duration like PT1H30M or P1D → milliseconds. */
function duration(v: string) {
  const m = /P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/.exec(v)
  if (!m) return 0
  const [, w, d, h, mi, s] = m.map(x => +(x ?? 0))
  return (((w * 7 + d) * 24 + h) * 60 + mi) * 60_000 + s * 1000
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** Start times of a repeating event inside [from, to). Handles the common rules: daily, weekly
 *  (with BYDAY), monthly and yearly on the same date, with INTERVAL, COUNT and UNTIL. */
function* repeats(first: Date, rule: string, from: Date, to: Date): Generator<Date> {
  const r = Object.fromEntries(rule.split(';').map(p => p.split('=')))
  const step = +(r.INTERVAL ?? 1)
  const until = r.UNTIL ? when(r.UNTIL).at : null
  let left = r.COUNT ? +r.COUNT : Infinity
  const end = until && until < to ? new Date(+until + 1) : to
  const byDay: number[] = r.BYDAY ? r.BYDAY.split(',').map((x: string) => DAYS.indexOf(x.slice(-2))) : []
  const at = (base: Date, days: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, first.getHours(), first.getMinutes())
  // ponytail: no BYMONTHDAY/BYSETPOS ("2nd Tuesday"); those fall back to the start date's pattern.
  for (let i = 0; left > 0 && i < 5000; i += step) {
    let batch: Date[]
    if (r.FREQ === 'DAILY') batch = [at(first, i)]
    else if (r.FREQ === 'WEEKLY') {
      const weekStart = at(first, i * 7 - first.getDay())
      batch = (byDay.length ? byDay : [first.getDay()]).sort((a, b) => a - b).map(d => at(weekStart, d)).filter(d => d >= first)
    } else if (r.FREQ === 'MONTHLY') batch = [new Date(first.getFullYear(), first.getMonth() + i, first.getDate(), first.getHours(), first.getMinutes())]
      .filter(d => d.getDate() === first.getDate()) // no Feb 31st
    else if (r.FREQ === 'YEARLY') batch = [new Date(first.getFullYear() + i, first.getMonth(), first.getDate(), first.getHours(), first.getMinutes())]
    else return
    for (const d of batch) {
      if (d >= end || left <= 0) return
      left--
      if (d >= from) yield d
    }
  }
}

export function parseIcs(text: string, from: Date, to: Date) {
  // Long lines are folded onto following lines that start with a space or tab.
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const events: IcsEvent[] = []
  let allDay = 0
  let ev: Record<string, string> | null = null
  const exdates: string[] = []
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = {}; exdates.length = 0; continue }
    if (!ev) continue
    if (line === 'END:VEVENT') {
      const e = ev
      ev = null
      if (!e.DTSTART || e.STATUS === 'CANCELLED' || e['RECURRENCE-ID']) continue
      const s = when(e.DTSTART)
      if (s.allDay) { allDay++; continue }
      const length = e.DTEND ? +when(e.DTEND).at - +s.at : duration(e.DURATION ?? 'PT1H')
      const skip = new Set(exdates.map(x => +when(x).at))
      const starts = e.RRULE ? [...repeats(s.at, e.RRULE, from, to)] : s.at >= from && s.at < to ? [s.at] : []
      for (const at of starts) {
        if (skip.has(+at)) continue
        const start = at.getHours() * 60 + at.getMinutes()
        // A timed event running past midnight stops at the end of its first day.
        const end = Math.min(24 * 60, start + Math.max(15, Math.round(length / 60_000)))
        events.push({ uid: `${e.UID ?? e.SUMMARY}@${iso(at)}`, title: unescape(e.SUMMARY ?? 'Busy'), date: iso(at), start, end,
          ...(e.DESCRIPTION ? { note: unescape(e.DESCRIPTION).slice(0, 500) } : {}) })
      }
      continue
    }
    const i = line.indexOf(':')
    if (i < 0) continue
    const key = line.slice(0, i).split(';')[0], value = line.slice(i + 1)
    if (key === 'EXDATE') exdates.push(...value.split(','))
    else ev[key] ??= value
  }
  return { events, allDay }
}

export const importWindow = (now = new Date()) => ({ from: new Date(+now - 30 * DAY), to: new Date(+now + 366 * DAY) })

/** The calendar text inside a picked file. Google exports a .zip of .ics files; that is opened
 *  here too, so nobody has to unzip anything. */
export async function calendarTexts(file: Blob): Promise<string[]> {
  const buf = new Uint8Array(await file.arrayBuffer())
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return [new TextDecoder().decode(buf)]
  const v = new DataView(buf.buffer)
  let eocd = buf.length - 22
  while (eocd > 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--
  const texts: string[] = []
  for (let p = v.getUint32(eocd + 16, true), n = v.getUint16(eocd + 10, true); n--;) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true)
    const nameLen = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true)
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
    if (!/\.ics$/i.test(name)) continue
    const at = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
    const raw = new Blob([buf.subarray(at, at + size)])
    texts.push(method === 8 ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : await raw.text())
  }
  return texts
}
