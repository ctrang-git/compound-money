// A small stand-in for supabase-js's query builder, over plain Postgres. Compound's
// Money code (shared/money/*) was written against `db.from(table).select(...).eq(...)`;
// this runs the same calls server-side, so that code moves over nearly unchanged.
// Only the subset Money uses is here: select (with one level of embedded children),
// eq/neq/is/in/gte/gt/lte/lt/not/or, order, range, limit, single/maybeSingle,
// insert/update/upsert/delete, and rpc. Every value travels as a bound parameter.

import type { Sql } from './db.js'

export interface PgError { message: string }
export interface Result<T = unknown> { data: T | null; error: PgError | null }

const IDENT = /^[a-z_][a-z0-9_]*$/
const id = (name: string) => {
  const n = name.trim()
  if (!IDENT.test(n)) throw new Error(`Bad identifier: ${name}`)
  return `"${n}"`
}

/** Child tables a select may embed, and the column that points at the parent's id. */
const EMBEDS: Record<string, string> = {
  fin_goal_entries: 'goal_id',
  fin_trip_budgets: 'trip_id',
}

type Param = (v: unknown) => string
type Cond = (p: Param) => string

/** Splits on commas that aren't inside parentheses. */
function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

const OPS: Record<string, string> = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }

function isValue(v: string): null | boolean {
  if (v === 'null') return null
  if (v === 'true') return true
  if (v === 'false') return false
  throw new Error(`Bad is value: ${v}`)
}

const isSql = (v: null | boolean) => (v === null ? 'null' : v ? 'true' : 'false')

/** PostgREST's or() syntax: `a.is.null,b.eq.x,and(c.eq.y,d.lt.z)`. */
function parseLogic(s: string, joiner: 'or' | 'and'): Cond {
  const parts = splitTop(s).map((part): Cond => {
    const nested = part.match(/^(and|or)\((.*)\)$/)
    if (nested) return parseLogic(nested[2], nested[1] as 'and' | 'or')
    const first = part.indexOf('.')
    const second = part.indexOf('.', first + 1)
    if (first < 0 || second < 0) throw new Error(`Bad filter: ${part}`)
    const col = id(part.slice(0, first)), op = part.slice(first + 1, second), raw = part.slice(second + 1)
    if (op === 'is') { const v = isValue(raw); return () => `${col} is ${isSql(v)}` }
    if (!OPS[op]) throw new Error(`Bad operator: ${op}`)
    return (p) => `${col} ${OPS[op]} ${p(raw)}`
  })
  return (p) => `(${parts.map((c) => c(p)).join(` ${joiner} `)})`
}

const jsonish = (v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) ? JSON.stringify(v) : v)
// A value written into a row: arrays too go as JSON, because no table has a Postgres array column,
// so an array there is always jsonb. node-pg would otherwise send it as an array literal ("{...}"),
// which jsonb rejects. Filters keep real arrays (= any($1)).
const rowValue = (v: unknown) => (Array.isArray(v) ? JSON.stringify(v) : v)
const colList = (cols: string[]) => cols.map((c) => (c === '*' ? '*' : id(c))).join(', ')

