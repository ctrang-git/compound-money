// Linking and syncing banks. Every Plaid call happens here, on the server (GUIDE-003);
// access tokens are decrypted only for the call and never leave this file (GUIDE-002).
// Rule IDs refer to Plaid's integration guidance; PLAID_PLAN.md lists them.

import type { Db } from './qb.js'
import type { Sql } from './db.js'
import { OWNER } from './owner.js'
import { plaidKeys } from './env.js'
import { tokenKey } from './auth.js'
import { categorize } from './categorize.js'
import { check } from '../shared/money/load.ts'
import {
  accountRow, brandDue, brandFields, decryptToken, encryptToken, holdingRows, ITEM_GONE, liabilityRows, linkTokenBody, localDate,
  NEEDS_LOGIN, NOT_INVESTMENTS, NOT_LIABILITIES, plaidClient, PlaidError, syncAllPages, transactionRow, type PlaidPost,
} from '../shared/plaid.ts'

// deno-lint-ignore no-explicit-any
type Raw = Record<string, any>

const CHUNK = 500
const chunks = <T>(rows: T[]) => Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK))

export const plaid = (): PlaidPost => plaidClient(plaidKeys())

async function write(q: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await q
  if (error) throw new Error(error.message)
}

/** Logs carry codes and request ids, never tokens (GUIDE-006, ITEM-002). */
export function logPlaidError(where: string, e: unknown) {
  if (e instanceof PlaidError) console.error(`[${where}] ${e.code} request_id=${e.requestId ?? '-'}`)
  else console.error(`[${where}]`, e instanceof Error ? e.message : e)
}

export async function timeZone(sql: Sql): Promise<string> {
  const r = await sql.query<{ value: string }>(`select value from app_settings where key = 'timezone'`)
  return r[0]?.value ?? 'America/New_York'
}

// --- Link ---

/** A link token for a first link, or for update mode on one login (`itemId`). */
export async function createLinkToken(db: Db, opts: { itemId?: string | null; redirectUri: string | null; webhook: string | null }) {
  let accessToken: string | undefined
  if (opts.itemId) {
    const item = check(await db.from('fin_items').select('access_token_enc').eq('id', opts.itemId).maybeSingle()) as { access_token_enc: string } | null
    if (!item) throw new PlaidError('ITEM_NOT_FOUND', 'That bank is gone', 404)
    accessToken = await decryptToken(item.access_token_enc, tokenKey())
  }
  const out = await plaid()('/link/token/create', linkTokenBody({ userId: OWNER, redirectUri: opts.redirectUri, webhook: opts.webhook, accessToken }))
  return out.link_token as string
}

export class DuplicateLogin extends Error {}

/**
 * Swaps Link's public token for an access token, stores it encrypted, and returns the new login's id
 * (GUIDE-013, GUIDE-015). A second login at one institution is refused before the exchange (ITEM-011):
 * it would double every transaction and bill twice.
 */
export async function exchange(db: Db, input: { publicToken: string; institutionId: string | null; institutionName: string; linkSessionId: string | null }) {
  if (input.institutionId) {
    const dup = check(await db.from('fin_items').select('id').eq('institution_id', input.institutionId).maybeSingle())
    if (dup) throw new DuplicateLogin(`${input.institutionName} is already linked. Use Reconnect on it instead.`)
  }
  const post = plaid()
  const out = await post('/item/public_token/exchange', { public_token: input.publicToken })
  const row = check(await db.from('fin_items').insert({
    user_id: OWNER,
    plaid_item_id: out.item_id,
    institution_id: input.institutionId,
    institution_name: input.institutionName || 'Bank',
    access_token_enc: await encryptToken(out.access_token, tokenKey()),
    link_session_id: input.linkSessionId,
    ...await brandFields(post, input.institutionId),
  }).select('id').single()) as { id: string }
  return row.id
}

/** Disconnects a login at Plaid (so it stops being billed) and deletes everything it brought in (ITEM-005). */
export async function removeLogin(db: Db, itemId: string) {
  const item = check(await db.from('fin_items').select('id, access_token_enc').eq('id', itemId).maybeSingle()) as { id: string; access_token_enc: string } | null
  if (!item) return
  try {
    await plaid()('/item/remove', { access_token: await decryptToken(item.access_token_enc, tokenKey()) })
  } catch (e) {
    // Already gone at Plaid is fine; anything else stops us deleting a login that's still billed.
    if (!(e instanceof PlaidError && ITEM_GONE.has(e.code))) throw e
  }
  check(await db.from('fin_items').delete().eq('id', itemId))
}

// --- Sync ---

