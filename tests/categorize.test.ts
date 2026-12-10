import { describe, expect, it } from 'vitest'
import {
  applyRules, CONFIDENT, findTransfers, isIncome, isP2P, llmDecisions, llmItems, llmPrompt, merchantKey, parseLlm, type Acct, type Tx,
} from '../shared/money.ts'

const ACCTS: Acct[] = [
  { id: 'c1', kind: 'checking', include_in_spending: true },   // checking
  { id: 'card', kind: 'credit', include_in_spending: true },   // credit card
  { id: 'cu', kind: 'checking', include_in_spending: true },   // credit union
  { id: 'ms', kind: 'brokerage', include_in_spending: false }, // brokerage
  { id: 'venmo', kind: 'checking', include_in_spending: true }, // Venmo, linked through Plaid
]

let n = 0
const tx = (over: Partial<Tx>): Tx => {
  const merchant = over.merchant ?? null, name = over.name ?? 'X'
  return {
    id: `t${++n}`, account_id: 'c1', date: '2026-10-05', amount: 10, merchant, name, merchant_key: merchantKey(merchant, name),
    plaid_category_primary: null, plaid_category_detailed: null, pending: false, is_transfer: false, transfer_source: null,
    category_id: null, category_source: null, categorized_at: null, ...over,
  }
}

describe('merchantKey matches fin_merchant_key() in SQL', () => {
  // Expected values are what staging's fin_merchant_key returned for the same input.
  it.each([
    ['SQ *BLUE BOTTLE 0423', null, 'sq blue bottle'],
    ['', "McDonald's #1234", 'mcdonald s'],
    [null, 'CAPITAL ONE CRCARDPMT 9X8Y', 'capital one crcardpmt x y'],
    ['H&M', null, 'h&m'],
    [null, null, ''],
  ])('%s / %s', (m, name, want) => expect(merchantKey(m, name)).toBe(want))
})

