// Plaid: the pure half of Money's sync. No database here, so Vitest covers it.
// Read-only: Transfer and Auth are never requested, and nothing here can move money.
// Rule IDs in comments (GUIDE-*, TXN-*, ...) refer to Plaid's integration guidance; see PLAID_PLAN.md.

export type PlaidEnv = 'sandbox' | 'production'
export const plaidHost = (env: PlaidEnv) => `https://${env}.plaid.com`

export class PlaidError extends Error {
  constructor(public code: string, message: string, public status: number, public type: string | null = null, public requestId: string | null = null, public displayMessage: string | null = null) {
    super(message)
  }
}

// deno-lint-ignore no-explicit-any
export type PlaidPost = (path: string, body: Record<string, unknown>) => Promise<any>

/** Transient: worth a retry with backoff (ITEM-004). Everything else needs the owner or is permanent. */
export const RETRYABLE = new Set(['INSTITUTION_DOWN', 'INSTITUTION_NOT_RESPONDING', 'PRODUCT_NOT_READY', 'INTERNAL_SERVER_ERROR'])
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function plaidClient(cfg: { env: PlaidEnv; clientId: string; secret: string; fetchFn?: typeof fetch; retries?: number; backoffMs?: number }): PlaidPost {
  const f = cfg.fetchFn ?? fetch
  const retries = cfg.retries ?? 3
  const base = cfg.backoffMs ?? 800
  return async (path, body) => {
    for (let attempt = 0; ; attempt++) {
      const res = await f(plaidHost(cfg.env) + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'PLAID-CLIENT-ID': cfg.clientId, 'PLAID-SECRET': cfg.secret },
        body: JSON.stringify(body),
      })
      const out = await res.json().catch(() => null)
      if (res.ok) return out
      const err = new PlaidError(out?.error_code ?? 'UNKNOWN', out?.error_message ?? `Plaid ${res.status}`, res.status, out?.error_type ?? null, out?.request_id ?? null, out?.display_message ?? null)
      const transient = RETRYABLE.has(err.code) || err.type === 'RATE_LIMIT_EXCEEDED' || res.status === 429 || res.status >= 500
      // Capped exponential backoff with jitter (ITEM-004, ITEM-013); never an unthrottled loop (PITFALL-005).
      if (!transient || attempt >= retries) throw err
      await sleep(base * 2 ** attempt * (0.5 + Math.random()))
    }
  }
}

// --- Link ---

/** Set once, on first link: Plaid can't raise it later without re-linking the Item (TXN-009). */
export const DAYS_REQUESTED = 730

/**
 * /link/token/create. A first link asks for Transactions, with Investments and Liabilities consented
 * but billed only when first called (LIAB-007, INV-015, CONV-002). Update mode sends the access token
 * and no products (ITEM-003). The redirect URI and webhook go on every call, update mode included (OAUTH-005, WEBHOOK-002).
 */
export function linkTokenBody(opts: { userId: string; redirectUri?: string | null; webhook?: string | null; accessToken?: string }): Record<string, unknown> {
  const body: Record<string, unknown> = {
    client_name: 'Compound Money',
    language: 'en',
    country_codes: ['US'],
    user: { client_user_id: opts.userId },
  }
  if (opts.redirectUri) body.redirect_uri = opts.redirectUri
  if (opts.webhook) body.webhook = opts.webhook
  if (opts.accessToken) {
    body.access_token = opts.accessToken
    // Reconnecting also offers accounts opened since (NEW_ACCOUNTS_AVAILABLE).
    body.update = { account_selection_enabled: true }
  } else {
    body.products = ['transactions']
    body.additional_consented_products = ['investments', 'liabilities']
    body.transactions = { days_requested: DAYS_REQUESTED }
  }
  return body
}

// --- Institution branding (GUIDE-017) ---

/** How often a login's name, logo and colour are re-read: banks rebrand. */
export const BRAND_REFRESH_MS = 30 * 86400_000

export const brandDue = (checkedAt: string | null | undefined, now: Date) =>
  !checkedAt || now.getTime() - Date.parse(checkedAt) >= BRAND_REFRESH_MS