interface Counts { added: number; modified: number; removed: number; holdings: number; liabilities: number; historyComplete: boolean }

async function upsertAccounts(db: Db, item: Raw, accounts: Raw[], now: Date) {
  const unique = [...new Map(accounts.map((a) => [a.account_id, a])).values()]
  if (!unique.length) return
  await write(db.from('fin_accounts').upsert(
    unique.map((a) => ({ ...accountRow(a), user_id: OWNER, item_id: item.id, balance_at: now.toISOString() })),
    { onConflict: 'plaid_account_id' },
  ))
}

/**
 * A posted transaction replaces its pending one with a new id (TXN-004). Whatever the owner did to the
 * pending row (its category, trip, goal, notes, a transfer mark) moves to the posted row.
 */
async function carryPendingEdits(sql: Sql, postedIds: string[]) {
  if (!postedIds.length) return
  await sql.query(`
    with pairs as (
      select n.id as new_id, o.id as old_id, o.category_id, o.category_source, o.trip_id, o.goal_id, o.from_fund, o.notes, o.is_transfer, o.transfer_source
      from fin_transactions n join fin_transactions o on o.plaid_transaction_id = n.pending_transaction_id
      where n.plaid_transaction_id = any($1) and n.id <> o.id
    ), moved as (
      update fin_goal_entries e set transaction_id = p.new_id from pairs p
      where e.transaction_id = p.old_id and not exists (select 1 from fin_goal_entries x where x.transaction_id = p.new_id)
      returning 1
    )
    update fin_transactions n set
      category_id = case when p.category_source in ('user', 'import') then p.category_id else n.category_id end,
      category_source = case when p.category_source in ('user', 'import') then p.category_source else n.category_source end,
      categorized_at = case when p.category_source in ('user', 'import') then now() else n.categorized_at end,
      needs_review = case when p.category_source in ('user', 'import') then false else n.needs_review end,
      is_transfer = case when p.transfer_source = 'user' then p.is_transfer else n.is_transfer end,
      transfer_source = case when p.transfer_source = 'user' then 'user' else n.transfer_source end,
      trip_id = coalesce(n.trip_id, p.trip_id),
      goal_id = coalesce(n.goal_id, p.goal_id),
      from_fund = n.from_fund or p.from_fund,
      notes = coalesce(n.notes, p.notes)
    from pairs p where n.id = p.new_id`, [postedIds])
}

async function syncItem(db: Db, sql: Sql, item: Raw, post: PlaidPost, now: Date, tz: string): Promise<Counts> {
  const accessToken = await decryptToken(item.access_token_enc, tokenKey())

  // The authoritative account list and balances (TXN-012); free, and the balances are Plaid's cached ones.
  const acc = await post('/accounts/get', { access_token: accessToken })
  await upsertAccounts(db, item, acc.accounts ?? [], now)

  const r = await syncAllPages(post, accessToken, item.cursor)

  const accounts = check(await db.from('fin_accounts').select('id, plaid_account_id, kind, current_balance, available_balance').eq('item_id', item.id)) as Raw[]
  const idOf = new Map(accounts.map((a) => [a.plaid_account_id, a.id]))
  const kinds = new Set(accounts.map((a) => a.kind))

  const changed = [...new Map([...r.added, ...r.modified].map((t) => [t.transaction_id, t])).values()].filter((t) => idOf.has(t.account_id))
  for (const part of chunks(changed)) {
    await write(db.from('fin_transactions').upsert(
      part.map((t) => ({ ...transactionRow(t), user_id: OWNER, account_id: idOf.get(t.account_id) })),
      { onConflict: 'plaid_transaction_id' },
    ))
  }
  await carryPendingEdits(sql, r.added.filter((t) => t.pending_transaction_id).map((t) => t.transaction_id))
  for (const part of chunks(r.removed)) {
    await write(db.from('fin_transactions').update({ removed_at: now.toISOString() }).in('plaid_transaction_id', part))
  }

  // Holdings, only for a login with investment accounts: the first call starts its billing (INV-015, INV-010).
  let holdings: ReturnType<typeof holdingRows> = []
  if (kinds.has('brokerage') || kinds.has('ira')) {
    try {
      const h = await post('/investments/holdings/get', { access_token: accessToken })
      await upsertAccounts(db, item, h.accounts ?? [], now)
      holdings = holdingRows(h.holdings ?? [], h.securities ?? []).filter((x) => idOf.has(x.plaid_account_id))
    } catch (e) {
      if (!(e instanceof PlaidError && NOT_INVESTMENTS.has(e.code))) throw e
    }
  }

  // Liabilities, only for a login with a card or loan (LIAB-008).
  let liabilities = 0
  if (kinds.has('credit') || kinds.has('other')) {
    try {
      const l = await post('/liabilities/get', { access_token: accessToken })
      const rows = liabilityRows(l.liabilities).filter((x) => idOf.has(x.plaid_account_id))
      if (rows.length) {
        await write(db.from('fin_liabilities').upsert(
          rows.map(({ plaid_account_id, ...x }) => ({ ...x, aprs: x.aprs, account_id: idOf.get(plaid_account_id), user_id: OWNER, updated_at: now.toISOString() })),
          { onConflict: 'account_id' },
        ))
      }
      liabilities = rows.length
    } catch (e) {
      if (!(e instanceof PlaidError && NOT_LIABILITIES.has(e.code))) throw e
    }
  }

  // Today's balances and holdings, for the history charts. A second sync the same day overwrites them.
  const asOf = localDate(now, tz)
  const fresh = check(await db.from('fin_accounts').select('id, current_balance, available_balance').eq('item_id', item.id)) as Raw[]
  if (fresh.length) {
    await write(db.from('fin_balance_snapshots').upsert(
      fresh.map((a) => ({ account_id: a.id, as_of: asOf, user_id: OWNER, current: a.current_balance, available: a.available_balance })),
      { onConflict: 'account_id,as_of' },
    ))
  }
  for (const part of chunks(holdings)) {
    await write(db.from('fin_holdings').upsert(
      part.map(({ plaid_account_id, ...h }) => ({ ...h, account_id: idOf.get(plaid_account_id), as_of: asOf, user_id: OWNER })),
      { onConflict: 'account_id,security_id,as_of' },
    ))
  }

  // The cursor is saved only after its rows are written: a failed run repeats, and the upserts make that harmless (TXN-002).
  await write(db.from('fin_items').update({
    cursor: r.cursor, status: 'ok', error_code: null, history_complete: r.historyComplete, last_synced_at: now.toISOString(),
  }).eq('id', item.id))
  return { added: r.added.length, modified: r.modified.length, removed: r.removed.length, holdings: holdings.length, liabilities, historyComplete: r.historyComplete }
}

