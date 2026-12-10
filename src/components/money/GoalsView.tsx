import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '@/lib/api'
import { localDate } from '@/lib/date'
import { money, wholeDollars } from '@/lib/money/accounts'
import {
  contributedThisMonth, effectiveSaved, fundPhase, goalAsOf, goalProgress, goalSaved, goalVerdict, isFund, isOpenGoal, metMonthlyTarget,
  cashByAccount, isInvest, monthAsOf, monthlyTarget, round2, sortGoals,
  type CashAccount, type Goal,
} from '@/lib/money/goals'
import { useMoneyMonth } from '@/lib/money/month'
import { monthLabel } from '@/lib/money/spending'
import {
  addEntry, archiveGoal, createGoal, deleteEntry, deleteGoal, loadAllTripTxns, loadCards, loadCash, loadCategories, loadGoals, loadHoldingsSince,
  loadSpendingAccountIds, loadTrips, saveGoal, setCardPaidFrom, type Card, type Category, type GoalInput,
} from '@/lib/money/data'
import type { SpendTx } from '@/lib/money/spending'
import type { Trip } from '@/lib/money/trips'
import { ICON_CHOICES } from '@/lib/money/nextDollar'
import type { HoldingRow, InvestProgress } from '@/lib/money/investDetect'
import { buildPlan, investHoldingsQuery, isChecking } from '@/lib/money/plan'
import { acctName, acctNameById, CARD_COLOR, cardName, FUND_COLOR, goalIcon, goalTint } from '@/lib/money/planDesk'
import { useIsMobile } from '@/lib/useMobile'
import { TripForm, TripsSection } from './TripsView'
import { useToast } from '../Toast'
import { PlanDesk } from './desktop/PlanDesk'
import { MoneySheet as Sheet, SheetSave, useEnterKey } from './desktop/PlanSheet'
import { errText, InlineConfirm, MBar, MHero, MHeroTiles, MGroup, MoneyPage, MTile, shortDate } from './ui'

const VERDICT: Record<Exclude<ReturnType<typeof goalVerdict>, 'on-track'>, string> = {
  complete: 'Complete', 'past-due': 'Past due', saving: 'Saving', 'no-date': 'No date', open: 'Open',
}

/**
 * Money → Plan: available cash and where it sits (a card per account), then Goals,
 * Reserves (savings goals at target, held until needed), To invest, Spending Funds and Trips.
 * Balances are lifetime; the header's month sets each goal's "this month" and "Saved for" mark.
 * Goals are never red; only unassigned cash (a dollar with no job) and shortfalls are.
 * The desktop lays the same plan out as a grid (desktop/PlanDesk); the sheets below serve both.
 */
