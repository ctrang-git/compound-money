// Money S2: the pure half of categorizing and transfer pairing (spec:
// projects/life-app/budgeting). No Deno and no database, so Vitest covers it
// from web/. money-categorize.ts runs it against the tables.
//
// Order: transfers first (never spending), then the owner's merchant rules, then
// Plaid's category mapped to his, then Claude for what's left. Low confidence
// lands in Needs review.

/** Mirrors public.fin_merchant_key() in the S2 migration: letters only, lower case. */
export function merchantKey(merchant: string | null | undefined, name: string | null | undefined): string {
  return (merchant || name || '').toLowerCase().replace(/[^a-z&]+/g, ' ').trim()
}

export interface Tx {
  id: string
  account_id: string
  date: string
  amount: number // Plaid's sign: positive is money out
  merchant: string | null
  name: string | null
  merchant_key: string
  plaid_category_primary: string | null
  plaid_category_detailed: string | null
  pending: boolean
  is_transfer: boolean
  transfer_source: 'auto' | 'user' | null
  category_id: string | null
  category_source: string | null
  categorized_at: string | null
}

export interface Acct { id: string; kind: string; include_in_spending: boolean }

export interface Rule { kind: 'merchant' | 'plaid'; match: string; category_id: string }
export interface Category { id: string; name: string; hidden?: boolean }

const TRANSFERISH = new Set(['TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS'])
const CARD_PAYMENT = 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'
// Money to or from the owner's own Venmo, a transfer even with nothing to pair against. A bank debit to
// Venmo funds a payment that Venmo's own account already shows, so counting both would spend it twice.
// "Standard transfer" and "Instant transfer" are Venmo cashing out to a bank.
const OWN_ACCOUNTS = /\bvenmo\b|^(standard|instant) transfer$/i
// Money between people: spending when sent, a payback that nets against its category when received.
// Never a transfer between the owner's accounts, and never a merchant rule. Mirrors public.fin_is_p2p().
const QUOTED_NOTE = /"[^"]*"\s*$/                   // Venmo: the payer's note in quotes
const ZELLE = /zelle money (sent|received)/i         // Capital One's CSV
const PERSON = /^[A-Za-z][A-Za-z'.-]*( [A-Za-z][A-Za-z'.-]*){1,3}$/ // Plaid's Zelle on 360 Checking: just the name
const NOT_PERSON = /\b(bank|credit|union|deposit|withdrawal|transfer|payroll|venmo|paypal|zelle|capital|morgan|stanley|fidelity|schwab|vanguard|robinhood|etrade|wealthfront|betterment|coinbase|chase|wells|fargo|citi|ally|discover|amex|american|express|sofi|marcus|navy|federal|interest|cashout|cash|apple|payment|pmt|pymt|ach|external|online|mobile|direct|trust|savings|checking|standard|instant|intrst|int|pymnt|dividend|div|refund|rebate|reward|bonus|fee|tax|irs|treasury)\b/i
const INVESTMENT_TRANSFER = /^TRANSFER_(OUT|IN)_INVESTMENT_AND_RETIREMENT_FUNDS$/
const PAIR_DAYS = 4

const dayNum = (d: string) => Date.parse(d + 'T00:00:00Z') / 86400_000
const cents = (n: number) => Math.round(n * 100)

const label = (t: Pick<Tx, 'merchant' | 'name'>) => `${t.merchant ?? ''} ${t.name ?? ''}`.trim()
export function isP2P(t: { merchant?: string | null; name?: string | null; plaid_category_primary?: string | null }): boolean {
  const m = t.merchant ?? '', n = t.name ?? ''
  if (QUOTED_NOTE.test(m) || QUOTED_NOTE.test(n) || ZELLE.test(`${m} ${n}`)) return true
  const who = m || n
  return (t.plaid_category_primary === 'TRANSFER_IN' || t.plaid_category_primary === 'TRANSFER_OUT') && PERSON.test(who) && !NOT_PERSON.test(who)
}
const isTransferish = (t: Tx) => !isP2P(t) && (TRANSFERISH.has(t.plaid_category_primary ?? '') || /payment|transfer|xfer|pymt/i.test(label(t)))

