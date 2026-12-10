import { describe, expect, it } from 'vitest'
import { filterTransactions, monthTotals, parseFilter, type SpendTx } from './spending'
import { pickerTrips, sortTrips, tripDates, tripLines, tripSpent, tripsInMonth, tripTotalBudget, type Trip } from './trips'
import { unassignedCash, type Goal } from './goals'
import { monthlyTrend, spendingFor, type Ledger } from './summary'

const SPEND = new Set(['card', 'chk', 'venmo'])
const tx = (id: string, over: Partial<SpendTx>): SpendTx => ({
  id, account_id: 'card', date: '2026-11-07', amount: 0, pending: false, is_transfer: false, from_fund: false, category_id: null,
  plaid_category_primary: 'FOOD_AND_DRINK', merchant: id, name: id, trip_id: null, ...over,
})

// Prod's Nashville rows on 11/7 ($437.40), Roman's Zelle back ($160) and Frontier, a bill the day before.
const nashville = [
  tx('Knights Inn', { amount: 321.15, category_id: 'lodging', plaid_category_primary: 'TRAVEL' }),
  tx('Category10 Nashville', { amount: 27.45, category_id: 'drinks' }),
  tx('Category10 Nashville 2', { amount: 39.93, category_id: 'drinks' }),
  tx('Publix', { amount: 23.96, category_id: 'groceries' }),
  tx("McDonald's", { amount: 11.46, category_id: 'dining' }),
  tx("Wendy's", { amount: 8.45, category_id: 'dining' }),
  tx('Venmo Parking', { account_id: 'venmo', amount: 5, category_id: 'parking', merchant: 'Parking "🅿️"', plaid_category_primary: 'TRANSFER_OUT' }),
]
const roman = tx('ROMAN XINOPOULOS', { account_id: 'chk', date: '2026-11-08', amount: -160, category_id: 'lodging', merchant: 'ROMAN XINOPOULOS', plaid_category_primary: 'TRANSFER_IN' })
const frontier = tx('Frontier', { date: '2026-11-06', amount: 30.81, category_id: 'bills', plaid_category_primary: 'RENT_AND_UTILITIES' })
const homeDining = tx('Chipotle', { date: '2026-11-03', amount: 40, category_id: 'dining' })

const tag = (rows: SpendTx[], trip = 'nash') => rows.map((t) => ({ ...t, trip_id: trip }))
const all = [...tag(nashville), tag([roman])[0], frontier, homeDining]

const trip = (over: Partial<Trip> = {}): Trip => ({
  id: 'nash', name: 'Nashville', icon: '✈️', start_date: '2026-11-07', end_date: '2026-11-09', budget: 500, fund_id: null, closed_at: null,
  budgets: [{ category_id: 'lodging', amount: 300 }, { category_id: 'dining', amount: 150 }], ...over,
})

describe('trip spent', () => {
  it('is tagged purchases less tagged money back from friends: $437.40 netted to $277.40', () => {
    expect(tripSpent(tag(nashville), 'nash', SPEND).total).toBe(437.4)
    expect(tripSpent(all, 'nash', SPEND).total).toBe(277.4)
  })
  it('keeps each row’s category, so the trip has its own breakdown', () => {
    const { byCat } = tripSpent(all, 'nash', SPEND)
    expect(byCat.get('lodging')).toBe(161.15)
    expect(byCat.get('dining')).toBe(19.91)
    expect(byCat.get('drinks')).toBe(67.38)
  })
  it('leaves untagged rows on the same dates out (Frontier)', () => {
    expect(tripSpent(all, 'nash', SPEND).byCat.has('bills')).toBe(false)
  })
  it('never counts a transfer or income tagged by mistake', () => {
    const rows = [...all, tx('pay', { trip_id: 'nash', amount: -900, plaid_category_primary: 'INCOME' }), tx('cardpmt', { trip_id: 'nash', amount: 50, is_transfer: true })]
    expect(tripSpent(rows, 'nash', SPEND).total).toBe(277.4)
  })
  it('counts a fund-drawn trip row (from_fund) toward the trip', () => {
    expect(tripSpent(all.map((t) => (t.trip_id ? { ...t, from_fund: true } : t)), 'nash', SPEND).total).toBe(277.4)
  })
})