/** /institutions/get_by_id with the optional metadata (logo and colour are null without it). */
export const institutionBody = (institutionId: string) =>
  ({ institution_id: institutionId, country_codes: ['US'], options: { include_optional_metadata: true } })

const HEX = /^#[0-9a-f]{6}$/i
/** The name, logo (base64 PNG, or null) and brand colour (#rrggbb, or null) from that response. */
export function brandOf(res: { institution?: { name?: unknown; logo?: unknown; primary_color?: unknown } } | null | undefined) {
  const logo = typeof res?.institution?.logo === 'string' && res.institution.logo.length > 0 ? res.institution.logo : null
  const color = typeof res?.institution?.primary_color === 'string' && HEX.test(res.institution.primary_color) ? res.institution.primary_color : null
  const name = typeof res?.institution?.name === 'string' && res.institution.name.trim() ? res.institution.name.trim() : null
  return { logo, primary_color: color, ...(name ? { institution_name: name } : {}) }
}

/** Fetches a login's branding. Best effort: a failure leaves the letter tile, never a failed link or sync. */
export async function fetchBrand(post: PlaidPost, institutionId: string | null | undefined) {
  if (!institutionId) return { logo: null, primary_color: null }
  try { return brandOf(await post('/institutions/get_by_id', institutionBody(institutionId))) } catch { return null }
}

/** Columns to write on fin_items: the branding plus when it was read, or nothing when the call failed (sync retries). */
export async function brandFields(post: PlaidPost, institutionId: string | null | undefined, now = new Date()) {
  const b = await fetchBrand(post, institutionId)
  return b ? { ...b, logo_checked_at: now.toISOString() } : {}
}

// --- Access tokens: AES-GCM with a key derived from APP_SECRET, never stored in the database (GUIDE-002, DATA-001) ---

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function aesKey(keyB64: string) {
  const raw = unb64(keyB64)
  if (raw.length !== 32) throw new Error('The token key must be 32 bytes, base64')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptToken(plain: string, keyB64: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyB64), new TextEncoder().encode(plain))
  return `v1:${b64(iv)}:${b64(new Uint8Array(ct))}`
}

export async function decryptToken(stored: string, keyB64: string): Promise<string> {
  const [v, iv, ct] = stored.split(':')
  if (v !== 'v1' || !iv || !ct) throw new Error('Unreadable token')
  try {
    const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(keyB64), unb64(ct))
    return new TextDecoder().decode(out)
  } catch {
    throw new PlaidError('TOKEN_KEY_CHANGED', 'APP_SECRET changed since this bank was linked', 500)
  }
}

// --- Mapping Plaid's shapes to rows ---

export type AccountKind = 'checking' | 'savings' | 'credit' | 'brokerage' | 'ira' | 'other'

/** Loans (type loan) land in 'other', which Net worth shows as Loans and subtracts. */
export function accountKind(type: string, subtype: string | null): AccountKind {
  const sub = (subtype ?? '').toLowerCase()
  if (type === 'credit') return 'credit'
  if (type === 'depository') return sub === 'checking' ? 'checking' : 'savings'
  if (type === 'investment') return /ira|roth|401|403|457|retirement|pension|tsp|sep|simple|keogh/.test(sub) ? 'ira' : 'brokerage'
  return 'other'
}

// deno-lint-ignore no-explicit-any
type Raw = Record<string, any>

/** Columns Plaid owns. The owner's own fields (is_transfer, notes, category) are left out, so a re-sync never overwrites them. */
export const transactionRow = (t: Raw) => ({
  plaid_transaction_id: t.transaction_id as string,
  pending_transaction_id: (t.pending_transaction_id ?? null) as string | null,
  date: t.date as string,
  authorized_date: (t.authorized_date ?? null) as string | null,
  amount: t.amount as number, // Plaid's sign: positive is money out, negative is money in (TXN-005)
  merchant: (t.merchant_name ?? t.name ?? null) as string | null,
  name: (t.name ?? null) as string | null,
  plaid_category_primary: (t.personal_finance_category?.primary ?? null) as string | null,
  plaid_category_detailed: (t.personal_finance_category?.detailed ?? null) as string | null,
  pending: !!t.pending,
  city: (t.location?.city || null) as string | null,
  region: (t.location?.region || null) as string | null,
  removed_at: null,
})

