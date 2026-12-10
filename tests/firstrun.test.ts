// @vitest-environment node
// A fresh deployment with nothing but the two Plaid keys: the app works out sandbox vs
// production from the keys, makes its own encryption secret, and asks for a password
// on its first screen. Only the first person to choose one gets in.

import { describe, expect, it, vi } from 'vitest'

process.env.PGLITE_DIR = 'memory://'
process.env.PLAID_CLIENT_ID = 'client'
process.env.PLAID_SECRET = 'prod-secret'
for (const k of ['PLAID_ENV', 'APP_PASSWORD', 'APP_SECRET', 'DATABASE_URL', 'POSTGRES_URL', 'VERCEL']) delete process.env[k]

const hosts: string[] = []
vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  const u = new URL(url)
  hosts.push(u.host)
  const secret = (init.headers as Record<string, string>)['PLAID-SECRET']
  // These keys are Production keys: sandbox refuses them, production accepts.
  if (u.pathname === '/institutions/get') {
    return u.host === 'production.plaid.com' && secret === 'prod-secret'
      ? new Response(JSON.stringify({ institutions: [], total: 0 }), { status: 200 })
      : new Response(JSON.stringify({ error_code: 'INVALID_API_KEYS', error_type: 'INVALID_INPUT' }), { status: 400 })
  }
  if (u.pathname === '/link/token/create') return new Response(JSON.stringify({ link_token: 'link-production-1' }), { status: 200 })
  return new Response(JSON.stringify({ error_code: 'NOT_FAKED' }), { status: 400 })
})

const { route } = await import('../server/router')
const env = await import('../server/env')

const call = async (path: string, body?: unknown, cookie = '') => {
  const res = await route(new Request(`http://localhost${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }))
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '', body: await res.json() as Record<string, any> }
}

describe('first run with only the two Plaid keys', () => {
  it('needs nothing else: no problems, production found from the keys, first-run password screen', async () => {
    const s = await call('/api/status')
    expect(s.body).toMatchObject({ problems: [], database: 'ok', firstRun: true, signedIn: false, plaidEnv: 'production' })
    expect(hosts).toEqual(['sandbox.plaid.com', 'production.plaid.com'])
  })

  it('remembers the answer instead of asking Plaid again', async () => {
    env.resetPrepared()
    hosts.length = 0
    expect((await call('/api/status')).body.plaidEnv).toBe('production')
    expect(hosts).toEqual([])
  })

  it('refuses a short password, then saves a good one and signs in', async () => {
    expect((await call('/api/setup', { password: 'short' })).status).toBe(400)
    const r = await call('/api/setup', { password: 'a-long-enough-password', timezone: 'America/Chicago' })
    expect(r.status).toBe(200)
    expect(r.cookie).toMatch(/^cm_session=/)
    const s = await call('/api/status', undefined, r.cookie)
    expect(s.body).toMatchObject({ firstRun: false, signedIn: true })
    // The starting categories are in place.
    const cats = await call('/api/money', { fn: 'loadCategories', args: [] }, r.cookie)
    expect(cats.body.data.categories.length).toBe(13)
  })

  it('lets nobody else claim the app once a password exists', async () => {
    const r = await call('/api/setup', { password: 'someone-elses-password' })
    expect(r.status).toBe(409)
    expect((await call('/api/login', { password: 'someone-elses-password' })).status).toBe(401)
    expect((await call('/api/login', { password: 'a-long-enough-password' })).status).toBe(200)
  })

  it('uses the detected environment for Link', async () => {
    const login = await call('/api/login', { password: 'a-long-enough-password' })
    hosts.length = 0
    const r = await call('/api/plaid/link-token', {}, login.cookie)
    expect(r.body.link_token).toBe('link-production-1')
    expect(hosts).toEqual(['production.plaid.com'])
  })

  it('keeps its generated secret across restarts, so sessions and bank tokens stay readable', async () => {
    const login = await call('/api/login', { password: 'a-long-enough-password' })
    env.resetPrepared()
    expect((await call('/api/status', undefined, login.cookie)).body.signedIn).toBe(true)
  })

  it('says plainly when the keys don’t work', async () => {
    process.env.PLAID_SECRET = 'typo'
    env.resetPrepared()
    const s = await call('/api/status')
    expect(s.body.problems).toHaveLength(1)
    expect(s.body.problems[0].problem).toMatch(/don’t work together/)
    expect(JSON.stringify(s.body)).not.toContain('typo')
    process.env.PLAID_SECRET = 'prod-secret'
  })
})
