// What a deployment needs, kept to the minimum a non-technical person can supply:
// the two Plaid keys (PLAID_CLIENT_ID, PLAID_SECRET), pasted into the Deploy
// button's form. Everything else is worked out or made by the app itself:
//   - sandbox or production: found by trying the keys (PLAID_ENV still overrides);
//   - the encryption secret: generated on first run and kept in the database
//     (APP_SECRET still overrides; set it only before any bank is linked);
//   - the password: chosen on the app's first screen (APP_PASSWORD still overrides,
//     which is also how a forgotten password is reset).
// prepare() resolves all of it once per process; the getters below are then sync.
// Problems are reported by setting name only, never by value.

import { createHash, randomBytes } from 'node:crypto'
import { databaseUrl, type Sql } from './db.js'
import { plaidClient, PlaidError } from '../shared/plaid.ts'

export type PlaidEnv = 'sandbox' | 'production'

export interface EnvProblem { name: string; problem: string; fix: string }

const clientId = () => (process.env.PLAID_CLIENT_ID ?? '').trim()
const secret = () => (process.env.PLAID_SECRET ?? '').trim()
const envOverride = (): PlaidEnv | null => {
  const v = (process.env.PLAID_ENV ?? '').trim().toLowerCase()
  return v === 'production' || v === 'sandbox' ? v : null
}

let state: { plaidEnv: PlaidEnv | null; appSecret: string; passwordHash: string | null; keysProblem: EnvProblem | null } | null = null

export const plaidKeys = () => ({ env: state?.plaidEnv ?? envOverride() ?? 'sandbox', clientId: clientId(), secret: secret() })
export const appSecret = () => {
  if (process.env.APP_SECRET) return process.env.APP_SECRET
  if (!state) throw new Error('prepare() first')
  return state.appSecret
}
/** APP_PASSWORD when set (an override), else the stored scrypt hash, else null (first run). */
export const passwordSource = (): { env: string } | { hash: string } | null =>
  process.env.APP_PASSWORD ? { env: process.env.APP_PASSWORD } : state?.passwordHash ? { hash: state.passwordHash } : null

export function setPasswordHash(hash: string) { if (state) state.passwordHash = hash }

/** Where Plaid sends webhooks and OAuth returns: this deployment's production address. */
export function publicOrigin(req?: Request): string | null {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL
  if (prod) return `https://${prod}`
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '')
  return req ? new URL(req.url).origin : null
}

const SETTINGS = 'In Vercel: your project → Settings → Environment Variables. Then Deployments → the top one → ⋯ → Redeploy.'

/** Settings that stop the app before it can even try: missing keys or no database. */
export function checkEnv(): EnvProblem[] {
  const out: EnvProblem[] = []
  if (!clientId()) out.push({ name: 'PLAID_CLIENT_ID', problem: 'is missing', fix: `Copy the client_id from dashboard.plaid.com → Developers → Keys. ${SETTINGS}` })
  if (!secret()) out.push({ name: 'PLAID_SECRET', problem: 'is missing', fix: `Copy the Sandbox secret (or, for real banks, the Production secret) from dashboard.plaid.com → Developers → Keys. ${SETTINGS}` })
  if (process.env.APP_SECRET && process.env.APP_SECRET.length < 24) out.push({ name: 'APP_SECRET', problem: 'is set but shorter than 24 characters', fix: `Delete it (the app makes its own) or make it longer. ${SETTINGS}` })
  if (process.env.VERCEL && !databaseUrl()) out.push({ name: 'Database', problem: 'isn’t connected', fix: 'In Vercel: your project → Storage → Create Database → Neon (free) → connect it to this project. Then Redeploy.' })
  return out
}

const fingerprint = () => createHash('sha256').update(`${clientId()}:${secret()}`).digest('hex').slice(0, 16)

async function setting(sql: Sql, key: string) {
  return (await sql.query<{ value: string }>(`select value from app_settings where key = $1`, [key]))[0]?.value ?? null
}
async function put(sql: Sql, key: string, value: string, overwrite = true) {
  await sql.query(
    `insert into app_settings (key, value) values ($1, $2) on conflict (key) do ${overwrite ? 'update set value = excluded.value' : 'nothing'}`,
    [key, value],
  )
}

/**
 * Which Plaid environment these keys belong to: a Sandbox secret only works on sandbox.plaid.com
 * and a Production one only on production.plaid.com. /institutions/get is free. The answer is
 * remembered per key pair, so swapping in a Production secret is noticed on the next start.
 */
async function detectPlaidEnv(sql: Sql, fetchFn?: typeof fetch): Promise<{ env: PlaidEnv | null; problem: EnvProblem | null }> {
  const forced = envOverride()
  if (forced) return { env: forced, problem: null }
  const remembered = await setting(sql, 'plaid_env')
  const [fp, env] = (remembered ?? '').split(':')
  if (fp === fingerprint() && (env === 'sandbox' || env === 'production')) return { env, problem: null }
  for (const candidate of ['sandbox', 'production'] as PlaidEnv[]) {
    try {
      await plaidClient({ env: candidate, clientId: clientId(), secret: secret(), fetchFn, retries: 1, backoffMs: 300 })(
        '/institutions/get', { count: 1, offset: 0, country_codes: ['US'] })
      await put(sql, 'plaid_env', `${fingerprint()}:${candidate}`)
      return { env: candidate, problem: null }
    } catch (e) {
      if (!(e instanceof PlaidError && (e.code === 'INVALID_API_KEYS' || e.code === 'INVALID_SECRET' || e.code === 'INVALID_CLIENT_ID' || e.status === 400 || e.status === 401))) {
        // Plaid itself unreachable: don't blame the keys, and don't remember anything.
        return { env: null, problem: { name: 'Plaid', problem: 'couldn’t be reached just now', fix: 'Wait a minute and press Check again.' } }
      }
    }
  }
  return {
    env: null,
    problem: { name: 'PLAID_CLIENT_ID / PLAID_SECRET', problem: 'don’t work together', fix: `Copy both again from dashboard.plaid.com → Developers → Keys: the client_id, and the secret next to Sandbox (or Production). Check for a missing character or an extra space. ${SETTINGS}` },
  }
}

/** Resolves secret, password and Plaid environment once per process. Safe to call on every request. */
export async function prepare(sql: Sql, opts: { fetchFn?: typeof fetch } = {}) {
  if (state && !state.keysProblem) {
    // Vercel runs several copies at once, some started before the password was chosen on another.
    // Until this copy has seen one, look again, or it would turn away a valid sign-in.
    if (!state.passwordHash && !process.env.APP_PASSWORD) state.passwordHash = await setting(sql, 'password_hash')
    return state
  }
  await put(sql, 'app_secret', randomBytes(32).toString('base64url'), false)
  const appSecretValue = (await setting(sql, 'app_secret'))!
  const passwordHash = await setting(sql, 'password_hash')
  const { env, problem } = clientId() && secret() ? await detectPlaidEnv(sql, opts.fetchFn) : { env: null, problem: null }
  state = { plaidEnv: env, appSecret: appSecretValue, passwordHash, keysProblem: problem }
  return state
}

export const keysProblem = () => state?.keysProblem ?? null

/** Tests only: forget what prepare() found. */
export function resetPrepared() { state = null }
