// Every /api route, as one function from a web Request to a Response. Vercel runs it
// (server/vercel.ts) and so does `npm run dev` (vite.config.ts), so both behave the same.

import { db as connect } from './db.js'
import { makeDb, type Db } from './qb.js'
import { checkEnv, keysProblem, plaidKeys, prepare, publicOrigin, type EnvProblem } from './env.js'
import { createPassword, isSignedIn, MIN_PASSWORD, needsPassword, signIn, signOutCookie } from './auth.js'
import * as ops from './ops.js'
import { categorize, seedCategories } from './categorize.js'
import { createLinkToken, DuplicateLogin, exchange, logPlaidError, removeLogin, syncAll } from './sync.js'
import { handleWebhook, verifyWebhook } from './webhook.js'
import { PlaidError } from '../shared/plaid.ts'
import { check } from '../shared/money/load.ts'

/** Sets and Maps survive the trip to the app (loadSpendingAccountIds returns a Set). */
export const replacer = (_k: string, v: unknown) =>
  v instanceof Set ? { __set: [...v] } : v instanceof Map ? { __map: [...v] } : v

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data, replacer), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })

const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status)

/** Operations the app may call by name: the exports of ops.ts plus "categorize now". */
const OPS: Record<string, (db: Db, ...args: never[]) => unknown> = {
  ...Object.fromEntries(Object.entries(ops).filter(([, v]) => typeof v === 'function')) as Record<string, (db: Db, ...args: never[]) => unknown>,
  categorizeNow: (db: Db) => categorize(db),
}

/** What a failed Plaid call tells the owner: Plaid's own words when it has some (ITEM-002), plus the id support needs. */
function plaidFailure(e: unknown) {
  if (e instanceof DuplicateLogin) return fail(e.message, 409)
  if (e instanceof PlaidError) {
    const keys = e.code === 'INVALID_API_KEYS' ? ' Check PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV in Vercel: the secret must be for the same environment.' : ''
    const product = e.code === 'INVALID_PRODUCT' || e.code === 'INVALID_LINK_CUSTOMIZATION' ? ' Your Plaid account may not have this product yet: see dashboard.plaid.com → Settings → Products.' : ''
    return fail(`${e.displayMessage ?? `Plaid said ${e.code}.`}${keys}${product}`, 502, { code: e.code, request_id: e.requestId })
  }
  return fail(e instanceof Error ? e.message : String(e), 500)
}

/** Lets slow work finish after the response on Vercel; elsewhere it just runs. */
async function later(work: Promise<unknown>) {
  try {
    const { waitUntil } = await import('@vercel/functions')
    waitUntil(work)
  } catch { await work }
}

