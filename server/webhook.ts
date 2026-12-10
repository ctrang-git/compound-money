// Plaid's webhooks: the trigger for syncing (WEBHOOK-005, TXN-003) and for a login's health (WEBHOOK-006).
// Each one is verified before anything is done with it (WEBHOOK-003, WEBHOOK-004): the
// Plaid-Verification header is an ES256 JWT whose key comes from Plaid, signed no more
// than 5 minutes ago, carrying the SHA-256 of the exact body bytes.

import { createHash, timingSafeEqual } from 'node:crypto'
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from 'jose'
import type { Db } from './qb.js'
import { check } from '../shared/money/load.ts'
import { plaid } from './sync.js'

const keys = new Map<string, { key: CryptoKey | Uint8Array; expiresAt: number | null }>()

async function keyFor(kid: string) {
  const cached = keys.get(kid)
  if (cached && (cached.expiresAt === null || cached.expiresAt > Date.now())) return cached.key
  const r = await plaid()('/webhook_verification_key/get', { key_id: kid })
  const jwk = r.key as JWK & { expired_at?: number | null }
  if (jwk.expired_at) throw new Error('Webhook key expired')
  const key = await importJWK(jwk, 'ES256')
  keys.set(kid, { key, expiresAt: null })
  return key
}

/** True only for a body Plaid signed in the last 5 minutes. */
export async function verifyWebhook(rawBody: Uint8Array, header: string | null): Promise<boolean> {
  if (!header) return false
  try {
    const { alg, kid } = decodeProtectedHeader(header)
    if (alg !== 'ES256' || !kid) return false
    const { payload } = await jwtVerify(header, await keyFor(kid), { algorithms: ['ES256'], maxTokenAge: '5 min' })
    const claimed = typeof payload.request_body_sha256 === 'string' ? payload.request_body_sha256 : ''
    const actual = createHash('sha256').update(rawBody).digest('hex')
    return claimed.length === actual.length && timingSafeEqual(Buffer.from(claimed), Buffer.from(actual))
  } catch {
    return false
  }
}

export type WebhookAction = { kind: 'sync'; itemId: string } | { kind: 'none' }

/**
 * Applies a verified webhook's effect on the login and says whether to sync it. Webhooks are
 * triggers, not data: a sync reads the current state from Plaid (WEBHOOK-005). Repeats are harmless.
 */
export async function handleWebhook(db: Db, body: Record<string, unknown>): Promise<{ action: WebhookAction; handled: string }> {
  const type = String(body.webhook_type ?? ''), code = String(body.webhook_code ?? '')
  const plaidItemId = typeof body.item_id === 'string' ? body.item_id : null
  if (!plaidItemId) return { action: { kind: 'none' }, handled: 'no item' }
  const item = check(await db.from('fin_items').select('id').eq('plaid_item_id', plaidItemId).maybeSingle()) as { id: string } | null
  if (!item) return { action: { kind: 'none' }, handled: 'unknown item' }
  const set = (patch: Record<string, unknown>) => db.from('fin_items').update(patch).eq('id', item.id)

  if (type === 'TRANSACTIONS' && code === 'SYNC_UPDATES_AVAILABLE') return { action: { kind: 'sync', itemId: item.id }, handled: 'sync' }
  if ((type === 'HOLDINGS' || type === 'INVESTMENTS_TRANSACTIONS' || type === 'LIABILITIES') && code === 'DEFAULT_UPDATE') {
    return { action: { kind: 'sync', itemId: item.id }, handled: 'sync' }
  }
  if (type === 'ITEM') {
    const err = body.error as { error_code?: string } | null | undefined
    switch (code) {
      case 'ERROR': {
        const ec = err?.error_code ?? 'ERROR'
        await set({ status: ec === 'ITEM_LOGIN_REQUIRED' ? 'login_required' : 'error', error_code: ec })
        return { action: { kind: 'none' }, handled: `status ${ec}` }
      }
      // A 7-day warning: ask the owner to reconnect before it breaks (OAUTH-009).
      case 'PENDING_DISCONNECT':
      case 'PENDING_EXPIRATION':
        await set({ status: 'login_required', error_code: code })
        return { action: { kind: 'none' }, handled: 'reconnect prompt' }
      case 'LOGIN_REPAIRED':
        await set({ status: 'ok', error_code: null })
        return { action: { kind: 'sync', itemId: item.id }, handled: 'repaired' }
      case 'USER_PERMISSION_REVOKED':
      case 'USER_ACCOUNT_REVOKED':
        await set({ status: 'error', error_code: code })
        return { action: { kind: 'none' }, handled: 'revoked' }
      case 'NEW_ACCOUNTS_AVAILABLE':
        await set({ error_code: 'NEW_ACCOUNTS_AVAILABLE' })
        return { action: { kind: 'none' }, handled: 'new accounts' }
    }
  }
  return { action: { kind: 'none' }, handled: 'ignored' }
}
