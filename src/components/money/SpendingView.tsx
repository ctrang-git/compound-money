import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { db } from '@/lib/api'
import { money, wholeDollars } from '@/lib/money/accounts'
import { isIncome } from '../../../shared/money.ts'
import { holdsEnter } from '@/lib/money/focus'
import { fundPhase, isFund, type Goal } from '@/lib/money/goals'
import { useMoneyMonth } from '@/lib/money/month'
import {
  countsAsSpending, filterTransactions, INCOME, incomeBudgetFor, isOver, limitFor, monthLabel, monthTotals, parseFilter, sortCategoryCards, UNCATEGORIZED,
  type TxFilter,
} from '@/lib/money/spending'
import { loadGoals, loadSpending, loadTripTxns, loadTrips, loadTxn, recategorize, setTransfer, tagTransaction, tagTrip, type Category, type Txn } from '@/lib/money/data'
import { pickerTrips, type Trip } from '@/lib/money/trips'
import { trueMonthSpend } from '@/lib/money/trueSpend'
import { filedMessage, FIXED_ICON, iconOf, placeOf } from '@/lib/money/txnRows'
import { useIsMobile } from '@/lib/useMobile'
import { BottomSheet, SheetClose, SheetHeaderRow } from '../BottomSheet'
import { SummaryView } from './SummaryView'
import { useToast } from '../Toast'
import { SpendDesk } from './desktop/SpendDesk'
import { errText, flow, MBar, MHero, MHeroTiles, MoneyPage, MSegmented, MTile, SHEET, shortDate } from './ui'

type Data = Awaited<ReturnType<typeof loadSpending>> & { goals: Goal[]; trips: Trip[] }
type View = 'categories' | 'transactions' | 'summary'

// The row helpers both layouts share (icons, place) live in lib/money/txnRows.
export { FIXED_ICON }

const GearIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
)

/** What a row is, for its subtitle. */
function kindOf(t: Txn, cat: Category | undefined, spending: Set<string>, trip?: Trip) {
  if (t.is_transfer) return 'Transfer'
  if (isIncome(t)) return 'Income'
  if (!spending.has(t.account_id)) return 'Not counted'
  if (trip) return `${trip.icon} ${trip.name} · ${cat?.name ?? 'Uncategorized'}`
  if (t.from_fund) return 'From fund'
  return cat?.name ?? 'Uncategorized'
}

const filterParam = (f: TxFilter) => (f === 'all' || isTripFilter(f) || isAccountFilter(f) ? null : f === 'income' ? INCOME : f === 'none' ? UNCATEGORIZED : (f as { category: string }).category)
const isTripFilter = (f: TxFilter): f is { trip: string } => typeof f === 'object' && 'trip' in f
const isAccountFilter = (f: TxFilter): f is { account: string } => typeof f === 'object' && 'account' in f
const isCategory = (f: TxFilter, id: string) => typeof f === 'object' && 'category' in f && f.category === id
const entries = (n: number) => `${n} entr${n === 1 ? 'y' : 'ies'}`

/**
 * Everything both layouts of Spending read: the month's data, the view and filter
 * from the URL, the totals and the sheet's handlers. The phone and the desktop
 * (desktop/SpendDesk) draw the same state.
 */
