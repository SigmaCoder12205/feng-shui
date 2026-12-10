interface Mergeable { blocks: { id: string }[]; tasks: { id: string }[]; cats: { id: string }[]; gone?: Record<string, number> }

// Two copies of the calendar folded together: everything in `keep`, plus whatever only `add`
// has. Ids in `gone` (deleted on either side) stay deleted. Starter examples (`sample-` ids)
// never get copied from `add`.
export function merge<T extends Mergeable>(keep: T, add: T): T {
  const gone = { ...add.gone, ...keep.gone }
  const union = <X extends { id: string }>(a: X[], b: X[] = []) =>
    [...a, ...b.filter(x => !x.id.startsWith('sample-') && !a.some(y => y.id === x.id))].filter(x => !(x.id in gone))
  return { ...keep, gone, blocks: union(keep.blocks, add.blocks), tasks: union(keep.tasks, add.tasks), cats: union(keep.cats, add.cats) }
}
