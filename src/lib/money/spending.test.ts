import { describe, expect, it } from 'vitest'
import { countsAsSpending, filterTransactions, isOver, limitFor, monthTotals, parseFilter, shiftMonth, sortCategoryCards, type SpendTx } from './spending'

const SPEND = new Set(['card', 'chk'])
let n = 0
const tx = (over: Partial<SpendTx>): SpendTx => ({
  id: `t${++n}`, account_id: 'card', date: '2026-10-10', amount: 10, pending: false, is_transfer: false, from_fund: false,
  category_id: 'dining', plaid_category_primary: 'FOOD_AND_DRINK', ...over,
})

describe('monthTotals', () => {
  it('sums per category; refunds net; transfers, income, fund purchases and other accounts are out', () => {
    const rows = [
      tx({ amount: 40 }), tx({ amount: 12.5 }), tx({ amount: -7.5 }), // refund
      tx({ amount: 30, category_id: 'fun' }),
      tx({ amount: 412.37, is_transfer: true, category_id: null }),
      tx({ amount: -1500, account_id: 'chk', category_id: null, plaid_category_primary: 'INCOME' }),
      tx({ amount: 200, from_fund: true }),
      tx({ amount: 99, account_id: 'ms' }),
      tx({ amount: 5, date: '2026-09-30' }),
      tx({ amount: 8, category_id: null }),
    ]
    const { byCat, total } = monthTotals(rows, '2026-10', SPEND, '2026-11')
    expect(byCat.get('dining')).toBe(45)
    expect(byCat.get('fun')).toBe(30)
    expect(byCat.get(null)).toBe(8)
    expect(total).toBe(83)
  })

  it('pending rows count this month but not in a closed month', () => {
    const rows = [tx({ amount: 20, pending: true, date: '2026-11-02' }), tx({ amount: 20, pending: true, date: '2026-10-31' })]
    expect(monthTotals(rows, '2026-11', SPEND, '2026-11').total).toBe(20)
    expect(monthTotals(rows, '2026-10', SPEND, '2026-11').total).toBe(0)
  })

  it('a card payment pair never counts (S2 gate)', () => {
    const out = tx({ account_id: 'chk', amount: 412.37, is_transfer: true, category_id: null })
    const inn = tx({ account_id: 'card', amount: -412.37, is_transfer: true, category_id: null })
    expect(countsAsSpending(out, SPEND) || countsAsSpending(inn, SPEND)).toBe(false)
  })
})

describe('limits keep their history', () => {
  const limits = [
    { category_id: 'dining', effective_month: '2026-05-01', amount: 150 },
    { category_id: 'dining', effective_month: '2026-09-01', amount: 200 },
    { category_id: 'dining', effective_month: '2026-11-01', amount: null },
  ]
  it('uses the latest row on or before the month; a later change never rewrites the past', () => {
    expect(limitFor(limits, 'dining', '2026-04')).toBeNull()
    expect(limitFor(limits, 'dining', '2026-06')).toBe(150)
    expect(limitFor(limits, 'dining', '2026-10')).toBe(200)
    expect(limitFor(limits, 'dining', '2026-12')).toBeNull()
    expect(limitFor(limits, 'fun', '2026-10')).toBeNull()
  })
  it('red only when strictly over', () => {
    expect(isOver(200, 200)).toBe(false)
    expect(isOver(200.01, 200)).toBe(true)
    expect(isOver(500, null)).toBe(false)
  })
  it('shiftMonth crosses years', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  })
})

describe('sortCategoryCards (Next Dollar sortDashboardCategories)', () => {
  it('over → highest share of limit → no limit by spend → limited with nothing spent; drops empty untracked', () => {
    const cards = [
      { id: 'under', limit: 100, spent: 50 },
      { id: 'untracked', limit: null, spent: 300 },
      { id: 'over', limit: 100, spent: 150 },
      { id: 'emptyUntracked', limit: null, spent: 0 },
      { id: 'underHigh', limit: 100, spent: 90 },
      { id: 'limitedZero', limit: 200, spent: 0 },
      { id: 'untrackedSmall', limit: null, spent: 20 },
    ]
    expect(sortCategoryCards(cards).map((c) => c.id)).toEqual(['over', 'underHigh', 'under', 'untracked', 'untrackedSmall', 'limitedZero'])
  })

  it('a big untracked spend never rides above an over-limit category', () => {
    expect(sortCategoryCards([{ id: 'u', limit: null, spent: 999 }, { id: 'o', limit: 10, spent: 20 }])[0].id).toBe('o')
  })

  it('exactly at the limit is not over; a $0 limit with spending is', () => {
    expect(sortCategoryCards([{ id: 'at', limit: 50, spent: 50 }, { id: 'zero', limit: 0, spent: 5 }]).map((c) => c.id)).toEqual(['zero', 'at'])
  })
})

describe('the Transactions filter', () => {
  const rows = [
    tx({ amount: 40 }), tx({ amount: 12.5 }), tx({ amount: -7.5 }),
    tx({ amount: 30, category_id: 'fun' }),
    tx({ amount: 8, category_id: null }),
    tx({ amount: 6, category_id: 'dining', pending: true, date: '2026-10-30' }),
    tx({ amount: 200, from_fund: true }),
    tx({ amount: 412.37, is_transfer: true, category_id: null }),
    tx({ amount: -1500, account_id: 'chk', category_id: null, plaid_category_primary: 'INCOME' }),
    tx({ amount: -100, account_id: 'chk', category_id: null, plaid_category_primary: 'TRANSFER_IN', is_transfer: true }),
    tx({ amount: 5, date: '2026-09-30' }),
  ]

  it('a category lists exactly the rows its card totals', () => {
    const { byCat } = monthTotals(rows, '2026-10', SPEND, '2026-11')
    for (const id of ['dining', 'fun']) {
      const shown = filterTransactions(rows, { category: id }, '2026-10', SPEND, '2026-11')
      expect(shown.total).toBe(byCat.get(id))
      expect(shown.rows.every((r) => r.category_id === id && !r.from_fund && !r.pending)).toBe(true)
    }
    expect(filterTransactions(rows, { category: 'dining' }, '2026-10', SPEND, '2026-11').rows).toHaveLength(3)
  })

  it('uncategorized matches the Uncategorized card; All totals the month’s spending', () => {
    const { byCat, total } = monthTotals(rows, '2026-10', SPEND, '2026-11')
    expect(filterTransactions(rows, 'none', '2026-10', SPEND, '2026-11').total).toBe(byCat.get(null))
    const all = filterTransactions(rows, 'all', '2026-10', SPEND, '2026-11')
    expect(all.total).toBe(total)
    expect(all.rows).toHaveLength(10) // everything in October, counted or not
  })

  it('Income lists money in, not transfers between accounts', () => {
    const income = filterTransactions(rows, 'income', '2026-10', SPEND, '2026-11')
    expect(income.rows).toHaveLength(1)
    expect(income.total).toBe(1500)
  })

  it('reads ?category=: an id it knows, none, income, otherwise All', () => {
    const ids = new Set(['dining'])
    expect(parseFilter('dining', ids)).toEqual({ category: 'dining' })
    expect(parseFilter('none', ids)).toBe('none')
    expect(parseFilter('income', ids)).toBe('income')
    expect(parseFilter('deleted-id', ids)).toBe('all')
    expect(parseFilter(null, ids)).toBe('all')
  })
})
