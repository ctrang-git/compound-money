import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router'
import { db } from '@/lib/api'
import { cn } from '@/lib/cn'
import { money, wholeDollars } from '@/lib/money/accounts'
import { recategorize, setTransfer, type Category, type Txn } from '@/lib/money/data'
import { holdsEnter } from '@/lib/money/focus'
import { countsAsSpending, isOver, monthLabel } from '@/lib/money/spending'
import {
  DEFAULT_SORT, filedMessage, filterParams, FIXED_ICON, matchesQuery, neighbourOf, nextSort, rowKind, searchText, shownTotal, sortRows, stepFrom,
  type DeskFilter, type Sort,
} from '@/lib/money/txnRows'
import { Btn, Card, Seg } from '../../desktop/ui'
import { SearchIcon } from '../../icons'
import { useToast } from '../../Toast'
import type { SpendingScreen } from '../SpendingView'
import { errText, flow, MBar, MoneyPage, MTile } from '../ui'
import { SpendSummary } from './SpendSummary'
import { TxnCategoryPicker } from './TxnCategoryPicker'
import { TxnTable, type TxnRow } from './TxnTable'
import './spend.css'

/**
 * Money → Spending on the desktop: the month on one screen. The hero and the
 * categories sit on the left; the month's transactions are a table on the right
 * that a category, a pill or a search narrows, and where a row's category
 * changes in place. Summary is the other half of the bar's switch.
 *
 * It draws the same state the phone does (`useSpendingScreen`), and the URL
 * params are the phone's, so links from other screens land on the same filter.
 */
export function SpendDesk({ s, hero, sheet }: { s: SpendingScreen; hero: ReactNode; sheet: ReactNode }) {
  const summary = s.view === 'summary'
  const setView = (v: 'month' | 'summary') => {
    const p = new URLSearchParams(s.params)
    if (v === 'summary') p.set('view', 'summary'); else p.delete('view')
    s.setParams(p, { replace: true })
  }
  const views = (className: string) => (
    <Seg className={className} value={summary ? 'summary' : 'month'} onChange={setView} options={[{ value: 'month', label: 'Month' }, { value: 'summary', label: 'Summary' }]} />
  )
  return (
    <MoneyPage
      month wide
      action={(
        <>
          {views('dk-money-bar')}
          <Btn className="dk-money-wide" onClick={() => s.navigate('/money/spending/categories')} title="Categories, limits and the income budget">Categories</Btn>
        </>
      )}
    >
      {/* Under 1100px the bar has no room for the switch: it sits on the page instead (spend.css shows one or the other). */}
      <div className="dk-money-nav">{views('')}</div>
      {!summary ? <SpendMonth s={s} hero={hero} />
        : !s.data ? <p className="dk-empty">Loading…</p>
        : (
          <SpendSummary
            categories={s.data.categories} limits={s.data.limits} spendingAccounts={s.spending}
            onOpenIncome={() => s.setParams(new URLSearchParams(filterParams('income')))}
          />
        )}
      {sheet}
    </MoneyPage>
  )
}

const isCategory = (f: DeskFilter, id: string) => typeof f === 'object' && 'category' in f && f.category === id
const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

/**
 * Sizes the two columns to the window, so each scrolls on its own and the
 * table's search, filters and header stay put. In a narrow or short window the
 * page scrolls as one instead. Measured, not assumed, so it follows the shell.
 */
function useFit(ref: RefObject<HTMLDivElement | null>) {
  const [fit, setFit] = useState<{ height: number; marginBottom: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const scroller = el?.closest<HTMLElement>('.dk-scroll')
    const wrap = el?.closest<HTMLElement>('.dk-wrap')
    if (!el || !scroller || !wrap) return
    const GAP = 20
    const measure = () => {
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      const height = Math.floor(scroller.clientHeight - top - GAP)
      const next = window.innerWidth >= 980 && height >= 440 ? { height, marginBottom: GAP - (parseFloat(getComputedStyle(wrap).paddingBottom) || 0) } : null
      setFit((cur) => (cur?.height === next?.height && cur?.marginBottom === next?.marginBottom ? cur : next))
    }
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(scroller)
    window.addEventListener('resize', measure)
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [ref])
  return fit
}

