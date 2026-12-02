import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { delay, type Answer, type Mode } from './shift.ts'

interface Case {
  name: string
  slots: [string, number, number, Mode][]
  delay: [string, number]
  answers: Record<string, Answer>
  needs?: string
  expect: [string, number, number][]
}

const cases: Case[] = JSON.parse(readFileSync(new URL('../../shared/shift-cases.json', import.meta.url), 'utf8'))

for (const c of cases) test(c.name, () => {
  const r = delay(c.slots.map(([id, start, end, mode]) => ({ id, start, end, mode })), ...c.delay, c.answers)
  assert.equal(r.needs, c.needs)
  const got = Object.fromEntries(r.slots.map(s => [s.id, [s.start, s.end]]))
  for (const [id, start, end] of c.expect) assert.deepEqual(got[id], [start, end], id)
})
