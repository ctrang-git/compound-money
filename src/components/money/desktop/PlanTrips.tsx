// Plan → Trips on the desktop: one card per trip in the Plan grid, with closed
// trips folded away. TripsView owns the trip sheet and passes what to open.

import { useState, type ReactNode } from 'react'
import { money, wholeDollars } from '@/lib/money/accounts'
import { goalSaved, type Goal } from '@/lib/money/goals'
import type { SpendTx } from '@/lib/money/spending'
import { sortTrips, tripDates, tripSpent, tripTotalBudget, type Trip } from '@/lib/money/trips'
import { FoldLink, PlanCard, PlanSection } from './PlanParts'

const TRIP_COLOR = '#5b8cff'

export function PlanTrips({ trips, txs, spendingAccounts, goals, onOpen, children }: {
  trips: Trip[]; txs: SpendTx[]; spendingAccounts: Set<string>; goals: Goal[]; onOpen: (id: string) => void
  /** The open trip's sheet. */
  children?: ReactNode
}) {
  const [showClosed, setShowClosed] = useState(false)
  const { open, closed } = sortTrips(trips)
  const shown = [...open, ...(showClosed ? closed : [])]
  return (
    <>
      <PlanSection title="Trips" tone="var(--accent)" n={Math.max(1, shown.length)}
        right={closed.length > 0 && <FoldLink show={showClosed} count={closed.length} label="closed" onToggle={() => setShowClosed((v) => !v)} />}>
        {shown.map((t) => {
          const spent = tripSpent(txs, t.id, spendingAccounts).total
          const budget = tripTotalBudget(t)
          const over = budget != null && spent > budget
          const fund = t.fund_id ? goals.find((g) => g.id === t.fund_id) : undefined
          const left = fund ? goalSaved(fund) : 0
          return (
            <PlanCard key={t.id} onClick={() => onOpen(t.id)} dim={!!t.closed_at} icon={t.icon} tint={TRIP_COLOR} name={t.name}
              tags={t.closed_at && <span className="ui-tag">Closed</span>} sub={tripDates(t.start_date, t.end_date)}
              amount={money(spent)} over={over} of={budget != null ? `of ${wholeDollars(budget)}` : 'spent'}
              pct={budget != null && budget > 0 ? spent / budget : undefined}
              bar={budget != null ? { pct: budget > 0 ? spent / budget : spent > 0 ? 1 : 0, color: TRIP_COLOR, over } : undefined}
              foot={[fund ? `From ${fund.name} · ${t.closed_at ? 'released' : left < 0 ? `over by ${money(-left)}` : `${money(left)} left`}` : 'Outside your monthly limits']} />
          )
        })}
        {!shown.length && (
          <p className="dk-money-p-none">{trips.length ? 'No open trips.' : 'A trip keeps its spending outside your monthly limits, with its own budget. New trip adds one.'}</p>
        )}
      </PlanSection>
      {children}
    </>
  )
}
