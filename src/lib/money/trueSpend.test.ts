import { describe, expect, it } from 'vitest'
import type { SpendTx } from './spending'
import { fundPurchasesInMonth, trueMonthSpend } from './trueSpend'
import { cityMatches, pageCursor, tickedNet, tripChecklist, tripSaveDiff } from './trips'
import { monthlyTrend, type Ledger } from './summary'

const SPEND = new Set(['card', 'chk'])
const NOV = '2026-11'
const tx = (id: string, over: Partial<SpendTx & { city: string | null }>): SpendTx & { city?: string | null } => ({
  id, account_id: 'card', date: '2026-11-07', amount: 0, pending: false, is_transfer: false, from_fund: false, category_id: 'dining',
  plaid_category_primary: 'FOOD_AND_DRINK', merchant: id, name: id, trip_id: null, ...over,
})

// Prod November 2026: $270.97 in limits, Nashville $493.28 gross less Roman's $160 back.
const inLimits = [tx('Groceries', { date: '2026-11-02', amount: 200 }), tx('Gas', { date: '2026-11-04', amount: 70.97 })]
const trip = [tx('Knights Inn', { amount: 493.28, trip_id: 'nash' }), tx('ROMAN XINOPOULOS', { account_id: 'chk', date: '2026-11-08', amount: -160, trip_id: 'nash', plaid_category_primary: 'TRANSFER_IN' })]
const noise = [
  tx('Paycheck', { account_id: 'chk', amount: -2000, plaid_category_primary: 'INCOME', category_id: null }),
  tx('To savings', { account_id: 'chk', amount: 500, is_transfer: true }),
  tx('Brokerage', { account_id: 'ira', amount: 99 }),
]
const nov = [...inLimits, ...trip, ...noise]

describe('true month spend', () => {
  it('is in-limit spend + trips net: $270.97 + $333.28 = $604.25', () => {
    expect(trueMonthSpend(nov, NOV, SPEND, NOV)).toEqual({ total: 604.25, limits: 270.97, trips: 333.28, funds: 0 })
  })
  it('adds fund purchases, by the same pending rule', () => {
    const rows = [...nov, tx('Couch', { amount: 400, from_fund: true }), tx('Lamp', { amount: 50, from_fund: true, pending: true })]
    expect(trueMonthSpend(rows, NOV, SPEND, NOV)).toMatchObject({ total: 1054.25, funds: 450 })
    // A closed month counts posted rows only.
    expect(fundPurchasesInMonth(rows, NOV, SPEND, '2026-12')).toBe(400)
  })
  it('never counts a trip row drawn from the trip’s fund twice', () => {
    const rows = nov.map((t) => (t.trip_id ? { ...t, from_fund: true } : t))
    expect(trueMonthSpend(rows, NOV, SPEND, NOV)).toMatchObject({ total: 604.25, trips: 333.28, funds: 0 })
  })
  it('leaves the limits number alone, so a trip turns nothing red', () => {
    expect(trueMonthSpend(nov, NOV, SPEND, NOV).limits).toBe(trueMonthSpend([...inLimits, ...noise], NOV, SPEND, NOV).limits)
  })
  it('equals Summary’s Spent (trend spent + trips + funds)', () => {
    const rows = [...nov, tx('Couch', { amount: 400, from_fund: true })]
    const l: Ledger = { txs: rows, spendingAccounts: SPEND, today: new Date(2026, 10, 10) }
    const t = trueMonthSpend(rows, NOV, SPEND, NOV)
    expect(monthlyTrend(l, NOV, 1)[0].spent).toBe(t.limits)
    expect(t.total).toBe(1004.25)
  })
})

describe('Add transactions checklist', () => {
  const nash = { id: 'nash', name: 'Nashville', start_date: '2026-11-07', end_date: '2026-11-09' }
  const rows = [
    tx('Before window', { date: '2026-11-04', amount: 10 }),
    tx('Frontier', { date: '2026-11-06', amount: 30.81, plaid_category_primary: 'RENT_AND_UTILITIES' }),
    tx('Knights Inn', { date: '2026-11-07', amount: 321.15, trip_id: 'nash', city: 'Nashville' }),
    tx('Category10', { date: '2026-11-07', amount: 27.45, city: 'Nashville' }),
    tx('Roman back', { account_id: 'chk', date: '2026-11-08', amount: -160, plaid_category_primary: 'TRANSFER_IN' }),
    tx('Paycheck', { account_id: 'chk', date: '2026-11-08', amount: -2000, plaid_category_primary: 'INCOME' }),
    tx('To savings', { account_id: 'chk', date: '2026-11-08', amount: 500, is_transfer: true }),
    tx('Other trip', { date: '2026-11-09', amount: 80, trip_id: 'austin' }),
    tx('Uber home', { date: '2026-11-11', amount: 22 }),
    tx('After window', { date: '2026-11-12', amount: 15 }),
  ]

  const dates = { from: nash.start_date, to: nash.end_date }
  const ids = (c: ReturnType<typeof tripChecklist>) => c.days.flatMap((d) => d.rows.map((t) => t.id))

  it('opens on the trip’s own dates, newest first: money back from friends in; transfers, income, other trips out', () => {
    const c = tripChecklist(rows, nash, SPEND, new Set(['Knights Inn']), dates)
    expect(c.selected.map((t) => t.id)).toEqual(['Knights Inn'])
    expect(c.days.map((d) => d.date)).toEqual(['2026-11-08', '2026-11-07'])
    expect(ids(c)).toEqual(['Roman back', 'Category10'])
  })
  it('lists everything loaded with no range, newest first, still without transfers, income or other trips', () => {
    expect(ids(tripChecklist(rows, nash, SPEND, new Set(), null))).toEqual(['After window', 'Uber home', 'Roman back', 'Category10', 'Frontier', 'Before window'])
  })
  it('keeps every ticked row and every row on the trip in Selected, whatever its date', () => {
    const far = tx('Deposit', { date: '2026-10-01', amount: 100, trip_id: 'nash' })
    const c = tripChecklist([...rows, far], nash, SPEND, new Set(['Uber home']), dates)
    expect(c.selected.map((t) => t.id)).toEqual(['Uber home', 'Knights Inn', 'Deposit']) // Knights Inn is unticked but stays to tick back
    expect(ids(c)).not.toContain('Uber home')
  })
  it('pages from the oldest row loaded, by date then id', () => {
    expect(pageCursor(rows)).toEqual({ date: '2026-11-04', id: 'Before window' })
    expect(pageCursor([tx('b', { date: '2026-11-04' }), tx('a', { date: '2026-11-04' })])).toEqual({ date: '2026-11-04', id: 'a' })
    expect(pageCursor([])).toBeNull()
  })
  it('marks 📍 when Plaid’s city is in the trip name', () => {
    expect(cityMatches({ city: 'Nashville' }, nash)).toBe(true)
    expect(cityMatches({ city: 'Dallas' }, nash)).toBe(false)
    expect(cityMatches({ city: null }, nash)).toBe(false)
  })
  it('nets the ticked rows and saves the difference', () => {
    const ticked = new Set(['Category10', 'Roman back'])
    expect(tickedNet(rows, ticked, SPEND)).toBe(-132.55)
    expect(tripSaveDiff([rows[2]], ticked)).toEqual({ add: ['Category10', 'Roman back'], remove: ['Knights Inn'] })
    expect(tripSaveDiff([rows[2]], new Set(['Knights Inn']))).toEqual({ add: [], remove: [] })
  })
})
