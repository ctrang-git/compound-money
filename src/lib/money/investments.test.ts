import { describe, expect, it } from 'vitest'
import {
  accountLabel, allocation, avgCost, cardRows, changeFor, dayChange, positionReturn, snapshotAt, sortAccounts, totals, valueSeries, weight, type Holding,
} from './investments'

const h = (over: Partial<Holding>): Holding => ({
  account_id: 'brk', security_id: 'x', as_of: '2026-11-10', ticker: null, name: null, security_type: 'equity',
  quantity: 1, price: null, value: 0, cost_basis: null, is_cash: false, price_as_of: null, ...over,
})

// Prod on 11/10 (grill checkpoint): Brokerage and Roth.
const day = (as_of: string, price_as_of: string | null, bump = 0): Holding[] => [
  h({ as_of, price_as_of, account_id: 'brk', security_id: 'msft', ticker: 'MSFT', quantity: 40, price: 545.18 + bump, value: 21807 + 40 * bump, cost_basis: 3964 }),
  h({ as_of, price_as_of, account_id: 'brk', security_id: 'ms', ticker: 'MS', quantity: 100, price: 187.1, value: 18710, cost_basis: 5644 }),
  h({ as_of, account_id: 'brk', security_id: 'ps', name: 'Preferred Savings', security_type: 'cash', value: 14206, is_cash: true }),
  h({ as_of, account_id: 'brk', security_id: 'usd', name: 'USD', security_type: 'cash', value: 250, is_cash: true }),
  h({ as_of, price_as_of, account_id: 'roth', security_id: 'googl', ticker: 'GOOGL', quantity: 50, price: 288.4, value: 14420, cost_basis: 7747 }),
  h({ as_of, price_as_of, account_id: 'roth', security_id: 'panw', ticker: 'PANW', value: 4963, cost_basis: 2697 }),
  h({ as_of, price_as_of, account_id: 'roth', security_id: 'spy', ticker: 'SPY', security_type: 'etf', value: 3823, cost_basis: 2638 }),
  h({ as_of, price_as_of, account_id: 'roth', security_id: 'asml', ticker: 'ASML', value: 3034, cost_basis: 1597 }),
  h({ as_of, price_as_of, account_id: 'roth', security_id: 'avgo', ticker: 'AVGO', value: 2236, cost_basis: 2791 }),
  h({ as_of, price_as_of, account_id: 'roth', security_id: 'poet', ticker: 'POET', value: 210, cost_basis: 524 }),
  h({ as_of, account_id: 'roth', security_id: 'usd', name: 'USD', security_type: 'cash', value: 4190, is_cash: true }),
  h({ as_of, account_id: 'roth', security_id: 'ps', name: 'Preferred Savings', security_type: 'cash', value: 3703, is_cash: true }),
]

describe('totals and return', () => {
  it('matches the 11/10 prod numbers: return leaves cash out', () => {
    const t = totals(day('2026-11-10', '2026-11-07'))
    expect(t.invested).toBe(69203)
    expect(t.basis).toBe(27602)
    expect(t.gain).toBe(41601)
    expect(t.pct).toBeCloseTo(1.507, 3)
    expect(t.cash).toBe(22349)
    expect(t.value).toBe(91552)
    expect(t.excluded).toBe(0)
  })
  it('excludes a position without a basis from return, keeps it in value and invested, and counts it', () => {
    const rows = [h({ value: 1000, cost_basis: 500 }), h({ security_id: 'y', value: 300, cost_basis: null }), h({ security_id: 'c', value: 50, is_cash: true })]
    const t = totals(rows)
    expect(t).toMatchObject({ value: 1350, invested: 1300, cash: 50, basis: 500, gain: 500, excluded: 1 })
    expect(t.pct).toBe(1)
    expect(positionReturn(rows[1])).toBeNull()
    expect(positionReturn(rows[2])).toBeNull()
  })
  it('shows losses as negative gains', () => {
    const r = positionReturn(h({ value: 2236, cost_basis: 2791 }))!
    expect(r.gain).toBe(-555)
    expect(r.pct).toBeCloseTo(-0.199, 3)
  })
  it('average cost is basis ÷ shares (basis is a total)', () => {
    expect(avgCost(h({ quantity: 40, cost_basis: 3964.4 }))).toBeCloseTo(99.11, 2)
    expect(avgCost(h({ quantity: 40, cost_basis: null }))).toBeNull()
    expect(avgCost(h({ is_cash: true, cost_basis: 10 }))).toBeNull()
  })
})

