import { describe, expect, it } from 'vitest'
import type { Txn } from './data'
import { filterTransactions, type TxFilter } from './spending'
import { trueMonthSpend } from './trueSpend'
import {
  DEFAULT_SORT, filedMessage, filterParams, iconOf, matchesQuery, neighbourOf, nextSort, placeOf, rawNameOf, rowKind, searchText, shownTotal, sortRows, stepFrom,
} from './txnRows'

const SPEND = new Set(['card', 'chk'])
let n = 0
const tx = (over: Partial<Txn>): Txn => ({
  id: `t${++n}`, account_id: 'card', date: '2026-10-10', amount: 10, pending: false, is_transfer: false, from_fund: false, trip_id: null,
  category_id: 'dining', plaid_category_primary: 'FOOD_AND_DRINK', plaid_category_detailed: null, merchant: 'Blue Bottle', name: 'BLUE BOTTLE',
  merchant_key: 'blue bottle', category_source: 'rule', needs_review: false, transfer_source: null, goal_id: null, city: null, region: null, ...over,
})
const month = (): Txn[] => [
  tx({ id: 'a', amount: 45, date: '2026-10-03' }),
  tx({ id: 'b', amount: 12.5, date: '2026-10-09', merchant: 'Taqueria Sol', name: 'TST* TAQUERIA SOL 0042', city: 'Tempe', region: 'AZ' }),
  tx({ id: 'refund', amount: -7.5, date: '2026-10-09' }),
  tx({ id: 'fun', amount: 30, category_id: 'fun', date: '2026-10-12', needs_review: true }),
  tx({ id: 'none', amount: 8, category_id: null, date: '2026-10-12' }),
  tx({ id: 'pay', account_id: 'chk', amount: 412.37, is_transfer: true, category_id: null, merchant: 'Card Payment', date: '2026-10-20' }),
  tx({ id: 'wage', account_id: 'chk', amount: -1500, category_id: null, plaid_category_primary: 'INCOME', merchant: 'Payroll', date: '2026-10-15' }),
  tx({ id: 'trip', amount: 100, trip_id: 'nash', date: '2026-10-18' }),
  tx({ id: 'fund', amount: 200, from_fund: true, goal_id: 'g', date: '2026-10-19' }),
  tx({ id: 'other', amount: 99, account_id: 'brokerage', date: '2026-10-21' }),
  tx({ id: 'pending', amount: 20, pending: true, date: '2026-10-28' }),
]

describe('how a row reads', () => {
  it('icon: a transfer, the category, a person, money in, or nothing yet', () => {
    const cat = { id: 'dining', name: 'Dining', color: '#f472b6', icon: '🍽️', hidden: false, sort_order: 0 }
    expect(iconOf(tx({ is_transfer: true }), cat).icon).toBe('🔁')
    expect(iconOf(tx({}), cat)).toEqual({ icon: '🍽️', color: '#f472b6' })
    expect(iconOf(tx({ category_id: null, p2p: true }), undefined).icon).toBe('👤')
    expect(iconOf(tx({ category_id: null, amount: -5 }), undefined).icon).toBe('💵')
    expect(iconOf(tx({ category_id: null }), undefined).icon).toBe('❔')
  })

  it('place and the bank line, only when they add something', () => {
    expect(placeOf(tx({ city: 'Tempe', region: 'AZ' }))).toBe('Tempe, AZ')
    expect(placeOf(tx({}))).toBe('')
    expect(rawNameOf(tx({}))).toBeNull() // "BLUE BOTTLE" says nothing "Blue Bottle" doesn't
    expect(rawNameOf(tx({ merchant: 'Taqueria Sol', name: 'TST* TAQUERIA SOL 0042' }))).toBe('TST* TAQUERIA SOL 0042')
    expect(rawNameOf(tx({ merchant: null }))).toBeNull()
  })

  it('kind follows the phone’s subtitle: transfer, then income, then an account that doesn’t count', () => {
    const [a, , , , , pay, wage, , , other] = month()
    expect(rowKind(pay, SPEND)).toBe('transfer')
    expect(rowKind(wage, SPEND)).toBe('income')
    expect(rowKind(other, SPEND)).toBe('uncounted')
    expect(rowKind(a, SPEND)).toBe('spend')
  })

  it('the filed toast only speaks when the rule moved other rows too', () => {
    expect(filedMessage(1, 'Blue Bottle', 'Coffee')).toBeNull()
    expect(filedMessage(3, 'Blue Bottle', 'Coffee')).toBe('Filed 3 from Blue Bottle as Coffee')
  })
})

describe('search', () => {
  const row = tx({ merchant: 'Taqueria Sol', name: 'TST* TAQUERIA SOL 0042', amount: 1465.4, city: 'Tempe', region: 'AZ', needs_review: true })
  const text = searchText(row, { category: 'Eating out', account: 'Cashback Visa', trip: 'Japan' })

  it('matches merchant, bank line, category, account, trip and place, every word of the query', () => {
    for (const q of ['taqueria', 'TST*', 'eating', 'visa', 'japan', 'tempe', 'sol visa', 'review']) expect(matchesQuery(text, q)).toBe(true)
    expect(matchesQuery(text, 'sol groceries')).toBe(false)
    expect(matchesQuery(text, '   ')).toBe(true)
  })

  it('matches the amount as typed or as shown', () => {
    for (const q of ['1465.40', '1,465', '$1,465.40', '465.4']) expect(matchesQuery(text, q)).toBe(true)
    expect(matchesQuery(text, '1466')).toBe(false)
  })

  it('a row with no category is found by what it is', () => {
    expect(matchesQuery(searchText(tx({ category_id: null }), {}), 'uncategorized')).toBe(true)
    expect(matchesQuery(searchText(tx({ category_id: null, is_transfer: true }), {}), 'transfer')).toBe(true)
    expect(matchesQuery(searchText(tx({ category_id: null, amount: -9, plaid_category_primary: 'INCOME' }), {}), 'income')).toBe(true)
  })
})

