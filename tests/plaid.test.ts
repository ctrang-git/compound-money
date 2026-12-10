import { describe, expect, it, vi } from 'vitest'
import {
  PlaidError, accountKind, brandDue, brandFields, brandOf, institutionBody, accountRow, decryptToken, encryptToken, holdingRows, liabilityRows, linkTokenBody, localDate, plaidClient, syncAllPages, transactionRow, type PlaidPost,
} from '../shared/plaid.ts'
import { syncMessage } from '../src/lib/money/link'

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
const page = (over: Record<string, unknown>) => ({ added: [], modified: [], removed: [], accounts: [], next_cursor: 'c', has_more: false, transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE', ...over })

describe('Link token', () => {
  it('asks for transactions, with investments and liabilities consented but billed only on first use (LIAB-007)', () => {
    const b = linkTokenBody({ userId: 'u', redirectUri: 'https://x/money/oauth', webhook: 'https://x/api/plaid/webhook' })
    expect(b.products).toEqual(['transactions'])
    expect(b.additional_consented_products).toEqual(['investments', 'liabilities'])
    expect(b.required_if_supported_products).toBeUndefined()
    expect(b.transactions).toEqual({ days_requested: 730 })
    expect(b.redirect_uri).toBe('https://x/money/oauth')
    expect(b.webhook).toBe('https://x/api/plaid/webhook')
  })
  it('never requests a product that could move money', () => {
    expect(JSON.stringify(linkTokenBody({ userId: 'u' }))).not.toMatch(/transfer|auth"/i)
  })
  it('uses update mode for a re-login, with no products, still passing the redirect and webhook (OAUTH-005)', () => {
    const b = linkTokenBody({ userId: 'u', accessToken: 'tok', redirectUri: 'https://x/money/oauth', webhook: 'https://x/w' })
    expect(b.access_token).toBe('tok')
    expect(b.products).toBeUndefined()
    expect(b.additional_consented_products).toBeUndefined()
    expect(b.redirect_uri).toBe('https://x/money/oauth')
    expect(b.webhook).toBe('https://x/w')
    expect(b.update).toEqual({ account_selection_enabled: true })
  })
})

describe('access token encryption', () => {
  it('round-trips and never stores the plain token', async () => {
    const stored = await encryptToken('access-sandbox-123', KEY)
    expect(stored).not.toContain('access-sandbox')
    expect(await decryptToken(stored, KEY)).toBe('access-sandbox-123')
  })
  it('uses a fresh IV each time', async () => {
    expect(await encryptToken('a', KEY)).not.toBe(await encryptToken('a', KEY))
  })
  it('refuses the wrong key', async () => {
    const other = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))
    await expect(decryptToken(await encryptToken('a', KEY), other)).rejects.toThrow()
  })
  it('refuses a key of the wrong length', async () => {
    await expect(encryptToken('a', btoa('short'))).rejects.toThrow(/32 bytes/)
  })
})

describe('mapping', () => {
  it('sorts accounts into kinds', () => {
    expect(accountKind('depository', 'checking')).toBe('checking')
    expect(accountKind('depository', 'money market')).toBe('savings')
    expect(accountKind('credit', 'credit card')).toBe('credit')
    expect(accountKind('investment', 'roth')).toBe('ira')
    expect(accountKind('investment', 'brokerage')).toBe('brokerage')
    expect(accountKind('loan', 'student')).toBe('other')
  })
  it('keeps Plaid-owned columns only, so a re-sync leaves the owner’s edits alone', () => {
    const row = transactionRow({ transaction_id: 't', date: '2026-11-01', amount: 12.5, name: 'SQ *COFFEE', merchant_name: 'Coffee', pending: false, personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' } })
    expect(row).toMatchObject({ plaid_transaction_id: 't', merchant: 'Coffee', amount: 12.5, plaid_category_primary: 'FOOD_AND_DRINK', removed_at: null })
    expect(Object.keys(row)).not.toContain('is_transfer')
    expect(Object.keys(row)).not.toContain('notes')
  })
  it('keeps Plaid’s city and state for finding a trip’s rows', () => {
    const row = transactionRow({ transaction_id: 't', date: '2026-11-07', amount: 321.15, name: 'KNIGHTS INN', location: { city: 'Nashville', region: 'TN', address: null } })
    expect(row).toMatchObject({ city: 'Nashville', region: 'TN' })
  })
  it('stores no location for online rows and transfers', () => {
    expect(transactionRow({ transaction_id: 't', date: 'd', amount: 1, name: 'ACH' })).toMatchObject({ city: null, region: null })
    expect(transactionRow({ transaction_id: 't', date: 'd', amount: 1, name: 'X', location: { city: '', region: null } })).toMatchObject({ city: null, region: null })
  })
  it('writes only Plaid’s own columns, so a re-sync (the location backfill) never touches tags', () => {
    const keys = Object.keys(transactionRow({ transaction_id: 't', date: 'd', amount: 1, name: 'X' }))
    for (const mine of ['category_id', 'category_source', 'goal_id', 'from_fund', 'trip_id', 'is_transfer', 'notes', 'categorized_at']) expect(keys).not.toContain(mine)
  })
  it('falls back to the raw name without a merchant', () => {
    expect(transactionRow({ transaction_id: 't', date: 'd', amount: 1, name: 'ACH' }).merchant).toBe('ACH')
  })
  it('reads balances', () => {
    expect(accountRow({ account_id: 'a', name: 'Checking', type: 'depository', subtype: 'checking', balances: { current: 100, available: 90 } })).toMatchObject({ kind: 'checking', current_balance: 100, available_balance: 90, currency: 'USD' })
  })
  it('joins holdings to securities, keeps a missing basis null, flags cash', () => {
    const rows = holdingRows(
      [{ account_id: 'a', security_id: 's1', quantity: 40, institution_price: 400, institution_price_as_of: '2026-11-07', institution_value: 16000, cost_basis: 3964.4 }, { account_id: 'a', security_id: 's2', quantity: 100, institution_value: 100 }],
      [{ security_id: 's1', ticker_symbol: 'MSFT', type: 'equity' }, { security_id: 's2', name: 'Preferred Savings', type: 'cash', is_cash_equivalent: true }],
    )
    expect(rows[0]).toMatchObject({ ticker: 'MSFT', cost_basis: 3964.4, is_cash: false, price_as_of: '2026-11-07' })
    expect(rows[1]).toMatchObject({ cost_basis: null, is_cash: true, price_as_of: null })
  })
  it('merges lots of one security in one account into one row, so the upsert never hits a key twice', () => {
    const lot = (over: Record<string, unknown>) => ({ account_id: 'a', security_id: 's1', institution_price: 200, institution_value: 2000, quantity: 10, cost_basis: 1500, ...over })
    const rows = holdingRows(
      [lot({}), lot({ quantity: 5, institution_value: 1000, cost_basis: 900 }), lot({ account_id: 'b' }), lot({ security_id: 's2', cost_basis: null }), lot({ security_id: 's2' })],
      [{ security_id: 's1', ticker_symbol: 'MS', type: 'equity' }, { security_id: 's2', ticker_symbol: 'SPY', type: 'etf' }],
    )
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ plaid_account_id: 'a', ticker: 'MS', quantity: 15, value: 3000, cost_basis: 2400, price: 200 })
    expect(rows[1]).toMatchObject({ plaid_account_id: 'b', quantity: 10 })
    expect(rows[2]).toMatchObject({ ticker: 'SPY', quantity: 20, value: 4000, cost_basis: null }) // one lot had no basis
  })
  it('dates a snapshot in the owner’s time zone, falling back to UTC for a bad zone', () => {
    expect(localDate(new Date('2026-11-10T02:00:00Z'), 'America/Denver')).toBe('2026-11-09')
    expect(localDate(new Date('2026-11-10T02:00:00Z'), 'Not/AZone')).toBe('2026-11-10')
  })
  it('keeps the pending id so a posted row inherits the pending row’s edits (TXN-004)', () => {
    expect(transactionRow({ transaction_id: 'p2', pending_transaction_id: 'p1', date: 'd', amount: 1, name: 'X' }).pending_transaction_id).toBe('p1')
  })
  it('files retirement subtypes as retirement', () => {
    for (const sub of ['401k', 'roth 401k', '403B', 'sep ira']) expect(accountKind('investment', sub)).toBe('ira')
  })
})

describe('syncAllPages', () => {
  it('walks pages and returns the last cursor', async () => {
    const post = vi.fn<PlaidPost>()
      .mockResolvedValueOnce(page({ added: [{ transaction_id: '1' }], next_cursor: 'c1', has_more: true }))
      .mockResolvedValueOnce(page({ added: [{ transaction_id: '2' }], removed: [{ transaction_id: '0' }], next_cursor: 'c2' }))
    const r = await syncAllPages(post, 'tok', null)
    expect(r.added.map((t) => t.transaction_id)).toEqual(['1', '2'])
    expect(r.removed).toEqual(['0'])
    expect(r.cursor).toBe('c2')
    expect(post.mock.calls[0][1]).not.toHaveProperty('cursor')
    expect(post.mock.calls[0][1]).toMatchObject({ count: 500, options: { personal_finance_category_version: 'v2' } })
    expect(post.mock.calls[1][1].cursor).toBe('c1')
  })
  it('sends the stored cursor, so a second sync only sees what is new', async () => {
    const post = vi.fn<PlaidPost>().mockResolvedValueOnce(page({ next_cursor: 'c9' }))
    const r = await syncAllPages(post, 'tok', 'c8')
    expect(post.mock.calls[0][1].cursor).toBe('c8')
    expect(r.added).toEqual([])
  })
  it('restarts from the original cursor and drops partial pages after a mutation', async () => {
    const post = vi.fn<PlaidPost>()
      .mockResolvedValueOnce(page({ added: [{ transaction_id: 'stale' }], next_cursor: 'c1', has_more: true }))
      .mockRejectedValueOnce(new PlaidError('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION', 'x', 400))
      .mockResolvedValueOnce(page({ added: [{ transaction_id: 'fresh' }], next_cursor: 'c2' }))
    const r = await syncAllPages(post, 'tok', 'c0')
    expect(r.added.map((t) => t.transaction_id)).toEqual(['fresh'])
    expect(post.mock.calls[2][1].cursor).toBe('c0')
  })
  it('reports when history is still loading', async () => {
    const post = vi.fn<PlaidPost>().mockResolvedValueOnce(page({ transactions_update_status: 'NOT_READY' }))
    expect((await syncAllPages(post, 'tok', null)).historyComplete).toBe(false)
  })
  it('passes other errors up', async () => {
    const post = vi.fn<PlaidPost>().mockRejectedValueOnce(new PlaidError('ITEM_LOGIN_REQUIRED', 'x', 400))
    await expect(syncAllPages(post, 'tok', null)).rejects.toMatchObject({ code: 'ITEM_LOGIN_REQUIRED' })
  })
})

describe('bank logos (GUIDE-017)', () => {
  it('asks for the optional metadata, US only', () => {
    expect(institutionBody('ins_128026')).toEqual({ institution_id: 'ins_128026', country_codes: ['US'], options: { include_optional_metadata: true } })
  })
  it('keeps a logo and a #rrggbb colour, and nulls anything else', () => {
    expect(brandOf({ institution: { logo: 'iVBORw0KGgo=', primary_color: '#004977' } })).toEqual({ logo: 'iVBORw0KGgo=', primary_color: '#004977' })
    expect(brandOf({ institution: { name: ' Chase ', logo: null } })).toMatchObject({ institution_name: 'Chase' })
    expect(brandOf({ institution: { logo: null, primary_color: 'blue' } })).toEqual({ logo: null, primary_color: null })
    expect(brandOf(null)).toEqual({ logo: null, primary_color: null })
  })
  it('reads a login’s brand on first sync, then every 30 days', () => {
    const now = new Date('2026-11-10T12:00:00Z')
    expect(brandDue(null, now)).toBe(true)
    expect(brandDue('2026-10-20T12:00:00Z', now)).toBe(false)
    expect(brandDue('2026-10-11T12:00:00Z', now)).toBe(true)
  })
  it('never fails a link or sync: a Plaid error writes nothing, so the next sync retries', async () => {
    const failing = async () => { throw new Error('INSTITUTION_NOT_FOUND') }
    expect(await brandFields(failing, 'ins_1')).toEqual({})
    const ok = async () => ({ institution: { logo: 'abc', primary_color: '#112233' } })
    expect(await brandFields(ok, 'ins_1', new Date('2026-11-10T00:00:00Z'))).toEqual({ logo: 'abc', primary_color: '#112233', logo_checked_at: '2026-11-10T00:00:00.000Z' })
    expect(await brandFields(ok, null)).toMatchObject({ logo: null, primary_color: null })
  })
})

describe('Plaid client', () => {
  const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  it('retries a transient error with backoff, then succeeds (ITEM-004)', async () => {
    const f = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(res(400, { error_code: 'INSTITUTION_NOT_RESPONDING', error_type: 'INSTITUTION_ERROR' }))
      .mockResolvedValueOnce(res(200, { ok: 1 }))
    const post = plaidClient({ env: 'sandbox', clientId: 'c', secret: 's', fetchFn: f, backoffMs: 1 })
    expect(await post('/x', {})).toEqual({ ok: 1 })
    expect(f).toHaveBeenCalledTimes(2)
  })
  it('never retries what the owner must fix, and keeps the request id and display message', async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(res(400, { error_code: 'ITEM_LOGIN_REQUIRED', error_type: 'ITEM_ERROR', request_id: 'req1', display_message: 'Sign in again' }))
    const post = plaidClient({ env: 'sandbox', clientId: 'c', secret: 's', fetchFn: f, backoffMs: 1 })
    await expect(post('/x', {})).rejects.toMatchObject({ code: 'ITEM_LOGIN_REQUIRED', requestId: 'req1', displayMessage: 'Sign in again' })
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('gives up after its retries on a rate limit', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => res(429, { error_code: 'RATE_LIMIT', error_type: 'RATE_LIMIT_EXCEEDED' }))
    const post = plaidClient({ env: 'sandbox', clientId: 'c', secret: 's', fetchFn: f, backoffMs: 1, retries: 2 })
    await expect(post('/x', {})).rejects.toMatchObject({ code: 'RATE_LIMIT' })
    expect(f).toHaveBeenCalledTimes(3)
  })
})

