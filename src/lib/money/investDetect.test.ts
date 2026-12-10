import { describe, expect, it } from 'vitest'
import { businessDaysBetween, detectBuys, investProgress, type HoldingRow } from './investDetect'
import type { Goal } from './goals'

// One account's day: cash in the money market (is_cash) and MSFT shares at a price.
const day = (as_of: string, cash: number, msft: number, price = 100, extra: Partial<HoldingRow>[] = []): HoldingRow[] => [
  { account_id: 'ms', security_id: 'mmf', as_of, quantity: cash, price: 1, value: cash, is_cash: true },
  { account_id: 'ms', security_id: 'msft', as_of, quantity: msft, price, value: msft * price, is_cash: false, ticker: 'MSFT' },
  ...extra.map((e) => ({ account_id: 'ms', as_of, quantity: 0, price: 1, value: 0, is_cash: false, security_id: 'x', ...e })),
]
// 2026-11-16 is a Monday.
const MON = '2026-11-16', TUE = '2026-11-17', WED = '2026-11-18', THU = '2026-11-19', FRI = '2026-11-20', NEXT_MON = '2026-11-23', NEXT_TUE = '2026-11-24'

const goal = (id: string, target: number, createdAt: string): Goal => ({
  id, name: id, type: 'invest', mode: 'target', kind: 'want', target, targetDate: null, resets: null, earmarksCash: true,
  accountId: 'ms', sortOrder: 0, createdAt: `${createdAt}T15:00:00Z`, archivedAt: null, contributions: [],
})

describe('businessDaysBetween', () => {
  it('skips weekends', () => {
    expect(businessDaysBetween(MON, TUE)).toBe(1)
    expect(businessDaysBetween(FRI, NEXT_MON)).toBe(1)
    expect(businessDaysBetween(THU, NEXT_TUE)).toBe(3)
  })
})

describe('detectBuys', () => {
  it('counts shares up and cash down on the same day', () => {
    const rows = [...day(MON, 10000, 10), ...day(TUE, 8000, 30)]
    expect(detectBuys(rows, MON)).toEqual([{ date: TUE, amount: 2000, tickers: ['MSFT'] }])
  })

  it('pairs shares with cash that leaves up to 3 business days later (settlement lag), dated by the shares', () => {
    const rows = [...day(MON, 10000, 10), ...day(TUE, 10000, 30), ...day(WED, 10000, 30), ...day(THU, 8000, 30)]
    expect(detectBuys(rows, MON)).toEqual([{ date: TUE, amount: 2000, tickers: ['MSFT'] }])
  })

  it('pairs across a weekend, but not past the window', () => {
    const inside = [...day(THU, 10000, 10), ...day(FRI, 10000, 30), ...day(NEXT_MON, 8000, 30)]
    expect(detectBuys(inside, THU).map((b) => b.amount)).toEqual([2000])
    const outside = [...day(MON, 10000, 10), ...day(TUE, 10000, 30), ...day(NEXT_MON, 8000, 30)] // 4 business days
    expect(detectBuys(outside, MON)).toEqual([])
  })

  it('ignores a split (shares, no cash), a deposit and a withdrawal (cash, no shares), and a reinvested dividend', () => {
    const split = [...day(MON, 10000, 10, 100), ...day(TUE, 10000, 20, 50)]
    const deposit = [...day(MON, 10000, 10), ...day(TUE, 15000, 10)]
    const withdrawal = [...day(MON, 10000, 10), ...day(TUE, 7000, 10)]
    const dividend = [...day(MON, 10000, 10), ...day(TUE, 10000, 10.4)]
    for (const rows of [split, deposit, withdrawal, dividend]) expect(detectBuys(rows, MON)).toEqual([])
  })

  it('counts the smaller side when cash fell less than the shares bought', () => {
    const rows = [...day(MON, 10000, 10), ...day(TUE, 9500, 30)] // $2,000 of shares, $500 of cash
    expect(detectBuys(rows, MON)[0].amount).toBe(500)
  })

  it('misses a buy netted out by a same-day deposit (accepted limit)', () => {
    const rows = [...day(MON, 10000, 10), ...day(TUE, 13000, 30)] // +$5,000 deposit, −$2,000 buy
    expect(detectBuys(rows, MON)).toEqual([])
  })

  it('names every security bought that day and counts a new position', () => {
    const rows = [...day(MON, 10000, 10), ...day(TUE, 7000, 30, 100, [{ security_id: 'avgo', ticker: 'AVGO', quantity: 2, price: 500, value: 1000 }])]
    expect(detectBuys(rows, MON)).toEqual([{ date: TUE, amount: 3000, tickers: ['MSFT', 'AVGO'] }])
  })

  it('starts from the last snapshot on or before the start day', () => {
    const rows = [...day(MON, 10000, 10), ...day(TUE, 8000, 30), ...day(WED, 6000, 50)]
    expect(detectBuys(rows, TUE).map((b) => b.date)).toEqual([WED])
  })
})

describe('investProgress', () => {
  it('counts the oldest goal down first, ignores buys before a goal started, and reports what went past plan', () => {
    const rows = [...day(MON, 20000, 10), ...day(TUE, 18000, 30), ...day(WED, 12000, 90), ...day(THU, 5000, 160)]
    const a = goal('a', 3000, MON)
    const b = goal('b', 4000, TUE) // started after Tuesday's buy
    const { byGoal, pastPlan } = investProgress([b, a], rows)
    expect(byGoal.get('a')).toMatchObject({ invested: 3000, remaining: 0 }) // $2,000 Tue + $1,000 of Wed
    expect(byGoal.get('b')).toMatchObject({ invested: 4000, remaining: 0 }) // $4,000 of Wednesday's $6,000; Tuesday's buy predates it
    expect(byGoal.get('a')!.buys.map((x) => [x.date, x.amount])).toEqual([[TUE, 2000], [WED, 1000]])
    expect(pastPlan).toBe(8000) // $15,000 bought in all, $7,000 planned
  })

  it('leaves the amount untouched with no buys, and skips archived goals', () => {
    const rows = day(MON, 10000, 10)
    expect(investProgress([goal('a', 5000, MON)], rows).byGoal.get('a')).toMatchObject({ invested: 0, remaining: 5000 })
    expect(investProgress([{ ...goal('a', 5000, MON), archivedAt: '2026-11-20T00:00:00Z' }], rows).byGoal.size).toBe(0)
  })
})