/** A transfer with nothing to pair against: a card payment, or money into investments or to the owner's Venmo. */
export function oneSidedTransfer(t: Tx, acct: Acct | undefined): boolean {
  if (t.plaid_category_detailed === CARD_PAYMENT) return true
  // A payment arriving on a card. Refunds are negative too, but Plaid files them under the purchase's category.
  if (acct?.kind === 'credit' && t.amount < 0 && TRANSFERISH.has(t.plaid_category_primary ?? '')) return true
  if (INVESTMENT_TRANSFER.test(t.plaid_category_detailed ?? '')) return true
  if (isP2P(t) || !TRANSFERISH.has(t.plaid_category_primary ?? '')) return false
  return OWN_ACCOUNTS.test(t.merchant ?? '') || OWN_ACCOUNTS.test(t.name ?? '')
}

export interface TransferMark { id: string; pair_id: string | null }

/**
 * Transfers among `txs`. Two rows pair when they're equal and opposite, on two of
 * the owner's accounts, within four days, and both look like a transfer (a Venmo cashout
 * that happens to equal a card purchase that day isn't one).
 * Closest date wins. Rows the owner set by hand are left alone.
 */
export function findTransfers(txs: Tx[], accounts: Acct[]): TransferMark[] {
  const acctOf = new Map(accounts.map((a) => [a.id, a]))
  const open = txs.filter((t) => !t.pending && t.transfer_source !== 'user' && !t.is_transfer && t.amount !== 0)
  const used = new Set<string>()
  const out: TransferMark[] = []

  const inflows = new Map<number, Tx[]>()
  for (const t of open) if (t.amount < 0) inflows.set(cents(-t.amount), [...(inflows.get(cents(-t.amount)) ?? []), t])

  for (const a of [...open].filter((t) => t.amount > 0).sort((x, y) => x.date.localeCompare(y.date))) {
    const best = (inflows.get(cents(a.amount)) ?? [])
      .filter((b) => !used.has(b.id) && b.account_id !== a.account_id && Math.abs(dayNum(a.date) - dayNum(b.date)) <= PAIR_DAYS && isTransferish(a) && isTransferish(b))
      .sort((x, y) => Math.abs(dayNum(a.date) - dayNum(x.date)) - Math.abs(dayNum(a.date) - dayNum(y.date)))[0]
    if (!best) continue
    used.add(a.id).add(best.id)
    out.push({ id: a.id, pair_id: best.id }, { id: best.id, pair_id: a.id })
  }
  for (const t of open) {
    if (!used.has(t.id) && oneSidedTransfer(t, acctOf.get(t.account_id))) out.push({ id: t.id, pair_id: null })
  }
  return out
}

/** Money coming in that isn't a refund or a payback: a paycheck, interest. Never spending, never reviewed. */
export const isIncome = (t: Pick<Tx, 'amount' | 'plaid_category_primary'> & Partial<Pick<Tx, 'merchant' | 'name'>>) =>
  t.amount < 0 && (t.plaid_category_primary === 'INCOME' || (t.plaid_category_primary === 'TRANSFER_IN' && !isP2P(t)))

export interface Decision { id: string; category_id: string | null; source: 'rule' | 'plaid' | 'llm' | null; needs_review: boolean }

/**
 * Rules first, then the Plaid map. Returns what was decided and the rows still unknown,
 * which go to Claude. Income and transfers are settled with no category.
 */
