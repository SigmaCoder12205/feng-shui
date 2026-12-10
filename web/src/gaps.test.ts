import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fit, gaps } from './gaps.ts'

const b = (start: number, end: number, skipped = false) => ({ start, end, skipped })

test('gaps between, around and through overlapping plans', () => {
  assert.deepEqual(gaps([b(60, 120), b(100, 180), b(240, 300)], 0, 360), [[0, 60], [180, 240], [300, 360]])
})
test('skipped plans count as free, `from` clips the start', () => {
  assert.deepEqual(gaps([b(0, 60), b(60, 120, true)], 30, 180), [[60, 180]])
})
test('fit picks the first gap long enough', () => {
  const day = [b(0, 60), b(90, 200)]
  assert.equal(fit(day, 30, 0, 300), 60)
  assert.equal(fit(day, 45, 0, 300), 200)
  assert.equal(fit(day, 200, 0, 300), undefined)
})
