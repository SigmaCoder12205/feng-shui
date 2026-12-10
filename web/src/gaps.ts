// Free time in a day, for the day summary and for fitting a task into the next open slot.
interface Span { start: number; end: number; skipped?: boolean }

/** Free [start, end] ranges between `from` and `to` (minutes), ignoring skipped plans. */
export function gaps(blocks: Span[], from: number, to: number): [number, number][] {
  const out: [number, number][] = []
  let edge = from
  for (const b of blocks.filter(b => !b.skipped).sort((a, b) => a.start - b.start)) {
    if (b.start > edge) out.push([edge, Math.min(b.start, to)])
    edge = Math.max(edge, b.end)
    if (edge >= to) break
  }
  if (edge < to) out.push([edge, to])
  return out.filter(([s, e]) => e > s)
}

/** Start of the first gap at least `dur` long, or undefined if nothing fits. */
export const fit = (blocks: Span[], dur: number, from: number, to: number) =>
  gaps(blocks, from, to).find(([s, e]) => e - s >= dur)?.[0]
