// Money → Plan on the desktop: available cash and the statement that gets to it
// on the left, where the cash sits (an account at a time, each with its jobs) on
// the right, then goals, reserves, money to invest, spending funds and trips as a
// grid of cards. GoalsView loads the data and owns the sheets; this lays it out.

import { useState, type ReactNode } from 'react'
import { money, wholeDollars } from '@/lib/money/accounts'
import { goalSaved, isFund, round2, type AccountCash, type CashAccount, type Goal } from '@/lib/money/goals'
import type { Card as PlanCardRow } from '@/lib/money/data'
import { isChecking, type Plan } from '@/lib/money/plan'
import {
  accountSplit, acctName, acctNameById, CARD_COLOR, cardName, cashStatement, FUND_COLOR, fundLeft, GOAL_COLOR, goalIcon, goalStatus, goalTint,
} from '@/lib/money/planDesk'
import { localDate } from '@/lib/date'
import { monthLabel } from '@/lib/money/spending'
import { Btn, Card } from '../../desktop/ui'
import { MoneyPage, MTile, shortDate } from '../ui'
import { FoldLink, PlanCard, PlanSection } from './PlanParts'
import { DeskHero, usePageActions } from './WorthKit'
import './plan.css'

const VERDICT = { complete: 'Complete', 'past-due': 'Past due', saving: 'Saving', 'on-track': 'Saving', 'no-date': 'No date', open: 'Open' } as const

export interface PlanProps {
  /** Null until the goals have loaded. */
  goals: Goal[] | null
  cash: CashAccount[] | null
  plan: Plan
  archived: Goal[]
  month: string
  today: Date
  onOpen: (g: Goal) => void
  onNew: (kind: 'goal' | 'trip') => void
  onCards: () => void
  /** The Trips section (TripsView draws it for the desktop grid). */
  trips?: ReactNode
  /** The goal, trip and card sheets. */
  children?: ReactNode
}

