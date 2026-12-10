// Reordering categories on the desktop editor. The order is `sort_order`, which
// the phone only ever sets when a category is made, so stored values can tie or
// leave gaps after a delete: a move renumbers the whole list and writes only the
// rows whose number changed.

export interface Ordered { id: string; sort_order: number }

/** The list with one row moved from `from` to `to` (both clamped), as a new array. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  if (from < 0 || from >= next.length) return next
  const [row] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(next.length, to)), 0, row)
  return next
}

/** The `sort_order` writes that make the stored order match `list` as shown: one per row whose number is wrong. */
export function orderPatches<T extends Ordered>(list: T[]): Ordered[] {
  return list.flatMap((c, i) => (c.sort_order === i ? [] : [{ id: c.id, sort_order: i }]))
}

/** Moving the category `id` by `by` places (−1 is up): the new list and what to write. Nothing when it can't move. */
export function moveCategory<T extends Ordered>(list: T[], id: string, by: number): { list: T[]; patches: Ordered[] } {
  const from = list.findIndex((c) => c.id === id)
  const to = from + by
  if (from < 0 || to < 0 || to >= list.length || by === 0) return { list, patches: [] }
  const next = moved(list, from, to)
  return { list: next, patches: orderPatches(next) }
}