describe('trip rows leave the monthly limits', () => {
  it('drops Dining’s November by $19.91 (McDonald’s and Wendy’s)', () => {
    const untagged = monthTotals([...nashville, roman, frontier, homeDining], '2026-11', SPEND, '2026-11')
    const tagged = monthTotals(all, '2026-11', SPEND, '2026-11')
    expect(untagged.byCat.get('dining')).toBe(59.91)
    expect(tagged.byCat.get('dining')).toBe(40)
    expect(tagged.byCat.has('lodging')).toBe(false)
    expect(tagged.total).toBe(70.81) // Frontier + Chipotle
  })
  it('lists the trip’s line on Categories: trips this month', () => {
    expect(tripsInMonth(all, '2026-11', SPEND, '2026-11')).toBe(277.4)
    expect(tripsInMonth(all, '2026-10', SPEND, '2026-11')).toBe(0)
  })
  it('leaves pace, movers and trends (habits) without them', () => {
    const l: Ledger = { txs: all, spendingAccounts: SPEND, today: new Date(2026, 10, 10) }
    expect(spendingFor(l, '2026-11').some((t) => t.trip_id)).toBe(false)
    expect(monthlyTrend(l, '2026-11', 1)[0].spent).toBe(70.81)
  })
  it('counts a pending trip row only in the current month, like spending', () => {
    const rows = [tx('p', { trip_id: 'nash', amount: 10, pending: true, date: '2026-10-30' })]
    expect(tripsInMonth(rows, '2026-10', SPEND, '2026-11')).toBe(0)
    expect(tripsInMonth(rows, '2026-11', SPEND, '2026-11')).toBe(0)
    expect(tripsInMonth([{ ...rows[0], date: '2026-11-02' }], '2026-11', SPEND, '2026-11')).toBe(10)
  })
})

describe('the ?trip= drill-down', () => {
  it('reads the trip id when it names a trip', () => {
    expect(parseFilter('dining', new Set(['dining']), 'nash', new Set(['nash']))).toEqual({ trip: 'nash' })
    expect(parseFilter('dining', new Set(['dining']), 'gone', new Set(['nash']))).toEqual({ category: 'dining' })
  })
  it('lists every row on the trip, whatever the month, totalling its spent', () => {
    const rows = [...all, tx('late', { trip_id: 'nash', date: '2026-12-02', amount: -20, account_id: 'venmo', merchant: 'Alex "hotel"', plaid_category_primary: 'TRANSFER_IN' })]
    const r = filterTransactions(rows, { trip: 'nash' }, '2026-11', SPEND, '2026-11')
    expect(r.rows).toHaveLength(9)
    expect(r.total).toBe(257.4)
  })
})