function SpendMonth({ s, hero }: { s: SpendingScreen; hero: ReactNode }) {
  const toast = useToast()
  const { data, month } = s
  const review = s.filter === 'all' && s.params.get('review') === '1'
  const filter: DeskFilter = review ? 'review' : s.filter
  const setFilter = (f: DeskFilter) => s.setParams(new URLSearchParams(filterParams(f)), { replace: true })

  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT)
  const [sel, setSel] = useState<string | null>(null)
  const [picker, setPicker] = useState<{ id: string; anchor: HTMLElement } | null>(null)
  // Writes show on the row at once and settle when the reload lands.
  const [patches, setPatches] = useState<{ key: number; id: string; patch: Partial<Txn> }[]>([])
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const fit = useFit(root)

  // ---- the rows on screen ----
  const patched = (t: Txn) => patches.reduce((x, p) => (p.id === t.id ? { ...x, ...p.patch } : x), t)
  // A changed row stays only while it still belongs to the filter: a filed row leaves Needs review at once.
  const belongs = (t: Txn) => (
    filter === 'review' ? t.needs_review
      : filter === 'none' ? t.category_id == null && !t.is_transfer
      : filter === 'income' ? !t.is_transfer
      : typeof filter === 'object' && 'category' in filter ? t.category_id === filter.category && !t.is_transfer
      : true
  )
  const accountName = new Map((data?.accounts ?? []).map((a) => [a.id, a.name]))
  const toRow = (t: Txn): TxnRow => ({
    t,
    kind: rowKind(t, s.spending),
    cat: t.category_id ? s.catOf.get(t.category_id) : undefined,
    trip: t.trip_id ? s.tripOf.get(t.trip_id) : undefined,
    account: accountName.get(t.account_id) ?? '',
    counted: countsAsSpending(t, s.spending),
  })
  const base = !data ? [] : review ? data.review : s.shown?.rows ?? []
  const listed = sortRows(base.map((t) => (patches.some((p) => p.id === t.id) ? patched(t) : t)).filter((t) => !patches.some((p) => p.id === t.id) || belongs(t)), sort).map(toRow)
  const rows = q.trim()
    ? listed.filter((r) => matchesQuery(searchText(r.t, {
      category: r.kind === 'transfer' ? 'transfer' : r.kind === 'income' ? `income ${r.cat?.name ?? ''}` : r.cat?.name, account: r.account, trip: r.trip?.name,
    }), q))
    : listed
  const ids = rows.map((r) => r.t.id)
  const selId = sel && ids.includes(sel) ? sel : null
  const total = shownTotal(rows.map((r) => r.t), filter, s.spending, s.thisMonth)
  const reviewCount = (data?.review ?? []).filter((t) => patched(t).needs_review).length
  const uncategorizedCount = (data?.txns ?? []).filter((t) => t.category_id == null && countsAsSpending(t, s.spending)).length
  const loadingTrip = !!s.tripFilter && s.tripTxns == null

  // ---- writes: the sheet's own functions, one at a time, each followed by the same reload ----
  const refresh = useRef(s.refresh)
  refresh.current = s.refresh
  const queue = useRef<Promise<void>>(Promise.resolve())
  const nextKey = useRef(0)
  const write = (t: Txn, patch: Partial<Txn>, fn: () => Promise<unknown>, msg?: (r: unknown) => string | null) => {
    const key = ++nextKey.current
    // If the change takes the row out of the list, the selection moves to the next one: a review queue clears from the keyboard.
    if (!belongs({ ...t, ...patch }) && (selId === t.id || selId == null)) setSel(neighbourOf(ids, t.id))
    setPatches((all) => [...all, { key, id: t.id, patch }])
    queue.current = queue.current.then(async () => {
      try {
        const result = await fn()
        const m = msg?.(result)
        if (m) toast(m)
        await refresh.current()
      } catch (e) { toast(errText(e), { tone: 'error' }) }
      setPatches((all) => all.filter((p) => p.key !== key))
    })
  }
  const file = (t: Txn, c: Category) => write(t, { category_id: c.id, needs_review: false }, () => recategorize(db, t.id, c.id), (n) => filedMessage(n, t.merchant ?? t.name ?? 'this merchant', c.name))
  // Confirming a guess is filing it as it stands, which is what the sheet's Next does.
  const confirm = (t: Txn) => { if (t.needs_review && t.category_id && !t.is_transfer) write(t, { needs_review: false }, () => recategorize(db, t.id, t.category_id)) }
  const transfer = (t: Txn) => write(
    t, t.is_transfer ? { is_transfer: false, needs_review: false } : { is_transfer: true, category_id: null, needs_review: false },
    () => setTransfer(db, t.id, !t.is_transfer),
  )

  // ---- selection, the category control and the sheet ----
  const focusRows = () => scroller.current?.focus({ preventScroll: true })
  const move = (by: 1 | -1) => { setSel(stepFrom(ids, selId, by)); focusRows() }
  const open = (t: Txn) => { setSel(t.id); s.setReviewing(review && t.needs_review); s.setOpen(t) }
  const openPicker = (t: Txn, anchor?: HTMLElement | null) => {
    // The open row's own button again closes it.
    if (picker?.id === t.id) { closePicker(); return }
    const el = anchor ?? scroller.current?.querySelector<HTMLElement>(`[data-txn="${t.id}"] .dk-money-catbtn`)
    if (!el) return
    el.scrollIntoView?.({ block: 'nearest' }) // the panel hangs from the row, so the row has to be on screen
    setSel(t.id)
    setPicker({ id: t.id, anchor: el })
  }
  const closePicker = () => { setPicker(null); focusRows() }
  const picking = picker ? rows.find((r) => r.t.id === picker.id) : undefined
  useEffect(() => { if (picker && !picking) setPicker(null) }, [picker, picking])

  useEffect(() => { if (selId) scroller.current?.querySelector(`[data-txn="${selId}"]`)?.scrollIntoView?.({ block: 'nearest' }) }, [selId])
  // A new filter or month starts at the top of its list.
  const listKey = `${month}|${JSON.stringify(filter)}`
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0 }, [listKey])
  // The sheet's Next (review) and its J / K move the open row; the selection follows it.
  const openId = s.open?.id
  useEffect(() => { if (openId) setSel(openId) }, [openId])
  // The open row's last place in the list: once it leaves (filed out of the filter), J / K step from there, not from the top.
  const openAt = useRef(-1)
  useEffect(() => { openAt.current = -1 }, [openId])
  useEffect(() => {
    if (openId && ids.includes(openId)) openAt.current = ids.indexOf(openId)
    s.stepper.current = (by) => {
      const from = openId && ids.includes(openId) ? openId : selId
      const i = by > 0 ? openAt.current : openAt.current - 1
      const id = from || openAt.current < 0 || !ids.length ? stepFrom(ids, from, by) : ids[Math.max(0, Math.min(ids.length - 1, i))]
      const next = rows.find((r) => r.t.id === id)
      if (next && next.t.id !== openId) { setSel(next.t.id); s.setOpen(next.t) }
    }
    return () => { s.stepper.current = null }
  })

  // J / K or the arrows move the selection, Enter opens the sheet, C the category control, Y confirms a guess, / searches.
  const keys = useRef({ rows, selId, move, open, openPicker, confirm })
  keys.current = { rows, selId, move, open, openPicker, confirm }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      const el = e.target instanceof HTMLElement ? e.target : null
      if (el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName ?? '')) return
      const k = keys.current
      const row = k.rows.find((r) => r.t.id === k.selId)
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (key === '/') { e.preventDefault(); search.current?.focus(); search.current?.select() }
      else if (key === 'j' || key === 'ArrowDown') { e.preventDefault(); k.move(1) }
      else if (key === 'k' || key === 'ArrowUp') { e.preventDefault(); k.move(-1) }
      else if (key === 'Enter' && row && !holdsEnter(el)) { e.preventDefault(); k.open(row.t) }
      else if (key === 'c' && row) { e.preventDefault(); k.openPicker(row.t) }
      else if (key === 'y' && row) { e.preventDefault(); k.confirm(row.t) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const where = s.tripFilter ? ` on ${s.tripFilter.name}, every month` : s.accountFilter ? ` on ${s.accountFilter.name}` : ''
  const active = s.tripFilter ? { icon: s.tripFilter.icon, name: s.tripFilter.name }
    : s.accountFilter ? { icon: null, name: `${s.accountFilter.name}${s.accountFilter.mask ? ` ··${s.accountFilter.mask}` : ''}` }
    : typeof filter === 'object' && 'category' in filter ? { icon: s.catOf.get(filter.category)?.icon ?? null, name: s.catOf.get(filter.category)?.name ?? 'Category' }
    : null

  return (
    <div ref={root} className={cn('dk-money-spend', fit && 'fit')} style={fit ?? undefined}>
      <div className="dk-money-side">
        {hero}
        <Card title="Categories" right={<Link className="dk-link" to="/money/spending/categories">Edit categories</Link>} flush>
          <div className="dk-money-cats">
            {s.cards.map(({ c, spent, limit }) => (
              <CategoryRow
                key={c.id} c={c} spent={spent} limit={limit} on={isCategory(filter, c.id)}
                onClick={() => setFilter(isCategory(filter, c.id) ? 'all' : { category: c.id })}
              />
            ))}
            {s.onTrips !== 0 && (
              <button className="dk-money-cat quiet" onClick={() => s.navigate('/money/goals')} title="Open trips on Plan">
                <MTile icon="✈️" size={30} />
                <span className="dk-money-cat-main">
                  <span className="dk-money-cat-top"><span className="name">Trips this month</span><span className="amt"><b>{wholeDollars(s.onTrips)}</b><span className="more"> outside limits</span></span></span>
                </span>
              </button>
            )}
            {s.uncategorized !== 0 && (
              <button className={cn('dk-money-cat quiet', filter === 'none' && 'on')} aria-pressed={filter === 'none'} onClick={() => setFilter(filter === 'none' ? 'all' : 'none')}>
                <MTile icon={FIXED_ICON.uncategorized} size={30} />
                <span className="dk-money-cat-main">
                  <span className="dk-money-cat-top"><span className="name">Uncategorized</span><span className="amt"><b>{wholeDollars(s.uncategorized)}</b><span className="more"> not filed yet</span></span></span>
                </span>
              </button>
            )}
          </div>
          {data && !data.categories.length && <p className="dk-empty">No categories yet. <Link className="dk-link" to="/money/spending/categories">Make some</Link> to start sorting.</p>}
          {data && !!data.categories.length && !s.cards.length && s.onTrips === 0 && s.uncategorized === 0 && <p className="dk-empty">Nothing spent in {monthLabel(month)} yet.</p>}
          {!data && <p className="dk-empty">Loading…</p>}
        </Card>
      </div>

      <section className="dk-card dk-money-txns" aria-label="Transactions">
        <div className="dk-money-tools">
          <label className="dk-money-search">
            <SearchIcon width={14} height={14} />
            <input
              ref={search} className="dk-input" value={q} placeholder="Search merchant, category or amount" aria-label="Search transactions"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.stopPropagation(); if (q) setQ(''); else e.currentTarget.blur() }
                else if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); setSel(selId ?? ids[0] ?? null); focusRows() }
              }}
            />
            {q ? <button type="button" className="dk-money-clear" onClick={() => { setQ(''); search.current?.focus() }} aria-label="Clear search" title="Clear search (Esc)">×</button> : <kbd className="dk-kbd">/</kbd>}
          </label>
          {data && !loadingTrip && (
            <p className="dk-money-count">
              <span>{review ? `${rows.length.toLocaleString('en-US')} to review` : plural(rows.length, 'transaction')}{where}</span>
              <b>{total.kind === 'in' ? `+${money(total.total)}` : total.kind === 'net' ? flow(total.total) : money(total.total)}</b>
              <span>{total.kind === 'in' ? 'in' : total.kind}</span>
            </p>
          )}
        </div>

        <div className="dk-money-filters" role="group" aria-label="Filter">
          <button className={cn('dk-money-fpill', filter === 'all' && 'on')} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
          <button className={cn('dk-money-fpill', reviewCount > 0 && 'warn', review && 'on')} aria-pressed={review} onClick={() => setFilter(review ? 'all' : 'review')}>
            Needs review{reviewCount > 0 && <b>{reviewCount}</b>}
          </button>
          <button className={cn('dk-money-fpill', filter === 'income' && 'on')} aria-pressed={filter === 'income'} onClick={() => setFilter(filter === 'income' ? 'all' : 'income')}>Income</button>
          <button className={cn('dk-money-fpill', filter === 'none' && 'on')} aria-pressed={filter === 'none'} onClick={() => setFilter(filter === 'none' ? 'all' : 'none')}>
            Uncategorized{uncategorizedCount > 0 && <b>{uncategorizedCount}</b>}
          </button>
          {active && (
            <button className="dk-money-fpill on" onClick={() => setFilter('all')} aria-label={`Clear ${active.name}`} title="Clear this filter">
              {active.icon && <span aria-hidden>{active.icon}</span>}{active.name}<span className="x" aria-hidden>×</span>
            </button>
          )}
        </div>

        <div ref={scroller} className="dk-money-rows" tabIndex={-1}>
          {!data || loadingTrip ? <p className="dk-empty">Loading…</p>
            : !rows.length ? (
              <p className="dk-empty">
                {q.trim() ? <>Nothing matches “{q.trim()}”. <button className="dk-link" onClick={() => setQ('')}>Clear the search</button></>
                  : review ? 'Nothing needs review.'
                  : s.tripFilter ? `Nothing tagged to ${s.tripFilter.name} yet. Open a transaction and pick the trip.`
                  : filter === 'all' ? `No transactions in ${monthLabel(month)}.`
                  : `Nothing here in ${monthLabel(month)}.`}
              </p>
            ) : (
              <TxnTable
                rows={rows} sort={sort} onSort={(key) => setSort((cur) => nextSort(cur, key))} sel={selId} pickerId={picking ? picker!.id : null}
                onOpen={open} onCategory={openPicker} onConfirm={confirm}
                onAccount={(id) => setFilter({ account: id })} onTrip={(trip) => setFilter({ trip: trip.id })}
              />
            )}
        </div>

        <p className="dk-money-keys" aria-hidden>
          <span><kbd className="dk-kbd">J</kbd><kbd className="dk-kbd">K</kbd>move</span>
          <span><kbd className="dk-kbd">C</kbd>category</span>
          {review && <span><kbd className="dk-kbd">Y</kbd>looks right</span>}
          <span><kbd className="dk-kbd">Enter</kbd>details</span>
          <span><kbd className="dk-kbd">/</kbd>search</span>
        </p>
      </section>

      {picker && picking && (
        <TxnCategoryPicker
          anchor={picker.anchor} t={picking.t} categories={s.visible}
          onPick={(c) => { closePicker(); file(picking.t, c) }}
          onTransfer={() => { closePicker(); transfer(picking.t) }}
          onDetails={() => { closePicker(); open(picking.t) }}
          onClose={closePicker}
        />
      )}
    </div>
  )
}

