import { describe, expect, it } from 'vitest'
import type { SpendTx } from './spending'
import type { DayPoint, Ledger } from './summary'
import { usualByCategory } from './categoryUsual'
import { niceTicks, projectedMonthEnd } from './pace'

const curve = (...cum: number[]): DayPoint[] => cum.map((c, i) => ({ day: i + 1, cum: c }))

describe('projectedMonthEnd', () => {
  it('adds what the usual month still spends after today', () => {
    // Day 2 of a 4-day month at $150; the usual month goes from $100 on day 2 to $400.
    expect(projectedMonthEnd(curve(50, 150), curve(40, 100, 250, 400), 4)).toBe(450)
  })
  it('a usual curve longer than this month stops at this month’s last day', () => {
    expect(projectedMonthEnd(curve(10), curve(5, 20, 30, 99), 3)).toBe(35) // 10 + (30 − 5), not the 31st's 99
  })
  it('a usual curve that ran out carries its last value', () => {
    expect(projectedMonthEnd(curve(10, 20, 30), curve(5, 8), 5)).toBe(30)
  })
  it('nothing to project without history, without a start, or once the month is over', () => {
    expect(projectedMonthEnd(curve(10), [], 30)).toBeNull()
    expect(projectedMonthEnd([], curve(10), 30)).toBeNull()
    expect(projectedMonthEnd(curve(1, 2, 3), curve(1, 2, 3), 3)).toBeNull()
  })
})

describe('niceTicks', () => {
  it('round steps from zero up to the value', () => {
    expect(niceTicks(2060)).toEqual([0, 1000, 2000])
    expect(niceTicks(6906)).toEqual([0, 2000, 4000, 6000])
    expect(niceTicks(950)).toEqual([0, 250, 500, 750])
    expect(niceTicks(40)).toEqual([0, 10, 20, 30, 40])
    expect(niceTicks(7.5, 3)).toEqual([0, 2.5, 5, 7.5])
  })
  it('nothing to scale is a single zero', () => {
    expect(niceTicks(0)).toEqual([0])
    expect(niceTicks(-5)).toEqual([0])
    expect(niceTicks(Infinity)).toEqual([0])
  })
})

describe('usualByCategory', () => {
  let n = 0
  const tx = (date: string, category_id: string | null, amount: number, over: Partial<SpendTx> = {}): SpendTx => ({
    id: `t${++n}`, account_id: 'card', date, amount, pending: false, is_transfer: false, from_fund: false, category_id,
    plaid_category_primary: 'GENERAL_MERCHANDISE', ...over,
  })
  const ledger = (txs: SpendTx[]): Ledger => ({ txs, spendingAccounts: new Set(['card']), today: new Date(2026, 5, 10, 12) })

  it('averages the three months before, and a month a category skipped still counts as a month', () => {
    const u = usualByCategory(ledger([
      tx('2026-03-05', 'groceries', 300), tx('2026-04-05', 'groceries', 330), tx('2026-05-05', 'groceries', 360),
      tx('2026-04-20', 'school', 150),
      tx('2026-06-02', 'groceries', 999), // this month is not part of its own usual
      tx('2026-02-02', 'groceries', 999), // nor is anything older than the window
    ]), '2026-06')
    expect(u.get('groceries')).toBe(330)
    expect(u.get('school')).toBe(50)
  })

  it('a short history divides by the months it has', () => {
    const u = usualByCategory(ledger([tx('2026-05-05', 'groceries', 200), tx('2026-05-09', null, 40)]), '2026-06')
    expect(u.get('groceries')).toBe(200)
    expect(u.get(null)).toBe(40)
  })

  it('transfers, trips and fund purchases stay out, and no history is an empty map', () => {
    const u = usualByCategory(ledger([
      tx('2026-05-05', 'travel', 500, { trip_id: 'japan' }), tx('2026-05-06', 'gifts', 60, { from_fund: true }), tx('2026-05-07', null, 250, { is_transfer: true }),
      tx('2026-05-08', 'coffee', 12),
    ]), '2026-06')
    expect([...u.entries()]).toEqual([['coffee', 12]])
    expect(usualByCategory(ledger([]), '2026-06').size).toBe(0)
  })
})