describe('trip budgets', () => {
  it('$500 total with Lodging $300 and Food $150 leaves Everything else $50', () => {
    const l = tripLines(trip(), tripSpent(all, 'nash', SPEND).byCat)
    expect(l.total).toEqual({ budget: 500, spent: 277.4, over: false })
    expect(l.everythingElse).toMatchObject({ budget: 50, spent: 96.34, over: true })
    expect(l.budgeted).toEqual([
      { category_id: 'lodging', budget: 300, spent: 161.15, over: false },
      { category_id: 'dining', budget: 150, spent: 19.91, over: false },
    ])
    expect(l.unbudgeted.map((x) => x.category_id)).toEqual(['drinks', 'groceries', 'parking'])
  })
  it('with category budgets only, the total is their sum and there is no Everything else', () => {
    const t = trip({ budget: null })
    expect(tripTotalBudget(t)).toBe(450)
    const l = tripLines(t, tripSpent(all, 'nash', SPEND).byCat)
    expect(l.everythingElse).toBeNull()
    expect(l.total.budget).toBe(450)
  })
  it('with a total only, categories show spend without bars', () => {
    const l = tripLines(trip({ budgets: [] }), tripSpent(all, 'nash', SPEND).byCat)
    expect(l.everythingElse).toBeNull()
    expect(l.unbudgeted.every((x) => x.budget == null)).toBe(true)
    expect(l.total.budget).toBe(500)
  })
  it('with neither, there is no budget and nothing is red', () => {
    const l = tripLines(trip({ budget: null, budgets: [] }), tripSpent(all, 'nash', SPEND).byCat)
    expect(l.total).toEqual({ budget: null, spent: 277.4, over: false })
  })
  it('goes red only when strictly over', () => {
    const l = tripLines(trip({ budget: 277.4, budgets: [] }), tripSpent(all, 'nash', SPEND).byCat)
    expect(l.total.over).toBe(false)
    expect(tripLines(trip({ budget: 277.39, budgets: [] }), tripSpent(all, 'nash', SPEND).byCat).total.over).toBe(true)
  })
  it('a category line goes red on its own', () => {
    const l = tripLines(trip({ budgets: [{ category_id: 'lodging', amount: 150 }] }), tripSpent(all, 'nash', SPEND).byCat)
    expect(l.budgeted[0].over).toBe(true)
    expect(l.total.over).toBe(false)
  })
  it('never shows a negative Everything else when the categories carve more than the total', () => {
    expect(tripLines(trip({ budget: 400 }), new Map()).everythingElse?.budget).toBe(0)
  })
})

describe('the trip picker', () => {
  const now = new Date('2026-11-10T12:00:00Z')
  const t = (id: string, start: string, closed: string | null) => ({ id, start_date: start, closed_at: closed })
  it('offers open trips and trips closed in the last 60 days, newest first', () => {
    const list = [t('old', '2026-06-01', '2026-06-20T00:00:00Z'), t('recent', '2026-09-01', '2026-09-20T00:00:00Z'), t('open', '2026-11-07', null)]
    expect(pickerTrips(list, now).map((x) => x.id)).toEqual(['open', 'recent'])
  })
  it('sorts open trips before closed ones', () => {
    const { open, closed } = sortTrips([t('a', '2026-09-01', '2026-09-20T00:00:00Z'), t('b', '2026-11-07', null)])
    expect(open.map((x) => x.id)).toEqual(['b'])
    expect(closed.map((x) => x.id)).toEqual(['a'])
  })
})

describe('trip dates', () => {
  it('reads like a calendar', () => {
    expect(tripDates('2026-11-07', '2026-11-09')).toBe('Nov 7 – 9')
    expect(tripDates('2026-11-30', '2026-12-02')).toBe('Nov 30 – Dec 2')
    expect(tripDates('2026-12-30', '2027-01-02')).toBe('Dec 30, 2026 – Jan 2, 2027')
    expect(tripDates('2026-11-07', '2026-11-07')).toBe('Nov 7')
  })
})

describe('a linked fund overspent', () => {
  const fund = (entries: number[]): Goal => ({
    id: 'f', name: 'Nashville', type: 'fund', mode: 'target', kind: 'want', target: 200, targetDate: '2026-11-07', resets: null, earmarksCash: true,
    sortOrder: 0, createdAt: '2026-11-01T00:00:00Z', archivedAt: null, contributions: entries.map((amount, i) => ({ id: String(i), date: '2026-11-07', amount })),
  })
  it('goes below $0 and unassigned cash falls by exactly the "over by"', () => {
    const cash = 2000
    const before = unassignedCash(cash, [fund([200])]).unassigned // $1,800 free with $200 set aside
    // The trip spends $277.40 from cash; the fund's draws take it to −$77.40.
    const after = unassignedCash(cash - 277.4, [fund([200, -437.4, 160])])
    expect(after.earmarked).toBe(0)
    expect(after.unassigned).toBe(round(before - 77.4))
  })
  it('within the fund, spending moves nothing from unassigned cash', () => {
    const before = unassignedCash(2000, [fund([300])]).unassigned
    expect(unassignedCash(2000 - 277.4, [fund([300, -437.4, 160])]).unassigned).toBe(before)
  })
})

const round = (n: number) => Math.round(n * 100) / 100