export function GoalsView() {
  const mobile = useIsMobile()
  const toast = useToast()
  const { month } = useMoneyMonth()
  const [goals, setGoals] = useState<Goal[] | null>(null)
  const [cash, setCash] = useState<CashAccount[] | null>(null)
  const [holdings, setHoldings] = useState<HoldingRow[]>([])
  const [cards, setCards] = useState<Card[]>([])
  const [cardsOpen, setCardsOpen] = useState(false)
  const [open, setOpen] = useState<Goal | 'new' | 'goal' | 'trip' | null>(null)
  const [trips, setTrips] = useState<{ trips: Trip[]; txs: SpendTx[]; spending: Set<string>; categories: Category[] } | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [g, c, t, tx, s, cats, cc] = await Promise.all([loadGoals(db), loadCash(db), loadTrips(db), loadAllTripTxns(db), loadSpendingAccountIds(db), loadCategories(db), loadCards(db)])
      // Invest goals count down from buys in their account's snapshots; the baseline is the last one before the goal started.
      const q = investHoldingsQuery(g)
      const h = q ? await loadHoldingsSince(db, q.accountIds, q.since) : []
      setGoals(g); setCash(c); setCards(cc); setHoldings(h); setTrips({ trips: t, txs: tx, spending: s, categories: cats.categories })
    } catch (e) { toast(`Couldn’t load goals: ${errText(e)}`, { tone: 'error' }) }
  }, [toast])
  useEffect(() => { void refresh() }, [refresh])

  const today = new Date()
  const list = goals ?? []
  const plan = buildPlan(list, cash, holdings, today, cards)
  const { saving, reserves, investing, funds, progress, pastPlan, held, cashAccts, retirement, cashLine, investLeft, retirementCash } = plan
  const archived = sortGoals(list.filter((g) => g.archivedAt), today)
  const current = open && typeof open === 'object' ? list.find((g) => g.id === open.id) ?? null : null
  const byAccount = goals ? plan.byAccount : null
  const { spending: spendingMoney, unassigned, setAside } = plan.hero
  const { saving: savedTotal, reserves: reserveTotal, funds: fundTotal } = plan.totals
  const tripsSection = trips && goals && (
    <TripsSection trips={trips.trips} txs={trips.txs} spendingAccounts={trips.spending} goals={goals} categories={trips.categories} onChanged={refresh} />
  )
  const sheets = (
    <>
      {cardsOpen && <CardsSheet cards={cards} accounts={cashAccts} onClose={() => setCardsOpen(false)} onChanged={refresh} />}
      {open === 'new' && <AddChooser onPick={setOpen} onClose={() => setOpen(null)} />}
      {open === 'trip' && goals && trips && <TripForm goals={goals} trips={trips.trips} categories={trips.categories} onClose={() => setOpen(null)} onSaved={async () => { setOpen(null); await refresh() }} />}
      {open === 'goal' && <GoalForm accounts={cashAccts} sortOrder={list.length} onClose={() => setOpen(null)} onSaved={async () => { setOpen(null); await refresh() }} />}
      {current && <GoalSheet g={current} accounts={cashAccts} progress={progress.get(current.id)} onClose={() => setOpen(null)} onChanged={refresh} />}
    </>
  )

  if (!mobile) {
    return (
      <PlanDesk goals={goals} cash={cash} plan={plan} archived={archived} month={month} today={today}
        onOpen={setOpen} onNew={setOpen} onCards={() => setCardsOpen(true)} trips={tripsSection}>
        {sheets}
      </PlanDesk>
    )
  }

  return (
    <MoneyPage month action={<button className="ui-icon-btn" style={{ fontSize: 24, fontWeight: 400 }} onClick={() => setOpen('new')} aria-label="Add a goal or trip">+</button>}>
      <MHero
        label="Available cash"
        value={<span className={cashLine && cashLine.unassigned < 0 ? 'ui-over' : ''}>{cashLine ? wholeDollars(cashLine.unassigned) : ' '}</span>}
        sub={cashLine ? (
          <>
            {wholeDollars(spendingMoney)} spending · <span className={unassigned > 0 ? 'ui-over' : undefined}>{unassigned < 0 ? '−' : ''}{wholeDollars(Math.abs(unassigned))} unassigned</span>
            {cashLine.unassigned < 0 ? ' · more is set aside than you hold' : ''}
          </>
        ) : undefined}
      >
        {goals && goals.length > 0 && <MHeroTiles tiles={[{ label: 'Set aside', value: wholeDollars(setAside) }, { label: 'To invest', value: wholeDollars(round2(investLeft + retirementCash)) }]} />}
      </MHero>

      {byAccount && <AccountCards cards={byAccount.cards} unplaced={byAccount.unplaced} retirement={retirement} pastPlan={pastPlan} onOpen={setOpen}
        cardsByAccount={plan.cards.byAccount} unlinked={plan.cards.unlinked} onCards={() => setCardsOpen(true)} />}

      {goals && !goals.length && <p className="ui-note">No goals yet. Tap + to add a goal or trip.</p>}

      {(saving.length > 0 || archived.length > 0) && (
        <MGroup tone="var(--good)" title="Goals" total={money(savedTotal)}
          hidden={archived.map((g) => <GoalRow key={g.id} g={g} today={today} month={month} onOpen={() => setOpen(g)} />)}>
          {saving.map((g) => <GoalRow key={g.id} g={g} today={today} month={month} onOpen={() => setOpen(g)} />)}
        </MGroup>
      )}

      {reserves.length > 0 && (
        <MGroup tone="var(--good)" title="Reserves" total={money(reserveTotal)}>
          {reserves.map((g) => {
            const above = round2(goalSaved(g) - g.target)
            return (
              <button key={g.id} className="ui-row-btn" onClick={() => setOpen(g)}>
                <GoalTile g={g} />
                <div className="ui-row-main"><p className="ui-row-name">{g.name}</p><p className="ui-row-sub">Ready · target {wholeDollars(g.target)}{above > 0 ? ` · ${money(above)} above target` : ''}</p></div>
                <span className="ui-row-amount">{money(goalSaved(g))}</span>
              </button>
            )
          })}
        </MGroup>
      )}

      {(investing.length > 0 || retirement.length > 0) && (
        <MGroup tone="var(--hero-value)" title="To invest" total={money(round2(investLeft + retirementCash))}>
          {investing.map((g) => {
            const p = progress.get(g.id)
            const invested = p?.invested ?? 0
            const done = (p?.remaining ?? g.target) <= 0
            return (
              <button key={g.id} className="ui-row-btn" style={{ display: 'block' }} onClick={() => setOpen(g)}>
                <div className="mb-2 flex items-center gap-2">
                  <GoalTile g={g} size={32} />
                  <span className="ui-row-name flex-1">{g.name}</span>
                  <span className="ui-row-amount">{done ? <span className="ui-good">Invested ✓</span> : <>{money(held(g))}<span className="ui-muted"> left</span></>}</span>
                </div>
                <MBar pct={g.target > 0 ? invested / g.target : 0} color="var(--hero-value)" />
                <p className="ui-row-sub mt-1">{money(invested)} of {wholeDollars(g.target)} invested{g.accountId ? ` · ${acctNameById(cash ?? [], g.accountId)}` : ''}</p>
              </button>
            )
          })}
          {retirement.map((a) => (
            <div key={a.id} className="ui-row">
              <MTile icon="🏦" color={FUND_COLOR} size={36} />
              <div className="ui-row-main"><p className="ui-row-name">{acctName(a)} cash</p><p className="ui-row-sub">Retirement · invest when ready</p></div>
              <span className="ui-row-amount">{money(a.cash)}</span>
            </div>
          ))}
        </MGroup>
      )}

      {funds.length > 0 && (
        <MGroup tone="var(--hero-value)" title="Spending Funds" total={money(fundTotal)}>
          {funds.map((g) => (
              <button key={g.id} className="ui-row-btn" onClick={() => setOpen(g)}>
                <GoalTile g={g} />
                <div className="ui-row-main"><p className="ui-row-name">{g.name}</p><p className="ui-row-sub">{goalSaved(g) < 0 ? 'Over by' : 'Left to spend'}</p></div>
                <span className={`ui-row-amount ${goalSaved(g) < 0 ? 'ui-over' : ''}`}>{money(Math.abs(goalSaved(g)))}</span>
              </button>
            ))}
        </MGroup>
      )}

      {tripsSection}

      {sheets}
    </MoneyPage>
  )
}