describe('liabilities (LIAB-002, LIAB-003)', () => {
  it('picks the purchase APR by type, not position, and tolerates missing fields', () => {
    const rows = liabilityRows({
      credit: [{ account_id: 'card', aprs: [{ apr_type: 'cash_apr', apr_percentage: 29.99 }, { apr_type: 'purchase_apr', apr_percentage: 24.24 }], minimum_payment_amount: 35, next_payment_due_date: '2026-12-18', is_overdue: false }],
      student: [{ account_id: 'stu', interest_rate_percentage: 5.25, minimum_payment_amount: 120, next_payment_due_date: null }],
      mortgage: [{ account_id: 'home', interest_rate: { percentage: 6.1, type: 'fixed' }, next_monthly_payment: 2100 }],
    })
    expect(rows.find((r) => r.plaid_account_id === 'card')).toMatchObject({ kind: 'credit', purchase_apr: 24.24, minimum_payment: 35, next_payment_due_date: '2026-12-18' })
    expect(rows.find((r) => r.plaid_account_id === 'stu')).toMatchObject({ kind: 'student', interest_rate: 5.25, next_payment_due_date: null })
    expect(rows.find((r) => r.plaid_account_id === 'home')).toMatchObject({ kind: 'mortgage', interest_rate: 6.1, minimum_payment: 2100 })
  })
  it('handles a card with no APRs and an empty response', () => {
    expect(liabilityRows({ credit: [{ account_id: 'c', aprs: [] }] })[0]).toMatchObject({ purchase_apr: null, minimum_payment: null })
    expect(liabilityRows(null)).toEqual([])
  })
})

describe('sync toast', () => {
  it('counts new rows and names banks that failed', () => {
    expect(syncMessage({ results: [{ ok: true, item: 'A', added: 2 }, { ok: true, item: 'B', added: 1 }] })).toBe('3 new transactions')
    expect(syncMessage({ results: [{ ok: true, item: 'A', added: 1 }] })).toBe('1 new transaction')
    expect(syncMessage({ results: [{ ok: false, item: 'Chase' }] })).toBe('0 new transactions. Chase didn’t sync.')
  })
})
