// @vitest-environment node
// The server end to end, on an in-memory Postgres (PGlite) with Plaid faked at fetch:
// sign-in, linking, sync (transactions, holdings, liabilities), categorizing, webhooks,
// the Money operations the app calls, and disconnecting.

import { beforeAll, describe, expect, it, vi } from 'vitest'

process.env.PGLITE_DIR = 'memory://'
process.env.PLAID_CLIENT_ID = 'client'
process.env.PLAID_SECRET = 'secret'
process.env.PLAID_ENV = 'sandbox'
process.env.APP_PASSWORD = 'correct horse'
process.env.APP_SECRET = 'x'.repeat(40)
delete process.env.DATABASE_URL
delete process.env.POSTGRES_URL
delete process.env.VERCEL

// --- a fake Plaid ---------------------------------------------------------------
const calls: { path: string; body: Record<string, unknown> }[] = []
let syncPages: Record<string, unknown>[] = []
let removed = false
const plaidResponses: Record<string, (b: Record<string, unknown>) => unknown> = {
  '/link/token/create': () => ({ link_token: 'link-sandbox-1' }),
  '/item/public_token/exchange': () => ({ access_token: 'access-sandbox-SECRET', item_id: 'item-1' }),
  '/institutions/get_by_id': () => ({ institution: { name: 'First Platypus Bank', logo: null, primary_color: '#112233' } }),
  '/accounts/get': () => ({
    accounts: [
      { account_id: 'acc-chk', name: 'Checking', type: 'depository', subtype: 'checking', mask: '0000', balances: { current: 1000, available: 900, iso_currency_code: 'USD' } },
      { account_id: 'acc-card', name: 'Card', type: 'credit', subtype: 'credit card', mask: '3333', balances: { current: 250, iso_currency_code: 'USD' } },
      { account_id: 'acc-inv', name: 'Brokerage', type: 'investment', subtype: 'brokerage', mask: '5555', balances: { current: 5000, iso_currency_code: 'USD' } },
      { account_id: 'acc-stu', name: 'Student Loan', type: 'loan', subtype: 'student', mask: '7777', balances: { current: 12000, iso_currency_code: 'USD' } },
    ],
  }),
  '/transactions/sync': () => syncPages.shift() ?? { added: [], modified: [], removed: [], next_cursor: 'cur-final', has_more: false, transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE' },
  '/investments/holdings/get': () => ({
    accounts: [],
    holdings: [{ account_id: 'acc-inv', security_id: 'sec-1', quantity: 10, institution_price: 500, institution_value: 5000, cost_basis: 4000 }],
    securities: [{ security_id: 'sec-1', ticker_symbol: 'VTI', type: 'etf' }],
  }),
  '/liabilities/get': () => ({
    liabilities: {
      credit: [{ account_id: 'acc-card', aprs: [{ apr_type: 'purchase_apr', apr_percentage: 22.5 }], minimum_payment_amount: 25, next_payment_due_date: '2026-12-20', is_overdue: false }],
      student: [{ account_id: 'acc-stu', interest_rate_percentage: 4.5, minimum_payment_amount: 150, next_payment_due_date: '2026-12-28' }],
    },
  }),
  '/item/remove': () => { removed = true; return { request_id: 'r' } },
}

const txn = (id: string, over: Record<string, unknown>) => ({
  transaction_id: id, account_id: 'acc-chk', date: '2026-12-01', amount: 10, name: id, merchant_name: null, pending: false,
  personal_finance_category: { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE' }, ...over,
})

vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  const u = new URL(url)
  expect(u.host).toBe('sandbox.plaid.com')
  const headers = init.headers as Record<string, string>
  expect(headers['PLAID-CLIENT-ID']).toBe('client')
  const body = JSON.parse(String(init.body))
  calls.push({ path: u.pathname, body })
  const handler = plaidResponses[u.pathname]
  if (!handler) return new Response(JSON.stringify({ error_code: 'NOT_FAKED', error_type: 'API_ERROR' }), { status: 400 })
  return new Response(JSON.stringify(handler(body)), { status: 200 })
})

