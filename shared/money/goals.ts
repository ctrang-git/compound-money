// Goal and fund math, ported from Next Dollar (~/Documents/tally/src/store/goals.js)
// with its tests. Pure: no database, no React. Left behind with Next Dollar's
// allocator: framework buckets, the emergency-fund floor and the Roth/EF
// special cases (a Roth goal here is an annual-reset goal that doesn't earmark cash).
//
// saved = sum of entries. Withdrawals and fund draws are negative entries.
// mode 'target' has a finish line and a bar; 'open' is a balance only. Never red.

export const round2 = (n: number) => Math.round(n * 100) / 100

export interface GoalEntry {
  id: string
  date: string // YYYY-MM-DD
  amount: number
  opening?: boolean
  transactionId?: string | null
}

export interface Goal {
  id: string
  name: string
  type: 'savings' | 'fund' | 'invest'
  mode: 'target' | 'open'
  kind: 'need' | 'want'
  target: number
  targetDate: string | null
  resets: 'annual' | null
  earmarksCash: boolean
  /** The cash account the money sits in (Plan's account cards). Null or missing: not picked yet. */
  accountId?: string | null
  /** An emoji from the categories' grid; null or missing shows the default. */
  icon?: string | null
  sortOrder: number
  createdAt: string
  archivedAt: string | null
  contributions: GoalEntry[]
}

export type SortMode = 'auto' | 'manual'

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const monthKey = (d: Date) => ymd(d).slice(0, 7)
const sum = (entries: GoalEntry[]) => round2(entries.reduce((s, c) => s + c.amount, 0))

/** Lifetime balance: deposits less withdrawals. */
export const goalSaved = (goal: Pick<Goal, 'contributions'>) => sum(goal.contributions ?? [])

// ── Funds: fill, then graduate to Spending Funds on the date or once fully funded ──
// Graduation by funding counts deposits only, so a draw never pulls a graduated
// fund back to "needs filling". Raising the target above deposits does. Open
// funds (target 0) graduate by date only.

export const isFund = (goal: Pick<Goal, 'type'> | null | undefined) => goal?.type === 'fund'

export const fundDeposits = (goal: Pick<Goal, 'contributions'>) => sum((goal.contributions ?? []).filter((c) => c.amount > 0))

export function fundPhase(goal: Pick<Goal, 'type' | 'target' | 'targetDate' | 'contributions'>, today = new Date()): 'filling' | 'active' | null {
  if (!isFund(goal)) return null
  if (goal.target > 0 && fundDeposits(goal) >= goal.target) return 'active'
  if (!goal.targetDate) return 'filling'
  return ymd(today) >= goal.targetDate ? 'active' : 'filling'
}

/** Active-phase funds: the Spending Funds section, sorted like goals. */
export function spendingFunds(goals: Goal[], today = new Date(), sortMode: SortMode = 'auto'): Goal[] {
  return sortGoals(goals.filter((g) => !g.archivedAt && isFund(g) && fundPhase(g, today) === 'active'), today, sortMode)
}

/** The Goals section: savings goals still short of target and funds still filling. Reserves and Invest goals have their own. */
export function savingsGoals(goals: Goal[], today = new Date(), sortMode: SortMode = 'auto'): Goal[] {
  return sortGoals(goals.filter((g) => !g.archivedAt && !isInvest(g) && !isReserve(g) && fundPhase(g, today) !== 'active'), today, sortMode)
}

// ── Reserves: a savings goal at or above its target, held until needed ──
// Decided by balance alone: a withdrawal below target sends it back to Goals to be refilled.
// Open goals (no target) and yearly-reset goals (Roth) never become reserves.

export const isInvest = (goal: Pick<Goal, 'type'> | null | undefined) => goal?.type === 'invest'

export function isReserve(goal: Goal) {
  return !goal.archivedAt && goal.type === 'savings' && !goal.resets && goal.mode !== 'open' && goal.target > 0 && goalSaved(goal) >= goal.target
}

export const reserveGoals = (goals: Goal[]): Goal[] => goals.filter(isReserve).sort(byOrder)

/** Active Invest goals, oldest first (the order buys count them down). */
export const investGoals = (goals: Goal[]): Goal[] =>
  goals.filter((g) => !g.archivedAt && isInvest(g)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))

// ── Annual reset (Roth): progress counts this calendar year; the lifetime balance is unchanged ──

export const isResetGoal = (goal: Pick<Goal, 'resets'>) => goal.resets === 'annual'

