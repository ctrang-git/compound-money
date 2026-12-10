// The app's one way to reach the server (/api, server/router.ts). Same-origin, so the
// sign-in cookie rides along; Sets and Maps come back as Sets and Maps.

import type { Db } from '../../server/qb'

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: Record<string, unknown>) { super(message) }
}

const reviver = (_k: string, v: unknown) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>
    if (Array.isArray(o.__set) && Object.keys(o).length === 1) return new Set(o.__set)
    if (Array.isArray(o.__map) && Object.keys(o).length === 1) return new Map(o.__map as [unknown, unknown][])
  }
  return v
}

/** Fired when the server says the session is gone, so the app shows the sign-in screen. */
export const SIGNED_OUT = 'cm-signed-out'

export async function api<T = Record<string, unknown>>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let out: Record<string, unknown> = {}
  try { out = JSON.parse(text, reviver) } catch { out = { error: text.slice(0, 200) || `Server error ${res.status}` } }
  if (res.status === 401 && path !== '/api/login') window.dispatchEvent(new Event(SIGNED_OUT))
  if (!res.ok || out.ok === false) {
    const support = typeof out.request_id === 'string' ? ` (Plaid request ${out.request_id})` : ''
    throw new ApiError(`${String(out.error ?? `Server error ${res.status}`)}${support}`, res.status, out)
  }
  return out as T
}

/**
 * Stands in for the database handle Compound's screens pass to every data call.
 * The calls run on the server now (src/lib/money/data.ts), which supplies the real one.
 */
export const db = {} as Db