function useSpendingScreen() {
  const toast = useToast()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { month, thisMonth } = useMoneyMonth()
  const viewParam = params.get('view')
  const view: View = viewParam === 'transactions' || viewParam === 'summary' ? viewParam : 'categories'
  const [data, setData] = useState<Data | null>(null)
  const [open, setOpen] = useState<Txn | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const tripParam = params.get('trip')
  const [tripTxns, setTripTxns] = useState<Txn[] | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [s, goals, trips, onTrip] = await Promise.all([
        loadSpending(db, month), loadGoals(db), loadTrips(db), tripParam ? loadTripTxns(db, tripParam) : Promise.resolve(null),
      ])
      setData({ ...s, goals, trips }); setTripTxns(onTrip)
      return { ...s, onTrip }
    } catch (e) { toast(`Couldn’t load spending: ${errText(e)}`, { tone: 'error' }); return null }
  }, [month, tripParam, toast])
  useEffect(() => { void refresh() }, [refresh])

  const catOf = useMemo(() => new Map((data?.categories ?? []).map((c) => [c.id, c])), [data])
  const spending = useMemo(() => new Set((data?.accounts ?? []).filter((a) => a.include_in_spending).map((a) => a.id)), [data])
  const acctName = (id: string) => data?.accounts.find((a) => a.id === id)?.name ?? ''
  const totals = data ? monthTotals(data.txns, month, spending, thisMonth) : null
  const tripOf = useMemo(() => new Map((data?.trips ?? []).map((t) => [t.id, t])), [data])
  const filter = parseFilter(params.get('category'), new Set(catOf.keys()), tripParam, new Set(tripOf.keys()), params.get('account'), new Set((data?.accounts ?? []).map((a) => a.id)))
  const tripFilter = isTripFilter(filter) ? tripOf.get(filter.trip) : undefined
  const accountFilter = isAccountFilter(filter) ? data?.accounts.find((a) => a.id === filter.account) : undefined

  // Categories keeps its scroll position across a drill-down and back.
  const scrollAt = useRef(0)
  const go = (next: View, f: TxFilter = 'all', push = false) => {
    if (view === 'categories') scrollAt.current = document.querySelector('.ui-scroll')?.scrollTop ?? 0
    const p = new URLSearchParams()
    if (next !== 'categories') p.set('view', next)
    const c = filterParam(f)
    if (next === 'transactions' && c) p.set('category', c)
    setParams(p, { replace: !push })
  }
  useLayoutEffect(() => {
    const el = document.querySelector('.ui-scroll')
    if (el) el.scrollTop = view === 'categories' ? scrollAt.current : 0
  }, [view])

  // The sheet never closes or jumps on its own: after a save it shows the fresh row, so its chips light.
  const fresh = (next: Awaited<ReturnType<typeof refresh>>, id: string) =>
    next?.txns.find((x) => x.id === id) ?? next?.review.find((x) => x.id === id) ?? next?.onTrip?.find((x) => x.id === id)
  const saved = async (id: string) => {
    const next = await refresh()
    const t = fresh(next, id) ?? await loadTxn(db, id).catch(() => null)
    // Only if the sheet still shows that row: the desktop's J / K may have moved it on while this saved.
    if (t) setOpen((cur) => (cur?.id === id ? t : cur))
  }
  // Review's Next: the row after this one in the queue as it was, else the first one left. Null when the queue is empty.
  const nextReview = async (id: string) => {
    const before = data?.review ?? []
    const next = await refresh()
    const left = (next?.review ?? []).filter((x) => x.id !== id)
    const after = before.slice(before.findIndex((x) => x.id === id) + 1)
    const pick = after.map((b) => left.find((x) => x.id === b.id)).find(Boolean) ?? left[0] ?? null
    if (pick) setOpen(pick)
    return !!pick
  }

  const visible = (data?.categories ?? []).filter((c) => !c.hidden)
  const cards = sortCategoryCards(visible.map((c) => ({ id: c.id, c, spent: totals?.byCat.get(c.id) ?? 0, limit: data ? limitFor(data.limits, c.id, month) : null })))
  const limitTotal = cards.reduce((s, r) => s + (r.limit ?? 0), 0)
  const uncategorized = totals?.byCat.get(null) ?? 0
  const name = monthLabel(month).split(' ')[0]

  const shown = data ? filterTransactions(tripFilter ? tripTxns ?? [] : data.txns, filter, month, spending, thisMonth) : null
  // The hero is the true total; Left / Over limits use the in-limit part only, so a trip never turns anything red.
  const spent = data ? trueMonthSpend(data.txns, month, spending, thisMonth) : null
  const onTrips = spent?.trips ?? 0
  const breakdown = spent && (spent.trips !== 0 || spent.funds !== 0)
    ? [`${wholeDollars(spent.limits)} in limits`, spent.trips !== 0 && `${wholeDollars(spent.trips)} trips`, spent.funds !== 0 && `${wholeDollars(spent.funds)} funds`].filter(Boolean).join(' · ')
    : limitTotal > 0 ? `of ${wholeDollars(limitTotal)} in limits` : undefined
  // Income budget: received (the Income filter's total, same as Summary's Income) of budgeted. Green once met, never red.
  const incomeBudget = data ? incomeBudgetFor(data.income ?? [], month) : null
  const received = data && incomeBudget != null ? filterTransactions(data.txns, 'income', month, spending, thisMonth).total : 0
  const incomeLine = incomeBudget != null
    ? <span className={received >= incomeBudget ? 'ui-good' : undefined}>{wholeDollars(received)} of {wholeDollars(incomeBudget)} received</span>
    : null
  const heroSub = breakdown && incomeLine ? <>{breakdown} · {incomeLine}</> : breakdown ?? incomeLine ?? undefined
  const byDate = useMemo(() => {
    const m = new Map<string, Txn[]>()
    for (const t of shown?.rows ?? []) m.set(t.date, [...(m.get(t.date) ?? []), t])
    return [...m.entries()]
  }, [shown])
  const hasUncategorized = (data?.txns ?? []).some((t) => t.category_id == null && countsAsSpending(t, spending))
  // Desktop: the table moves the open sheet to the row before or after it.
  const stepper = useRef<((by: 1 | -1) => void) | null>(null)

  return {
    month, thisMonth, view, params, setParams, navigate, data, refresh, open, setOpen, reviewing, setReviewing, tripTxns,
    catOf, spending, acctName, totals, tripOf, filter, tripFilter, accountFilter, go, saved, nextReview,
    visible, cards, limitTotal, uncategorized, name, shown, spent, onTrips, heroSub, byDate, hasUncategorized, stepper,
  }
}

