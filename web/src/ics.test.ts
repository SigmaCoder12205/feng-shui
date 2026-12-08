import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseIcs } from './ics.ts'

// '|' in a test line marks a fold: the rest continues on a new line that starts with a space.
const cal = (...events: string[]) => ['BEGIN:VCALENDAR', ...events.flatMap(e => ['BEGIN:VEVENT', ...e.trim().split('\n').map(l => l.trim().replace('|', '\r\n ')), 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n')
const from = new Date(2026, 11, 1), to = new Date(2027, 0, 1)

test('timed event, folded title, escaped text', () => {
  const { events } = parseIcs(cal(`UID:a\nDTSTART:20261208T090000\nDTEND:20261208T103000\nSUMMARY:Team| sync\\, weekly\nDESCRIPTION:Room 4\\nBring notes`), from, to)
  assert.deepEqual(events, [{ uid: 'a@2026-12-08', title: 'Team sync, weekly', note: 'Room 4\nBring notes', date: '2026-12-08', start: 540, end: 630 }])
})

test('all-day counted not imported; cancelled and outside window dropped', () => {
  const r = parseIcs(cal('UID:b\nDTSTART;VALUE=DATE:20261210\nSUMMARY:Holiday', 'UID:c\nDTSTART:20261211T090000\nSTATUS:CANCELLED', 'UID:d\nDTSTART:20250101T090000'), from, to)
  assert.equal(r.events.length, 0)
  assert.equal(r.allDay, 1)
})

test('weekly repeat with BYDAY, COUNT and EXDATE', () => {
  const { events } = parseIcs(cal('UID:g\nDTSTART;TZID=Europe/London:20261201T180000\nDURATION:PT1H\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4\nEXDATE;TZID=Europe/London:20261203T180000\nSUMMARY:Gym'), from, to)
  assert.deepEqual(events.map(e => [e.date, e.start, e.end]), [['2026-12-01', 1080, 1140], ['2026-12-08', 1080, 1140], ['2026-12-10', 1080, 1140]])
})

test('daily repeat with UNTIL, late event clipped at midnight', () => {
  const { events } = parseIcs(cal('UID:n\nDTSTART:20261230T230000\nDTEND:20261231T010000\nRRULE:FREQ=DAILY;UNTIL=20261231T235959\nSUMMARY:Night'), from, to)
  assert.deepEqual(events.map(e => [e.date, e.start, e.end]), [['2026-12-30', 1380, 1440], ['2026-12-31', 1380, 1440]])
})