export function goalSavedThisYear(goal: Pick<Goal, 'contributions'>, today = new Date()) {
  const yr = String(today.getFullYear())
  return sum((goal.contributions ?? []).filter((c) => (c.date ?? '').slice(0, 4) === yr))
}

export const effectiveSaved = (goal: Pick<Goal, 'resets' | 'contributions'>, today = new Date()) =>
  isResetGoal(goal) ? goalSavedThisYear(goal, today) : goalSaved(goal)

type G = Pick<Goal, 'mode' | 'target' | 'contributions'> & Partial<Goal>

/** Open if marked open or (defensively) without a positive target. */
export const isOpenGoal = (goal: G) => goal.mode === 'open' || !(goal.target > 0)

export function goalRemaining(goal: G, today = new Date()) {
  if (isOpenGoal(goal)) return 0
  return round2(Math.max(0, goal.target - effectiveSaved(goal as Goal, today)))
}

export function goalProgress(goal: G, today = new Date()) {
  if (isOpenGoal(goal)) return 0
  return Math.min(1, Math.max(0, effectiveSaved(goal as Goal, today) / goal.target))
}

/** Funds never complete (a funded fund is about to be spent); open goals never complete. */
export function goalComplete(goal: G, today = new Date()) {
  if (isFund(goal as Goal)) return false
  if (isOpenGoal(goal)) return false
  return effectiveSaved(goal as Goal, today) >= goal.target
}

/** Calendar months from today through the target month: May → Aug is 4, same month 1, past ≤ 0. */
export function monthsRemainingInclusive(targetDate: string | null, today: Date): number | null {
  if (!targetDate) return null
  const [ty, tm] = targetDate.split('-').map(Number)
  return (ty - today.getFullYear()) * 12 + (tm - (today.getMonth() + 1)) + 1
}

/** Live monthly pace: what's left over the months left. Null for open, dateless or complete goals. */
export function monthlyNeeded(goal: Goal, today: Date): number | null {
  if (isOpenGoal(goal) || !goal.targetDate || goalComplete(goal, today)) return null
  const remaining = goalRemaining(goal, today)
  if (remaining <= 0) return null
  const months = monthsRemainingInclusive(goal.targetDate, today)!
  if (months <= 0) return remaining
  return round2(remaining / months)
}

/** This month's net contributions, leaving out the opening balance. */
export function contributedThisMonth(goal: Pick<Goal, 'contributions'>, today = new Date()) {
  const mk = monthKey(today)
  return sum((goal.contributions ?? []).filter((c) => !c.opening && (c.date ?? '').slice(0, 7) === mk))
}

/** The pace frozen at the start of the month, so saving this month fulfils it instead of shrinking it. */
export function monthlyTarget(goal: Goal, today = new Date()): number | null {
  if (isOpenGoal(goal) || !goal.targetDate || goalComplete(goal, today)) return null
  const before = round2(effectiveSaved(goal, today) - contributedThisMonth(goal, today))
  const remaining = Math.max(0, round2(goal.target - before))
  if (remaining <= 0) return null
  const months = monthsRemainingInclusive(goal.targetDate, today)!
  if (months <= 0) return remaining
  return round2(remaining / months)
}

export function metMonthlyTarget(goal: Goal, today = new Date()) {
  const t = monthlyTarget(goal, today)
  return t != null && contributedThisMonth(goal, today) >= t
}

export type Verdict = 'complete' | 'past-due' | 'on-track' | 'saving' | 'no-date' | 'open'

/** "On track" is earned by meeting this month's target. Past due is amber, never red. */
export function goalVerdict(goal: Goal, today: Date): Verdict {
  if (isOpenGoal(goal)) return 'open'
  if (goalComplete(goal, today)) return 'complete'
  if (!goal.targetDate) return 'no-date'
  if (monthsRemainingInclusive(goal.targetDate, today)! <= 0) return 'past-due'
  return metMonthlyTarget(goal, today) ? 'on-track' : 'saving'
}

// ── Sorting ──
// Band by timeframe (0 under a year, 1 up to three, 2 beyond); a dateless need is
// urgent and a dateless want is "someday". Then need before want, soonest date,
// most progress, oldest.

export function timeframeBand(goal: Pick<Goal, 'targetDate' | 'kind'>, today: Date): 0 | 1 | 2 {
  if (!goal.targetDate) return goal.kind === 'need' ? 0 : 2
  const m = monthsRemainingInclusive(goal.targetDate, today)!
  if (m <= 12) return 0
  if (m <= 36) return 1
  return 2
}

