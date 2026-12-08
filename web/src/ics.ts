// Reads an .ics calendar file (Google, Apple, Outlook export) into plain timed events, in this
// device's local time. Times carry their zone: UTC ("Z"), a named zone (TZID, converted with the
// browser's own time-zone data), or floating (taken as local). Repeats are worked out in the
// event's own zone, so a 9:00 New York meeting stays 9:00 New York across daylight saving.
// All-day events are counted, not returned, since the calendar is built from timed blocks.

export interface IcsEvent { uid: string; title: string; note?: string; date: string; start: number; end: number }

const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const unescape = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim()

// A "wall" time is a calendar date and clock time with no zone, stored as the UTC timestamp of
// those same numbers, so date arithmetic on it never meets a daylight-saving jump.
type Wall = number
const wallDate = (w: Wall) => new Date(w).toISOString().slice(0, 10)

interface Stamp { wall: Wall; zone: string; allDay: boolean } // zone: 'Z', a TZID, or '' = floating

function stamp(v: string, tzid = ''): Stamp {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(v)
  if (!m) throw new Error(`bad date ${v}`)
  const [, y, mo, d, h, mi, s, z] = m
  return { wall: Date.UTC(+y, +mo - 1, +d, +(h ?? 0), +(mi ?? 0), +(s ?? 0)), zone: z ? 'Z' : tzid, allDay: h === undefined }
}

const formats = new Map<string, Intl.DateTimeFormat | null>()
function zoneFormat(tz: string) {
  if (!formats.has(tz)) {
    try { formats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })) }
    catch { formats.set(tz, null) } // a zone name the browser doesn't know (e.g. Outlook's "Eastern Standard Time")
  }
  return formats.get(tz)!
}

/** The real moment a wall time names in `zone`. */
function instant(wall: Wall, zone: string): number {
  if (zone === 'Z') return wall
  const f = zone && zoneFormat(zone)
  if (!f) { const d = new Date(wall); return +new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) }
  // How far the zone is from UTC at about that moment; checked twice so DST edges settle.
  const offset = (t: number) => {
    const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, +x.value]))
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000
  }
  const guess = wall - offset(wall)
  return wall - offset(guess)
}

/** ISO 8601 duration like PT1H30M or P1D → milliseconds. */
function duration(v: string) {
  const m = /P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/.exec(v)
  if (!m) return 0
  const [, w, d, h, mi, s] = m.map(x => +(x ?? 0))
  return (((w * 7 + d) * 24 + h) * 60 + mi) * 60_000 + s * 1000
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** Moments a repeating event starts inside [from, to). Handles the common rules: daily, weekly
 *  (with BYDAY), monthly and yearly on the same date, with INTERVAL, COUNT and UNTIL. */
function* repeats(first: Stamp, rule: string, from: number, to: number): Generator<{ wall: Wall; at: number }> {
  const r: Record<string, string> = Object.fromEntries(rule.split(';').map(p => p.split('=')))
  const step = Math.max(1, +(r.INTERVAL ?? 1))
  let end = to
  if (r.UNTIL) {
    const u = stamp(r.UNTIL, first.zone === 'Z' ? '' : first.zone)
    // A date-only UNTIL includes that whole day.
    end = Math.min(to, u.allDay ? instant(u.wall + DAY, first.zone) : instant(u.wall, u.zone) + 1)
  }
  let left = r.COUNT ? +r.COUNT : Infinity
  const f = new Date(first.wall)
  const [Y, M, D, h, mi] = [f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), f.getUTCHours(), f.getUTCMinutes()]
  const dow = f.getUTCDay()
  const byDay = r.BYDAY ? r.BYDAY.split(',').map(x => DAYS.indexOf(x.slice(-2))).sort((a, b) => a - b) : [dow]
  // Without COUNT, skip straight to the import window instead of walking from a start years ago.
  const gap = r.COUNT ? 0 : Math.max(0, from - first.wall - 2 * DAY)
  const skip = { DAILY: gap / DAY, WEEKLY: gap / (7 * DAY), MONTHLY: gap / (31 * DAY), YEARLY: gap / (366 * DAY) }[r.FREQ] ?? 0
  // ponytail: no BYMONTHDAY/BYSETPOS ("2nd Tuesday"); those fall back to the start date's pattern.
  for (let i = Math.floor(skip / step) * step, stop = i + 5000 * step; left > 0 && i < stop; i += step) {
    let batch: Wall[]
    if (r.FREQ === 'DAILY') batch = [Date.UTC(Y, M, D + i, h, mi)]
    else if (r.FREQ === 'WEEKLY') batch = byDay.map(d => Date.UTC(Y, M, D - dow + i * 7 + d, h, mi)).filter(w => w >= first.wall)
    else if (r.FREQ === 'MONTHLY') batch = [Date.UTC(Y, M + i, D, h, mi)].filter(w => new Date(w).getUTCDate() === D) // no Feb 31st
    else if (r.FREQ === 'YEARLY') batch = [Date.UTC(Y + i, M, D, h, mi)].filter(w => new Date(w).getUTCMonth() === M) // Feb 29th only in leap years
    else return
    for (const wall of batch) {
      const at = instant(wall, first.zone)
      if (at >= end) return
      left--
      if (at >= from) yield { wall, at }
    }
  }
}

