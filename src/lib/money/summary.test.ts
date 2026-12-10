// Ported from Next Dollar's store/insights.test.js (same fixtures and expectations),
// on Money's rows: spending is a card swipe on a counted account, income is money in.
import { describe, expect, it } from 'vitest'
import type { SpendTx } from './spending'
import {
  averageMonthlySpend, avgCumulativeByDay, biggestMovers, categorySpendForMonth, categoryTrend, cumulativeSpendByDay,
  monthlyTrend, paceVsUsual, recentMonthKeys, type Ledger,
} from './summary'

let n = 0
const tx = (date: string, category_id: string | null, amount: number, over: Partial<SpendTx> = {}): SpendTx => ({
  id: `t${++n}`, account_id: 'card', date, amount, pending: false, is_transfer: false, from_fund: false, category_id,
  plaid_category_primary: 'GENERAL_MERCHANDISE', ...over,
})
const SPEND = new Set(['card', 'chk'])
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12)
const seeded = (): SpendTx[] => [
  tx('2026-03-10', 'groceries', 100), tx('2026-03-12', 'dining', 50),
  tx('2026-04-05', 'groceries', 200),
  tx('2026-05-02', 'groceries', 120), tx('2026-05-03', 'travel', 400),
]
const ledger = (txs: SpendTx[], today: Date): Ledger => ({ txs, spendingAccounts: SPEND, today })

describe('recentMonthKeys', () => {
  it('lists n months ending at the anchor, oldest first, across a year boundary', () => {
    expect(recentMonthKeys('2026-05', 3)).toEqual(['2026-03', '2026-04', '2026-05'])
    expect(recentMonthKeys('2026-01', 3)).toEqual(['2025-11', '2025-12', '2026-01'])
  })
})

describe('categorySpendForMonth', () => {
  it('sums by category for one month', () => {
    expect(Object.fromEntries(categorySpendForMonth(ledger(seeded(), day(2026, 6, 15)), '2026-03'))).toEqual({ groceries: 100, dining: 50 })
  })

  it('uses the Categories rule: transfers, income, fund purchases and pending rows in a closed month are out; refunds net', () => {
    const rows = [
      ...seeded(),
      tx('2026-03-20', null, 412.37, { is_transfer: true }), tx('2026-03-21', null, -1500, { account_id: 'chk', plaid_category_primary: 'INCOME' }),
      tx('2026-03-22', 'groceries', 60, { from_fund: true }), tx('2026-03-23', 'groceries', 9, { pending: true }),
      tx('2026-03-24', 'groceries', -20),
    ]
    expect(categorySpendForMonth(ledger(rows, day(2026, 6, 15)), '2026-03').get('groceries')).toBe(80)
  })
})

describe('biggestMovers', () => {
  it('closed month: whole-month compare against the previous month, cutoffDay null', () => {
    const { movers, cutoffDay } = biggestMovers(ledger(seeded(), day(2026, 6, 15)), '2026-05')
    expect(cutoffDay).toBeNull()
    expect(movers[0]).toMatchObject({ category: 'travel', current: 400, baseline: 0, delta: 400 })
    expect(movers.find((m) => m.category === 'groceries')).toMatchObject({ baseline: 200, delta: -80 })
  })

  it('current month: compares spending through the same day of both months', () => {
    const rows = [...seeded(), tx('2026-04-20', 'dining', 300)]
    const partial = biggestMovers(ledger(rows, day(2026, 5, 10)), '2026-05')
    expect(partial.cutoffDay).toBe(10)
    expect(partial.movers.find((m) => m.category === 'dining')).toBeUndefined()
    const closed = biggestMovers(ledger(rows, day(2026, 6, 15)), '2026-05')
    expect(closed.movers.find((m) => m.category === 'dining')).toMatchObject({ baseline: 300, delta: -300 })
  })

  it('day 1 of the current month has nothing to compare', () => {
    const { movers, cutoffDay } = biggestMovers(ledger(seeded(), day(2026, 5, 1)), '2026-05')
    expect(cutoffDay).toBe(1)
    expect(movers).toEqual([])
  })

  it('same-day cutoff across December → January', () => {
    const rows = [tx('2025-12-10', 'groceries', 100), tx('2025-12-20', 'groceries', 50), tx('2026-01-05', 'groceries', 80)]
    const { movers, cutoffDay } = biggestMovers(ledger(rows, day(2026, 1, 15)), '2026-01')
    expect(cutoffDay).toBe(15)
    expect(movers.find((m) => m.category === 'groceries')).toMatchObject({ current: 80, baseline: 100, delta: -20 })
  })

  it('a day-31 cutoff counts all of a shorter previous month', () => {
    const rows = [tx('2026-02-28', 'groceries', 60), tx('2026-03-15', 'groceries', 100)]
    const { movers } = biggestMovers(ledger(rows, day(2026, 3, 31)), '2026-03')
    expect(movers.find((m) => m.category === 'groceries')).toMatchObject({ baseline: 60, delta: 40 })
  })

  it('a 3-month baseline averages the prior three months', () => {
    const { movers } = biggestMovers(ledger(seeded(), day(2026, 6, 15)), '2026-05', { baselineMonths: 3 })
    expect(movers.find((m) => m.category === 'groceries')).toMatchObject({ baseline: 100, delta: 20 })
    expect(movers.find((m) => m.category === 'travel')).toMatchObject({ baseline: 0, delta: 400 })
  })

  it('uncategorized spending moves like a category', () => {
    const { movers } = biggestMovers(ledger([...seeded(), tx('2026-05-04', null, 30)], day(2026, 6, 15)), '2026-05')
    expect(movers.find((m) => m.category === null)).toMatchObject({ current: 30, delta: 30 })
  })
})