class Query<T = unknown> implements PromiseLike<Result<T>> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  private cols: string[] = ['*']
  private embeds: { table: string; cols: string[] }[] = []
  private returning: string[] | null = null
  private wheres: Cond[] = []
  private orders: string[] = []
  private lim: number | null = null
  private off: number | null = null
  private one: 'single' | 'maybe' | null = null
  private rows: Record<string, unknown>[] = []
  private patch: Record<string, unknown> = {}
  private conflict: string[] = []

  constructor(private sql: Sql, private table: string) { id(table) }

  select(cols = '*') {
    const parsed = parseCols(cols)
    if (this.op === 'select') { this.cols = parsed.cols; this.embeds = parsed.embeds } else this.returning = parsed.cols
    return this
  }
  insert(values: Record<string, unknown> | Record<string, unknown>[]) { this.op = 'insert'; this.rows = [values].flat(); return this }
  upsert(values: Record<string, unknown> | Record<string, unknown>[], opts: { onConflict?: string } = {}) {
    this.op = 'upsert'
    this.rows = [values].flat()
    this.conflict = (opts.onConflict ?? 'id').split(',').map((c) => c.trim())
    return this
  }
  update(patch: Record<string, unknown>) { this.op = 'update'; this.patch = patch; return this }
  delete() { this.op = 'delete'; return this }

  eq(col: string, v: unknown) { const c = id(col); this.wheres.push((p) => `${c} = ${p(v)}`); return this }
  neq(col: string, v: unknown) { const c = id(col); this.wheres.push((p) => `${c} <> ${p(v)}`); return this }
  gt(col: string, v: unknown) { const c = id(col); this.wheres.push((p) => `${c} > ${p(v)}`); return this }
  gte(col: string, v: unknown) { const c = id(col); this.wheres.push((p) => `${c} >= ${p(v)}`); return this }
  lt(col: string, v: unknown) { const c = id(col); this.wheres.push((p) => `${c} < ${p(v)}`); return this }
  lte(col: string, v: unknown) { const c = id(col); this.wheres.push((p) => `${c} <= ${p(v)}`); return this }
  is(col: string, v: null | boolean) { const c = id(col); this.wheres.push(() => `${c} is ${isSql(v)}`); return this }
  in(col: string, values: unknown[]) {
    const c = id(col)
    this.wheres.push((p) => (values.length ? `${c} = any(${p(values)})` : 'false'))
    return this
  }
  not(col: string, op: string, v: unknown) {
    const c = id(col)
    if (op === 'is' && v === null) this.wheres.push(() => `${c} is not null`)
    else if (OPS[op]) this.wheres.push((p) => `not (${c} ${OPS[op]} ${p(v)})`)
    else throw new Error(`Unsupported not(${op})`)
    return this
  }
  or(filter: string) { this.wheres.push(parseLogic(filter, 'or')); return this }

  order(col: string, opts: { ascending?: boolean } = {}) { this.orders.push(`${id(col)} ${opts.ascending === false ? 'desc' : 'asc'}`); return this }
  limit(n: number) { this.lim = Math.max(0, Math.floor(n)); return this }
  range(from: number, to: number) { this.off = Math.max(0, from); this.lim = Math.max(0, to - from + 1); return this }
  single() { this.one = 'single'; return this }
  maybeSingle() { this.one = 'maybe'; return this }

  then<A = Result<T>, B = never>(ok?: ((v: Result<T>) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, bad)
  }

  private async run(): Promise<Result<T>> {
    try {
      const params: unknown[] = []
      const p: Param = (v) => { params.push(jsonish(v)); return `$${params.length}` }
      const t = id(this.table)
      const where = () => (this.wheres.length ? ` where ${this.wheres.map((c) => c(p)).join(' and ')}` : '')
      let text: string
      let returns = !!this.returning
      switch (this.op) {
        case 'select': {
          const cols = this.cols.map((c) => (c === '*' ? '*' : id(c)))
          if (this.embeds.length && !this.cols.includes('*') && !this.cols.includes('id')) cols.push('"id"')
          text = `select ${cols.join(', ')} from ${t}${where()}`
          if (this.orders.length) text += ` order by ${this.orders.join(', ')}`
          if (this.lim !== null) text += ` limit ${this.lim}`
          if (this.off !== null) text += ` offset ${this.off}`
          returns = true
          break
        }
        case 'insert':
        case 'upsert': {
          if (!this.rows.length) return { data: (this.one ? null : []) as T, error: null }
          const keys = [...new Set(this.rows.flatMap((r) => Object.keys(r)))]
          const values = this.rows.map((r) => `(${keys.map((k) => (k in r ? p(rowValue(r[k])) : 'default')).join(', ')})`)
          text = `insert into ${t} (${keys.map(id).join(', ')}) values ${values.join(', ')}`
          if (this.op === 'upsert') {
            const set = keys.filter((k) => !this.conflict.includes(k))
            text += ` on conflict (${this.conflict.map(id).join(', ')}) do ${set.length ? `update set ${set.map((k) => `${id(k)} = excluded.${id(k)}`).join(', ')}` : 'nothing'}`
          }
          break
        }
        case 'update': {
          const keys = Object.keys(this.patch)
          if (!keys.length) return { data: null, error: null }
          const set = keys.map((k) => `${id(k)} = ${p(rowValue(this.patch[k]))}`).join(', ')
          text = `update ${t} set ${set}${where()}`
          break
        }
        case 'delete':
          text = `delete from ${t}${where()}`
          break
      }
      if (this.op !== 'select' && this.returning) text += ` returning ${colList(this.returning)}`
      let rows = await this.sql.query<Record<string, unknown>>(text, params)
      if (this.op === 'select' && this.embeds.length) rows = await this.attach(rows)
      if (!returns) return { data: null, error: null }
      if (this.one) {
        if (rows.length > 1 || (this.one === 'single' && rows.length === 0)) {
          return { data: null, error: { message: `Expected one row, got ${rows.length}` } }
        }
        return { data: (rows[0] ?? null) as T, error: null }
      }
      return { data: rows as T, error: null }
    } catch (e) {
      return { data: null, error: { message: e instanceof Error ? e.message : String(e) } }
    }
  }

  /** One extra query per embedded child table, joined by the parent's id. */
  private async attach(rows: Record<string, unknown>[]) {
    const ids = rows.map((r) => r.id)
    for (const e of this.embeds) {
      const fk = EMBEDS[e.table]
      const cols = e.cols.includes('*') ? '*' : [...new Set([...e.cols, fk])].map(id).join(', ')
      const kids = ids.length ? await this.sql.query<Record<string, unknown>>(`select ${cols} from ${id(e.table)} where ${id(fk)} = any($1)`, [ids]) : []
      const byParent = new Map<unknown, Record<string, unknown>[]>()
      for (const k of kids) {
        const parent = k[fk]
        if (!e.cols.includes('*') && !e.cols.includes(fk)) delete k[fk]
        byParent.set(parent, [...(byParent.get(parent) ?? []), k])
      }
      for (const r of rows) r[e.table] = byParent.get(r.id) ?? []
    }
    if (!this.cols.includes('*') && !this.cols.includes('id')) for (const r of rows) delete r.id
    return rows
  }
}

