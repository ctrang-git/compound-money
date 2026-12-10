// Bank CSV history, for what Plaid didn't send (Capital One: ~3 months only).
// Each format is mapped explicitly to Plaid's shape and sign (positive is money
// out), so imported rows go through the same categorizer and transfer pairing.
// Formats are added from real exports only, never guessed.

export interface CsvRow {
  id: string
  date: string            // posted date, as Plaid's `date`
  authorized_date: string | null
  amount: number
  merchant: string | null
  name: string
  plaid_category_primary: string | null
  plaid_category_detailed: string | null
  card: string | null     // card number on the row, to pick the account
}

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  const t = text.replace(/^﻿/, '')
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some((f) => f.trim() !== '')) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some((f) => f.trim() !== '')) rows.push(row)
  return rows
}

type Base = Omit<CsvRow, 'id'>
const ISO = /^\d{4}-\d{2}-\d{2}$/
const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const money = (s: string | undefined) => {
  const v = Number((s ?? '').replace(/[$,\s]/g, ''))
  return (s ?? '').trim() === '' || !Number.isFinite(v) ? null : v
}
const cents = (n: number) => Math.round(n * 100) / 100
const need = (header: string[], cols: string[]) => cols.every((c) => header.includes(c))
const at = (header: string[]) => (name: string) => header.indexOf(name)
function isoDate(s: string, row: number) {
  const t = clean(s)
  if (ISO.test(t)) return t
  const us = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/) // MM/DD/YY or MM/DD/YYYY
  if (us) return `${us[3].length === 2 ? '20' + us[3] : us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`
  throw new Error(`Row ${row} has an unreadable date: ${t}`)
}

/** A row that pays a card off, seen from either side. */
const PAYMENT = /\bPYMT\b|\bPAYMENT\b|\bPMT\b/i
/** Credits that are money in, not a refund: cash back, bonuses. */
const REWARD = /CASH BACK|REWARD|REFERRAL BONUS|BONUS/i