export function PlanDesk({ goals, cash, plan, archived, month, today, onOpen, onNew, onCards, trips, children }: PlanProps) {
  const [showArchived, setShowArchived] = useState(false)
  const { saving, reserves, investing, funds, progress, held, retirement, cashLine, investLeft, retirementCash } = plan
  const { spending, unassigned, setAside } = plan.hero
  const stmt = cashStatement(plan)
  const name = monthLabel(month).split(' ')[0]
  const mon = name.slice(0, 3)
  const where = (g: Goal) => (!g.earmarksCash ? 'Outside cash' : g.accountId ? acctNameById(cash ?? [], g.accountId) || 'No account picked' : 'No account picked')
  const goalCards = [...saving, ...(showArchived ? archived : [])]

  const actions = usePageActions(
    <>
      <Btn onClick={() => onNew('trip')} title="Spending with its own budget, outside your monthly limits">New trip</Btn>
      <Btn variant="primary" onClick={() => onNew('goal')} title="Save toward a target, or set money aside to spend">New goal</Btn>
    </>,
  )

  return (
    <MoneyPage wide month action={actions.bar}>
      {actions.page}
      <div className="dk-grid">
        <div className="dk-stack col-span-12 lg:col-span-5 xl:col-span-4">
          <DeskHero
            label="Available cash"
            value={<span className={cashLine && cashLine.unassigned < 0 ? 'ui-over' : ''}>{cashLine ? wholeDollars(cashLine.unassigned) : ' '}</span>}
            sub={cashLine ? (
              <>
                {wholeDollars(spending)} spending · <span className={unassigned > 0 ? 'ui-over' : undefined}>{unassigned < 0 ? '−' : ''}{wholeDollars(Math.abs(unassigned))} unassigned</span>
                {cashLine.unassigned < 0 ? ' · more is set aside than you hold' : ''}
              </>
            ) : undefined}
          >
            {goals && goals.length > 0 && (
              <div className="ui-hero-tiles">
                <div className="ui-hero-tile"><p>Set aside</p><b>{wholeDollars(setAside)}</b></div>
                <div className="ui-hero-tile"><p>To invest</p><b>{wholeDollars(round2(investLeft + retirementCash))}</b></div>
              </div>
            )}
          </DeskHero>

          {stmt && (
            <Card title="Every dollar" flush>
              <div className="dk-money-p-stmt">
                <div><p>Cash in accounts</p><b>{money(stmt.inAccounts)}</b></div>
                {stmt.cards > 0 && <div><p>Card balances<small>Spent already</small></p><b>−{money(stmt.cards)}</b></div>}
                <div><p>Set aside<small>Goals, reserves and funds</small></p><b>−{money(stmt.setAside)}</b></div>
                {stmt.toInvest > 0 && <div><p>Held to invest</p><b>−{money(stmt.toInvest)}</b></div>}
                <div className="sum"><p>Available cash</p><b className={stmt.available < 0 ? 'ui-over' : undefined}>{stmt.available < 0 ? '−' : ''}{money(Math.abs(stmt.available))}</b></div>
                <div className="part"><p>Spending money<small>What checking has left</small></p><b>{stmt.spending < 0 ? '−' : ''}{money(Math.abs(stmt.spending))}</b></div>
                <div className="part"><p>Unassigned<small>Cash with no job yet</small></p><b className={stmt.unassigned !== 0 ? 'ui-over' : undefined}>{stmt.unassigned < 0 ? '−' : ''}{money(Math.abs(stmt.unassigned))}</b></div>
              </div>
              {retirementCash > 0 && <p className="dk-money-p-foot">{money(retirementCash)} of retirement cash is waiting to be invested, outside these numbers.</p>}
            </Card>
          )}
        </div>

        {plan.byAccount && goals && (
          <Card className="col-span-12 lg:col-span-7 xl:col-span-8" title="Cash by account"
            right={stmt && <span className="dk-money-p-total">{money(stmt.inAccounts)}</span>}>
            <AccountBlocks cards={plan.byAccount.cards} unplaced={plan.byAccount.unplaced} retirement={retirement} pastPlan={plan.pastPlan}
              cardsByAccount={plan.cards.byAccount} unlinked={plan.cards.unlinked} onOpen={onOpen} onCards={onCards} />
          </Card>
        )}
      </div>

      {goals && !goals.length && (
        <div className="dk-card mt-4"><p className="dk-empty">No goals yet. New goal sets money aside toward a target; New trip gives a trip its own budget.</p></div>
      )}

      <div className="dk-money-p-secs">
        {(saving.length > 0 || archived.length > 0) && (
          <PlanSection title="Goals" tone="var(--good)" total={money(plan.totals.saving)} n={goalCards.length}
            right={archived.length > 0 && <FoldLink show={showArchived} count={archived.length} label="archived" onToggle={() => setShowArchived((v) => !v)} />}>
            {goalCards.map((g) => {
              const s = goalStatus(g, month, today)
              return (
                <PlanCard key={g.id} onClick={() => onOpen(g)} dim={!!g.archivedAt}
                  icon={goalIcon(g)} tint={goalTint(g)} name={g.name}
                  tags={<>{g.archivedAt && <span className="ui-tag">Archived</span>}{isFund(g) && <span className="ui-tag">Fund</span>}{g.resets && <span className="ui-tag">Resets yearly</span>}</>}
                  sub={s.met ? <span className="ui-good">Saved for {name} ✓</span> : <>{VERDICT[s.verdict]}{g.targetDate ? ` · by ${shortDate(g.targetDate)}` : ''}</>}
                  amount={money(s.saved)} of={s.open ? undefined : `of ${wholeDollars(g.target)}`} pct={s.open ? undefined : s.pct}
                  bar={s.open ? undefined : { pct: s.pct, color: 'var(--good)' }}
                  foot={[
                    [s.pace != null && !s.met && `${money(s.pace)} due in ${mon}`, !!s.added && `${s.added > 0 ? '+' : '−'}${money(Math.abs(s.added))} in ${mon}`].filter(Boolean).join(' · '),
                    where(g),
                  ]}
                />
              )
            })}
          </PlanSection>
        )}

        {reserves.length > 0 && (
          <PlanSection title="Reserves" tone="var(--good)" total={money(plan.totals.reserves)} n={reserves.length}>
            {reserves.map((g) => {
              const above = round2(goalSaved(g) - g.target)
              return (
                <PlanCard key={g.id} onClick={() => onOpen(g)} icon={goalIcon(g)} tint={goalTint(g)} name={g.name}
                  sub={<span className="ui-good">Ready</span>} amount={money(goalSaved(g))} of={`target ${wholeDollars(g.target)}`}
                  bar={{ pct: 1, color: 'var(--good)' }} foot={[above > 0 && `${money(above)} above target`, where(g)]} />
              )
            })}
          </PlanSection>
        )}

        {(investing.length > 0 || retirement.length > 0) && (
          <PlanSection title="To invest" tone="var(--hero-value)" total={money(round2(investLeft + retirementCash))} n={investing.length + retirement.length}>
            {investing.map((g) => {
              const p = progress.get(g.id)
              const invested = p?.invested ?? 0
              const done = (p?.remaining ?? g.target) <= 0
              return (
                <PlanCard key={g.id} onClick={() => onOpen(g)} icon={goalIcon(g)} tint={goalTint(g)} name={g.name}
                  sub={done ? <span className="ui-good">Invested ✓</span> : 'Buys count it down'}
                  amount={done ? money(invested) : money(held(g))} of={done ? 'invested' : 'left'} pct={g.target > 0 ? Math.min(1, invested / g.target) : undefined}
                  bar={{ pct: g.target > 0 ? invested / g.target : 0, color: 'var(--hero-value)' }}
                  foot={[`${money(invested)} of ${wholeDollars(g.target)} invested`, g.accountId && acctNameById(cash ?? [], g.accountId)]} />
              )
            })}
            {retirement.map((a) => (
              <PlanCard key={a.id} icon="🏦" tint={FUND_COLOR} name={`${acctName(a)} cash`} sub="Retirement" amount={money(a.cash)} foot={['Invest when ready', 'Not in available cash']} />
            ))}
          </PlanSection>
        )}

        {funds.length > 0 && (
          <PlanSection title="Spending funds" tone="var(--hero-value)" total={money(plan.totals.funds)} n={funds.length}>
            {funds.map((g) => {
              const f = fundLeft(g)
              return (
                <PlanCard key={g.id} onClick={() => onOpen(g)} icon={goalIcon(g)} tint={goalTint(g)} name={g.name}
                  sub={g.targetDate && g.targetDate <= localDate(today) ? `Spending since ${shortDate(g.targetDate)}` : 'Spending'}
                  amount={money(Math.abs(f.left))} over={f.left < 0} of={f.left < 0 ? 'over' : 'left to spend'}
                  bar={{ pct: f.pct, color: 'var(--hero-value)' }}
                  foot={[f.putIn > 0 && `${money(round2(f.putIn - f.left))} of ${money(f.putIn)} used`, where(g)]} />
              )
            })}
          </PlanSection>
        )}

        {trips}
      </div>

      {children}
    </MoneyPage>
  )
}

