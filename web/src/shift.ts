// Flexible-day rules. Every platform ports this file and must pass shared/shift-cases.json.

export type Mode = 'shift' | 'pinned' | 'ask'
export type Answer = 'shift' | 'shrink' | 'leave'
export interface Slot { id: string; start: number; end: number; mode: Mode }

export const MIN_LENGTH = 5 // minutes

/**
 * Block `id` runs `minutes` late: its end moves later and later blocks react by their mode.
 * - shift:  moves later, keeps its length.
 * - pinned: never moves. The block pushing into it shrinks to fit, or jumps past it if it can't.
 *           The late block itself is never shrunk: you are late, so it overlaps instead.
 * - ask:    needs an answer (shift, shrink or leave). Returns `needs` until one is given.
 * A free gap absorbs the delay and stops the cascade.
 */
export function delay<T extends Slot>(
  slots: T[], id: string, minutes: number, answers: Record<string, Answer> = {},
): { slots: T[]; needs?: string } {
  const out = slots.map(s => ({ ...s })).sort((a, b) => a.start - b.start)
  const i = out.findIndex(s => s.id === id)
  if (i < 0) return { slots: out }
  let last = out[i]
  last.end += minutes
  let wall = last.end
  for (const s of out.slice(i + 1)) {
    if (s.start >= wall) break
    const how = s.mode === 'ask' ? answers[s.id] : s.mode
    if (!how) return { slots, needs: s.id }
    if (how === 'leave') { wall = Math.max(wall, s.end); continue }
    if (how === 'pinned') {
      if (last.id === id) { wall = Math.max(wall, s.end); continue }
      if (last.start + MIN_LENGTH <= s.start) last.end = s.start
      else { const len = last.end - last.start; last.start = s.end; last.end = s.end + len }
      wall = Math.max(s.end, last.end)
      continue
    }
    if (how === 'shift') { const d = wall - s.start; s.start += d; s.end += d }
    else { s.start = wall; s.end = Math.max(s.end, wall + MIN_LENGTH) } // shrink
    last = s
    wall = s.end
  }
  return { slots: out }
}
