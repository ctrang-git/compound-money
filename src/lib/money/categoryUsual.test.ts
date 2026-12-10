import { describe, expect, it } from 'vitest'
import { usualByCategory } from './categoryUsual'
import type { Ledger } from './summary'

const today = new Date(2026, 0, 15) // January 2026: the months before are Oct, Nov, Dec 2025
let n = 0
const tx = (date: string, amount: number, over: Record<string, unknown> = {}) => ({
  id: `t${n++}`, account_id: 'card', date, amount, pending: false, is_transfer: false, from_fund: false, trip_id: null,
  category_id: 'food' as string | null, plaid_category_primary: 'FOOD_AND_DRINK', ...over,
})
const ledger = (txs: ReturnType<typeof tx>[]): Ledger => ({ txs, spendingAccounts: new Set(['card']), today } as Ledger)
const obj = (m: Map<string | null, number>) => Object.fromEntries([...m].map(([k, v]) => [k ?? 'none', v]))

describe('usualByCategory', () => {
  it('averages the three months before, across a year boundary, leaving the month itself out', () => {
    const l = ledger([tx('2025-10-05', 30), tx('2025-11-05', 60), tx('2025-12-05', 90), tx('2026-01-05', 1000), tx('2025-09-05', 500)])
    expect(obj(usualByCategory(l, '2026-01'))).toEqual({ food: 60 })
  })

  it('is empty without history', () => {
    expect(usualByCategory(ledger([]), '2026-01').size).toBe(0)
    expect(usualByCategory(ledger([tx('2026-01-02', 40)]), '2026-01').size).toBe(0)
  })

  it('counts only months with spending; a category that skipped one of them still divides by all of them', () => {
    const l = ledger([
      tx('2025-11-03', 40), tx('2025-12-03', 80),
      tx('2025-12-04', 30, { category_id: 'gas' }),
    ]) // October is empty: two months count
    expect(obj(usualByCategory(l, '2026-01'))).toEqual({ food: 60, gas: 15 })
  })

  it('keeps uncategorized under null and nets refunds', () => {
    const l = ledger([
      tx('2025-12-01', 20, { category_id: null }),
      tx('2025-12-02', 100), tx('2025-12-03', -40, { plaid_category_primary: 'GENERAL_MERCHANDISE' }),
    ])
    expect(obj(usualByCategory(l, '2026-01'))).toEqual({ none: 20, food: 60 })
  })

  it('leaves out what the limits leave out: pending rows in a closed month, trips, fund purchases, transfers, income, other accounts', () => {
    const l = ledger([
      tx('2025-12-01', 50),
      tx('2025-12-02', 500, { pending: true }),
      tx('2025-12-03', 500, { trip_id: 'nash' }),
      tx('2025-12-04', 500, { from_fund: true }),
      tx('2025-12-05', 500, { is_transfer: true }),
      tx('2025-12-06', -500, { plaid_category_primary: 'INCOME' }),
      tx('2025-12-07', 500, { account_id: 'savings' }),
    ])
    expect(obj(usualByCategory(l, '2026-01'))).toEqual({ food: 50 })
  })

  it('rounds to cents and takes another window length', () => {
    const l = ledger([tx('2025-10-01', 10), tx('2025-11-01', 20), tx('2025-12-01', 10.02)])
    expect(obj(usualByCategory(l, '2026-01'))).toEqual({ food: 13.34 })
    expect(obj(usualByCategory(l, '2026-01', 2))).toEqual({ food: 15.01 })
  })
})