export async function route(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname.replace(/\/+$/, '')
  const method = req.method

  // Health first: it must answer even when nothing is configured. It says what the first screen should be:
  // a setup checklist (problems), the create-password screen, sign-in, or the app.
  if (path === '/api/status' && method === 'GET') {
    const problems: EnvProblem[] = checkEnv()
    let database: 'ok' | string = 'ok'
    let signedIn = false, firstRun = false
    try {
      const sql = await connect()
      if (!problems.length) {
        await prepare(sql)
        const kp = keysProblem()
        if (kp) problems.push(kp)
        firstRun = needsPassword()
        signedIn = isSignedIn(req)
      }
    } catch (e) { database = e instanceof Error ? e.message : String(e) }
    return json({ ok: true, problems, database, firstRun, signedIn, minPassword: MIN_PASSWORD, plaidEnv: problems.length ? null : plaidKeys().env, origin: publicOrigin(req) })
  }

  const problems = checkEnv()
  if (problems.length) return fail('This app isn’t set up yet.', 503, { problems })
  const sql = await connect()
  await prepare(sql)
  const db = makeDb(sql)

  // Plaid calls this; it proves itself with a signature instead of a cookie.
  if (path === '/api/plaid/webhook' && method === 'POST') {
    const raw = new Uint8Array(await req.arrayBuffer())
    const verified = await verifyWebhook(raw, req.headers.get('plaid-verification'))
    let body: Record<string, unknown> = {}
    try { body = JSON.parse(new TextDecoder().decode(raw)) } catch { /* logged below as unverified */ }
    const log = (handled: string) => db.from('fin_webhooks').insert({
      item_id: typeof body.item_id === 'string' ? body.item_id : null, webhook_type: String(body.webhook_type ?? ''),
      webhook_code: String(body.webhook_code ?? ''), verified, handled,
    })
    // A 4xx is never retried, which is right for a forgery (WEBHOOK-007).
    if (!verified) { await log('rejected'); return fail('Unverified', 401) }
    try {
      const { action, handled } = await handleWebhook(db, body)
      await log(handled)
      if (action.kind === 'sync') await later(syncAll(db, sql, { only: action.itemId, trigger: 'webhook' }))
      return json({ ok: true })
    } catch (e) {
      logPlaidError('webhook', e)
      return fail('Try again', 500) // 5xx: Plaid retries (WEBHOOK-007)
    }
  }

  // The daily reconcile (vercel.json crons): catches anything a missed webhook left behind, and saves the
  // day's balances for the history chart. It only touches logins not synced in 20 hours, so calling it
  // more often costs nothing.
  if (path === '/api/cron' && method === 'GET') {
    const r = await syncAll(db, sql, { staleOnly: true, trigger: 'cron' })
    return json({ ok: true, synced: r.results.length })
  }

  if ((path === '/api/login' || path === '/api/setup') && method === 'POST') {
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return fail('JSON only', 415)
    const body = await req.json().catch(() => ({}))
    const r = path === '/api/setup' ? await createPassword(sql, req, body.password) : await signIn(sql, req, body.password)
    if ('error' in r) return fail(r.error, r.status)
    if (typeof body.timezone === 'string' && body.timezone.length < 64) {
      await sql.query(`insert into app_settings (key, value) values ('timezone', $1) on conflict (key) do nothing`, [body.timezone])
    }
    await seedCategories(db)
    return json({ ok: true }, 200, { 'Set-Cookie': r.cookie })
  }
  if (path === '/api/logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': signOutCookie(req) })

  // Everything below is the owner's.
  if (!isSignedIn(req)) return fail('Sign in first.', 401)
  // A JSON body can't come from a plain cross-site form, which with SameSite cookies blocks CSRF.
  if (method === 'POST' && !(req.headers.get('content-type') ?? '').includes('application/json')) return fail('JSON only', 415)
  const body = method === 'POST' ? await req.json().catch(() => ({})) : {}

  try {
    switch (path) {
      case '/api/money': {
        const fn = OPS[body.fn]
        if (typeof body.fn !== 'string' || !Object.hasOwn(OPS, body.fn) || !fn) return fail(`Unknown operation ${body.fn}`, 404)
        const args = Array.isArray(body.args) ? body.args : []
        return json({ ok: true, data: await (fn as (db: Db, ...a: unknown[]) => unknown)(db, ...args) ?? null })
      }
      case '/api/plaid/link-token': {
        const origin = publicOrigin(req)
        const https = !!origin?.startsWith('https://')
        const webhook = https ? `${origin}/api/plaid/webhook` : null
        const redirectUri = https || origin?.startsWith('http://localhost') ? `${origin}/money/oauth` : null
        const itemId = typeof body.itemId === 'string' ? body.itemId : null
        try {
          return json({ ok: true, link_token: await createLinkToken(db, { itemId, redirectUri, webhook }), redirect: true })
        } catch (e) {
          // The redirect address isn't on Plaid's allowed list yet. Link still works without it (desktop
          // banks open a pop-up), so go on and tell the owner the one step that makes phone OAuth work.
          if (e instanceof PlaidError && redirectUri && /redirect/i.test(e.message)) {
            return json({ ok: true, link_token: await createLinkToken(db, { itemId, redirectUri: null, webhook }), redirect: false, redirectUri })
          }
          throw e
        }
      }
      case '/api/plaid/exchange': {
        if (typeof body.public_token !== 'string') return fail('Missing public_token')
        const id = await exchange(db, {
          publicToken: body.public_token,
          institutionId: typeof body.institution?.id === 'string' ? body.institution.id : null,
          institutionName: typeof body.institution?.name === 'string' ? body.institution.name : 'Bank',
          linkSessionId: typeof body.link_session_id === 'string' ? body.link_session_id : null,
        })
        // Sync once right away: Plaid's sync webhooks only start after the first sync call (TXN-003).
        const r = await syncAll(db, sql, { only: id, trigger: 'link' })
        return json({ ok: true, item_id: id, ...r })
      }
      case '/api/plaid/updated': {
        // Update mode finished: the same access token keeps working, so there's nothing to exchange (ITEM-003).
        if (typeof body.itemId !== 'string') return fail('Missing itemId')
        check(await db.from('fin_items').update({ status: 'ok', error_code: null }).eq('id', body.itemId))
        return json({ ok: true, ...await syncAll(db, sql, { only: body.itemId, trigger: 'reconnect' }) })
      }
      case '/api/plaid/sync':
        return json({ ok: true, ...await syncAll(db, sql, { trigger: 'button' }) })
      case '/api/plaid/remove': {
        if (typeof body.itemId !== 'string') return fail('Missing itemId')
        await removeLogin(db, body.itemId)
        return json({ ok: true })
      }
      case '/api/plaid/link-event': {
        // Link's funnel (OPEN … HANDOFF or EXIT), with the session id Plaid support asks for (CONV-014, CONV-015, WEB-003).
        const m = body.metadata ?? {}
        const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : null)
        await db.from('fin_link_events').insert({
          event: s(body.event) ?? 'UNKNOWN', link_session_id: s(m.link_session_id), institution_id: s(m.institution_id ?? m.institution?.institution_id),
          institution_name: s(m.institution_name ?? m.institution?.name), error_type: s(m.error_type ?? body.error?.error_type),
          error_code: s(m.error_code ?? body.error?.error_code), request_id: s(m.request_id ?? body.error?.request_id),
        })
        return json({ ok: true })
      }
    }
  } catch (e) {
    logPlaidError(path, e)
    return plaidFailure(e)
  }
  return fail('Not found', 404)
}