const { route } = await import('../server/router')
const { db: connect } = await import('../server/db')

let cookie = ''
const call = async (path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const res = await route(new Request(`http://localhost${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  }))
  const set = res.headers.get('set-cookie')
  if (set?.startsWith('cm_session=') && !set.startsWith('cm_session=;')) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json() as Record<string, any> }
}
const op = async (fn: string, ...args: unknown[]) => {
  const r = await call('/api/money', { fn, args })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body.data
}

describe('server', () => {
  beforeAll(async () => { await connect() })

  it('reports a configured app with a working database, signed out', async () => {
    const r = await call('/api/status')
    expect(r.body).toMatchObject({ problems: [], database: 'ok', signedIn: false, plaidEnv: 'sandbox' })
  })

  it('refuses everything private until signed in', async () => {
    expect((await call('/api/money', { fn: 'loadLogins', args: [] })).status).toBe(401)
    expect((await call('/api/plaid/link-token', {})).status).toBe(401)
  })

  it('rejects a wrong password and accepts the right one, seeding the starting categories', async () => {
    expect((await call('/api/login', { password: 'nope' })).status).toBe(401)
    const ok = await call('/api/login', { password: 'correct horse', timezone: 'America/Chicago' })
    expect(ok.status).toBe(200)
    expect(cookie).toMatch(/^cm_session=/)
    const { categories } = await op('loadCategories')
    expect(categories.map((c: { name: string }) => c.name)).toContain('Groceries')
  })

  it('refuses a cross-site form post (JSON only)', async () => {
    const r = await route(new Request('http://localhost/api/plaid/sync', { method: 'POST', headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' }))
    expect(r.status).toBe(415)
  })

  it('creates a link token with transactions, consented investments and liabilities, a webhook-free local origin and the OAuth return', async () => {
    const r = await call('/api/plaid/link-token', {})
    expect(r.body.link_token).toBe('link-sandbox-1')
    const body = calls.findLast((c) => c.path === '/link/token/create')!.body
    expect(body).toMatchObject({ products: ['transactions'], additional_consented_products: ['investments', 'liabilities'], redirect_uri: 'http://localhost/money/oauth' })
    expect(body.webhook).toBeUndefined() // no public https address locally
  })

  it('links a bank: exchanges, encrypts the token, syncs everything, categorizes', async () => {
    syncPages = [{
      added: [
        txn('t-grocery', { amount: 82.13, name: 'TRADER JOES', merchant_name: 'Trader Joe’s', personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' } }),
        txn('t-dinner', { amount: 40, name: 'SUSHI PLACE', personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_RESTAURANT' } }),
        txn('t-pay', { amount: -2000, name: 'PAYROLL', personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' } }),
        txn('t-odd', { amount: 15, name: 'MYSTERY SHOP', personal_finance_category: { primary: 'SOMETHING_NEW', detailed: 'SOMETHING_NEW_X' } }),
        txn('t-pending', { amount: 12, name: 'COFFEE', pending: true, personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' } }),
        txn('t-cardpay', { amount: 250, name: 'CARD AUTOPAY', personal_finance_category: { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' } }),
      ],
      modified: [], removed: [], next_cursor: 'cur-1', has_more: false, transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE',
    }]
    const r = await call('/api/plaid/exchange', { public_token: 'public-sandbox-1', institution: { id: 'ins_109508', name: 'First Platypus Bank' }, link_session_id: 'ls-1' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.results).toEqual([{ item: 'First Platypus Bank', ok: true, added: 6 }])

    const sql = await connect()
    const [item] = await sql.query<Record<string, string>>('select * from fin_items')
    expect(item.access_token_enc).not.toContain('access-sandbox')
    expect(item.cursor).toBe('cur-1')
    expect(item.link_session_id).toBe('ls-1')
    expect(item.primary_color).toBe('#112233')

    const paths = calls.map((c) => c.path)
    expect(paths).toContain('/investments/holdings/get')
    expect(paths).toContain('/liabilities/get')
    const syncCall = calls.find((c) => c.path === '/transactions/sync')!
    expect(syncCall.body).toMatchObject({ count: 500, options: { personal_finance_category_version: 'v2' } })
  })

  it('files rows by Plaid category, leaves income and transfers out, and sends the unknown to review', async () => {
    const { categories, txns } = await op('loadSpending', '2026-12')
    const nameOf = new Map(categories.map((c: { id: string; name: string }) => [c.id, c.name]))
    const row = (id: string) => txns.find((t: { name: string }) => t.name === id)
    const byName = (n: string) => nameOf.get(row(n).category_id)
    expect(byName('TRADER JOES')).toBe('Groceries')
    expect(byName('SUSHI PLACE')).toBe('Dining out')
    expect(row('PAYROLL').category_id).toBeNull()
    expect(row('CARD AUTOPAY').is_transfer).toBe(true)
    expect(row('MYSTERY SHOP')).toMatchObject({ category_id: null, needs_review: true })
  })

  it('shows accounts, loans, holdings and card details', async () => {
    const accounts = await op('loadNetWorthAccounts')
    expect(accounts.map((a: { kind: string }) => a.kind).sort()).toEqual(['brokerage', 'checking', 'credit', 'other'])
    const liabilities = await op('loadLiabilities')
    expect(liabilities).toHaveLength(2)
    expect(liabilities.find((l: { kind: string }) => l.kind === 'credit')).toMatchObject({ purchase_apr: 22.5, minimum_payment: 25, next_payment_due_date: '2026-12-20' })
    const inv = await op('loadInvestments', '2026-12')
    expect(inv.holdings[0]).toMatchObject({ ticker: 'VTI', quantity: 10, value: 5000 })
    const snaps = await op('loadSnapshots', '2026-12')
    expect(snaps.length).toBe(4)
    const ids = await op('loadSpendingAccountIds')
    expect(ids.__set).toHaveLength(2) // a Set travels tagged; src/lib/api.ts revives it
    const logins = await op('loadLogins')
    expect(logins[0]).not.toHaveProperty('access_token_enc')
    expect(logins[0]).not.toHaveProperty('cursor')
  })

  it('learns from a recategorize: the merchant rule files that merchant’s other rows', async () => {
    const { categories, review } = await op('loadSpending', '2026-12')
    const shopping = categories.find((c: { name: string }) => c.name === 'Shopping').id
    expect(await op('recategorize', review[0].id, shopping)).toBe(1)
    const after = await op('loadSpending', '2026-12')
    expect(after.review).toHaveLength(0)
  })

  it('moves the owner’s edits from a pending row to its posted row', async () => {
    const { categories, txns } = await op('loadSpending', '2026-12')
    const pending = txns.find((t: { name: string }) => t.name === 'COFFEE')
    const fun = categories.find((c: { name: string }) => c.name === 'Entertainment').id
    await op('recategorize', pending.id, fun)
    syncPages = [{
      added: [txn('t-posted', { amount: 12, name: 'COFFEE', pending_transaction_id: 't-pending', personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' } })],
      modified: [], removed: [{ transaction_id: 't-pending' }], next_cursor: 'cur-2', has_more: false, transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE',
    }]
    const r = await call('/api/plaid/sync', {})
    expect(r.body.results[0]).toMatchObject({ ok: true, added: 1 })
    const after = await op('loadSpending', '2026-12')
    const coffee = after.txns.filter((t: { name: string }) => t.name === 'COFFEE')
    expect(coffee).toHaveLength(1)
    expect(coffee[0]).toMatchObject({ pending: false, category_id: fun, category_source: 'user' })
  })

  it('rejects an unsigned webhook, and the cron only touches stale logins', async () => {
    const res = await route(new Request('http://localhost/api/plaid/webhook', { method: 'POST', body: JSON.stringify({ webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE', item_id: 'item-1' }) }))
    expect(res.status).toBe(401)
    const before = calls.length
    const cron = await route(new Request('http://localhost/api/cron'))
    expect(await cron.json()).toMatchObject({ ok: true, synced: 0 })
    expect(calls.length).toBe(before)
  })

  it('applies item webhooks: a login error, then repaired', async () => {
    const { handleWebhook } = await import('../server/webhook')
    const { makeDb } = await import('../server/qb')
    const db = makeDb(await connect())
    await handleWebhook(db, { webhook_type: 'ITEM', webhook_code: 'ERROR', item_id: 'item-1', error: { error_code: 'ITEM_LOGIN_REQUIRED' } })
    expect((await op('loadLogins'))[0]).toMatchObject({ status: 'login_required', error_code: 'ITEM_LOGIN_REQUIRED' })
    const r = await handleWebhook(db, { webhook_type: 'ITEM', webhook_code: 'LOGIN_REPAIRED', item_id: 'item-1' })
    expect(r.action).toMatchObject({ kind: 'sync' })
    expect((await op('loadLogins'))[0]).toMatchObject({ status: 'ok', error_code: null })
    expect((await handleWebhook(db, { webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE', item_id: 'item-1' })).action.kind).toBe('sync')
    expect((await handleWebhook(db, { webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE', item_id: 'nope' })).action.kind).toBe('none')
  })

  it('refuses a second login at the same bank before exchanging', async () => {
    const before = calls.filter((c) => c.path === '/item/public_token/exchange').length
    const r = await call('/api/plaid/exchange', { public_token: 'public-sandbox-2', institution: { id: 'ins_109508', name: 'First Platypus Bank' } })
    expect(r.status).toBe(409)
    expect(calls.filter((c) => c.path === '/item/public_token/exchange').length).toBe(before)
  })

  it('runs goals and trips through the database functions', async () => {
    const { categories, txns } = await op('loadSpending', '2026-12')
    const goalId = await op('createGoal', { name: 'Trip fund', type: 'fund', kind: 'want', target: 500, targetDate: null, resets: null, earmarksCash: true }, 0, 100, '2026-12-01')
    const tripId = await op('createTrip', { name: 'Tahoe', icon: '⛷️', start_date: '2026-12-01', end_date: '2026-12-05', budget: 300, budgets: [{ category_id: categories[0].id, amount: 100 }], fund: { id: goalId } }, 1)
    const dinner = txns.find((t: { name: string }) => t.name === 'SUSHI PLACE')
    expect(await op('tagTrip', [dinner.id], tripId, false)).toBe(1)
    const goals = await op('loadGoals')
    const fund = goals.find((g: { id: string }) => g.id === goalId)
    expect(fund.contributions.map((c: { amount: number }) => c.amount).sort()).toEqual([-40, 100])
    expect(await op('closeTrip', tripId, '2026-12-06')).toBe(60)
    const trips = await op('loadTrips')
    expect(trips[0].closed_at).not.toBeNull()
    expect(trips[0].budgets).toEqual([{ category_id: categories[0].id, amount: 100 }])
  })

  it('refuses an operation that isn’t on the list', async () => {
    expect((await call('/api/money', { fn: 'constructor', args: [] })).status).toBe(404)
    expect((await call('/api/money', { fn: 'toString', args: [] })).status).toBe(404)
  })

  it('disconnects a bank at Plaid and deletes what it brought in', async () => {
    const [login] = await op('loadLogins')
    const r = await call('/api/plaid/remove', { itemId: login.id })
    expect(r.status).toBe(200)
    expect(removed).toBe(true)
    expect(await op('loadLogins')).toEqual([])
    expect(await op('loadNetWorthAccounts')).toEqual([])
  })

  it('never logs or returns an access token', async () => {
    const everything = JSON.stringify(await Promise.all([op('loadLogins'), op('loadSpending', '2026-12')]))
    expect(everything).not.toContain('access-sandbox')
  })
})
