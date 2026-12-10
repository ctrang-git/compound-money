import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { db } from '@/lib/api'
import { money, wholeDollars } from '@/lib/money/accounts'
import { goalSaved, isFund, round2, type Goal } from '@/lib/money/goals'
import { canTagTo, cityMatches, pageCursor, sortTrips, tickedNet, tripChecklist, tripDates, tripLines, tripSaveDiff, tripSpent, tripTotalBudget, type BudgetLine, type Trip } from '@/lib/money/trips'
import type { SpendTx } from '@/lib/money/spending'
import { closeTrip, createTrip, deleteTrip, loadTripTxns, loadTxnPage, loadTxnsBetween, saveTrip, tagTrip, type Category, type Txn, type TripInput } from '@/lib/money/data'
import { useIsMobile } from '@/lib/useMobile'
import { BottomSheet, SheetClose, SheetHeaderRow } from '../BottomSheet'
import { useToast } from '../Toast'
import { firstEmoji } from './CategoriesView'
import { MoneySheet as Sheet, sheetClass, SheetSave, useEnterKey } from './desktop/PlanSheet'
import { PlanTrips } from './desktop/PlanTrips'
import { FIXED_ICON } from './SpendingView'
import { errText, flow, InlineConfirm, MBar, MGroup, MSegmented, MTile, shortDate } from './ui'

const TRIP_COLOR = '#5b8cff'
export const TRIP_ICON = '✈️'
const ICONS = ['✈️', '🚗', '🏖️', '🏔️', '🏕️', '🎉', '🏟️', '🚆']

interface Ctx { trips: Trip[]; txs: SpendTx[]; spendingAccounts: Set<string>; goals: Goal[]; categories: Category[] }

/** A fund's state on a trip: what's left, or how far over. */
function fundLine(fund: Goal) {
  const left = goalSaved(fund)
  return left < 0 ? { text: `over by ${money(-left)}`, over: true } : { text: `${money(left)} left`, over: false }
}

/** Goals → Trips, after Spending Funds: each card shows its dates and spent of budget. On the desktop: a section of the Plan grid. */
export function TripsSection({ trips, txs, spendingAccounts, goals, categories, onChanged }: Ctx & { onChanged: () => Promise<void> }) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState<string | null>(null)
  const { open: active, closed } = sortTrips(trips)
  const current = open ? trips.find((t) => t.id === open) ?? null : null
  const sheet = current && <TripSheet trip={current} txs={txs} spendingAccounts={spendingAccounts} goals={goals} trips={trips} categories={categories} onClose={() => setOpen(null)} onChanged={onChanged} />
  if (!mobile) return <PlanTrips trips={trips} txs={txs} spendingAccounts={spendingAccounts} goals={goals} onOpen={setOpen}>{sheet}</PlanTrips>
  const card = (t: Trip) => {
    const spent = tripSpent(txs, t.id, spendingAccounts).total
    const budget = tripTotalBudget(t)
    const over = budget != null && spent > budget
    return (
      <button key={t.id} className="ui-row-btn" style={{ display: 'block', opacity: t.closed_at ? 0.6 : 1 }} onClick={() => setOpen(t.id)}>
        <div className="flex items-center gap-3">
          <MTile icon={t.icon} color={TRIP_COLOR} />
          <div className="ui-row-main">
            <p className="ui-row-name">{t.name}{t.closed_at && <span className="ui-tag">Closed</span>}</p>
            <p className="ui-row-sub">{tripDates(t.start_date, t.end_date)}</p>
          </div>
          <span className={`ui-row-amount ${over ? 'ui-over' : ''}`}>{money(spent)}{budget != null && <span className="ui-muted"> of {wholeDollars(budget)}</span>}</span>
        </div>
        {budget != null && <div className="mt-2"><MBar pct={budget > 0 ? spent / budget : spent > 0 ? 1 : 0} color={TRIP_COLOR} over={over} /></div>}
      </button>
    )
  }
  return (
    <>
      <MGroup tone="var(--accent)" title="Trips"
        hidden={closed.map(card)} hiddenLabel="closed">
        {active.map(card)}
        {!trips.length && <p className="ui-note">A trip keeps its spending outside your monthly limits, with its own budget. Tap + to add one.</p>}
      </MGroup>
      {sheet}
    </>
  )
}