/** A goal's tile: its picked icon, else 🎯 for a goal, 💰 for a fund and 📈 for Invest; green for goals, gold for money leaving cash. */
function GoalTile({ g, size = 36 }: { g: Pick<Goal, 'icon' | 'type'>; size?: number }) {
  return <MTile icon={goalIcon(g)} color={goalTint(g)} size={size} />
}

/**
 * Where the cash sits: one card per cash account with each goal in it and what's left
 * (gold; checking's is spending money). When an account holds less than its goals, needs are
 * covered first, then wants, then Invest goals, and each uncovered goal says how short it is.
 * Retirement accounts get a card of their own: all their cash is to invest, outside available cash.
 */
function AccountCards({ cards, unplaced, retirement, pastPlan, onOpen, cardsByAccount, unlinked, onCards }: {
  cards: ReturnType<typeof cashByAccount>['cards']; unplaced: ReturnType<typeof cashByAccount>['unplaced']
  retirement: CashAccount[]; pastPlan: Map<string, number>; onOpen: (g: Goal) => void
  cardsByAccount: Map<string, Card[]>; unlinked: Card[]; onCards: () => void
}) {
  const shown = cards.filter((c) => c.account.cash !== 0 || c.goals.length || c.owed)
  return (
    <>
      {shown.map(({ account, goals, owed, unassigned }) => {
        const short = round2(goals.reduce((s, x) => s + x.short, 0))
        const past = pastPlan.get(account.id) ?? 0
        return (
          <MGroup key={account.id} tone="var(--accent)" title={acctName(account)} total={money(account.cash)} totalTone="var(--accent)">
            {goals.map(({ goal, held, short: s }) => (
              <button key={goal.id} className="ui-row-btn" onClick={() => onOpen(goal)}>
                <GoalTile g={goal} />
                <div className="ui-row-main">
                  <p className="ui-row-name">{goal.name}</p>
                  {s > 0 && <p className="ui-row-sub ui-over">Short {money(s)}</p>}
                </div>
                <span className="ui-row-amount">{money(held)}</span>
              </button>
            ))}
            {cardsByAccount.has(account.id) && (
              <button className="ui-row-btn" onClick={onCards}>
                <MTile icon="💳" color={CARD_COLOR} size={36} />
                <div className="ui-row-main">
                  <p className="ui-row-name">Card balances</p>
                  <p className="ui-row-sub">{cardsByAccount.get(account.id)!.map((c) => `${cardName(c)} ${money(c.owed)}`).join(' · ')}</p>
                </div>
                <span className="ui-row-amount">{owed > 0 ? '−' : ''}{money(owed)}</span>
              </button>
            )}
            <div className="ui-row">
              <div className="ui-row-main">
                <p className="ui-row-name">{isChecking(account) ? 'Spending money' : 'Unassigned'}</p>
                {unassigned < 0 && <p className="ui-row-sub ui-over" style={{ whiteSpace: 'normal' }}>Goals here are short {money(short)}{past > 0 ? ` · invested ${money(past)} past plan` : ''}</p>}
              </div>
              <span className={`ui-row-amount ${unassigned < 0 ? 'ui-over' : ''}`} style={unassigned < 0 ? undefined : { color: 'var(--hero-value)' }}>{unassigned < 0 ? '−' : ''}{money(Math.abs(unassigned))}</span>
            </div>
          </MGroup>
        )
      })}
      {retirement.map((a) => (
        <MGroup key={a.id} tone="var(--accent)" title={acctName(a)} total={money(a.cash)} totalTone="var(--accent)">
          <div className="ui-row">
            <div className="ui-row-main"><p className="ui-row-name">To invest</p><p className="ui-row-sub">Retirement · not in available cash</p></div>
            <span className="ui-row-amount" style={{ color: 'var(--hero-value)' }}>{money(a.cash)}</span>
          </div>
        </MGroup>
      ))}
      {unlinked.length > 0 && (
        <MGroup tone="var(--muted)" title="Not linked">
          {unlinked.map((c) => (
            <button key={c.id} className="ui-row-btn" onClick={onCards}>
              <MTile icon="💳" color={CARD_COLOR} size={36} />
              <div className="ui-row-main"><p className="ui-row-name">{cardName(c)}</p><p className="ui-row-sub" style={{ whiteSpace: 'normal' }}>Pick the account that pays it</p></div>
              <span className="ui-row-amount">{money(c.owed)}</span>
            </button>
          ))}
        </MGroup>
      )}
      {unplaced.length > 0 && (
        <MGroup tone="var(--muted)" title="Pick an account">
          {unplaced.map(({ goal, held }) => (
            <button key={goal.id} className="ui-row-btn" onClick={() => onOpen(goal)}>
              <GoalTile g={goal} />
              <div className="ui-row-main"><p className="ui-row-name">{goal.name}</p><p className="ui-row-sub">Edit to choose where this cash sits</p></div>
              <span className="ui-row-amount">{money(held)}</span>
            </button>
          ))}
        </MGroup>
      )}
    </>
  )
}