/** Display horizon for dated goals only. */
export function horizonOf(goal: Pick<Goal, 'targetDate' | 'kind'>, today = new Date()): 'short' | 'mid' | 'long' | null {
  if (!goal?.targetDate) return null
  const band = timeframeBand(goal, today)
  return band === 0 ? 'short' : band === 1 ? 'mid' : 'long'
}

const isNeed = (g: Goal) => g.kind === 'need'

function autoCompare(today: Date) {
  return (a: Goal, b: Goal) => {
    const ba = timeframeBand(a, today), bb = timeframeBand(b, today)
    if (ba !== bb) return ba - bb
    if (isNeed(a) !== isNeed(b)) return isNeed(a) ? -1 : 1
    if (a.targetDate && b.targetDate) {
      if (a.targetDate !== b.targetDate) return a.targetDate < b.targetDate ? -1 : 1
    } else if (a.targetDate) return -1
    else if (b.targetDate) return 1
    const pa = goalProgress(a, today), pb = goalProgress(b, today)
    if (pa !== pb) return pb - pa
    return (a.createdAt ?? '') < (b.createdAt ?? '') ? -1 : 1
  }
}

const byOrder = (a: Goal, b: Goal) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)

/** Active goals first (auto or manual order), then completed, then archived. */
export function sortGoals(goals: Goal[], today = new Date(), sortMode: SortMode = 'auto'): Goal[] {
  const archived = goals.filter((g) => g.archivedAt)
  const rest = goals.filter((g) => !g.archivedAt)
  const done = rest.filter((g) => goalComplete(g, today))
  const active = rest.filter((g) => !goalComplete(g, today))
  return [
    ...[...active].sort(sortMode === 'manual' ? byOrder : autoCompare(today)),
    ...[...done].sort(byOrder),
    ...[...archived].sort(byOrder),
  ]
}

// ── Unassigned cash ──

/**
 * Cash less every earmark that sits in cash. Negative means more is promised than held.
 * A goal below $0 (a trip fund overspent) holds nothing, so it earmarks $0: the overspend
 * already left cash, and unassigned cash falls by exactly the "over by".
 */
/** What a goal holds in cash: its balance floored at $0, or for an Invest goal what's left to invest (its amount until buys are known). */
export type Held = (g: Goal) => number
export const defaultHeld: Held = (g) => (isInvest(g) ? Math.max(0, g.target) : Math.max(0, goalSaved(g)))

export function unassignedCash(cash: number, goals: Goal[], held: Held = defaultHeld) {
  const earmarked = round2(goals.filter((g) => !g.archivedAt && g.earmarksCash).reduce((s, g) => s + held(g), 0))
  return { cash: round2(cash), earmarked, unassigned: round2(cash - earmarked) }
}

export interface CashAccount {
  id: string; name: string; mask: string | null; kind: string; cash: number; retirement?: boolean
  /** What the cards this account pays owe (buildPlan sets it): spent already, so it comes off before goals. */
  owed?: number
}

const rank = (g: Goal) => (isInvest(g) ? 2 : g.kind === 'need' ? 0 : 1)
const coverOrder = (a: { goal: Goal }, b: { goal: Goal }) => rank(a.goal) - rank(b.goal) || (a.goal.sortOrder ?? 0) - (b.goal.sortOrder ?? 0)
export interface AccountCash { account: CashAccount; goals: { goal: Goal; held: number; short: number }[]; earmarked: number; owed: number; unassigned: number }

/**
 * Unassigned cash split by account: each account's cash less what its cards owe and the goals that live in it,
 * on the same rule as unassignedCash (active, earmarking goals, floored at $0). Goals with no
 * account, or one that isn't a cash account any more, come back in `unplaced`; they still count
 * against the total, so the account cards plus `unplaced` add back up to the hero.
 */
export function cashByAccount(accounts: CashAccount[], goals: Goal[], held: Held = defaultHeld) {
  const ids = new Set(accounts.map((a) => a.id))
  const earmarking = goals.filter((g) => !g.archivedAt && g.earmarksCash)
  const cards: AccountCash[] = accounts.map((account) => {
    const mine = earmarking.filter((g) => g.accountId === account.id).map((goal) => ({ goal, held: round2(held(goal)), short: 0 }))
    const earmarked = round2(mine.reduce((s, x) => s + x.held, 0))
    // Short of cash: cover needs first, then wants, then Invest goals; within each, Plan order.
    const owed = account.owed ?? 0
    let left = account.cash - owed
    for (const x of [...mine].sort(coverOrder)) {
      const covered = Math.min(x.held, Math.max(0, left))
      x.short = round2(x.held - covered)
      left -= x.held
    }
    return { account, goals: mine, earmarked, owed, unassigned: round2(account.cash - owed - earmarked) }
  })
  const unplaced = earmarking.filter((g) => !g.accountId || !ids.has(g.accountId)).map((goal) => ({ goal, held: held(goal) }))
  return { cards, unplaced }
}

