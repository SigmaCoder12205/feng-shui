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

// These run with TZ=Europe/London (see package.json), so "local" below means London.
const year = (from: Date, to: Date, ...events: string[]) => parseIcs(cal(...events), from, to).events.map(e => [e.date, e.start])

test('UTC repeat keeps its UTC time across daylight saving', () => {
  const r = year(new Date(2027, 2, 26), new Date(2027, 2, 31), 'UID:u\nDTSTART:20270101T090000Z\nRRULE:FREQ=DAILY\nSUMMARY:Call')
  assert.deepEqual(r, [['2027-03-26', 540], ['2027-03-27', 540], ['2027-03-28', 600], ['2027-03-29', 600], ['2027-03-30', 600]])
})

test('named zone is converted to local time', () => {
  assert.deepEqual(year(from, to, 'UID:ny\nDTSTART;TZID=America/New_York:20261208T090000\nSUMMARY:NY'), [['2026-12-08', 840]])
})

test('date-only UNTIL includes the last day; date-only EXDATE skips that day', () => {
  const r = year(from, to, 'UID:x\nDTSTART:20261228T090000\nRRULE:FREQ=DAILY;UNTIL=20261231\nEXDATE;VALUE=DATE:20261229\nSUMMARY:X')
  assert.deepEqual(r.map(x => x[0]), ['2026-12-28', '2026-12-30', '2026-12-31'])
})

test('yearly on Feb 29 only lands in leap years', () => {
  const r = year(new Date(2027, 0, 1), new Date(2029, 0, 1), 'UID:l\nDTSTART:20240229T120000\nRRULE:FREQ=YEARLY\nSUMMARY:Leap')
  assert.deepEqual(r, [['2028-02-29', 720]])
})

test('a moved occurrence replaces the original', () => {
  const r = year(from, to,
    'UID:m\nRECURRENCE-ID:20261207T100000\nDTSTART:20261208T150000\nDTEND:20261208T160000\nSUMMARY:Moved',
    'UID:m\nDTSTART:20261130T100000\nDTEND:20261130T110000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:Weekly')
  // Nov 30 is before the window; Dec 7 was moved to Dec 8 at 15:00; Dec 14 is untouched.
  assert.deepEqual(r, [['2026-12-08', 900], ['2026-12-14', 600]])
})

test('a daily series that began years ago still shows in the window', () => {
  assert.equal(year(from, new Date(2026, 11, 4), 'UID:o\nDTSTART:20050101T070000\nRRULE:FREQ=DAILY\nSUMMARY:Old').length, 3)
})