/** Each card, what it owes and the account that pays it. The sync fills an empty link from payments; a pick here sticks. */
function CardsSheet({ cards, accounts, onClose, onChanged }: { cards: Card[]; accounts: CashAccount[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast()
  const payers = accounts.filter((a) => a.kind === 'checking' || a.kind === 'savings')
  const pick = async (card: Card, accountId: string) => {
    try { await setCardPaidFrom(db, card.id, accountId); await onChanged() } catch (e) { toast(`Couldn’t save: ${errText(e)}`, { tone: 'error' }) }
  }
  return (
    <Sheet open onClose={onClose} title="Card balances" size="half">
      <div className="ui-sheet">
        <p className="ui-row-sub mt-2" style={{ whiteSpace: 'normal' }}>What a card owes is already spent, so it comes off the account that pays it.</p>
        {cards.map((c) => (
          <div key={c.id}>
            <span className="ui-label">{cardName(c)} · {money(c.owed)}</span>
            <div className="ui-chips">
              {payers.map((a) => (
                <button key={a.id} className={`ui-chip ${c.paidFrom === a.id ? 'on' : ''}`} onClick={() => void pick(c, a.id)}>{acctName(a)}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  )
}

/** The + button's first step: a goal (savings or a fund) or a trip. */
function AddChooser({ onPick, onClose }: { onPick: (kind: 'goal' | 'trip') => void; onClose: () => void }) {
  const option = (kind: 'goal' | 'trip', icon: string, color: string, name: string, sub: string) => (
    <button className="ui-row-btn" onClick={() => onPick(kind)}>
      <MTile icon={icon} color={color} />
      <div className="ui-row-main"><p className="ui-row-name">{name}</p><p className="ui-row-sub" style={{ whiteSpace: 'normal' }}>{sub}</p></div>
      <span className="ui-muted" aria-hidden>›</span>
    </button>
  )
  return (
    <Sheet open onClose={onClose} title="Add" size="content">
      <div className="ui-sheet">
        <div className="ui-card mt-3 mb-4">
          {option('goal', '🎯', '#34d399', 'Goal', 'Save toward a target, or set money aside to spend.')}
          {option('trip', '✈️', '#5b8cff', 'Trip', 'Spending with its own budget, kept out of your monthly limits.')}
        </div>
      </div>
    </Sheet>
  )
}

/** Balance is lifetime; pace, "in <month>" and the Saved-for mark are as of the header's month. */
function GoalRow({ g, today, month, onOpen }: { g: Goal; today: Date; month: string; onOpen: () => void }) {
  const open = isOpenGoal(g)
  const asOf = monthAsOf(month, today)
  const then = goalAsOf(g, month)
  const pace = monthlyTarget(then, asOf)
  const added = contributedThisMonth(then, asOf)
  const verdict = goalVerdict(then, asOf)
  const name = monthLabel(month).split(' ')[0]
  const met = metMonthlyTarget(then, asOf)
  return (
    <button className="ui-row-btn" style={{ display: 'block' }} onClick={onOpen}>
      <div className="mb-2 flex items-center gap-2">
        <GoalTile g={g} size={32} />
        <span className="ui-row-name flex-1">{g.name}{isFund(g) && <span className="ui-tag">Fund</span>}{g.resets && <span className="ui-tag">Resets yearly</span>}</span>
        <span className="ui-row-amount">{money(open ? goalSaved(g) : effectiveSaved(g, today))}{!open && <span className="ui-muted"> / {wholeDollars(g.target)}</span>}</span>
      </div>
      {!open && <MBar pct={goalProgress(g, today)} color="var(--good)" />}
      <p className="ui-row-sub mt-1" style={{ whiteSpace: 'normal' }}>
        {met ? <span className="ui-good" style={{ fontWeight: 700 }}>Saved for {name} ✓</span> : VERDICT[verdict === 'on-track' ? 'saving' : verdict]}
        {g.targetDate ? ` · by ${shortDate(g.targetDate)}` : ''}
        {pace != null && !met ? ` · ${money(pace)} due in ${name}` : ''}
        {added ? ` · ${added > 0 ? '+' : '−'}${money(Math.abs(added))} in ${name}` : ''}
      </p>
    </button>
  )
}

/** A goal's ledger: add or withdraw, edit, archive. */
function GoalSheet({ g, accounts, progress, onClose, onChanged }: { g: Goal; accounts: CashAccount[]; progress?: InvestProgress; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast()
  const [amount, setAmount] = useState('')
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const active = isFund(g) && fundPhase(g) === 'active'
  const onEnter = useEnterKey(() => move(1))
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); await onChanged() } catch (e) { toast(errText(e), { tone: 'error' }) }
  }
  const move = (sign: 1 | -1) => {
    const v = Number(amount.replace(/[$,]/g, ''))
    if (!(v > 0)) return toast('Enter an amount', { tone: 'error' })
    setAmount('')
    void act(() => addEntry(db, g.id, localDate(), sign * v))
  }
  if (editing) return <GoalForm goal={g} accounts={accounts} sortOrder={g.sortOrder} onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); await onChanged() }} />
  const footer = confirmDelete ? (
    <InlineConfirm destructive title={`Delete ${g.name}?`} message="Its whole history goes with it. Archive keeps the history instead. This can’t be undone."
      confirmLabel="Delete" onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); onClose(); void act(() => deleteGoal(db, g.id)) }} />
  ) : (
    <div className="mt-5 flex justify-between">
      <button className="ui-link" onClick={() => setEditing(true)}>Edit</button>
      <button className="ui-link" onClick={() => act(() => archiveGoal(db, g.id, !g.archivedAt))}>{g.archivedAt ? 'Unarchive' : 'Archive'}</button>
      <button className="ui-link ui-danger" onClick={() => setConfirmDelete(true)}>Delete</button>
    </div>
  )

  // Invest goals have no ledger: what's left counts down from buys detected in the account's holdings.
  if (isInvest(g)) {
    const remaining = progress?.remaining ?? g.target
    return (
      <Sheet open onClose={onClose} title={g.name} size="full">
        <div className="ui-sheet">
          <p className="ui-label">{remaining <= 0 ? 'Invested ✓' : 'Left to invest'}</p>
          <p className="ui-sheet-value" style={{ marginTop: 0 }}>{money(Math.max(0, remaining))}</p>
          <p className="ui-row-sub">{money(progress?.invested ?? 0)} of {wholeDollars(g.target)} invested{g.accountId ? ` · ${acctNameById(accounts, g.accountId)}` : ''}</p>
          <p className="ui-row-sub mt-2" style={{ whiteSpace: 'normal' }}>Buys count down on their own the day after they sync: new shares plus cash leaving the account within 3 business days.</p>
          <span className="ui-label">Detected buys</span>
          <div className="ui-card">
            {!progress?.buys.length && <p className="ui-note" style={{ margin: 0, padding: 14 }}>None yet.</p>}
            {progress?.buys.map((b) => (
              <div key={b.date} className="ui-row">
                <div className="ui-row-main"><p className="ui-row-name">Bought {b.tickers.join(', ')}</p><p className="ui-row-sub">Detected {shortDate(b.date)}</p></div>
                <span className="ui-row-amount">−{money(b.amount)}</span>
              </div>
            ))}
          </div>
          {footer}
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet open onClose={onClose} title={g.name} size="full">
      <div className="ui-sheet">
        <p className="ui-label">{active ? (goalSaved(g) < 0 ? 'Over by' : 'Left to spend') : 'Saved'}</p>
        <p className={`ui-sheet-value ${goalSaved(g) < 0 ? 'ui-over' : ''}`} style={{ marginTop: 0 }}>{money(active ? Math.abs(goalSaved(g)) : goalSaved(g))}</p>
        <p className="ui-row-sub">{active ? 'Left to spend' : isOpenGoal(g) ? 'Saved' : `Saved of ${wholeDollars(g.target)}`}{g.resets ? ` · ${money(effectiveSaved(g))} this year` : ''}</p>

        <div className="mt-4 flex gap-2">
          <input className="ui-input flex-1" inputMode="decimal" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={onEnter} />
          <button className="ui-chip on" onClick={() => move(1)}>Add</button>
          <button className="ui-chip" onClick={() => move(-1)}>{active ? 'Spend' : 'Withdraw'}</button>
        </div>
        <p className="ui-row-sub mt-2">Tagging a transfer or a purchase on Spending adds it here on its own.</p>

        <span className="ui-label">History</span>
        <div className="ui-card">
          {!g.contributions.length && <p className="ui-note" style={{ margin: 0, padding: 14 }}>Nothing yet.</p>}
          {g.contributions.map((c) => (
            <div key={c.id} className="ui-row">
              <div className="ui-row-main">
                <p className="ui-row-name">{c.amount > 0 ? 'Added' : active ? 'Spent' : 'Withdrew'}{c.opening && <span className="ui-tag">Opening</span>}{c.transactionId && <span className="ui-tag">Transaction</span>}</p>
                <p className="ui-row-sub">{shortDate(c.date)}</p>
              </div>
              <span className="ui-row-amount">{c.amount > 0 ? '+' : '−'}{money(Math.abs(c.amount))}</span>
              {!c.transactionId && <button className="ui-link ui-danger" onClick={() => act(() => deleteEntry(db, c.id))} aria-label="Remove entry" title="Remove entry">×</button>}
            </div>
          ))}
        </div>

        {footer}
      </div>
    </Sheet>
  )
}

function GoalForm({ goal, accounts, sortOrder, onClose, onSaved }: { goal?: Goal; accounts: CashAccount[]; sortOrder: number; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const [f, setF] = useState<GoalInput & { saved: string; targetText: string }>({
    name: goal?.name ?? '', type: goal?.type ?? 'savings', kind: goal?.kind ?? 'want', target: goal?.target ?? 0,
    targetText: goal?.target ? String(goal.target) : '', targetDate: goal?.targetDate ?? null, resets: goal?.resets ?? null,
    earmarksCash: goal?.earmarksCash ?? true, accountId: goal?.accountId ?? null, icon: goal?.icon ?? null, saved: '',
  })
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const invest = f.type === 'invest'
  const onEnter = useEnterKey(() => void save())
  // Buys are detected from holdings, so an Invest goal needs a brokerage account.
  const investAccounts = accounts.filter((a) => a.kind === 'brokerage')
  const pickable = invest ? investAccounts : accounts
  // A second Save (or Enter) while the first is still writing must not create the goal twice.
  const saving = useRef(false)
  const save = async () => {
    if (saving.current) return
    const target = f.targetText.trim() ? Number(f.targetText.replace(/[$,]/g, '')) : 0
    if (!f.name.trim()) return toast('Name it first', { tone: 'error' })
    if (!Number.isFinite(target) || target < 0) return toast('Target must be a dollar amount', { tone: 'error' })
    if (f.type === 'fund' && !f.targetDate) return toast('A fund needs the date you start spending it', { tone: 'error' })
    if (invest && !(target > 0)) return toast('Enter how much you plan to invest', { tone: 'error' })
    if (invest && !investAccounts.some((a) => a.id === f.accountId)) return toast('Pick the brokerage account the cash is in', { tone: 'error' })
    saving.current = true
    try {
      // An Invest goal holds cash in its account, never resets, and has no date.
      const input = invest ? { ...f, target, earmarksCash: true, resets: null, targetDate: null } : { ...f, target }
      if (goal) await saveGoal(db, goal.id, input)
      else await createGoal(db, input, sortOrder, Number(f.saved.replace(/[$,]/g, '')) || 0, localDate())
      await onSaved()
    } catch (e) { toast(errText(e), { tone: 'error' }) } finally { saving.current = false }
  }
  return (
    <Sheet open onClose={onClose} title={goal ? 'Edit goal' : 'New goal'} size="full" action={<SheetSave onClick={save} />}>
      <div className="ui-sheet" onKeyDown={onEnter}>
        <span className="ui-label">Name</span>
        <input className="ui-input" value={f.name} onChange={(e) => set({ name: e.target.value })} autoFocus={!goal} />
        <span className="ui-label">Icon</span>
        <div className="ui-icons">
          {ICON_CHOICES.map((e) => (
            <button key={e} className={(f.icon || (invest ? '📈' : f.type === 'fund' ? '💰' : '🎯')) === e ? 'on' : ''} onClick={() => set({ icon: e })} aria-label={`Icon ${e}`}>{e}</button>
          ))}
        </div>
        <span className="ui-label">Type</span>
        <div className="ui-chips">
          <button className={`ui-chip ${f.type === 'savings' ? 'on' : ''}`} onClick={() => set({ type: 'savings' })}>Savings goal</button>
          <button className={`ui-chip ${f.type === 'fund' ? 'on' : ''}`} onClick={() => set({ type: 'fund' })}>Fund (fill, then spend)</button>
          <button className={`ui-chip ${invest ? 'on' : ''}`} onClick={() => set({ type: 'invest' })}>Invest</button>
        </div>
        <span className="ui-label">{invest ? 'Amount to invest' : 'Target (empty for an open goal)'}</span>
        <input className="ui-input" inputMode="decimal" placeholder={invest ? '$0' : 'No target'} value={f.targetText} onChange={(e) => set({ targetText: e.target.value })} />
        {invest ? (
          <p className="ui-row-sub mt-2" style={{ whiteSpace: 'normal' }}>Holds this much of the account’s cash. Buys count it down on their own once they sync.</p>
        ) : (
          <>
            <span className="ui-label">{f.type === 'fund' ? 'Start spending on' : 'By (optional)'}</span>
            <input className="ui-input" type="date" value={f.targetDate ?? ''} onChange={(e) => set({ targetDate: e.target.value || null })} />
            <span className="ui-label">Priority</span>
            <div className="ui-chips">
              <button className={`ui-chip ${f.kind === 'need' ? 'on' : ''}`} onClick={() => set({ kind: 'need' })}>Need</button>
              <button className={`ui-chip ${f.kind === 'want' ? 'on' : ''}`} onClick={() => set({ kind: 'want' })}>Want</button>
            </div>
            <span className="ui-label">Options</span>
            <div className="ui-chips">
              <button className={`ui-chip ${f.resets ? 'on' : ''}`} onClick={() => set({ resets: f.resets ? null : 'annual' })}>Resets every January (Roth)</button>
              <button className={`ui-chip ${!f.earmarksCash ? 'on' : ''}`} onClick={() => set({ earmarksCash: !f.earmarksCash })}>Money sits outside cash</button>
            </div>
          </>
        )}
        {(f.earmarksCash || invest) && pickable.length > 0 && (
          <>
            <span className="ui-label">Cash sits in</span>
            <div className="ui-chips">
              {pickable.map((a) => (
                <button key={a.id} className={`ui-chip ${f.accountId === a.id ? 'on' : ''}`} onClick={() => set({ accountId: f.accountId === a.id ? null : a.id })}>{acctName(a)}</button>
              ))}
            </div>
          </>
        )}
        {!goal && !invest && (
          <>
            <span className="ui-label">Already saved (optional)</span>
            <input className="ui-input" inputMode="decimal" placeholder="$0" value={f.saved} onChange={(e) => set({ saved: e.target.value })} />
          </>
        )}
      </div>
    </Sheet>
  )
}