export const accountRow = (a: Raw) => {
  const kind = accountKind(a.type, a.subtype ?? null)
  return {
    plaid_account_id: a.account_id as string,
    name: a.name as string,
    official_name: (a.official_name ?? null) as string | null,
    mask: (a.mask ?? null) as string | null,
    kind,
    plaid_type: a.type as string,
    plaid_subtype: (a.subtype ?? null) as string | null,
    current_balance: (a.balances?.current ?? null) as number | null,
    available_balance: (a.balances?.available ?? null) as number | null,
    currency: (a.balances?.iso_currency_code ?? a.balances?.unofficial_currency_code ?? 'USD') as string,
  }
}

const addOrNull = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0))

const holdingRow = (h: Raw, s: Raw) => ({
  plaid_account_id: h.account_id as string,
  security_id: h.security_id as string,
  ticker: (s.ticker_symbol ?? null) as string | null,
  name: (s.name ?? null) as string | null,
  security_type: (s.type ?? null) as string | null,
  quantity: h.quantity as number,
  price: (h.institution_price ?? null) as number | null,
  price_as_of: (h.institution_price_as_of ?? null) as string | null,
  value: (h.institution_value ?? null) as number | null,
  cost_basis: (h.cost_basis ?? null) as number | null,
  is_cash: !!s.is_cash_equivalent || s.type === 'cash',
})

/**
 * One row per account and security, joined to the securities array of the same response (INV-001).
 * Lots of one security are summed; a basis missing from any lot makes the total null, not understated.
 */
export function holdingRows(holdings: Raw[], securities: Raw[]) {
  const byId = new Map(securities.map((s) => [s.security_id, s]))
  const merged = new Map<string, ReturnType<typeof holdingRow>>()
  const basisMissing = new Set<string>()
  for (const h of holdings) {
    const row = holdingRow(h, byId.get(h.security_id) ?? {})
    const key = `${row.plaid_account_id}|${row.security_id}`
    if (row.cost_basis === null) basisMissing.add(key)
    const prev = merged.get(key)
    if (!prev) { merged.set(key, row); continue }
    prev.quantity += row.quantity
    prev.value = addOrNull(prev.value, row.value)
    prev.cost_basis = addOrNull(prev.cost_basis, row.cost_basis)
    prev.price ??= row.price
    prev.price_as_of ??= row.price_as_of
  }
  for (const key of basisMissing) merged.get(key)!.cost_basis = null
  return [...merged.values()]
}

/**
 * /liabilities/get rows, one per card or loan account. Every field may be missing (LIAB-002);
 * APRs are an array picked by type, never by position (LIAB-003).
 */
export function liabilityRows(l: Raw | null | undefined) {
  const out: {
    plaid_account_id: string; kind: 'credit' | 'student' | 'mortgage' | 'loan' | 'line_of_credit'
    purchase_apr: number | null; aprs: Raw[] | null; interest_rate: number | null; minimum_payment: number | null
    next_payment_due_date: string | null; last_payment_amount: number | null; last_payment_date: string | null
    last_statement_balance: number | null; is_overdue: boolean | null; origination_principal: number | null; maturity_date: string | null
  }[] = []
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const b = (v: unknown) => (typeof v === 'boolean' ? v : null)
  for (const c of l?.credit ?? []) {
    const aprs: Raw[] = Array.isArray(c.aprs) ? c.aprs : []
    out.push({
      plaid_account_id: c.account_id, kind: 'credit',
      purchase_apr: n(aprs.find((a) => a?.apr_type === 'purchase_apr')?.apr_percentage), aprs, interest_rate: null,
      minimum_payment: n(c.minimum_payment_amount), next_payment_due_date: s(c.next_payment_due_date),
      last_payment_amount: n(c.last_payment_amount), last_payment_date: s(c.last_payment_date),
      last_statement_balance: n(c.last_statement_balance), is_overdue: b(c.is_overdue), origination_principal: null, maturity_date: null,
    })
  }
  const loan = (kind: 'student' | 'mortgage' | 'loan' | 'line_of_credit', x: Raw) => out.push({
    plaid_account_id: x.account_id, kind, purchase_apr: null, aprs: null,
    interest_rate: n(x.interest_rate_percentage ?? x.interest_rate?.percentage),
    minimum_payment: n(x.minimum_payment_amount ?? x.next_monthly_payment), next_payment_due_date: s(x.next_payment_due_date),
    last_payment_amount: n(x.last_payment_amount), last_payment_date: s(x.last_payment_date),
    last_statement_balance: n(x.last_statement_balance), is_overdue: b(x.is_overdue),
    origination_principal: n(x.origination_principal_amount), maturity_date: s(x.expected_payoff_date ?? x.maturity_date),
  })
  for (const x of l?.student ?? []) loan('student', x)
  for (const x of l?.mortgage ?? []) loan('mortgage', x)
  for (const x of l?.loan ?? []) loan('loan', x)
  for (const x of l?.line_of_credit ?? []) loan('line_of_credit', x)
  return out.filter((r) => typeof r.plaid_account_id === 'string')
}

