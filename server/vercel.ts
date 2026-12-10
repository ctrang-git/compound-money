// The Vercel function's entry: every /api request lands here (scripts/build.mjs bundles it).
import type { IncomingMessage, ServerResponse } from 'node:http'
import { handle } from './node.js'

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return handle(req, res)
}
