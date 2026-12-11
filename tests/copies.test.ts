// @vitest-environment node
// Vercel runs several copies of the server at once. A copy that warmed up on the first
// screen, before the password was chosen on another copy, must still let the owner in.

import { describe, expect, it, vi } from 'vitest'

process.env.PGLITE_DIR = 'memory://'
process.env.PLAID_CLIENT_ID = 'client'
process.env.PLAID_SECRET = 'sandbox-secret'
process.env.PLAID_ENV = 'sandbox'
for (const k of ['APP_PASSWORD', 'APP_SECRET', 'DATABASE_URL', 'POSTGRES_URL', 'VERCEL']) delete process.env[k]
vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error_code: 'NOT_FAKED' }), { status: 400 }))

const { route } = await import('../server/router')
const env = await import('../server/env')

const PASSWORD = 'test-only-owner-pass'
const call = async (path: string, body?: unknown, cookie = '') => {
  const res = await route(new Request(`http://localhost${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }))
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '', body: await res.json() as Record<string, any> }
}

describe('a copy started before the password was chosen', () => {
  it('sees the password once another copy saved it', async () => {
    expect((await call('/api/status')).body).toMatchObject({ firstRun: true })
    const setup = await call('/api/setup', { password: PASSWORD })
    expect(setup.status).toBe(200)

    // This copy's memory, as it was before /api/setup ran elsewhere.
    env.setPasswordHash('')
    expect((await call('/api/status', undefined, setup.cookie)).body).toMatchObject({ firstRun: false, signedIn: true })
    expect((await call('/api/money', { fn: 'loadCategories', args: [] }, setup.cookie)).status).toBe(200)

    env.setPasswordHash('')
    expect((await call('/api/login', { password: PASSWORD })).status).toBe(200)
    env.setPasswordHash('')
    expect((await call('/api/setup', { password: PASSWORD })).status).toBe(409)
  })
})
