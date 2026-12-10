// Node's request/response to the web Request/Response that router.ts speaks.
// Used by the Vercel function (server/vercel.ts) and the dev server (vite.config.ts).

import type { IncomingMessage, ServerResponse } from 'node:http'
import { route } from './router.js'

export async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http')
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? 'localhost'
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x))
    else if (v != null) headers.set(k, v)
  }
  const method = req.method ?? 'GET'
  return new Request(`${proto}://${host}${req.url ?? '/'}`, {
    method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks),
  })
}

export async function send(res: ServerResponse, r: Response) {
  res.statusCode = r.status
  r.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v) })
  const cookies = r.headers.getSetCookie?.() ?? []
  if (cookies.length) res.setHeader('Set-Cookie', cookies)
  res.end(Buffer.from(await r.arrayBuffer()))
}

export async function handle(req: IncomingMessage, res: ServerResponse) {
  try {
    await send(res, await route(await toRequest(req)))
  } catch (e) {
    console.error('[api]', e instanceof Error ? e.message : e)
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : 'Server error' }))
  }
}