/** One budget line: a bar when it has a budget, red only when over. */
function Line({ icon, color, name, line }: { icon: string; color?: string; name: string; line: BudgetLine }) {
  return (
    <div className="ui-row" style={{ display: 'block' }}>
      <div className="flex items-center gap-3">
        <MTile icon={icon} color={color} size={32} />
        <span className="ui-row-name flex-1">{name}</span>
        <span className={`ui-row-amount ${line.over ? 'ui-over' : ''}`}>{money(line.spent)}{line.budget != null && <span className="ui-muted"> / {wholeDollars(line.budget)}</span>}</span>
      </div>
      {line.budget != null && <div className="mt-2"><MBar pct={line.budget > 0 ? line.spent / line.budget : line.spent > 0 ? 1 : 0} color={color ?? TRIP_COLOR} over={line.over} /></div>}
    </div>
  )
}

/** Trip detail: budget lines with Everything else, the fund chip, its transactions and Close trip. */
function TripSheet({ trip, txs, spendingAccounts, goals, trips, categories, onClose, onChanged }: Omit<Ctx, 'trips'> & {
  trip: Trip; trips: Trip[]; onClose: () => void; onChanged: () => Promise<void>
}) {
  const mobile = useIsMobile()
  const toast = useToast()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [closing, setClosing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const catOf = new Map(categories.map((c) => [c.id, c]))
  const { byCat } = tripSpent(txs, trip.id, spendingAccounts)
  const lines = tripLines(trip, byCat)
  const fund = trip.fund_id ? goals.find((g) => g.id === trip.fund_id) : undefined
  const release = fund ? Math.max(0, goalSaved(fund)) : 0
  const label = (id: string | null) => (id ? catOf.get(id) : undefined)
  const row = (l: BudgetLine, key: string) => {
    const c = label(l.category_id)
    return <Line key={key} icon={c?.icon ?? FIXED_ICON.uncategorized} color={c?.color} name={c?.name ?? 'Uncategorized'} line={l} />
  }
  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true)
    try { await fn(); after?.(); await onChanged() } catch (e) { toast(errText(e), { tone: 'error' }) } finally { setBusy(false) }
  }

  if (editing) return <TripForm trip={trip} goals={goals} trips={trips} categories={categories} onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); await onChanged() }} />
  const addSheet = adding && (
    <AddTransactionsSheet trip={trip} spendingAccounts={spendingAccounts} categories={categories}
      onClose={() => setAdding(false)} onSaved={async () => { setAdding(false); await onChanged() }} />
  )
  // Desktop: the checklist takes the trip dialog's place (Escape comes back here) instead of stacking a second dialog on it.
  if (addSheet && !mobile) return addSheet

  return (
    <Sheet open onClose={onClose} title={trip.name} size="full">
      <div className="ui-sheet">
        <div className="mt-3 flex items-center gap-3">
          <MTile icon={trip.icon} color={TRIP_COLOR} size={50} />
          <div className="ui-row-main">
            <p className="ui-row-name" style={{ fontSize: 17 }}>{trip.name}{trip.closed_at && <span className="ui-tag">Closed</span>}</p>
            <p className="ui-row-sub">{tripDates(trip.start_date, trip.end_date)} · outside your monthly limits</p>
          </div>
        </div>
        <p className={`ui-sheet-value ${lines.total.over ? 'ui-over' : ''}`}>{money(lines.total.spent)}</p>
        <p className="ui-row-sub">{lines.total.budget != null ? `spent of ${money(lines.total.budget)}${lines.total.over ? ` · over by ${money(lines.total.spent - lines.total.budget)}` : ` · ${money(lines.total.budget - lines.total.spent)} left`}` : 'spent · no budget'}</p>
        {lines.total.budget != null && <div className="mt-2"><MBar pct={lines.total.budget > 0 ? lines.total.spent / lines.total.budget : 1} color={TRIP_COLOR} over={lines.total.over} /></div>}

        {fund && (
          <div className="mt-3">
            <span className={`ui-chip ${fundLine(fund).over ? 'ui-over' : ''}`} style={{ cursor: 'default' }}>
              💰 {fund.name} · {trip.closed_at ? 'released' : fundLine(fund).text}
            </span>
          </div>
        )}

        {(lines.budgeted.length > 0 || lines.unbudgeted.length > 0) && (
          <>
            <span className="ui-label">Budget</span>
            <div className="ui-card">
              {lines.budgeted.map((l) => row(l, l.category_id!))}
              {lines.everythingElse && <Line icon="🧾" name="Everything else" line={lines.everythingElse} />}
              {lines.unbudgeted.map((l) => row(l, `u-${l.category_id}`))}
            </div>
            {lines.everythingElse && lines.unbudgeted.length > 0 && <p className="ui-row-sub mt-2">The categories without a budget make up Everything else.</p>}
          </>
        )}

        <div className="ui-btn-pair">
          <button className="ui-primary" onClick={() => setAdding(true)}>Add transactions</button>
          <button className="ui-primary" onClick={() => navigate(`/money/spending?view=transactions&trip=${trip.id}`)}>Transactions ›</button>
        </div>
        {!trip.closed_at && !closing && (
          <button className="ui-primary gold" disabled={busy} onClick={() => { setDeleting(false); setClosing(true) }}>Close trip</button>
        )}
        {closing && (
          <InlineConfirm
            title={fund ? `Release ${money(release)} to unassigned cash?` : `Close ${trip.name}?`}
            message={fund
              ? `${trip.name} and ${fund.name} are archived. Repayments that come later can still be tagged to the trip.`
              : `${trip.name} moves to closed. Repayments that come later can still be tagged to it.`}
            confirmLabel={fund ? 'Release and close' : 'Close trip'}
            onCancel={() => setClosing(false)}
            onConfirm={() => { setClosing(false); void act(() => closeTrip(db, trip.id), () => toast(fund ? `Released ${money(release)}` : `Closed ${trip.name}`)) }}
          />
        )}
        {trip.closed_at && <p className="ui-note">Closed. A late repayment can still be tagged here; it lowers the trip’s spent and leaves the released fund alone.</p>}

        {deleting ? (
          <InlineConfirm destructive title={`Delete ${trip.name}?`}
            message={`Its transactions stay, untagged, and go back into your monthly limits.${fund && !trip.closed_at ? ` Their draws on ${fund.name} are removed.` : ''} This can’t be undone.`}
            confirmLabel="Delete" onCancel={() => setDeleting(false)}
            onConfirm={() => { setDeleting(false); onClose(); void act(() => deleteTrip(db, trip.id)) }} />
        ) : (
          <div className="mt-5 flex justify-between">
            <button className="ui-link" onClick={() => setEditing(true)}>Edit</button>
            <button className="ui-link ui-danger" onClick={() => { setClosing(false); setDeleting(true) }}>Delete</button>
          </div>
        )}
      </div>
      {addSheet}
    </Sheet>
  )
}