export function applyRules(txs: Tx[], accounts: Acct[], rules: Rule[]): { decided: Decision[]; unknown: Tx[] } {
  const acctOf = new Map(accounts.map((a) => [a.id, a]))
  const merchant = new Map(rules.filter((r) => r.kind === 'merchant').map((r) => [r.match, r.category_id]))
  const plaid = new Map(rules.filter((r) => r.kind === 'plaid').map((r) => [r.match, r.category_id]))
  const decided: Decision[] = []
  const unknown: Tx[] = []
  for (const t of txs) {
    // A $0 row is a statement notice (Target's "NEW TOTAL BALANCE"), not a purchase.
    if (t.is_transfer || t.amount === 0 || isIncome(t) || acctOf.get(t.account_id)?.include_in_spending === false) {
      decided.push({ id: t.id, category_id: null, source: null, needs_review: false })
      continue
    }
    // A person's name says nothing about what a payment was for, so friend payments skip merchant rules.
    const byMerchant = t.merchant_key && !isP2P(t) ? merchant.get(t.merchant_key) : undefined
    const byPlaid = plaid.get(t.plaid_category_detailed ?? '') ?? plaid.get(t.plaid_category_primary ?? '')
    if (byMerchant) decided.push({ id: t.id, category_id: byMerchant, source: 'rule', needs_review: false })
    else if (byPlaid) decided.push({ id: t.id, category_id: byPlaid, source: 'plaid', needs_review: false })
    else unknown.push(t)
  }
  return { decided, unknown }
}

// --- Claude, for what rules and Plaid can't place ---

export const CONFIDENT = 0.7
export const LLM_BATCH = 60

export const LLM_SYSTEM = `You sort bank transactions into a person's own budget categories.
Answer with JSON only: an array of {"i": number, "category": string | null, "confidence": number}.
"category" must be exactly one of the names given, or null when none fits.
"confidence" is 0 to 1: how sure you are this person would file it there.`

export interface LlmItem { i: number; merchant: string; plaid: string | null; amount: number }

/** One line per merchant (not per row), so a coffee shop seen twenty times costs one line. */
export function llmItems(unknown: Tx[]): { items: LlmItem[]; keys: string[] } {
  const seen = new Map<string, Tx>()
  for (const t of unknown) {
    const k = t.merchant_key || `#${t.id}`
    if (!seen.has(k)) seen.set(k, t)
  }
  const keys = [...seen.keys()]
  return {
    keys,
    items: keys.map((k, i) => {
      const t = seen.get(k)!
      return { i, merchant: (t.merchant || t.name || '').slice(0, 80), plaid: t.plaid_category_detailed ?? t.plaid_category_primary, amount: t.amount }
    }),
  }
}

export function llmPrompt(categories: Category[], items: LlmItem[]): string {
  return `Categories: ${JSON.stringify(categories.filter((c) => !c.hidden).map((c) => c.name))}

Transactions (amount is positive for money spent, negative for a refund):
${items.map((x) => JSON.stringify(x)).join('\n')}`
}

export interface LlmPick { i: number; category_id: string | null; confidence: number }

/** Unknown names, bad JSON and missing lines come back as no category with zero confidence. */
export function parseLlm(text: string, categories: Category[], count: number): LlmPick[] {
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]))
  let rows: unknown = []
  try {
    const start = text.indexOf('['), end = text.lastIndexOf(']')
    rows = JSON.parse(text.slice(start, end + 1))
  } catch { rows = [] }
  const got = new Map<number, LlmPick>()
  for (const r of Array.isArray(rows) ? rows : []) {
    const i = Number((r as Record<string, unknown>)?.i)
    if (!Number.isInteger(i) || i < 0 || i >= count) continue
    const name = String((r as Record<string, unknown>).category ?? '').toLowerCase()
    const id = byName.get(name) ?? null
    const conf = Math.max(0, Math.min(1, Number((r as Record<string, unknown>).confidence) || 0))
    got.set(i, { i, category_id: id, confidence: id ? conf : 0 })
  }
  return Array.from({ length: count }, (_, i) => got.get(i) ?? { i, category_id: null, confidence: 0 })
}

/** A confident pick is filed; anything else is filed as a guess (or not at all) and flagged for review. */
export function llmDecisions(unknown: Tx[], keys: string[], picks: LlmPick[]): Decision[] {
  const pickOf = new Map(keys.map((k, i) => [k, picks[i]]))
  return unknown.map((t) => {
    const p = pickOf.get(t.merchant_key || `#${t.id}`)
    const sure = !!p?.category_id && p.confidence >= CONFIDENT
    return { id: t.id, category_id: p?.category_id ?? null, source: p?.category_id ? 'llm' : null, needs_review: !sure }
  })
}