/** The calendar day in a time zone, which is the day a daily snapshot belongs to. */
export const localDate = (d: Date, timeZone: string) => {
  try { return d.toLocaleDateString('en-CA', { timeZone }) } catch { return d.toISOString().slice(0, 10) }
}

// --- /transactions/sync (TXN-001, TXN-002, TXN-007) ---

export interface SyncResult {
  added: Raw[]
  modified: Raw[]
  removed: string[]
  cursor: string
  historyComplete: boolean
}

const MAX_PAGES = 200

/**
 * Every page from a cursor, 500 at a time (TXN-011). Nothing is applied until all pages arrive;
 * a mutation mid-way restarts from the original cursor, as Plaid requires.
 */
export async function syncAllPages(post: PlaidPost, accessToken: string, start: string | null): Promise<SyncResult> {
  for (let attempt = 0; ; attempt++) {
    const out: SyncResult = { added: [], modified: [], removed: [], cursor: start ?? '', historyComplete: false }
    try {
      for (let page = 0; page < MAX_PAGES; page++) {
        const r = await post('/transactions/sync', {
          access_token: accessToken, count: 500, ...(out.cursor ? { cursor: out.cursor } : {}),
          options: { personal_finance_category_version: 'v2' },
        })
        out.added.push(...r.added)
        out.modified.push(...r.modified)
        out.removed.push(...r.removed.map((x: Raw) => x.transaction_id))
        out.cursor = r.next_cursor
        out.historyComplete = r.transactions_update_status === 'HISTORICAL_UPDATE_COMPLETE'
        if (!r.has_more) return out
      }
      throw new PlaidError('TOO_MANY_PAGES', 'Sync did not finish', 500)
    } catch (e) {
      if (e instanceof PlaidError && e.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' && attempt < 3) continue
      throw e
    }
  }
}

/** An Item without investments answers with one of these, which isn't a failure. */
export const NOT_INVESTMENTS = new Set(['PRODUCTS_NOT_SUPPORTED', 'NO_INVESTMENT_ACCOUNTS', 'NO_INVESTMENT_AUTH_ACCOUNTS', 'PRODUCT_NOT_ENABLED', 'ADDITIONAL_CONSENT_REQUIRED', 'INVALID_PRODUCT'])
/** Likewise for liabilities (LIAB-008). */
export const NOT_LIABILITIES = new Set(['PRODUCTS_NOT_SUPPORTED', 'NO_LIABILITY_ACCOUNTS', 'PRODUCT_NOT_ENABLED', 'ADDITIONAL_CONSENT_REQUIRED', 'INVALID_PRODUCT'])

/** Errors only the owner can clear, by signing in again through Link (update mode). */
export const NEEDS_LOGIN = new Set(['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT', 'INVALID_CREDENTIALS', 'ITEM_LOCKED', 'ACCESS_NOT_GRANTED', 'INSUFFICIENT_CREDENTIALS', 'INVALID_MFA', 'INVALID_UPDATED_USERNAME'])
/** The Item is gone at Plaid: only a fresh link brings it back (ITEM-005). */
export const ITEM_GONE = new Set(['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN', 'USER_PERMISSION_REVOKED'])
