import { describe, expect, it } from 'vitest'
import { moveCategory, moved, orderPatches } from './categoryOrder'

const cats = (...orders: number[]) => orders.map((sort_order, i) => ({ id: 'abcdef'[i], sort_order }))

describe('reordering categories', () => {
  it('moved: takes a row out and puts it back at the new place', () => {
    expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moved(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moved(['a', 'b'], 0, 9)).toEqual(['b', 'a']) // clamped to the end
    expect(moved(['a', 'b'], 5, 0)).toEqual(['a', 'b']) // nothing to move
  })

  it('a step up or down writes only the two rows that swapped', () => {
    expect(moveCategory(cats(0, 1, 2, 3), 'c', -1).patches).toEqual([{ id: 'c', sort_order: 1 }, { id: 'b', sort_order: 2 }])
    expect(moveCategory(cats(0, 1, 2, 3), 'a', 1).list.map((c) => c.id)).toEqual(['b', 'a', 'c', 'd'])
  })

  it('the ends do not move', () => {
    expect(moveCategory(cats(0, 1), 'a', -1).patches).toEqual([])
    expect(moveCategory(cats(0, 1), 'b', 1).patches).toEqual([])
    expect(moveCategory(cats(0, 1), 'zz', 1).patches).toEqual([])
  })

  it('ties and gaps in the stored order are repaired by the first move', () => {
    // Made on the phone and one deleted since: 0, 0, 5, 5.
    const { list, patches } = moveCategory(cats(0, 0, 5, 5), 'd', -1)
    expect(list.map((c) => c.id)).toEqual(['a', 'b', 'd', 'c'])
    expect(patches).toEqual([{ id: 'b', sort_order: 1 }, { id: 'd', sort_order: 2 }, { id: 'c', sort_order: 3 }])
  })

  it('a list already numbered in order needs no writes', () => {
    expect(orderPatches(cats(0, 1, 2))).toEqual([])
  })
})