describe('transfer pairing (S2 gate: a card payment from checking is a transfer, not spending)', () => {
  it('pairs the checking debit with the card credit, both sides', () => {
    const out = tx({ account_id: 'c1', date: '2026-10-20', amount: 412.37, name: 'CAPITAL ONE CRCARDPMT', plaid_category_primary: 'LOAN_PAYMENTS', plaid_category_detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' })
    const inn = tx({ account_id: 'card', date: '2026-10-21', amount: -412.37, name: 'CAPITAL ONE AUTOPAY PYMT', plaid_category_primary: 'LOAN_PAYMENTS' })
    const coffee = tx({ account_id: 'card', amount: 6.5, name: 'Blue Bottle', plaid_category_primary: 'FOOD_AND_DRINK' })
    const marks = findTransfers([out, inn, coffee], ACCTS)
    expect(marks).toEqual(expect.arrayContaining([{ id: out.id, pair_id: inn.id }, { id: inn.id, pair_id: out.id }]))
    expect(marks.some((m) => m.id === coffee.id)).toBe(false)
  })

  it('pairs checking to a credit union account', () => {
    const out = tx({ account_id: 'c1', date: '2026-10-02', amount: 200, name: 'TRANSFER TO RIVERSIDE CU', plaid_category_primary: 'TRANSFER_OUT' })
    const inn = tx({ account_id: 'cu', date: '2026-10-04', amount: -200, name: 'ACH DEPOSIT CAPITAL ONE', plaid_category_primary: 'TRANSFER_IN' })
    expect(findTransfers([out, inn], ACCTS)).toHaveLength(2)
  })

  it('marks money into an investment account as a transfer with no other side', () => {
    const out = tx({ account_id: 'c1', amount: 500, name: 'BROKERAGE ACH DEBIT', plaid_category_primary: 'TRANSFER_OUT', plaid_category_detailed: 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS' })
    expect(findTransfers([out], ACCTS)).toEqual([{ id: out.id, pair_id: null }])
  })

  it('does not assume an unpaired transfer to a named bank is the owner’s own (no personal bank list)', () => {
    const out = tx({ account_id: 'c1', amount: 500, name: 'BIGBROKER ACH DEBIT', plaid_category_primary: 'TRANSFER_OUT', plaid_category_detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' })
    expect(findTransfers([out], ACCTS)).toEqual([])
  })

  it('a card payment alone is still a transfer (the other side not synced yet)', () => {
    const out = tx({ amount: 99, plaid_category_primary: 'LOAN_PAYMENTS', plaid_category_detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' })
    expect(findTransfers([out], ACCTS)).toEqual([{ id: out.id, pair_id: null }])
  })

  it('does not pair two purchases that happen to be equal and opposite', () => {
    const buy = tx({ account_id: 'card', amount: 25, name: 'Target', plaid_category_primary: 'GENERAL_MERCHANDISE' })
    const refund = tx({ account_id: 'c1', amount: -25, name: 'Target refund', plaid_category_primary: 'GENERAL_MERCHANDISE' })
    expect(findTransfers([buy, refund], ACCTS)).toEqual([])
  })

  it('does not pair a Venmo cashout with an equal card purchase the same day', () => {
    const venmo = tx({ account_id: 'c1', amount: -80.41, name: 'Deposit from VENMO CASHOUT', plaid_category_primary: 'TRANSFER_IN' })
    const buy = tx({ account_id: 'card', amount: 80.41, name: 'TOTAL WINE', plaid_category_primary: 'FOOD_AND_DRINK' })
    expect(findTransfers([venmo, buy], ACCTS)).toEqual([{ id: venmo.id, pair_id: null }]) // the cashout alone is a transfer from Venmo
  })

  it('does not pair across more than four days, or within one account', () => {
    const out = tx({ account_id: 'c1', date: '2026-10-01', amount: 80, plaid_category_primary: 'TRANSFER_OUT' })
    const late = tx({ account_id: 'cu', date: '2026-10-08', amount: -80, plaid_category_primary: 'TRANSFER_IN' })
    const same = tx({ account_id: 'c1', date: '2026-10-02', amount: -80, plaid_category_primary: 'TRANSFER_IN' })
    expect(findTransfers([out, late, same], ACCTS)).toEqual([])
  })

  it('picks the closest date when two could match, and uses each row once', () => {
    const out = tx({ account_id: 'c1', date: '2026-10-10', amount: 100, plaid_category_primary: 'TRANSFER_OUT' })
    const far = tx({ account_id: 'cu', date: '2026-10-13', amount: -100, plaid_category_primary: 'TRANSFER_IN' })
    const near = tx({ account_id: 'cu', date: '2026-10-11', amount: -100, plaid_category_primary: 'TRANSFER_IN' })
    expect(findTransfers([out, far, near], ACCTS).find((m) => m.id === out.id)?.pair_id).toBe(near.id)
  })

  it('leaves a row the owner marked by hand alone, and skips pending rows', () => {
    const mine = tx({ amount: 99, transfer_source: 'user', plaid_category_detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' })
    const pending = tx({ amount: 99, pending: true, plaid_category_detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' })
    expect(findTransfers([mine, pending], ACCTS)).toEqual([])
  })
})

describe('isP2P matches fin_is_p2p() in SQL', () => {
  // Expected values are what staging's fin_is_p2p returned for the same input.
  it.each([
    ['ROMAN XINOPOULOS', 'ROMAN XINOPOULOS', 'TRANSFER_IN', true],
    ['Brady Von Sprecken', null, 'TRANSFER_IN', true],
    ['WA TRUST BANK', 'WA TRUST BANK', 'TRANSFER_IN', false],
    ['RIVERSIDE CREDIT UNION', null, 'TRANSFER_IN', false],
    ['Charles Schwab', 'External Deposit SCHWAB - ACH CREDIT', 'TRANSFER_IN', false],
    ['Alex Rivera "⛽"', null, 'TRANSFER_OUT', true],
    [null, 'Zelle money sent to A FRIEND', 'TRANSFER_OUT', true],
    ['Standard transfer', null, 'TRANSFER_OUT', false],
    ['Deposit', null, 'TRANSFER_IN', false],
    ['ROMAN XINOPOULOS', null, 'FOOD_AND_DRINK', false],
    ['Amazon', null, 'GENERAL_MERCHANDISE', false],
    ['Venmo', 'Venmo', 'TRANSFER_OUT', false],
    ['Simeon McLeod "Spartan discount refund"', null, 'GENERAL_MERCHANDISE', true],
    ['INTRST PYMNT', 'INTRST PYMNT', 'TRANSFER_IN', false],
  ])('%s / %s / %s', (merchant, name, p, want) => expect(isP2P({ merchant, name, plaid_category_primary: p })).toBe(want))
})

describe('Plaid Zelle on 360 Checking (just a name)', () => {
  it('received is a payback, not income; sent never pairs as a transfer', () => {
    const got = tx({ account_id: 'c1', amount: -160, merchant: 'ROMAN XINOPOULOS', name: 'ROMAN XINOPOULOS', plaid_category_primary: 'TRANSFER_IN', plaid_category_detailed: 'TRANSFER_IN_OTHER_TRANSFER_IN' })
    const sent = tx({ account_id: 'c1', amount: 65, merchant: 'ROMAN XINOPOULOS', name: 'ROMAN XINOPOULOS', plaid_category_primary: 'TRANSFER_OUT', plaid_category_detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' })
    const cashout = tx({ account_id: 'venmo', amount: -65, merchant: 'Standard transfer', name: 'Standard transfer', plaid_category_primary: 'TRANSFER_IN' })
    expect(isIncome(got)).toBe(false)
    expect(findTransfers([sent, cashout], ACCTS).some((m) => m.id === sent.id)).toBe(false)
  })
  it('payroll from a bank is still income', () => {
    expect(isIncome(tx({ amount: -1141.55, merchant: 'WA TRUST BANK', name: 'WA TRUST BANK', plaid_category_primary: 'TRANSFER_IN' }))).toBe(true)
  })
  it('a merchant rule never files a friend payment', () => {
    const p = tx({ account_id: 'venmo', amount: 20, merchant: 'Alex Rivera "🍕"', name: 'Alex Rivera "🍕"', plaid_category_primary: 'TRANSFER_OUT' })
    const { unknown } = applyRules([p], ACCTS, [{ kind: 'merchant', match: p.merchant_key, category_id: 'gas' }])
    expect(unknown.map((t) => t.id)).toEqual([p.id])
  })
})

describe('Venmo (rows from prod, names changed)', () => {
  it('a bank debit that funds a Venmo payment is a transfer, so the payment counts once on Venmo', () => {
    const friend = tx({ account_id: 'venmo', date: '2026-08-29', amount: 115, merchant: 'A Friend "Spartan"', name: 'A Friend "Spartan"', plaid_category_primary: 'TRANSFER_OUT', plaid_category_detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' })
    const bank = tx({ account_id: 'c1', date: '2026-08-31', amount: 115, merchant: 'Venmo', name: 'Venmo', plaid_category_primary: 'TRANSFER_OUT', plaid_category_detailed: 'TRANSFER_OUT_TRANSFER_OUT_FROM_APPS' })
    expect(findTransfers([friend, bank], ACCTS)).toEqual([{ id: bank.id, pair_id: null }])
  })

  it('a cashout pairs Venmo\'s "Standard transfer" with the bank deposit', () => {
    const out = tx({ account_id: 'venmo', date: '2026-09-02', amount: 370.92, merchant: 'Standard transfer', name: 'Standard transfer', plaid_category_primary: 'TRANSFER_OUT' })
    const inn = tx({ account_id: 'c1', date: '2026-09-03', amount: -370.92, merchant: 'Venmo', name: 'Venmo', plaid_category_primary: 'TRANSFER_IN', plaid_category_detailed: 'TRANSFER_IN_TRANSFER_IN_FROM_APPS' })
    expect(findTransfers([out, inn], ACCTS)).toEqual(expect.arrayContaining([{ id: out.id, pair_id: inn.id }, { id: inn.id, pair_id: out.id }]))
  })

  it('a friend paying the owner back never pairs, and is a payback, not income', () => {
    const back = tx({ account_id: 'venmo', date: '2026-10-13', amount: -80.41, merchant: 'A Sibling "Amazon"', name: 'A Sibling "Amazon"', plaid_category_primary: 'TRANSFER_IN' })
    const zelle = tx({ account_id: 'c1', date: '2026-10-13', amount: 80.41, name: 'Zelle money sent to SOMEONE', plaid_category_primary: 'TRANSFER_OUT' })
    expect(findTransfers([back, zelle], ACCTS)).toEqual([])
    expect(isIncome(back)).toBe(false)
    expect(isIncome(tx({ amount: -1500, plaid_category_primary: 'TRANSFER_IN', name: 'Deposit from VENMO CASHOUT' }))).toBe(true)
    const { unknown } = applyRules([back, zelle], ACCTS, [])
    expect(unknown).toHaveLength(2) // both get a category
  })
})

describe('applyRules', () => {
  const rules = [
    { kind: 'merchant' as const, match: 'sq blue bottle', category_id: 'coffee' },
    { kind: 'plaid' as const, match: 'FOOD_AND_DRINK_GROCERIES', category_id: 'groceries' },
    { kind: 'plaid' as const, match: 'TRANSPORTATION', category_id: 'transport' },
  ]
  it('merchant rule first, then Plaid detailed, then Plaid primary', () => {
    const a = tx({ merchant: 'SQ *BLUE BOTTLE 0611', plaid_category_detailed: 'FOOD_AND_DRINK_GROCERIES' })
    const b = tx({ name: 'Frys', plaid_category_primary: 'FOOD_AND_DRINK', plaid_category_detailed: 'FOOD_AND_DRINK_GROCERIES' })
    const c = tx({ name: 'Uber', plaid_category_primary: 'TRANSPORTATION', plaid_category_detailed: 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES' })
    const d = tx({ name: 'Mystery' })
    const { decided, unknown } = applyRules([a, b, c, d], ACCTS, rules)
    expect(decided).toEqual([
      { id: a.id, category_id: 'coffee', source: 'rule', needs_review: false },
      { id: b.id, category_id: 'groceries', source: 'plaid', needs_review: false },
      { id: c.id, category_id: 'transport', source: 'plaid', needs_review: false },
    ])
    expect(unknown.map((t) => t.id)).toEqual([d.id])
  })

  it('income, transfers and investment accounts get no category and no review', () => {
    const pay = tx({ amount: -1500, plaid_category_primary: 'INCOME' })
    const xfer = tx({ is_transfer: true })
    const ms = tx({ account_id: 'ms', name: 'Dividend' })
    const notice = tx({ account_id: 'card', amount: 0, name: 'NEW TOTAL BALANCE: $0.22', plaid_category_detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' })
    const { decided, unknown } = applyRules([pay, xfer, ms, notice], ACCTS, rules)
    expect(unknown).toEqual([])
    expect(decided.every((d) => d.category_id === null && !d.needs_review)).toBe(true)
  })

  it('a refund is not income: it nets against its category', () => {
    expect(isIncome({ amount: -20, plaid_category_primary: 'GENERAL_MERCHANDISE' })).toBe(false)
    expect(isIncome({ amount: -20, plaid_category_primary: 'INCOME' })).toBe(true)
  })
})

describe('Claude for the rest', () => {
  const cats = [{ id: 'dining', name: 'Dining Out' }, { id: 'fun', name: 'Entertainment' }, { id: 'old', name: 'Old', hidden: true }]

  it('one line per merchant, and only visible categories are offered', () => {
    const rows = [tx({ name: 'Bar 1', merchant: 'Bar' }), tx({ name: 'Bar 2', merchant: 'Bar' }), tx({ name: 'Cinema' })]
    const { items, keys } = llmItems(rows)
    expect(keys).toEqual(['bar', 'cinema'])
    const p = llmPrompt(cats, items)
    expect(p).toContain('["Dining Out","Entertainment"]')
    expect(p).not.toContain('Old')
  })

  it('parses picks, tolerating prose around the JSON, unknown names and missing lines', () => {
    const text = 'Here you go:\n[{"i":0,"category":"dining out","confidence":0.92},{"i":1,"category":"Groceries","confidence":0.9},{"i":9,"category":"Dining Out","confidence":1}]'
    expect(parseLlm(text, cats, 3)).toEqual([
      { i: 0, category_id: 'dining', confidence: 0.92 },
      { i: 1, category_id: null, confidence: 0 },
      { i: 2, category_id: null, confidence: 0 },
    ])
    expect(parseLlm('not json', cats, 1)).toEqual([{ i: 0, category_id: null, confidence: 0 }])
  })

  it(`files a pick at ${CONFIDENT} or above; below that it's a guess flagged for review`, () => {
    const a = tx({ merchant: 'Bar' }), b = tx({ merchant: 'Bar' }), c = tx({ name: 'Cinema' }), d = tx({ name: 'Mystery' })
    const out = llmDecisions([a, b, c, d], ['bar', 'cinema', 'mystery'], [
      { i: 0, category_id: 'dining', confidence: 0.9 },
      { i: 1, category_id: 'fun', confidence: 0.5 },
      { i: 2, category_id: null, confidence: 0 },
    ])
    expect(out).toEqual([
      { id: a.id, category_id: 'dining', source: 'llm', needs_review: false },
      { id: b.id, category_id: 'dining', source: 'llm', needs_review: false },
      { id: c.id, category_id: 'fun', source: 'llm', needs_review: true },
      { id: d.id, category_id: null, source: null, needs_review: true },
    ])
  })
})
