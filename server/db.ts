// The database connection. In production it's the Postgres the Vercel Deploy
// button created (Neon sets DATABASE_URL). Locally, with no DATABASE_URL, it's
// PGlite: a real Postgres compiled to WebAssembly, kept in .data/, so `npm run dev`
// needs nothing installed.

import { SCHEMA, SCHEMA_VERSION } from './schema.js'

export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>
  /** Several statements at once, no parameters (the schema script). */
  exec(text: string): Promise<void>
}

// Types read back as Compound's code expects them from PostgREST: numeric as a
// number, date as 'YYYY-MM-DD', timestamps as ISO strings.
const NUMERIC = 1700, INT8 = 20, DATE = 1082, TIMESTAMPTZ = 1184, TIMESTAMP = 1114
const toIso = (v: string) => new Date(v.includes('T') || v.includes('+') || v.endsWith('Z') ? v : v.replace(' ', 'T') + 'Z').toISOString()

let ready: Promise<Sql> | null = null

/** The connection, created once per process; the schema is brought up to date the first time. */
export function db(): Promise<Sql> {
  ready ??= open().catch((e) => { ready = null; throw e })
  return ready
}

export const databaseUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || ''

async function open(): Promise<Sql> {
  const sql = databaseUrl() ? await openPg(databaseUrl()) : await openPglite(process.env.PGLITE_DIR ?? '.data/pglite')
  await migrate(sql)
  return sql
}

async function openPg(url: string): Promise<Sql> {
  const pg = (await import('pg')).default
  pg.types.setTypeParser(NUMERIC, (v: string) => Number(v))
  pg.types.setTypeParser(INT8, (v: string) => Number(v))
  pg.types.setTypeParser(DATE, (v: string) => v)
  pg.types.setTypeParser(TIMESTAMPTZ, (v: string) => toIso(v))
  pg.types.setTypeParser(TIMESTAMP, (v: string) => toIso(v))
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
  const pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, ssl: local ? undefined : { rejectUnauthorized: false } })
  // Vercel closes idle pool clients cleanly between invocations when told about the pool.
  try { (await import('@vercel/functions')).attachDatabasePool(pool) } catch { /* not on Vercel */ }
  return {
    query: async (text, params) => (await pool.query(text, params as unknown[])).rows,
    exec: async (text) => { await pool.query(text) },
  }
}

/** Exported for tests, which use an in-memory database (dir 'memory://'). */
export async function openPglite(dir: string): Promise<Sql> {
  const { PGlite, types } = await import('@electric-sql/pglite')
  if (!dir.startsWith('memory://')) (await import('node:fs')).mkdirSync(dir, { recursive: true })
  const pglite = await PGlite.create(dir, {
    parsers: {
      [types.NUMERIC]: (v: string) => Number(v),
      [types.INT8]: (v: string) => Number(v),
      [types.DATE]: (v: string) => v,
      [types.TIMESTAMPTZ]: (v: string) => toIso(v),
      [types.TIMESTAMP]: (v: string) => toIso(v),
    },
  })
  // PGlite runs one statement at a time; a queue keeps concurrent requests from interleaving.
  let chain: Promise<unknown> = Promise.resolve()
  const queue = <T>(work: () => Promise<T>) => {
    const run = chain.then(work)
    chain = run.catch(() => undefined)
    return run
  }
  return {
    query: <T>(text: string, params?: unknown[]) => queue(async () => (await pglite.query<T>(text, params as unknown[])).rows),
    exec: (text: string) => queue(async () => { await pglite.exec(text) }),
  }
}

/**
 * Runs the schema script when the stored version is behind. It goes as one transaction on one
 * connection, under a transaction-scoped advisory lock, so two cold starts can't race and a
 * failed run changes nothing. The script is idempotent, so a second runner is harmless.
 */
export async function migrate(sql: Sql) {
  const current = async () => {
    const r = await sql.query<{ value: string }>(`select value from app_settings where key = 'schema_version'`).catch(() => [])
    return Number(r[0]?.value ?? 0)
  }
  if (await current() >= SCHEMA_VERSION) return
  await sql.exec(`begin;
select pg_advisory_xact_lock(424242);
${SCHEMA}
insert into app_settings (key, value) values ('schema_version', '${Number(SCHEMA_VERSION)}') on conflict (key) do update set value = excluded.value;
commit;`)
}