describe('sort', () => {
  const rows = month()
  it('date newest first by default, ties in the order they came', () => {
    expect(DEFAULT_SORT).toEqual({ key: 'date', dir: 'desc' })
    expect(sortRows(rows, DEFAULT_SORT).map((t) => t.id).slice(0, 4)).toEqual(['pending', 'other', 'pay', 'fund'])
    expect(sortRows(rows, { key: 'date', dir: 'asc' }).map((t) => t.id).slice(0, 3)).toEqual(['a', 'b', 'refund'])
  })
  it('amount largest purchase first, money in last', () => {
    const ids = sortRows(rows, { key: 'amount', dir: 'desc' }).map((t) => t.id)
    expect(ids[0]).toBe('pay')
    expect(ids[ids.length - 1]).toBe('wage')
  })
  it('a second click on the column flips it; another column starts at largest or newest', () => {
    expect(nextSort(DEFAULT_SORT, 'date')).toEqual({ key: 'date', dir: 'asc' })
    expect(nextSort({ key: 'date', dir: 'asc' }, 'amount')).toEqual({ key: 'amount', dir: 'desc' })
  })
  it('does not reorder the list it was given', () => {
    const before = rows.map((t) => t.id)
    sortRows(rows, { key: 'amount', dir: 'asc' })
    expect(rows.map((t) => t.id)).toEqual(before)
  })
})

describe('the filter in the URL', () => {
  it('writes the params the phone reads, plus review', () => {
    expect(filterParams('all')).toEqual({})
    expect(filterParams('review')).toEqual({ view: 'transactions', review: '1' })
    expect(filterParams('income')).toEqual({ view: 'transactions', category: 'income' })
    expect(filterParams('none')).toEqual({ view: 'transactions', category: 'none' })
    expect(filterParams({ category: 'dining' })).toEqual({ view: 'transactions', category: 'dining' })
    expect(filterParams({ trip: 'nash' })).toEqual({ view: 'transactions', trip: 'nash' })
    expect(filterParams({ account: 'chk' })).toEqual({ view: 'transactions', account: 'chk' })
  })
})

describe('shownTotal', () => {
  const rows = month()
  const shown = (f: TxFilter) => filterTransactions(rows, f, '2026-10', SPEND, '2026-10')

  it('agrees with the phone’s total for a category, uncategorized, income, an account and a trip', () => {
    for (const f of [{ category: 'dining' }, { category: 'fun' }, 'none', 'income', { account: 'chk' }, { trip: 'nash' }] as TxFilter[]) {
      const s = shown(f)
      expect(shownTotal(s.rows, f, SPEND, '2026-10').total).toBe(s.total)
    }
    expect(shownTotal(shown('income').rows, 'income', SPEND, '2026-10').kind).toBe('in')
    expect(shownTotal(shown({ account: 'chk' }).rows, { account: 'chk' }, SPEND, '2026-10').kind).toBe('net')
  })

  it('All is the month’s true spend: limits, trips and fund purchases, never transfers, income or other accounts', () => {
    const all = shown('all').rows
    expect(shownTotal(all, 'all', SPEND, '2026-10')).toEqual({ kind: 'spent', total: trueMonthSpend(rows, '2026-10', SPEND, '2026-10').total })
    expect(shownTotal(all, 'all', SPEND, '2026-10').total).toBe(408) // 45 + 12.5 − 7.5 + 30 + 8 + 100 + 200 + 20
    // A closed month leaves its pending rows out, as the hero does.
    expect(shownTotal(all, 'all', SPEND, '2026-11').total).toBe(trueMonthSpend(rows, '2026-10', SPEND, '2026-11').total)
  })

  it('a search narrows the total with the list', () => {
    const found = shown('all').rows.filter((t) => t.id === 'trip' || t.id === 'pay')
    expect(shownTotal(found, 'all', SPEND, '2026-10').total).toBe(100) // the card payment isn't spending
    expect(shownTotal([], 'review', SPEND, '2026-10').total).toBe(0)
  })
})

describe('moving the selection', () => {
  const ids = ['a', 'b', 'c']
  it('steps and stops at the ends; from nothing it lands on the first row, or the last going up', () => {
    expect(stepFrom(ids, 'a', 1)).toBe('b')
    expect(stepFrom(ids, 'c', 1)).toBe('c')
    expect(stepFrom(ids, 'a', -1)).toBe('a')
    expect(stepFrom(ids, null, 1)).toBe('a')
    expect(stepFrom(ids, null, -1)).toBe('c')
    expect(stepFrom(ids, 'gone', 1)).toBe('a')
    expect(stepFrom([], null, 1)).toBeNull()
  })
  it('when a row leaves, the next one takes the selection, else the one before', () => {
    expect(neighbourOf(ids, 'a')).toBe('b')
    expect(neighbourOf(ids, 'c')).toBe('b')
    expect(neighbourOf(['a'], 'a')).toBeNull()
    expect(neighbourOf(ids, 'gone')).toBe('a')
  })
})