describe('monthlyTrend', () => {
  it('income is money in, net is income − spent; months without income are $0', () => {
    const rows = [
      ...seeded(),
      tx('2026-05-06', null, -1000, { account_id: 'chk', plaid_category_primary: 'INCOME' }),
      tx('2026-05-07', null, -500, { account_id: 'chk', plaid_category_primary: 'TRANSFER_IN' }), // unpaired transfer in
      tx('2026-05-08', null, -250, { account_id: 'chk', plaid_category_primary: 'TRANSFER_IN', is_transfer: true }), // paired: not income
    ]
    const t = monthlyTrend(ledger(rows, day(2026, 6, 15)), '2026-05', 4)
    expect(t.find((x) => x.monthKey === '2026-05')).toMatchObject({ spent: 520, income: 1500, net: 980 })
    expect(t.find((x) => x.monthKey === '2026-03')).toMatchObject({ spent: 150, income: 0, net: -150 })
    expect(t.map((x) => x.monthKey)).toEqual(['2026-02', '2026-03', '2026-04', '2026-05'])
  })
})

describe('averageMonthlySpend', () => {
  it('averages only months with spending', () => {
    expect(averageMonthlySpend(monthlyTrend(ledger(seeded(), day(2026, 6, 15)), '2026-05', 6))).toBe(290)
  })
  it('zero when nothing has been spent', () => {
    expect(averageMonthlySpend(monthlyTrend(ledger([], day(2026, 6, 15)), '2026-05', 6))).toBe(0)
  })
})

describe('categoryTrend', () => {
  it('one category per month over the window, average over active months only', () => {
    const { rows, avg } = categoryTrend(ledger(seeded(), day(2026, 6, 15)), 'groceries', '2026-05', 4)
    expect(rows.map((r) => r.spent)).toEqual([0, 100, 200, 120])
    expect(avg).toBe(140)
  })
  it('zero rows and zero average for an unknown category', () => {
    const { rows, avg } = categoryTrend(ledger(seeded(), day(2026, 6, 15)), 'nope', '2026-05', 3)
    expect(rows.every((r) => r.spent === 0)).toBe(true)
    expect(avg).toBe(0)
  })
})

describe('cumulativeSpendByDay', () => {
  it('dense days with carry-forward for a closed month', () => {
    const c = cumulativeSpendByDay(ledger(seeded(), day(2026, 6, 15)), '2026-05')
    expect(c.length).toBe(31)
    expect(c[0]).toEqual({ day: 1, cum: 0 })
    expect(c[1]).toEqual({ day: 2, cum: 120 })
    expect(c[2]).toEqual({ day: 3, cum: 520 })
    expect(c[30]).toEqual({ day: 31, cum: 520 })
  })
  it('the current month stops at today', () => {
    expect(cumulativeSpendByDay(ledger(seeded(), day(2026, 5, 4)), '2026-05').map((x) => x.cum)).toEqual([0, 120, 520, 520])
  })
  it('a future month is empty', () => {
    expect(cumulativeSpendByDay(ledger(seeded(), day(2026, 6, 15)), '2026-07')).toEqual([])
  })
})

describe('avgCumulativeByDay and the pace headline', () => {
  it('averages prior active months per day, carrying shorter months forward', () => {
    const ref = avgCumulativeByDay(ledger(seeded(), day(2026, 5, 10)), '2026-05')
    expect(ref.length).toBe(31)
    expect(ref.find((r) => r.day === 5)!.cum).toBe(100)
    expect(ref.find((r) => r.day === 31)!.cum).toBe(175)
  })
  it('empty with no prior history', () => {
    expect(avgCumulativeByDay(ledger([], day(2026, 5, 10)), '2026-05')).toEqual([])
  })
  it('compares spent so far with the usual by the same day', () => {
    const l = ledger(seeded(), day(2026, 5, 10))
    expect(paceVsUsual(cumulativeSpendByDay(l, '2026-05'), avgCumulativeByDay(l, '2026-05'))).toEqual({ spent: 520, usual: 150, diff: 370 }) // day 10: (Mar 100 + Apr 200) / 2
    expect(paceVsUsual(cumulativeSpendByDay(l, '2026-05'), [])).toBeNull()
  })
})