// ── Pure ledger transitions (Next Dollar's goal actions). The app writes the same
// shapes to fin_goals / fin_goal_entries; these keep the rules in one tested place. ──

export interface NewGoal {
  id?: string
  name: string
  type?: 'savings' | 'fund'
  target?: number
  targetDate?: string | null
  mode?: 'target' | 'open'
  kind?: 'need' | 'want'
  resets?: 'annual' | null
  earmarksCash?: boolean
  alreadySaved?: number
  createdAt: string
}

const newId = () => crypto.randomUUID()
const nextSortOrder = (goals: Goal[]) => goals.reduce((m, g) => Math.max(m, g.sortOrder ?? 0), -1) + 1

/** A goal with no positive target is open. An opening balance becomes an opening entry dated the day it was made. */
export function makeGoal(goals: Goal[], g: NewGoal): Goal {
  const mode = g.mode ?? ((g.target ?? 0) > 0 ? 'target' : 'open')
  const goal: Goal = {
    id: g.id ?? newId(),
    name: g.name,
    type: g.type === 'fund' ? 'fund' : 'savings',
    mode,
    kind: g.kind ?? 'want',
    target: mode === 'open' ? 0 : (g.target ?? 0),
    targetDate: g.targetDate ?? null,
    resets: g.resets ?? null,
    earmarksCash: g.earmarksCash ?? true,
    sortOrder: nextSortOrder(goals),
    createdAt: g.createdAt,
    archivedAt: null,
    contributions: [],
  }
  if ((g.alreadySaved ?? 0) > 0) goal.contributions = [{ id: newId(), date: g.createdAt.slice(0, 10), amount: round2(g.alreadySaved!), opening: true }]
  return goal
}

export const addGoal = (goals: Goal[], g: NewGoal) => [...goals, makeGoal(goals, g)]
export const updateGoal = (goals: Goal[], id: string, patch: Partial<Goal>) => goals.map((g) => (g.id === id ? { ...g, ...patch } : g))
export const deleteGoal = (goals: Goal[], id: string) => goals.filter((g) => g.id !== id)
export const archiveGoal = (goals: Goal[], id: string, archivedAt: string) => updateGoal(goals, id, { archivedAt })

export function addContribution(goals: Goal[], goalId: string, e: { date: string; amount: number; opening?: boolean }): Goal[] {
  const entry: GoalEntry = { id: newId(), date: e.date, amount: e.amount, ...(e.opening ? { opening: true } : {}) }
  return goals.map((g) => (g.id === goalId ? { ...g, contributions: [entry, ...(g.contributions ?? [])] } : g))
}

export const deleteContribution = (goals: Goal[], goalId: string, entryId: string) =>
  goals.map((g) => (g.id === goalId ? { ...g, contributions: g.contributions.filter((c) => c.id !== entryId) } : g))

/** Replaces any earlier opening balance, so editing it never stacks. Zero or less clears it. */
export function setOpeningBalance(goals: Goal[], goalId: string, amount: number, date: string): Goal[] {
  const amt = Math.max(0, round2(Number(amount) || 0))
  const stripped = goals.map((g) => (g.id === goalId ? { ...g, contributions: g.contributions.filter((c) => !c.opening) } : g))
  return amt > 0 ? addContribution(stripped, goalId, { date, amount: amt, opening: true }) : stripped
}

/** Writes sortOrder in the given order; the caller switches the sort mode to manual. */
export function reorderGoals(goals: Goal[], orderedIds: string[]): Goal[] {
  const index = new Map(orderedIds.map((id, i) => [id, i]))
  return goals.map((g) => (index.has(g.id) ? { ...g, sortOrder: index.get(g.id)! } : g))
}

// --- The month picked in the header (S2.5) ---

/** The day a month is judged on: today in the current month, otherwise its last day. */
export function monthAsOf(month: string, today = new Date()): Date {
  if (month >= monthKey(today)) return today
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0, 12)
}

/** A goal as it stood at the end of a month (later entries left out), for that month's pace and "Saved for" mark. */
export function goalAsOf<T extends Pick<Goal, 'contributions'>>(goal: T, month: string): T {
  return { ...goal, contributions: (goal.contributions ?? []).filter((c) => (c.date ?? '').slice(0, 7) <= month) }
}