/**
 * Where the cash sits: a block per cash account with a bar of what is spoken for, each goal in
 * it, what its cards owe, and what is left (spending money in checking, unassigned elsewhere).
 * Retirement accounts, cards with no payer and goals with no account get blocks of their own.
 */
function AccountBlocks({ cards, unplaced, retirement, pastPlan, cardsByAccount, unlinked, onOpen, onCards }: {
  cards: AccountCash[]; unplaced: { goal: Goal; held: number }[]; retirement: CashAccount[]; pastPlan: Map<string, number>
  cardsByAccount: Map<string, PlanCardRow[]>; unlinked: PlanCardRow[]; onOpen: (g: Goal) => void; onCards: () => void
}) {
  const shown = cards.filter((c) => c.account.cash !== 0 || c.goals.length || c.owed)
  const segment = { card: CARD_COLOR, goal: GOAL_COLOR, fund: FUND_COLOR, invest: FUND_COLOR, left: 'transparent' }
  return (
    <div className="dk-money-p-accts">
      {shown.map((c) => {
        const { account, goals, owed, unassigned } = c
        const split = accountSplit(c)
        const short = round2(goals.reduce((s, x) => s + x.short, 0))
        const past = pastPlan.get(account.id) ?? 0
        return (
          <div key={account.id} className="dk-money-p-acct">
            <div className="head"><h3>{acctName(account)}</h3><b>{money(account.cash)}</b></div>
            <div className="dk-money-p-splitbar" role="img" aria-label={split.parts.map((x) => `${x.label} ${money(x.value)}`).join(', ')}>
              {split.parts.map((x, i) => <div key={i} style={{ flexGrow: x.pct, background: segment[x.kind] }} title={`${x.label} · ${money(x.value)}`} />)}
            </div>
            {goals.map(({ goal, held, short: s }) => (
              <button key={goal.id} className="dk-money-p-job" onClick={() => onOpen(goal)}>
                <MTile icon={goalIcon(goal)} color={goalTint(goal)} size={28} />
                <span className="min-w-0 flex-1"><span className="name">{goal.name}</span>{s > 0 && <small className="ui-over">Short {money(s)}</small>}</span>
                <b>{money(held)}</b>
              </button>
            ))}
            {cardsByAccount.has(account.id) && (
              <button className="dk-money-p-job" onClick={onCards} title="Pick the account that pays each card">
                <MTile icon="💳" color={CARD_COLOR} size={28} />
                <span className="min-w-0 flex-1"><span className="name">Card balances</span><small>{cardsByAccount.get(account.id)!.map((x) => `${cardName(x)} ${money(x.owed)}`).join(' · ')}</small></span>
                <b>{owed > 0 ? '−' : ''}{money(owed)}</b>
              </button>
            )}
            <div className="dk-money-p-job left">
              <span className="min-w-0 flex-1">
                <span className="name">{isChecking(account) ? 'Spending money' : 'Unassigned'}</span>
                {unassigned < 0 && <small className="ui-over">Goals here are short {money(short)}{past > 0 ? ` · invested ${money(past)} past plan` : ''}</small>}
              </span>
              <b className={unassigned < 0 ? 'ui-over' : 'gold'}>{unassigned < 0 ? '−' : ''}{money(Math.abs(unassigned))}</b>
            </div>
          </div>
        )
      })}
      {retirement.map((a) => (
        <div key={a.id} className="dk-money-p-acct">
          <div className="head"><h3>{acctName(a)}</h3><b>{money(a.cash)}</b></div>
          <div className="dk-money-p-job left">
            <span className="min-w-0 flex-1"><span className="name">To invest</span><small>Retirement · not in available cash</small></span>
            <b className="gold">{money(a.cash)}</b>
          </div>
        </div>
      ))}
      {unlinked.length > 0 && (
        <div className="dk-money-p-acct quiet">
          <div className="head"><h3>Not linked</h3></div>
          {unlinked.map((c) => (
            <button key={c.id} className="dk-money-p-job" onClick={onCards}>
              <MTile icon="💳" color={CARD_COLOR} size={28} />
              <span className="min-w-0 flex-1"><span className="name">{cardName(c)}</span><small>Pick the account that pays it</small></span>
              <b>{money(c.owed)}</b>
            </button>
          ))}
        </div>
      )}
      {unplaced.length > 0 && (
        <div className="dk-money-p-acct quiet">
          <div className="head"><h3>Pick an account</h3></div>
          {unplaced.map(({ goal, held }) => (
            <button key={goal.id} className="dk-money-p-job" onClick={() => onOpen(goal)}>
              <MTile icon={goalIcon(goal)} color={goalTint(goal)} size={28} />
              <span className="min-w-0 flex-1"><span className="name">{goal.name}</span><small>Edit to choose where this cash sits</small></span>
              <b>{money(held)}</b>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
