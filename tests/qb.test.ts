// @vitest-environment node
// What the query builder hands the database driver. The tests' PGlite forgives an array
// bound for a jsonb column; node-pg (production) sends it as a Postgres array literal,
// which jsonb rejects, so the encoding is checked here rather than by a round trip.

import { describe, expect, it } from 'vitest'
import { makeDb } from '../server/qb'
import type { Sql } from '../server/db'

function recorder() {
  const calls: { text: string; params: unknown[] }[] = []
  const sql: Sql = {
    query: async <T>(text: string, params: unknown[] = []) => { calls.push({ text, params }); return [] as T[] },
    exec: async () => {},
  }
  return { db: makeDb(sql), calls }
}

describe('query builder parameters', () => {
  it('writes arrays in rows as JSON text (jsonb columns such as credit card APRs)', async () => {
    const { db, calls } = recorder()
    const aprs = [{ apr_type: 'purchase_apr', apr_percentage: 22.5 }]
    await db.from('fin_liabilities').upsert([{ account_id: 'a', kind: 'credit', aprs }], { onConflict: 'account_id' })
    await db.from('fin_liabilities').update({ aprs }).eq('account_id', 'a')
    expect(calls[0].params).toContain(JSON.stringify(aprs))
    expect(calls[1].params[0]).toBe(JSON.stringify(aprs))
  })

  it('keeps arrays as arrays in filters', async () => {
    const { db, calls } = recorder()
    await db.from('fin_items').update({ status: 'ok' }).in('id', ['x', 'y'])
    expect(calls[0].text).toContain('= any($2)')
    expect(calls[0].params[1]).toEqual(['x', 'y'])
  })
})