/** One category for the month, as a dense row: what the phone's card says. Red only when over its limit. */
function CategoryRow({ c, spent, limit, on, onClick }: { c: Category; spent: number; limit: number | null; on: boolean; onClick: () => void }) {
  const tracked = limit != null
  const over = isOver(spent, limit)
  const pct = tracked ? (limit! > 0 ? spent / limit! : spent > 0 ? 1 : 0) : 0
  return (
    <button
      className={cn('dk-money-cat', on && 'on', !tracked && 'quiet', spent === 0 && 'empty')} aria-pressed={on} onClick={onClick}
      title={on ? `Showing ${c.name}. Click to show everything` : `Show ${c.name} transactions`}
    >
      <MTile icon={c.icon} color={c.color} size={30} />
      <span className="dk-money-cat-main">
        <span className="dk-money-cat-top">
          <span className="name">{c.name}</span>
          <span className="amt"><b className={over ? 'ui-over' : undefined}>{wholeDollars(spent)}</b> {tracked ? `of ${wholeDollars(limit!)}` : 'no limit'}</span>
        </span>
        {tracked && (
          <span className="dk-money-cat-bar">
            <MBar pct={pct} color={c.color} over={over} />
            <small className={over ? 'ui-over' : undefined}>{over ? `+${wholeDollars(spent - limit!)}` : `${Math.round(pct * 100)}%`}</small>
          </span>
        )}
      </span>
    </button>
  )
}