const CARD_PAYMENT = { plaid_category_primary: 'LOAN_PAYMENTS', plaid_category_detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' }

// ── Capital One card: Transaction Date, Posted Date, Card No., Description, Category, Debit, Credit ──

const CAPONE_CARD = ['Transaction Date', 'Posted Date', 'Card No.', 'Description', 'Category', 'Debit', 'Credit']

/** Capital One's card categories, mapped to Plaid's primary categories so the categorizer reads them the same way. */
const CAPITAL_ONE_CATEGORY: Record<string, string> = {
  Dining: 'FOOD_AND_DRINK',
  Merchandise: 'GENERAL_MERCHANDISE',
  Entertainment: 'ENTERTAINMENT',
  'Gas/Automotive': 'TRANSPORTATION',
  'Other Travel': 'TRAVEL',
  Airfare: 'TRAVEL',
  Lodging: 'TRAVEL',
  Internet: 'RENT_AND_UTILITIES',
  'Phone/Cable': 'RENT_AND_UTILITIES',
  'Health Care': 'MEDICAL',
  Healthcare: 'MEDICAL',
  'Professional Services': 'GENERAL_SERVICES',
  'Other Services': 'GENERAL_SERVICES',
}

function caponeCard(header: string[], records: string[][]): Base[] {
  const [td, pd, card, desc, cat, debit, credit] = CAPONE_CARD.map(at(header))
  return records.map((r, i) => {
    const out = money(r[debit]), inn = money(r[credit])
    if (out == null && inn == null) throw new Error(`Row ${i + 2} has no Debit or Credit`)
    const amount = cents((out ?? 0) - (inn ?? 0)) // Plaid's sign: debits positive
    const name = clean(r[desc])
    const category = clean(r[cat])
    let cats: Pick<Base, 'plaid_category_primary' | 'plaid_category_detailed'> = { plaid_category_primary: CAPITAL_ONE_CATEGORY[category] ?? null, plaid_category_detailed: null }
    if (category === 'Payment/Credit' && amount < 0) {
      if (PAYMENT.test(name)) cats = CARD_PAYMENT
      else if (REWARD.test(name)) cats = { plaid_category_primary: 'INCOME', plaid_category_detailed: null }
    }
    const date = isoDate(r[pd] || r[td], i + 2)
    return { date, authorized_date: ISO.test(clean(r[td])) ? clean(r[td]) : null, amount, merchant: null, name, ...cats, card: clean(r[card]) || null }
  })
}

// ── Capital One 360 Checking: Account Number, Transaction Description, Transaction Date (MM/DD/YY), Transaction Type, Transaction Amount, Balance ──

const CAPONE_CHECKING = ['Account Number', 'Transaction Description', 'Transaction Date', 'Transaction Type', 'Transaction Amount']

/** What a checking line is, from its description. Plaid's own labels for the same rows, so pairing and income work alike. */
function checkingCategory(name: string, amount: number): Pick<Base, 'plaid_category_primary' | 'plaid_category_detailed'> {
  if (amount > 0 && /CAPITAL ONE (MOBILE|ONLINE|AUTOPAY) PMT|CARD SRVC PAYMENT|CRCARDPMT/i.test(name)) return CARD_PAYMENT
  if (/PAYROLL|Monthly Interest|bonus/i.test(name) && amount < 0) return { plaid_category_primary: 'INCOME', plaid_category_detailed: null }
  if (/\b(TRANSFER (TO|FROM)|ACCOUNT TRANSFER|EXTERNAL (DEPOSIT|WITHDRAWAL))\b/i.test(name)) {
    return amount > 0
      ? { plaid_category_primary: 'TRANSFER_OUT', plaid_category_detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' }
      : { plaid_category_primary: 'TRANSFER_IN', plaid_category_detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' }
  }
  // Zelle and Venmo: Plaid files these as transfers out or in. Money sent can be real spending, so it's categorized, not paired.
  if (/Zelle|VENMO|Deposit from|Withdrawal from/i.test(name)) return { plaid_category_primary: amount > 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN', plaid_category_detailed: null }
  return { plaid_category_primary: null, plaid_category_detailed: null }
}

function caponeChecking(header: string[], records: string[][]): Base[] {
  const [acct, desc, td, type, amt] = CAPONE_CHECKING.map(at(header))
  return records.map((r, i) => {
    const v = money(r[amt])
    const kind = clean(r[type]).toLowerCase()
    if (v == null || (kind !== 'debit' && kind !== 'credit')) throw new Error(`Row ${i + 2} needs a Debit or Credit amount`)
    const amount = cents(kind === 'debit' ? Math.abs(v) : -Math.abs(v))
    const raw = clean(r[desc])
    const name = raw.replace(/^Debit Card Purchase - /i, '') // the merchant is what follows
    return { date: isoDate(r[td], i + 2), authorized_date: null, amount, merchant: null, name, ...checkingCategory(raw, amount), card: clean(r[acct]) || null }
  })
}

export type CsvFormat = 'capitalone-card' | 'capitalone-checking'

export const FORMATS: Record<CsvFormat, { label: string; kind: 'credit' | 'checking'; cols: string[]; read: (h: string[], r: string[][]) => Base[] }> = {
  'capitalone-card': { label: 'Capital One card', kind: 'credit', cols: CAPONE_CARD, read: caponeCard },
  'capitalone-checking': { label: 'Capital One 360 Checking', kind: 'checking', cols: CAPONE_CHECKING, read: caponeChecking },
}

export function detectFormat(header: string[]): CsvFormat {
  const h = header.map((x) => x.trim())
  const hit = (Object.keys(FORMATS) as CsvFormat[]).find((f) => need(h, FORMATS[f].cols))
  if (hit) return hit
  throw new Error(`Unknown CSV layout (columns: ${h.join(', ')}). Supported: ${Object.values(FORMATS).map((f) => f.label).join(', ')}.`)
}

async function sha(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The id is a hash of the row itself plus how many identical rows came before it
 * (two $5 coffees on one day), so the same file, or an overlapping export, maps to the same ids.
 */
export async function readCsv(text: string, accountId: string): Promise<{ format: CsvFormat; rows: CsvRow[] }> {
  const [header, ...records] = parseCsv(text)
  if (!header) throw new Error('That file is empty.')
  const format = detectFormat(header)
  const base = FORMATS[format].read(header.map((x) => x.trim()), records)
  const seen = new Map<string, number>()
  const rows: CsvRow[] = []
  for (const r of base) {
    const key = [r.authorized_date, r.date, r.card, r.amount.toFixed(2), r.name].join('|')
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    rows.push({ ...r, id: `csv:${accountId}:${await sha(`${key}|${n}`)}` })
  }
  return { format, rows }
}

/** What to send to fin_import_csv. */
export const toImportRows = (rows: CsvRow[]) => rows.map(({ card: _card, ...r }) => r)