function parseCols(s: string) {
  const cols: string[] = []
  const embeds: { table: string; cols: string[] }[] = []
  for (const part of splitTop(s)) {
    const m = part.match(/^([a-z_][a-z0-9_]*)\((.*)\)$/)
    if (m) {
      if (!EMBEDS[m[1]]) throw new Error(`Can't embed ${m[1]}`)
      embeds.push({ table: m[1], cols: splitTop(m[2]) })
    } else cols.push(part)
  }
  return { cols: cols.length ? cols : ['*'], embeds }
}

export interface Db {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): Query<any>
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<Result<T>>
}

/** Functions callable through rpc(), each with its argument order. Scalar-returning only. */
const RPCS: Record<string, string[]> = {
  fin_recategorize: ['p_transaction', 'p_category'],
  fin_tag_transaction: ['p_transaction', 'p_goal', 'p_from_fund'],
  fin_import_csv: ['p_account', 'p_rows'],
  fin_tag_trip: ['p_transactions', 'p_trip', 'p_untag'],
  fin_close_trip: ['p_trip', 'p_today'],
  fin_link_card_payers: [],
}

export function makeDb(sql: Sql): Db {
  return {
    from: (table) => new Query(sql, table),
    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const names = RPCS[fn]
      if (!names) return { data: null, error: { message: `Unknown function ${fn}` } }
      try {
        const params = names.map((n) => (n === 'p_rows' ? JSON.stringify(args[n] ?? []) : args[n] ?? null))
        const rows = await sql.query<{ v: T }>(`select ${id(fn)}(${names.map((_, i) => `$${i + 1}`).join(', ')}) as v`, params)
        return { data: rows[0]?.v ?? null, error: null }
      } catch (e) {
        return { data: null, error: { message: e instanceof Error ? e.message : String(e) } }
      }
    },
  }
}