type Props = Record<string, string> & { _ex?: Stamp[] }

export function parseIcs(text: string, fromDate: Date, toDate: Date) {
  const from = +fromDate, to = +toDate
  // Long lines are folded onto following lines that start with a space or tab.
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const all: Props[] = []
  let ev: Props | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = {}; continue }
    if (!ev) continue
    if (line === 'END:VEVENT') { all.push(ev); ev = null; continue }
    const i = line.indexOf(':')
    if (i < 0) continue
    const [key, ...params] = line.slice(0, i).split(';'), value = line.slice(i + 1)
    const tz = params.find(p => p.startsWith('TZID='))?.slice(5).replace(/^"|"$/g, '') ?? ''
    if (key === 'EXDATE') (ev._ex ??= []).push(...value.split(',').map(v => stamp(v, tz)))
    else if (!(key in ev)) { ev[key] = value; if (tz) ev[`${key}#tz`] = tz }
  }

  // A moved or edited single occurrence comes as its own event with RECURRENCE-ID naming the
  // occurrence it replaces: hide that one from the series, and show the edited copy instead.
  const moved = new Map<string, Stamp[]>()
  for (const e of all) if (e['RECURRENCE-ID'] && e.UID) {
    const list = moved.get(e.UID) ?? []
    list.push(stamp(e['RECURRENCE-ID'], e['RECURRENCE-ID#tz']))
    moved.set(e.UID, list)
  }

  const events: IcsEvent[] = []
  let allDay = 0
  for (const e of all) {
    if (!e.DTSTART || e.STATUS === 'CANCELLED') continue
    const s = stamp(e.DTSTART, e['DTSTART#tz'])
    if (s.allDay) { allDay++; continue }
    const first = instant(s.wall, s.zone)
    const endStamp = e.DTEND && stamp(e.DTEND, e['DTEND#tz'])
    const length = endStamp ? instant(endStamp.wall, endStamp.zone) - first : duration(e.DURATION ?? 'PT1H')
    const override = e['RECURRENCE-ID']
    // Exclusions match by moment, or by date when they carry no time.
    const out = [...(e._ex ?? []), ...(override ? [] : moved.get(e.UID) ?? [])]
    const outAt = new Set(out.filter(x => !x.allDay).map(x => instant(x.wall, x.zone || s.zone)))
    const outDay = new Set(out.filter(x => x.allDay).map(x => wallDate(x.wall)))
    const starts = e.RRULE && !override ? [...repeats(s, e.RRULE, from, to)] : first >= from && first < to ? [{ wall: s.wall, at: first }] : []
    for (const { wall, at } of starts) {
      if (outAt.has(at) || outDay.has(wallDate(wall))) continue
      const local = new Date(at)
      const start = local.getHours() * 60 + local.getMinutes()
      // A timed event running past midnight stops at the end of its first day.
      const end = Math.min(24 * 60, start + Math.max(15, Math.round(length / 60_000)))
      const key = override ? `r${override}` : iso(local)
      events.push({ uid: `${e.UID ?? e.SUMMARY}@${key}`, title: unescape(e.SUMMARY ?? 'Busy'), date: iso(local), start, end,
        ...(e.DESCRIPTION ? { note: unescape(e.DESCRIPTION).slice(0, 500) } : {}) })
    }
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
