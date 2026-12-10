// Sign-in for the one owner. The password is chosen on the app's first screen and kept
// only as a scrypt hash; APP_PASSWORD, when set in Vercel, overrides it (that's how a
// forgotten password is reset). A signed cookie keeps the app open for 30 days; changing
// the password signs every device out. Ten wrong passwords in 15 minutes lock sign-in
// for the rest of that window.

import { createHmac, hkdfSync, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { appSecret, passwordSource, setPasswordHash } from './env.js'
import type { Sql } from './db.js'

const COOKIE = 'cm_session'
const DAYS = 30
const WINDOW_MIN = 15
const MAX_FAILS = 10
export const MIN_PASSWORD = 10

/** A key for one purpose, derived from the app secret (HKDF-SHA256), so one secret serves sessions and token encryption. */
export function derivedKey(purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', appSecret(), 'compound-money', purpose, 32))
}

/** The 32-byte AES key (base64) that encrypts Plaid access tokens at rest. */
export const tokenKey = () => derivedKey('plaid-access-token').toString('base64')

const mac = (data: string) => createHmac('sha256', derivedKey('session')).update(data).digest('base64url')

/** Changes whenever the password does, so old cookies stop working. */
function passwordTag() {
  const src = passwordSource()
  if (!src) return null
  return createHmac('sha256', derivedKey('password')).update('env' in src ? `env:${src.env}` : `hash:${src.hash}`).digest('base64url').slice(0, 16)
}

function same(a: string, b: string) {
  const x = createHmac('sha256', 'cmp').update(a).digest()
  const y = createHmac('sha256', 'cmp').update(b).digest()
  return timingSafeEqual(x, y)
}

export function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64url')}$${scryptSync(password, salt, 32).toString('base64url')}`
}

function checkPassword(password: string): boolean {
  const src = passwordSource()
  if (!src) return false
  if ('env' in src) return same(password, src.env)
  const [kind, salt, hash] = src.hash.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  return same(scryptSync(password, Buffer.from(salt, 'base64url'), 32).toString('base64url'), hash)
}

function cookieValue(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

export const needsPassword = () => passwordSource() === null

export function isSignedIn(req: Request): boolean {
  const tag = passwordTag()
  if (!tag) return false
  const v = cookieValue(req, COOKIE)
  if (!v) return false
  const [exp, t, sig] = v.split('.')
  if (!exp || !t || !sig || Number(exp) < Date.now()) return false
  return same(sig, mac(`${exp}.${t}`)) && same(t, tag)
}

const secure = (req: Request) => new URL(req.url).protocol === 'https:'

function sessionCookie(req: Request) {
  const exp = Date.now() + DAYS * 86400_000
  const tag = passwordTag()!
  return `${COOKIE}=${exp}.${tag}.${mac(`${exp}.${tag}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure(req) ? '; Secure' : ''}`
}

export const signOutCookie = (req: Request) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req) ? '; Secure' : ''}`

/** First run only: sets the password and signs in. Refused once any password exists. */
export async function createPassword(sql: Sql, req: Request, password: unknown): Promise<{ cookie: string } | { error: string; status: number }> {
  if (!needsPassword()) return { error: 'This app already has a password. Sign in instead.', status: 409 }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return { error: `Use at least ${MIN_PASSWORD} characters.`, status: 400 }
  const hash = hashPassword(password)
  // Only the first writer wins, even if two people raced for a fresh deployment.
  const rows = await sql.query<{ key: string }>(`insert into app_settings (key, value) values ('password_hash', $1) on conflict (key) do nothing returning key`, [hash])
  if (!rows.length) return { error: 'This app already has a password. Sign in instead.', status: 409 }
  setPasswordHash(hash)
  return { cookie: sessionCookie(req) }
}

/** Checks the password; returns the cookie to set, or why not. */
export async function signIn(sql: Sql, req: Request, password: unknown): Promise<{ cookie: string } | { error: string; status: number }> {
  const [{ n }] = await sql.query<{ n: number }>(
    `select count(*)::int as n from app_login_attempts where not ok and at > now() - make_interval(mins => $1)`, [WINDOW_MIN])
  if (n >= MAX_FAILS) return { error: `Too many wrong passwords. Try again in ${WINDOW_MIN} minutes.`, status: 429 }
  const ok = typeof password === 'string' && password.length > 0 && checkPassword(password)
  await sql.query(`insert into app_login_attempts (ok) values ($1)`, [ok])
  await sql.query(`delete from app_login_attempts where at < now() - interval '1 day'`)
  if (!ok) return { error: 'That password doesn’t match. Forgot it? See “Forgot your password” in the setup guide.', status: 401 }
  return { cookie: sessionCookie(req) }
}
