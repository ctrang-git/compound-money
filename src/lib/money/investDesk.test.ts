import { describe, expect, it } from 'vitest'
import { allocation, type Holding, type InvAccount } from './investments'
import { concentration, firstDir, holdingLines, nextSort, sortLines } from './investDesk'

const hold = (over: Partial<Holding>): Holding => ({
  account_id: 'brk', security_id: 's', as_of: '2026-12-08', ticker: null, name: null, security_type: 'equity', quantity: 1, price: 1, value: 0, cost_basis: null, is_cash: false, price_as_of: '2026-12-08', ...over,
})
const accounts: InvAccount[] = [
  { id: 'brk', name: 'AAA - 6627', mask: '6627', kind: 'brokerage', plaid_subtype: 'brokerage' },
  { id: 'roth', name: 'IRA - 6389', mask: '6389', kind: 'ira', plaid_subtype: 'roth' },
]
const rows = [
  hold({ security_id: 'vti', ticker: 'VTI', name: 'Total Stock', quantity: 10, price: 300, value: 3000, cost_basis: 2000 }),
  hold({ security_id: 'bnd', ticker: 'BND', name: 'Total Bond', quantity: 20, price: 50, value: 1000, cost_basis: 1100 }),
  hold({ security_id: 'usd', name: 'USD', security_type: 'cash', value: 400, is_cash: true }),
  hold({ security_id: 'mmf', name: 'Sweep', security_type: 'cash', value: 100, is_cash: true }),
  hold({ account_id: 'roth', security_id: 'vti', ticker: 'VTI', name: 'Total Stock', quantity: 5, price: 300, value: 1500, cost_basis: 1500 }),
  hold({ account_id: 'roth', security_id: 'nob', ticker: 'NOB', name: 'No Basis Co', value: 4000, cost_basis: null }),
]

describe('holdingLines', () => {
  const lines = holdingLines(rows, accounts)
  it('makes a line per position with its return and weight, and one cash line per account', () => {
    expect(lines.map((l) => l.key)).toEqual(['brk|vti', 'brk|bnd', 'brk|cash', 'roth|vti', 'roth|nob'])
    const vti = lines[0]
    expect([vti.account, vti.shares, vti.price, vti.value, vti.basis, vti.gain, vti.pct, vti.weight]).toEqual(['Brokerage', 10, 300, 3000, 2000, 1000, 0.5, 0.3])
    const cash = lines[2]
    expect([cash.cash, cash.name, cash.value, cash.shares, cash.gain, cash.weight]).toEqual([true, 'Cash', 500, null, null, 0.05]) // the two cash rows as one
    expect(lines[4].gain).toBeNull() // no basis, no return
    expect(lines.reduce((s, l) => s + l.weight, 0)).toBeCloseTo(1)
  })
  it('weighs against only the rows given (one account when filtered)', () => {
    const roth = holdingLines(rows.filter((h) => h.account_id === 'roth'), accounts)
    expect(roth.map((l) => [l.ticker, l.account, Math.round(l.weight * 1000) / 1000])).toEqual([['VTI', 'Roth', 0.273], ['NOB', 'Roth', 0.727]])
  })
  it('has no weights when nothing has value', () => {
    expect(holdingLines([hold({ ticker: 'X', value: 0 })], accounts)[0].weight).toBe(0)
  })
})

describe('sortLines', () => {
  const lines = holdingLines(rows, accounts)
  const keys = (k: Parameters<typeof nextSort>[1], dir: 'asc' | 'desc') => sortLines(lines, { key: k, dir }).map((l) => l.key)
  it('sorts numbers either way', () => {
    expect(keys('value', 'desc')).toEqual(['roth|nob', 'brk|vti', 'roth|vti', 'brk|bnd', 'brk|cash'])
    expect(keys('value', 'asc')).toEqual(['brk|cash', 'brk|bnd', 'roth|vti', 'brk|vti', 'roth|nob'])
  })
  it('keeps lines with nothing in the column last in both directions, largest value first among them', () => {
    expect(keys('gain', 'desc')).toEqual(['brk|vti', 'roth|vti', 'brk|bnd', 'roth|nob', 'brk|cash'])
    expect(keys('gain', 'asc')).toEqual(['brk|bnd', 'roth|vti', 'brk|vti', 'roth|nob', 'brk|cash'])
  })
  it('sorts by ticker and by account, breaking ties by value', () => {
    expect(keys('name', 'asc')).toEqual(['brk|bnd', 'brk|cash', 'roth|nob', 'brk|vti', 'roth|vti'])
    expect(keys('account', 'asc')).toEqual(['brk|vti', 'brk|bnd', 'brk|cash', 'roth|nob', 'roth|vti'])
  })
  it('does not reorder the list it was given', () => {
    const before = lines.map((l) => l.key)
    sortLines(lines, { key: 'value', dir: 'asc' })
    expect(lines.map((l) => l.key)).toEqual(before)
  })
})

describe('nextSort', () => {
  it('flips the sorted column and starts another in its own first direction', () => {
    expect(nextSort({ key: 'value', dir: 'desc' }, 'value')).toEqual({ key: 'value', dir: 'asc' })
    expect(nextSort({ key: 'value', dir: 'asc' }, 'value')).toEqual({ key: 'value', dir: 'desc' })
    expect(nextSort({ key: 'value', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' })
    expect(nextSort({ key: 'name', dir: 'asc' }, 'pct')).toEqual({ key: 'pct', dir: 'desc' })
    expect([firstDir('account'), firstDir('weight')]).toEqual(['asc', 'desc'])
  })
})

describe('concentration', () => {
  it('adds up the top holdings’ share, same ticker across accounts merged and cash left out of the holdings', () => {
    const c = concentration(allocation(rows), 2)
    expect(c.labels).toEqual(['VTI', 'NOB']) // 4,500 and 4,000 of 10,000
    expect(c.share).toBeCloseTo(0.85)
    expect(c.of).toBe(3)
  })
  it('takes what there is when fewer than n are held, and nothing from an empty portfolio', () => {
    expect(concentration(allocation(rows.filter((h) => h.account_id === 'brk' && h.is_cash)))).toEqual({ share: 0, labels: [], of: 0 })
    expect(concentration(allocation(rows)).labels).toEqual(['VTI', 'NOB', 'BND'])
    expect(concentration([])).toEqual({ share: 0, labels: [], of: 0 })
  })
})
