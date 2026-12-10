import { cn } from '@/lib/cn'
import type { Category, Txn } from '@/lib/money/data'
import type { Trip } from '@/lib/money/trips'
import { iconOf, placeOf, rawNameOf, type RowKind, type Sort, type SortKey } from '@/lib/money/txnRows'
import { flow, shortDate } from '../ui'

/** A transaction with everything its table row shows already looked up. */
export interface TxnRow {
  t: Txn
  kind: RowKind
  cat?: Category
  trip?: Trip
  account: string
  /** Counts toward the month's limits (not a transfer, income, a trip or a fund purchase). */
  counted: boolean
}

interface RowActions {
  onOpen: (t: Txn) => void
  onCategory: (t: Txn, anchor: HTMLElement) => void
  onConfirm: (t: Txn) => void
  onAccount: (accountId: string) => void
  onTrip: (trip: Trip) => void
}

const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn() }

/**
 * The month's transactions as a table: date, merchant, category (changed in
 * place), account and amount. Date and amount sort; a click on a row opens the
 * full sheet. The selected row is the keyboard's (J / K), not the pointer's.
 */
export function TxnTable({ rows, sort, onSort, sel, pickerId, ...actions }: {
  rows: TxnRow[]; sort: Sort; onSort: (key: SortKey) => void; sel: string | null; pickerId: string | null
} & RowActions) {
  const head = (key: SortKey, label: string, num?: boolean) => (
    <th className={cn('sort', num && 'num')} aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort(key)} title={`Sort by ${label.toLowerCase()}`}>
        {label}<span className={cn('dk-money-arrow', sort.key === key && 'on')} aria-hidden>{sort.key === key && sort.dir === 'asc' ? '▴' : '▾'}</span>
      </button>
    </th>
  )
  return (
    <table className="dk-table dk-money-table">
      <colgroup><col className="d" /><col /><col className="c" /><col className="a acct" /><col className="m" /></colgroup>
      <thead>
        <tr>
          {head('date', 'Date')}
          <th>Merchant</th>
          <th>Category</th>
          <th className="acct">Account</th>
          {head('amount', 'Amount', true)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <Row
            key={r.t.id} r={r} on={r.t.id === sel} picking={r.t.id === pickerId}
            // Sorted by date, a day's first row carries the date and the rest read as its group.
            showDate={sort.key !== 'date' || i === 0 || rows[i - 1].t.date !== r.t.date}
            {...actions}
          />
        ))}
      </tbody>
    </table>
  )
}

function Row({ r, on, picking, showDate, onOpen, onCategory, onConfirm, onAccount, onTrip }: { r: TxnRow; on: boolean; picking: boolean; showDate: boolean } & RowActions) {
  const { t, kind, cat, trip, account, counted } = r
  const tile = iconOf(t, cat)
  const label = kind === 'transfer' ? 'Transfer' : kind === 'income' ? 'Income' : cat?.name ?? 'Uncategorized'
  // Not "fixed": Tailwind owns that class name.
  const plain = kind === 'transfer' || kind === 'income'
  const sub = [rawNameOf(t), placeOf(t)].filter(Boolean).join(' · ')
  return (
    <tr data-txn={t.id} className={cn('click', on && 'on')} aria-selected={on} onClick={() => onOpen(t)}>
      <td className={cn('dk-money-date', !showDate && 'rep')}>{shortDate(t.date)}</td>
      <td>
        <span className="dk-money-who">
          <b>{t.merchant ?? t.name}</b>
          {t.pending && <span className="dk-pill">Pending</span>}
          {t.needs_review && <span className="dk-pill warn">Review</span>}
          {trip && (
            <button type="button" className="dk-pill dk-money-tag" title={`Show everything on ${trip.name}`} onClick={stop(() => onTrip(trip))}>
              <span aria-hidden>{trip.icon}</span>{trip.name}
            </button>
          )}
          {!trip && t.from_fund && <span className="dk-pill">From fund</span>}
          {kind === 'uncounted' && <span className="dk-pill">Not counted</span>}
          <span className="sub">{sub}<span className="acct-inline">{sub ? ' · ' : ''}{account}</span></span>
        </span>
      </td>
      <td>
        <span className="dk-money-catcell">
          <button
            type="button" className={cn('dk-money-catbtn', plain && 'plain', !plain && !cat && 'none', picking && 'open')}
            aria-haspopup="dialog" aria-expanded={picking} title="Change category (C)"
            onClick={(e) => { e.stopPropagation(); onCategory(t, e.currentTarget) }}
          >
            <span aria-hidden>{tile.icon}</span><span className="truncate">{label}</span><span className="caret" aria-hidden>▾</span>
          </button>
          {t.needs_review && cat && !t.is_transfer && (
            <button type="button" className="dk-money-ok" title={`${cat.name} looks right (Y)`} aria-label={`Confirm ${cat.name}`} onClick={stop(() => onConfirm(t))}>✓</button>
          )}
        </span>
      </td>
      <td className="acct">
        <button type="button" className="dk-money-acct" title={`Show only ${account}`} onClick={stop(() => onAccount(t.account_id))}>{account}</button>
      </td>
      <td className={cn('num dk-money-amt', t.amount < 0 ? 'ui-good' : counted ? '' : 'ui-muted')}>{flow(t.amount)}</td>
    </tr>
  )
}
