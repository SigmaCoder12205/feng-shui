import { test } from 'node:test'
import assert from 'node:assert/strict'
import { merge } from './merge.ts'

const d = (ids: string[], gone?: Record<string, number>) => ({ blocks: ids.map(id => ({ id })), tasks: [], cats: [], gone })

test('item deleted on one device stays deleted after merge', () => {
  const phone = d(['a'], { b: 1 }), laptop = d(['a', 'b'])
  assert.deepEqual(merge(phone, laptop).blocks, [{ id: 'a' }])
  assert.deepEqual(merge(laptop, phone).blocks, [{ id: 'a' }])
})
test('keeps additions from both, skips samples', () => {
  const m = merge(d(['a']), d(['b', 'sample-c']))
  assert.deepEqual(m.blocks.map(x => x.id), ['a', 'b'])
})