const PAGE = 50
/** A page that filters down to fewer rows than this fetches the next at once, so the list never stalls. */
const MIN_SHOWN = 20

/**
 * S3.6: tick rows onto a trip in one go. Opens on the trip's own dates; "All transactions"
 * lists everything newest first, a page at a time as you scroll. Ticked rows and rows on
 * the trip sit in Selected at the top of both. Nothing is pre-ticked: a date rule would
 * catch bills. Save tags the new ticks and untags the unticked.
 */
function AddTransactionsSheet({ trip, spendingAccounts, categories, onClose, onSaved }: {
  trip: Trip; spendingAccounts: Set<string>; categories: Category[]; onClose: () => void; onSaved: () => Promise<void>
}) {
  const mobile = useIsMobile()
  const toast = useToast()
  const [mode, setMode] = useState<'trip' | 'all'>('trip')
  const [known, setKnown] = useState<Map<string, Txn>>(new Map())
  const [onTrip, setOnTrip] = useState<Txn[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [paging, setPaging] = useState({ loading: false, done: false, started: false })
  const cursor = useRef<{ date: string; id: string } | null>(null)
  const loadingRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const catOf = new Map(categories.map((c) => [c.id, c]))
  const merge = (rows: Txn[]) => setKnown((m) => { const n = new Map(m); for (const t of rows) n.set(t.id, t); return n })

  useEffect(() => {
    let live = true
    Promise.all([loadTxnsBetween(db, trip.start_date, trip.end_date), loadTripTxns(db, trip.id)])
      .then(([dates, on]) => {
        if (!live) return
        merge([...on, ...dates]); setOnTrip(on); setTicked(new Set(on.map((t) => t.id)))
      })
      .catch((e) => toast(`Couldn’t load transactions: ${errText(e)}`, { tone: 'error' }))
    return () => { live = false }
  }, [trip, toast])

  // The full list: pages strictly older than the last row loaded. Pages that filter down short fetch on.
  const loadMore = async () => {
    if (loadingRef.current || paging.done) return
    loadingRef.current = true
    setPaging((p) => ({ ...p, loading: true, started: true }))
    let done = false
    try {
      for (let shown = 0, tries = 0; shown < MIN_SHOWN && tries < 5 && !done; tries++) {
        const page = await loadTxnPage(db, [...spendingAccounts], trip.id, cursor.current, PAGE)
        merge(page)
        cursor.current = pageCursor([...(cursor.current ? [cursor.current] : []), ...page])
        shown += page.filter((t) => canTagTo(t, trip.id, spendingAccounts)).length
        done = page.length < PAGE
      }
    } catch (e) { toast(`Couldn’t load transactions: ${errText(e)}`, { tone: 'error' }) }
    loadingRef.current = false
    setPaging({ loading: false, done, started: true })
  }
  const more = useRef(loadMore)
  more.current = loadMore

  const show = (m: 'trip' | 'all') => {
    setMode(m)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    if (m === 'all' && !paging.started) void loadMore()
  }

  // Near the bottom of the full list, load the next page.
  useEffect(() => {
    const el = sentinel.current
    if (mode !== 'all' || !el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void more.current() }, { root: scrollRef.current, rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [mode, paging.loading])

  const rows = useMemo(() => [...known.values()], [known])
  const c = useMemo(() => tripChecklist(rows, trip, spendingAccounts, ticked, mode === 'trip' ? { from: trip.start_date, to: trip.end_date } : null),
    [rows, trip, spendingAccounts, ticked, mode])
  const net = tickedNet(rows, ticked, spendingAccounts)
  const diff = tripSaveDiff(onTrip ?? [], ticked)
  const toggle = (ids: string[], on: boolean) => setTicked((s) => {
    const n = new Set(s)
    for (const id of ids) { if (on) n.add(id); else n.delete(id) }
    return n
  })

  const save = async () => {
    setBusy(true)
    try {
      if (diff.add.length) await tagTrip(db, diff.add, trip.id)
      if (diff.remove.length) await tagTrip(db, diff.remove, trip.id, true)
      toast(`${trip.name}: ${[diff.add.length && `${diff.add.length} added`, diff.remove.length && `${diff.remove.length} taken off`].filter(Boolean).join(', ')}`)
      await onSaved()
    } catch (e) { toast(errText(e), { tone: 'error' }) } finally { setBusy(false) }
  }

  const row = (t: Txn) => {
    const cat = t.category_id ? catOf.get(t.category_id) : undefined
    const on = ticked.has(t.id)
    return (
      <button key={t.id} className="ui-row-btn" role="checkbox" aria-checked={on} onClick={() => toggle([t.id], !on)}>
        <span className={`ui-check ${on ? 'on' : ''}`} aria-hidden>{on ? '✓' : ''}</span>
        <MTile icon={cat?.icon ?? (t.amount < 0 ? FIXED_ICON.moneyIn : FIXED_ICON.uncategorized)} color={cat?.color} size={32} />
        <div className="ui-row-main">
          <p className="ui-row-name">{t.merchant ?? t.name}{cityMatches(t, trip) && <span className="ui-tag good" title={`In ${t.city}`}>📍 {t.city}</span>}{t.pending && <span className="ui-tag">Pending</span>}</p>
          <p className="ui-row-sub">{mode === 'all' || c.selected.includes(t) ? `${shortDate(t.date)} · ` : ''}{cat?.name ?? 'Uncategorized'}{t.city ? ` · ${[t.city, t.region].filter(Boolean).join(', ')}` : ''}</p>
        </div>
        <span className={`ui-row-amount ${t.amount < 0 ? 'ui-good' : ''}`}>{flow(t.amount)}</span>
      </button>
    )
  }

  return (
    <BottomSheet
      open onClose={onClose} size="full" className={sheetClass(mobile)} label={`Add to ${trip.name}`} scrollRef={scrollRef}
      header={<SheetHeaderRow title={`Add to ${trip.name}`} action={<SheetClose className="ui-sheet-x" aria-label="Close">✕</SheetClose>} />}
      footer={
        <div className="ui-sheet-footer">
          <button className="ui-primary gold" disabled={busy || !onTrip || (!diff.add.length && !diff.remove.length)} onClick={save}>
            Add {ticked.size} · {money(net)} net
          </button>
        </div>
      }
    >
      <div className="ui-sheet">
        <MSegmented value={mode} onChange={show} options={[{ value: 'trip', label: 'Trip dates' }, { value: 'all', label: 'All transactions' }]} />
        <p className="ui-row-sub mt-3" style={{ whiteSpace: 'normal' }}>
          {mode === 'trip' ? `${tripDates(trip.start_date, trip.end_date)}. ` : 'Newest first. '}Tap the rows that were the trip; money back from friends nets it.
        </p>
        {!onTrip && <p className="ui-note">Loading…</p>}
        {c.selected.length > 0 && (
          <section>
            <p className="ui-date-head">Selected</p>
            <div className="ui-card">{c.selected.map(row)}</div>
          </section>
        )}
        {c.days.map((d) => {
          const ids = d.rows.map((t) => t.id)
          const allOn = ids.every((id) => ticked.has(id))
          return (
            <section key={d.date}>
              <div className="ui-day-head">
                <p className="ui-date-head">{shortDate(d.date)}</p>
                <button className="ui-link" onClick={() => toggle(ids, !allOn)}>{allOn ? 'Clear day' : 'Select day'}</button>
              </div>
              <div className="ui-card">{d.rows.map(row)}</div>
            </section>
          )
        })}
        {mode === 'trip' && onTrip && (
          <>
            {!c.days.length && <p className="ui-note">Nothing else on {tripDates(trip.start_date, trip.end_date)}.</p>}
            <button className="ui-primary" onClick={() => show('all')}>See more</button>
          </>
        )}
        {mode === 'all' && (
          <div ref={sentinel}>
            {paging.loading
              ? <p className="ui-note">Loading…</p>
              : paging.done
                ? <p className="ui-note">That’s everything.</p>
                : <button className="ui-primary" onClick={() => void loadMore()}>Load more</button>}
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

const amountOf = (s: string) => (s.trim() === '' ? null : Number(s.replace(/[$,]/g, '')))

/** Create or edit a trip: name, icon, dates, total, category budgets and a fund link (new or existing). */
export function TripForm({ trip, goals, trips, categories, onClose, onSaved }: {
  trip?: Trip; goals: Goal[]; trips: Trip[]; categories: Category[]; onClose: () => void; onSaved: () => Promise<void>
}) {
  const toast = useToast()
  const [name, setName] = useState(trip?.name ?? '')
  const [icon, setIcon] = useState(trip?.icon ?? TRIP_ICON)
  const [start, setStart] = useState(trip?.start_date ?? '')
  const [end, setEnd] = useState(trip?.end_date ?? '')
  const [total, setTotal] = useState(trip?.budget != null ? String(trip.budget) : '')
  const [budgets, setBudgets] = useState<Record<string, string>>(Object.fromEntries((trip?.budgets ?? []).map((b) => [b.category_id, String(b.amount)])))
  const [fund, setFund] = useState<string | 'new' | null>(trip?.fund_id ?? null)
  const [busy, setBusy] = useState(false)
  const closed = !!trip?.closed_at
  const taken = new Set(trips.filter((t) => t.id !== trip?.id && t.fund_id).map((t) => t.fund_id!))
  const funds = goals.filter((g) => isFund(g) && !g.archivedAt && !taken.has(g.id))
  const visible = categories.filter((c) => !c.hidden)
  const carved = round2(Object.values(budgets).reduce((s, v) => s + (amountOf(v) ?? 0), 0))
  const totalNum = amountOf(total)
  const onEnter = useEnterKey(() => void save())

  const pickFund = (id: string | 'new' | null) => {
    setFund(id)
    // A linked trip's budget starts at the fund's target, and its first day can be the fund's date.
    const g = id && id !== 'new' ? goals.find((x) => x.id === id) : undefined
    if (g && !total.trim() && g.target > 0) setTotal(String(g.target))
    if (g && !start && g.targetDate) setStart(g.targetDate)
  }

  // A second Save (or Enter) while the first is still writing must not create the trip twice.
  const saving = useRef(false)
  const save = async () => {
    if (saving.current) return
    if (!name.trim()) return toast('Name the trip first', { tone: 'error' })
    if (!start || !end) return toast('Pick the first and last day', { tone: 'error' })
    if (end < start) return toast('The last day is before the first', { tone: 'error' })
    if (totalNum != null && (!Number.isFinite(totalNum) || totalNum < 0)) return toast('The total must be a dollar amount', { tone: 'error' })
    const lines: TripInput['budgets'] = []
    for (const [category_id, v] of Object.entries(budgets)) {
      const a = amountOf(v)
      if (a == null) continue
      if (!Number.isFinite(a) || a < 0) return toast('Category budgets must be dollar amounts', { tone: 'error' })
      lines.push({ category_id, amount: a })
    }
    if (totalNum != null && carved > totalNum) return toast(`The category budgets (${money(carved)}) are more than the total`, { tone: 'error' })
    const input: TripInput = { name, icon, start_date: start, end_date: end, budget: totalNum, budgets: lines, fund: fund === 'new' ? 'new' : fund ? { id: fund } : null }
    saving.current = true
    setBusy(true)
    try {
      if (trip) await saveTrip(db, trip.id, input, goals.length)
      else await createTrip(db, input, goals.length)
      await onSaved()
    } catch (e) { toast(errText(e), { tone: 'error' }) } finally { saving.current = false; setBusy(false) }
  }

  return (
    <Sheet open onClose={onClose} title={trip ? 'Edit trip' : 'New trip'} size="full"
      action={<SheetSave onClick={save} disabled={busy} />}>
      <div className="ui-sheet" onKeyDown={onEnter}>
        <span className="ui-label">Name</span>
        <input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nashville" autoFocus={!trip} />

        <span className="ui-label">Icon</span>
        <div className="ui-chips">
          {ICONS.map((e) => <button key={e} className={`ui-chip ${icon === e ? 'on' : ''}`} onClick={() => setIcon(e)} aria-label={`Icon ${e}`}>{e}</button>)}
          <input className="ui-input-sm" style={{ width: 72, textAlign: 'center' }} placeholder="Other" aria-label="Any emoji"
            onChange={(e) => { const f = firstEmoji(e.target.value); if (f) setIcon(f) }} />
        </div>

        <div className="flex gap-2">
          <div className="min-w-0 flex-1"><span className="ui-label">First day</span><input className="ui-input" type="date" value={start} onChange={(e) => setStart(e.target.value)} aria-label="First day" /></div>
          <div className="min-w-0 flex-1"><span className="ui-label">Last day</span><input className="ui-input" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} aria-label="Last day" /></div>
        </div>

        <span className="ui-label">Total budget (optional)</span>
        <input className="ui-input" inputMode="decimal" placeholder={carved > 0 ? `${money(carved)}, the category budgets` : 'No total'} value={total} onChange={(e) => setTotal(e.target.value)} aria-label="Total budget" />

        <span className="ui-label">Category budgets (optional)</span>
        <div className="ui-card">
          {visible.map((c) => (
            <div key={c.id} className="ui-row">
              <MTile icon={c.icon} color={c.color} size={32} />
              <span className="ui-row-main ui-row-name">{c.name}</span>
              <input className="ui-input-sm" inputMode="decimal" placeholder="—" value={budgets[c.id] ?? ''} aria-label={`${c.name} trip budget`}
                onChange={(e) => setBudgets((b) => ({ ...b, [c.id]: e.target.value }))} />
            </div>
          ))}
        </div>
        {totalNum != null && carved > 0 && carved <= totalNum && <p className="ui-row-sub mt-2">Everything else: {money(totalNum - carved)}</p>}

        <span className="ui-label">Spending Fund</span>
        {closed ? (
          <p className="ui-row-sub">Closed: its fund was released, so the link can’t change.</p>
        ) : (
          <>
            <div className="ui-chips">
              <button className={`ui-chip ${fund == null ? 'on' : ''}`} onClick={() => pickFund(null)}>No fund</button>
              <button className={`ui-chip ${fund === 'new' ? 'on' : ''}`} onClick={() => pickFund('new')}>New fund</button>
              {funds.map((g) => <button key={g.id} className={`ui-chip ${fund === g.id ? 'on' : ''}`} onClick={() => pickFund(g.id)}>💰 {g.name}</button>)}
            </div>
            <p className="ui-row-sub mt-2" style={{ whiteSpace: 'normal' }}>
              {fund === 'new'
                ? 'Makes a fund named for the trip, with the budget as its target, to spend from the first day. Fill it on Plan.'
                : fund
                  ? 'Every row on the trip draws this fund down; money back from friends goes back in. Unlinking removes the draws.'
                  : 'Linking a fund later draws it down for every row already on the trip.'}
            </p>
          </>
        )}
      </div>
    </Sheet>
  )
}