describe('day change by price date', () => {
  it('is hidden while every snapshot has the same price date (Plaid lags)', () => {
    const hist = [...day('2026-11-09', '2026-11-07'), ...day('2026-11-10', '2026-11-07')]
    expect(dayChange(day('2026-11-10', '2026-11-07'), hist)).toBeNull()
  })
  it('is hidden before price dates are saved', () => {
    const hist = [...day('2026-11-09', null), ...day('2026-11-10', '2026-11-07')]
    expect(dayChange(day('2026-11-10', '2026-11-07'), hist)).toBeNull()
  })
  it('is the price move between the two latest distinct price dates × current shares, not a value difference', () => {
    const now = day('2026-11-12', '2026-11-11', 2)
    now[0].quantity = 41 // a buy on the latest day: change uses current shares, the buy is not a gain
    now[0].value = 41 * (545.18 + 2)
    const hist = [...day('2026-11-09', '2026-11-07'), ...day('2026-11-10', '2026-11-07', 1), ...day('2026-11-11', '2026-11-10', 1), ...now]
    const d = dayChange(now, hist)!
    expect(d.since).toBe('2026-11-10')
    expect(d.change).toBe(41) // MSFT 1 × 41 shares; everything else flat
    expect(changeFor(now.filter((x) => x.account_id === 'roth'), d.byKey)).toBe(0)
    expect(changeFor(now.filter((x) => x.account_id === 'brk'), d.byKey)).toBe(41)
  })
  it('for a past month uses only history up to that month', () => {
    const hist = [...day('2026-11-27', '2026-11-26'), ...day('2026-11-30', '2026-11-27', 3), ...day('2026-12-02', '2026-12-01', 5)]
    const nov = snapshotAt(hist, '2026-11', '2026-12')
    const d = dayChange(nov.rows, hist.filter((x) => x.as_of <= nov.asOf!))!
    expect(d.since).toBe('2026-11-26')
    expect(d.change).toBe(120)
  })
})

describe('the snapshot for a month', () => {
  const hist = [...day('2026-11-09', null), ...day('2026-11-30', null), ...day('2026-12-03', null)]
  it('takes the last snapshot on or before a past month’s end', () => {
    const s = snapshotAt(hist, '2026-11', '2026-12')
    expect(s.has).toBe(true)
    expect(s.asOf).toBe('2026-11-30')
    expect(s.rows).toHaveLength(12)
  })
  it('takes the latest snapshot in the current month', () => {
    expect(snapshotAt(hist, '2026-12', '2026-12').asOf).toBe('2026-12-03')
  })
  it('has nothing for a month without snapshots', () => {
    const s = snapshotAt(hist, '2026-10', '2026-12')
    expect(s.has).toBe(false)
    expect(s.rows).toEqual([])
  })
  it('picks per account, so an account synced a day earlier still shows', () => {
    const rows = [h({ account_id: 'a', as_of: '2026-11-29', value: 1 }), h({ account_id: 'b', as_of: '2026-11-30', value: 2 })]
    expect(snapshotAt(rows, '2026-11', '2026-12').rows).toHaveLength(2)
  })
})

describe('allocation and weights', () => {
  it('matches the 11/10 Roth split and adds to 100%', () => {
    const roth = day('2026-11-10', null).filter((x) => x.account_id === 'roth')
    const a = allocation(roth)
    expect(a.map((s) => s.label)).toEqual(['GOOGL', 'Cash', 'PANW', 'SPY', 'ASML', 'AVGO', 'POET'])
    expect(a.map((s) => Math.round(s.pct * 1000) / 10)).toEqual([39.4, 21.6, 13.6, 10.5, 8.3, 6.1, 0.6])
    expect(a.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(1, 10)
  })
  it('all accounts: cash is one segment, first on 11/10', () => {
    const a = allocation(day('2026-11-10', null))
    expect(a[0]).toMatchObject({ label: 'Cash', value: 22349 })
    expect(a.filter((s) => s.label === 'Cash')).toHaveLength(1)
    expect(Math.round(a[1].pct * 1000) / 10).toBe(23.8) // MSFT
  })
  it('merges a ticker held in two accounts', () => {
    const a = allocation([h({ ticker: 'SPY', value: 100 }), h({ account_id: 'roth', ticker: 'SPY', value: 300 })])
    expect(a).toEqual([{ key: 'SPY', label: 'SPY', value: 400, pct: 1 }])
  })
  it('weights a position in its account and in the total', () => {
    const rows = day('2026-11-10', null)
    const msft = rows[0]
    expect(weight(msft, rows.filter((x) => x.account_id === 'brk'))).toBeCloseTo(21807 / 54973, 6)
    expect(weight(msft, rows)).toBeCloseTo(21807 / 91552, 6)
  })
})

describe('series and cards', () => {
  it('sums value per day, optionally for one account', () => {
    const hist = [...day('2026-11-09', null), ...day('2026-11-10', null, 1)]
    expect(valueSeries(hist)).toEqual([{ date: '2026-11-09', net: 91552 }, { date: '2026-11-10', net: 91592 }])
    expect(valueSeries(hist, (x) => x.account_id === 'roth')[0].net).toBe(36579)
  })
  it('lists positions by value, then cash as one row', () => {
    const c = cardRows(day('2026-11-10', null).filter((x) => x.account_id === 'brk'))
    expect(c.positions.map((p) => p.ticker)).toEqual(['MSFT', 'MS'])
    expect(c.cash).toBe(14456)
  })
  it('orders Brokerage before Roth and labels them', () => {
    const list = sortAccounts([
      { id: 'r', name: 'IRA - 6389', mask: '6389', kind: 'ira', plaid_subtype: 'roth' },
      { id: 'b', name: 'AAA - 6627', mask: '6627', kind: 'brokerage', plaid_subtype: 'brokerage' },
    ])
    expect(list.map(accountLabel)).toEqual(['Brokerage', 'Roth'])
  })
})