export type SpendingScreen = ReturnType<typeof useSpendingScreen>

/**
 * Money → Spending for the header's month: Needs review on top, then Categories
 * (one card per category), Transactions (filterable) or Summary. The segment and filter
 * live in the URL (?view=transactions&category=<id>), so back from a drill-down
 * returns to Categories where it was. The desktop draws one screen instead (desktop/SpendDesk).
 */
export function SpendingView() {
  const s = useSpendingScreen()
  const mobile = useIsMobile()
  const {
    month, view, navigate, data, open, setOpen, reviewing, setReviewing, catOf, spending, acctName, totals, tripOf, filter, tripFilter, accountFilter,
    go, saved, nextReview, visible, cards, limitTotal, uncategorized, name, shown, spent, onTrips, heroSub, byDate, hasUncategorized,
  } = s

  const sheet = open && data && (
    <TxnSheet
      t={open}
      categories={visible}
      goals={data.goals}
      trips={data.trips}
      account={acctName(open.account_id)}
      reviewLeft={reviewing ? data.review.length : 0}
      onClose={() => { setOpen(null); setReviewing(false) }}
      onSaved={() => saved(open.id)}
      onNext={() => nextReview(open.id)}
      onStep={mobile ? undefined : (by) => s.stepper.current?.(by)}
    />
  )
  const hero = totals && spent && (
    <MHero
      label={`Spent in ${name}`}
      value={<span className={limitTotal > 0 && totals.total > limitTotal ? 'ui-over' : ''}>{wholeDollars(spent.total)}</span>}
      sub={heroSub}
    >
      {limitTotal > 0 && (
        <MHeroTiles tiles={[
          totals.total > limitTotal
            ? { label: 'Over limits', value: wholeDollars(totals.total - limitTotal), tone: 'var(--bad)' }
            : { label: 'Left in limits', value: wholeDollars(limitTotal - totals.total) },
          { label: 'Trips', value: wholeDollars(onTrips) },
        ]} />
      )}
    </MHero>
  )
  if (!mobile) return <SpendDesk s={s} hero={hero} sheet={sheet} />

  return (
    <MoneyPage month action={<button onClick={() => navigate('/money/spending/categories')} className="ui-icon-btn" aria-label="Edit categories"><GearIcon /></button>}>
      {!!data?.review.length && (
        <button className="ui-review" onClick={() => { setReviewing(true); setOpen(data.review[0]) }}>
          <b>{data.review.length}</b><span className="flex-1">Needs review</span><span aria-hidden>›</span>
        </button>
      )}

      <MSegmented value={view} onChange={(v) => go(v)} options={[{ value: 'categories', label: 'Categories' }, { value: 'transactions', label: 'Transactions' }, { value: 'summary', label: 'Summary' }]} />

      {data && !data.categories.length && (
        <p className="ui-note">No categories yet. Tap the gear to make some.</p>
      )}

      {view === 'categories' && totals && spent && (
        <>
          {hero}

          <div className="ui-cats">
            {cards.map(({ c, spent, limit }, i) => (
              <CategoryCardView key={c.id} c={c} spent={spent} limit={limit} delay={i * 40} onOpen={() => go('transactions', { category: c.id }, true)} />
            ))}
            {onTrips !== 0 && (
              <button className="ui-cat untracked" onClick={() => navigate('/money/goals')}>
                <div className="ui-cat-top">
                  <MTile icon="✈️" size={50} />
                  <div className="ui-row-main"><p className="ui-row-name">Trips this month</p><p className="ui-row-sub">Outside limits</p></div>
                  <div className="ui-cat-amount"><b>{wholeDollars(onTrips)}</b></div>
                </div>
              </button>
            )}
            {uncategorized !== 0 && (
              <button className="ui-cat untracked" onClick={() => go('transactions', 'none', true)}>
                <div className="ui-cat-top">
                  <MTile icon={FIXED_ICON.uncategorized} size={50} />
                  <div className="ui-row-main"><p className="ui-row-name">Uncategorized</p><p className="ui-row-sub">{money(uncategorized)} not filed yet</p></div>
                  <div className="ui-cat-amount"><b>{wholeDollars(uncategorized)}</b></div>
                </div>
              </button>
            )}
          </div>
        </>
      )}

      {view === 'transactions' && data && shown && (
        <>
          <div className="ui-filter" role="tablist" aria-label="Filter">
            {accountFilter && <button className="ui-fchip on" onClick={() => go('transactions', 'all')} aria-label={`Clear ${accountFilter.name}`}>{accountFilter.name}{accountFilter.mask ? ` ··${accountFilter.mask}` : ''} ×</button>}
            {tripFilter && <button className="ui-fchip on" onClick={() => go('transactions', 'all')} aria-label={`Clear ${tripFilter.name}`}><span aria-hidden>{tripFilter.icon}</span>{tripFilter.name} ×</button>}
            <button className={`ui-fchip ${filter === 'all' ? 'on' : ''}`} onClick={() => go('transactions', 'all')}>All</button>
            {visible.map((c) => (
              <button key={c.id} className={`ui-fchip ${isCategory(filter, c.id) ? 'on' : ''}`} onClick={() => go('transactions', { category: c.id })}>
                <span aria-hidden>{c.icon}</span>{c.name}
              </button>
            ))}
            {hasUncategorized && (
              <button className={`ui-fchip ${filter === 'none' ? 'on' : ''}`} onClick={() => go('transactions', 'none')}><span aria-hidden>{FIXED_ICON.uncategorized}</span>Uncategorized</button>
            )}
            <button className={`ui-fchip ${filter === 'income' ? 'on' : ''}`} onClick={() => go('transactions', 'income')}><span aria-hidden>{FIXED_ICON.moneyIn}</span>Income</button>
          </div>
          <div className="ui-entries"><p>{entries(shown.rows.length)}{tripFilter ? ` on ${tripFilter.name}, every month` : accountFilter ? ` on ${accountFilter.name} in ${monthLabel(month).split(' ')[0]}` : ''}</p><b>{filter === 'income' ? `+${money(shown.total)}` : accountFilter ? flow(shown.total) : money(shown.total)}</b></div>

          {!shown.rows.length && <p className="ui-note">{tripFilter ? `Nothing tagged to ${tripFilter.name} yet. Open a transaction and pick the trip.` : filter === 'all' ? `No transactions in ${monthLabel(month)}.` : `Nothing here in ${monthLabel(month)}.`}</p>}
          {byDate.map(([date, rows]) => (
            <section key={date}>
              <p className="ui-date-head">{shortDate(date)}</p>
              <div className="ui-card">
                {rows.map((t) => {
                  const cat = t.category_id ? catOf.get(t.category_id) : undefined
                  const counted = countsAsSpending(t, spending)
                  const tile = iconOf(t, cat)
                  return (
                    <button key={t.id} className="ui-row-btn" onClick={() => { setReviewing(false); setOpen(t) }}>
                      <MTile icon={tile.icon} color={tile.color} />
                      <div className="ui-row-main">
                        <p className="ui-row-name">{t.merchant ?? t.name}{t.pending && <span className="ui-tag">Pending</span>}{t.needs_review && <span className="ui-tag">Review</span>}</p>
                        <p className="ui-row-sub">{kindOf(t, cat, spending, t.trip_id ? tripOf.get(t.trip_id) : undefined)} · {placeOf(t) || acctName(t.account_id)}</p>
                      </div>
                      <span className={`ui-row-amount ${t.amount < 0 ? 'ui-good' : counted ? '' : 'ui-muted'}`}>{flow(t.amount)}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </>
      )}

      {view === 'summary' && data && (
        <SummaryView categories={data.categories} limits={data.limits} spendingAccounts={spending} onOpenIncome={() => go('transactions', 'income', true)} />
      )}

      {sheet}
    </MoneyPage>
  )
}

/** One category for the month, as Next Dollar's Dashboard card. Red only when over its limit. */
function CategoryCardView({ c, spent, limit, delay, onOpen }: { c: Category; spent: number; limit: number | null; delay: number; onOpen: () => void }) {
  const tracked = limit != null
  const over = isOver(spent, limit)
  const pct = tracked ? (limit! > 0 ? spent / limit! : spent > 0 ? 1 : 0) : 0
  const empty = spent === 0
  return (
    <button className={`ui-cat${tracked ? '' : ' untracked'}${empty ? ' empty' : ''}`} style={{ animationDelay: `${delay}ms` }} onClick={onOpen}>
      <div className="ui-cat-top">
        <MTile icon={c.icon} color={c.color} size={50} />
        <div className="ui-row-main">
          <p className="ui-row-name">{c.name}</p>
          <p className="ui-row-sub">{tracked ? (empty ? 'No spending yet' : `${wholeDollars(spent)} of ${wholeDollars(limit!)}`) : `${wholeDollars(spent)} spent · no limit`}</p>
        </div>
        <div className="ui-cat-amount">
          <b className={over ? 'ui-over' : ''}>{wholeDollars(spent)}</b>
          {over && <small className="ui-over">+{wholeDollars(spent - limit!)} over</small>}
          {tracked && !over && !empty && <small>{Math.round(pct * 100)}%</small>}
        </div>
      </div>
      {tracked && <MBar pct={pct} color={c.color} over={over} />}
    </button>
  )
}

/** One transaction: file it (teaching the merchant rule), mark it a transfer, or tag it to a goal or fund. */
function TxnSheet({ t, categories, goals, trips, account, reviewLeft, onClose, onSaved, onNext, onStep }: {
  t: Txn; categories: Category[]; goals: Goal[]; trips: Trip[]; account: string; reviewLeft: number
  onClose: () => void; onSaved: () => Promise<void>; onNext: () => Promise<boolean>
  /** Desktop: move to the row before or after this one in the table. */
  onStep?: (by: 1 | -1) => void
}) {
  const toast = useToast()
  const desk = !useIsMobile()
  const [busy, setBusy] = useState(false)
  // Each save reloads the row in place; the sheet closes only by swipe, backdrop or ✕.
  const run = async (fn: () => Promise<unknown>, msg?: (r: unknown) => string | null) => {
    setBusy(true)
    try {
      const r = await fn()
      const m = msg?.(r)
      if (m) toast(m)
      await onSaved()
    } catch (e) { toast(errText(e), { tone: 'error' }) } finally { setBusy(false) }
  }
  // Next confirms a guess that was left alone, then moves on. With nothing left, it closes.
  const next = async () => {
    setBusy(true)
    try {
      if (t.needs_review && t.category_id) await recategorize(db, t.id, t.category_id)
      if (!(await onNext())) { toast('All reviewed'); onClose() }
    } catch (e) { toast(errText(e), { tone: 'error' }) } finally { setBusy(false) }
  }
  const open = goals.filter((g) => !g.archivedAt && g.type !== 'invest') // Invest goals count down from buys, not tagged rows
  const funds = open.filter((g) => isFund(g) && fundPhase(g) === 'active')
  const savings = open.filter((g) => !(isFund(g) && fundPhase(g) === 'active'))
  const merchant = t.merchant ?? t.name ?? 'this merchant'
  const tile = iconOf(t, categories.find((c) => c.id === t.category_id))
  const goalName = (id: string | null) => goals.find((g) => g.id === id)?.name
  const onTrip = trips.find((x) => x.id === t.trip_id)
  const offered = pickerTrips(trips).filter((x) => x.id !== t.trip_id)
  const tripChoices = onTrip ? [onTrip, ...offered] : offered
  // A row drawn from a fund that isn't a trip's: picking a trip with a fund moves the draw.
  const otherFund = t.from_fund && t.goal_id && !trips.some((x) => x.fund_id === t.goal_id) ? goalName(t.goal_id) : undefined
  const pickTrip = (x: Trip) => {
    if (x.id === t.trip_id) return run(() => tagTrip(db, [t.id], x.id, true), () => `Taken off ${x.name}`)
    const moves = !x.closed_at && x.fund_id && t.from_fund && t.goal_id && t.goal_id !== x.fund_id
    return run(() => tagTrip(db, [t.id], x.id), () => (moves ? `On ${x.name}; moved from ${goalName(t.goal_id)} to ${goalName(x.fund_id)}` : `On ${x.name}`))
  }

  // Desktop: the dialog answers the keyboard. J / K (or the side arrows) step through the table's rows, Enter is Next while reviewing.
  const keys = useRef({ busy, next, onStep, reviewLeft })
  keys.current = { busy, next, onStep, reviewLeft }
  useEffect(() => {
    if (!desk) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null
      if (e.metaKey || e.ctrlKey || e.altKey || el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName ?? '')) return
      const k = keys.current
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (key === 'j' || key === 'ArrowRight') { e.preventDefault(); k.onStep?.(1) }
      else if (key === 'k' || key === 'ArrowLeft') { e.preventDefault(); k.onStep?.(-1) }
      else if (key === 'Enter' && k.reviewLeft > 0 && !k.busy && !holdsEnter(el)) { e.preventDefault(); void k.next() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [desk])

  const title = reviewLeft ? `Review · ${reviewLeft} left` : 'Transaction'
  return (
    <BottomSheet
      open onClose={onClose} size="half" className={desk ? `${SHEET} dk-money-dialog` : SHEET} label="Transaction"
      header={desk ? (
        <div className="dk-money-dialog-head">
          <span className="flex gap-1">
            {onStep && <button className="ui-sheet-x" onClick={() => onStep(-1)} title="Previous transaction (K)" aria-label="Previous transaction">‹</button>}
            {onStep && <button className="ui-sheet-x" onClick={() => onStep(1)} title="Next transaction (J)" aria-label="Next transaction">›</button>}
          </span>
          <span className="truncate text-center text-[15px] font-bold">{title}</span>
          <span className="justify-self-end"><SheetClose className="ui-sheet-x" aria-label="Close" title="Close (Esc)">✕</SheetClose></span>
        </div>
      ) : <SheetHeaderRow title={title} action={<SheetClose className="ui-sheet-x" aria-label="Close">✕</SheetClose>} />}
      footer={reviewLeft > 0 ? (
        <div className="ui-sheet-footer"><button disabled={busy} className="ui-primary gold" onClick={next}>Next ›{desk && <kbd className="dk-money-key">Enter</kbd>}</button></div>
      ) : undefined}
    >
      <div className="ui-sheet">
        <div className="mt-3 flex items-center gap-3">
          <MTile icon={tile.icon} color={tile.color} size={50} />
          <div className="ui-row-main">
            <p className="ui-row-name" style={{ fontSize: 17 }}>{merchant}</p>
            <p className="ui-row-sub">{shortDate(t.date)} · {account}{placeOf(t) ? ` · ${placeOf(t)}` : ''}{t.pending ? ' · Pending' : ''}</p>
          </div>
        </div>
        <p className={`ui-sheet-value ${t.amount < 0 ? 'ui-good' : ''}`}>{flow(t.amount)}</p>

        {!t.is_transfer && (
          <>
            <span className="ui-label">Category{t.needs_review && t.category_id ? ' (a guess: confirm or change it)' : ''}</span>
            <div className="ui-chips">
              {categories.map((c) => (
                <button key={c.id} disabled={busy} className={`ui-chip ${t.category_id === c.id ? 'on' : ''}`}
                  onClick={() => run(() => recategorize(db, t.id, c.id), (n) => filedMessage(n, merchant, c.name))}>
                  <span aria-hidden>{c.icon}</span>{c.name}
                </button>
              ))}
              {!categories.length && <p className="ui-note">Make categories with the gear on Spending first.</p>}
            </div>
            <p className="ui-row-sub mt-2" style={{ whiteSpace: 'normal' }}>{t.p2p ? 'A payment between people: this files this row only.' : `Future ${merchant} transactions follow this choice.`}</p>
          </>
        )}

        <span className="ui-label">Transfer</span>
        <button disabled={busy} className={`ui-chip ${t.is_transfer ? 'on' : ''}`} onClick={() => run(() => setTransfer(db, t.id, !t.is_transfer))}>
          {t.is_transfer ? 'Transfer between my accounts' : 'Mark as a transfer'}
        </button>

        {t.is_transfer && savings.length > 0 && (
          <>
            <span className="ui-label">Contribution to a goal</span>
            <div className="ui-chips">
              {savings.map((g) => (
                <button key={g.id} disabled={busy} className={`ui-chip ${t.goal_id === g.id ? 'on' : ''}`}
                  onClick={() => run(() => tagTransaction(db, t.id, t.goal_id === g.id ? null : g.id, false))}>{g.name}</button>
              ))}
            </div>
          </>
        )}
        {!t.is_transfer && !isIncome(t) && tripChoices.length > 0 && (
          <>
            <span className="ui-label">Trip (outside monthly limits)</span>
            <div className="ui-chips">
              {tripChoices.map((x) => (
                <button key={x.id} disabled={busy} className={`ui-chip ${t.trip_id === x.id ? 'on' : ''}`} onClick={() => pickTrip(x)}>
                  <span aria-hidden>{x.icon}</span>{x.name}{x.closed_at ? ' (closed)' : ''}
                </button>
              ))}
            </div>
            {otherFund && <p className="ui-row-sub mt-2" style={{ whiteSpace: 'normal' }}>Paid from {otherFund} now. A trip with its own fund moves the draw there.</p>}
            {onTrip?.fund_id && t.goal_id === onTrip.fund_id && <p className="ui-row-sub mt-2">Drawn from {goalName(onTrip.fund_id)} through the trip.</p>}
          </>
        )}
        {!t.is_transfer && !t.trip_id && t.amount > 0 && funds.length > 0 && (
          <>
            <span className="ui-label">Paid from a fund (skips the limits)</span>
            <div className="ui-chips">
              {funds.map((g) => (
                <button key={g.id} disabled={busy} className={`ui-chip ${t.goal_id === g.id && t.from_fund ? 'on' : ''}`}
                  onClick={() => run(() => tagTransaction(db, t.id, t.goal_id === g.id ? null : g.id, true))}>{g.name}</button>
              ))}
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  )
}