export interface SyncReport { item: string; ok: boolean; added?: number; code?: string }

/**
 * Syncs logins and then categorizes. `only` limits it to one login (a webhook);
 * `staleOnly` skips logins synced in the last 20 hours (the daily cron).
 */
export async function syncAll(db: Db, sql: Sql, opts: { only?: string; staleOnly?: boolean; trigger: string }) {
  let q = db.from('fin_items').select('*')
  if (opts.only) q = q.eq('id', opts.only)
  if (opts.staleOnly) q = q.or(`last_synced_at.is.null,last_synced_at.lt.${new Date(Date.now() - 20 * 3600_000).toISOString()}`)
  const items = check(await q.order('created_at')) as Raw[]
  const post = plaid()
  const tz = await timeZone(sql)
  const results: SyncReport[] = []

  // One login at a time: Plaid's limits are per Item, so fanning out only invites rate limits (ITEM-013).
  for (const item of items) {
    const started = Date.now()
    const now = new Date()
    try {
      const c = await syncItem(db, sql, item, post, now, tz)
      results.push({ item: item.institution_name, ok: true, added: c.added })
      await db.from('fin_sync_runs').insert({ item_id: item.id, trigger: opts.trigger, duration_ms: Date.now() - started, added: c.added, modified: c.modified, removed: c.removed, holdings: c.holdings, ok: true })
    } catch (e) {
      logPlaidError('sync', e)
      const code = e instanceof PlaidError ? e.code : 'ERROR'
      const status = NEEDS_LOGIN.has(code) ? 'login_required' : 'error'
      await db.from('fin_items').update({ status, error_code: code }).eq('id', item.id)
      await db.from('fin_sync_runs').insert({
        item_id: item.id, trigger: opts.trigger, duration_ms: Date.now() - started, ok: false,
        error: `${code}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500), request_id: e instanceof PlaidError ? e.requestId : null,
      })
      results.push({ item: item.institution_name, ok: false, code })
    }
    if (brandDue(item.logo_checked_at, now)) {
      const brand = await brandFields(post, item.institution_id, now)
      if (Object.keys(brand).length) await db.from('fin_items').update(brand).eq('id', item.id)
    }
  }

  let categorized = null
  try {
    categorized = await categorize(db)
    await db.rpc('fin_link_card_payers')
  } catch (e) { console.error('[sync] categorize', e instanceof Error ? e.message : e) }
  return { results, categorized }
}
