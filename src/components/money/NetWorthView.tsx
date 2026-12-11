import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, db } from '@/lib/api'
import {
  balancesAt, groupAccounts, money, monthChange, netWorth, netWorthSeries, seriesThrough, syncedLabel, wholeDollars,
  type Account, type Login, type Point, type Snapshot,
} from '@/lib/money/accounts'
import { loadLiabilities, loadLogins, loadNetWorthAccounts, loadSnapshots, type Liability } from '@/lib/money/data'
import { useHideBalances } from '@/lib/money/hide'
import { fetchLinkToken, hasPendingLink, openLink, preloadLink, resumeLink, startLink, syncMessage, syncNow, type LinkStart } from '@/lib/money/link'
import { useMoneyMonth } from '@/lib/money/month'
import { monthLabel } from '@/lib/money/spending'
import { GROUP_HEX as DOT, isOwed as owed } from '@/lib/money/worthDesk'
import { useToast } from '../Toast'
import { HistoryChart } from './HistoryChart'
import { BankTile, errText, MHero, MHeroTiles, MLabel, MoneyPage, shortDate } from './ui'

interface Data { accounts: Account[]; logins: Login[]; snapshots: Snapshot[]; liabilities: Liability[] }

/** Accounts, logins, card and loan details, and every snapshot through the month's end. */
async function load(month: string): Promise<Data> {
  const [accounts, logins, snapshots, liabilities] = await Promise.all([loadNetWorthAccounts(db), loadLogins(db), loadSnapshots(db, month), loadLiabilities(db)])
  return { accounts, logins: logins as Login[], snapshots, liabilities }
}

const pct = (n: number) => `${n.toFixed(n % 1 ? 2 : 0)}%`

/** "24.99% APR · $35 due Dec 18" for a card or loan, from Plaid Liabilities. Missing fields are just left out. */
export function liabilityLine(l: Liability | undefined): string | null {
  if (!l) return null
  const parts: string[] = []
  const rate = l.purchase_apr ?? l.interest_rate
  if (rate != null) parts.push(`${pct(rate)} ${l.purchase_apr != null ? 'APR' : 'rate'}`)
  if (l.minimum_payment != null && l.next_payment_due_date) parts.push(`${money(l.minimum_payment)} due ${shortDate(l.next_payment_due_date)}`)
  else if (l.next_payment_due_date) parts.push(`Due ${shortDate(l.next_payment_due_date)}`)
  if (l.is_overdue) parts.push('Overdue')
  return parts.length ? parts.join(' · ') : null
}

/**
 * Money → Net worth: the total as of the header's month, its trend, then every account by group,
 * and the way in for a new bank.
 */
export function NetWorthView() {
  const toast = useToast()
  const navigate = useNavigate()
  const { month, thisMonth } = useMoneyMonth()
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const [scrub, setScrub] = useState<Point | null>(null)
  const [start, setStart] = useState<LinkStart | null>(null)
  const [practice, setPractice] = useState(false)
  const { mask } = useHideBalances()
  useEffect(() => { api<{ plaidEnv: string | null }>('/api/status').then((s) => setPractice(s.plaidEnv === 'sandbox')).catch(() => {}) }, [])

  const refresh = useCallback(async () => {
    try { setData(await load(month)) } catch (e) { toast(`Couldn’t load accounts: ${errText(e)}`, { tone: 'error' }) }
  }, [month, toast])
  useEffect(() => { void refresh() }, [refresh])

  // Link is loaded and its token fetched while the screen opens, so the button opens Link at once (CONV-003, WEB-001).
  const prepare = useCallback(() => {
    setStart(null)
    void preloadLink()
    fetchLinkToken(null).then(setStart).catch(() => setStart(null))
  }, [])
  useEffect(() => { prepare() }, [prepare])

  const sync = async () => {
    setBusy(true)
    try { toast(syncMessage(await syncNow())) } catch (e) { toast(`Sync failed: ${errText(e)}`, { tone: 'error' }) }
    finally { await refresh(); setBusy(false) }
  }

  const link = async (itemId: string | null) => {
    setBusy(true)
    try {
      const r = itemId ? await startLink(itemId) : await openLink(start ?? await fetchLinkToken(null), null)
      if (r.linked) toast(itemId ? 'Reconnected' : `Linked. ${r.added ?? 0} transactions so far; the rest arrive over the next few minutes.`)
    } catch (e) { toast(errText(e), { tone: 'error' }) }
    finally { await refresh(); setBusy(false); prepare() }
  }

  const live = data?.accounts ?? []
  const { accounts, has } = balancesAt(live, data?.snapshots ?? [], month, thisMonth)
  const past = month < thisMonth
  const groups = groupAccounts(accounts)
  const worth = netWorth(groups)
  const series = seriesThrough(netWorthSeries(data?.snapshots ?? [], live), month)
  const change = has ? monthChange(series, `${month}-01`) : null
  const name = monthLabel(month).split(' ')[0]
  const loginFor = (a: Account) => data?.logins.find((l) => l.id === a.item_id)
  const liabilityFor = (a: Account) => data?.liabilities.find((l) => l.account_id === a.id)
  const attention = data?.logins.filter((l) => l.status !== 'ok' || l.error_code === 'NEW_ACCOUNTS_AVAILABLE') ?? []
  const loading = data?.logins.filter((l) => l.status === 'ok' && !l.history_complete) ?? []
  const openAccount = (id: string) => navigate(`/money/spending?view=transactions&account=${id}`)
  const firstRun = data && !data.logins.length

  return (
    <MoneyPage month monthMuted={!has}
      action={
        <span className="flex items-center gap-3">
          {data?.logins.length ? <button onClick={sync} disabled={busy} className="ui-top-action">{busy ? 'Syncing…' : 'Sync'}</button> : null}
          <button onClick={() => navigate('/money/settings')} className="ui-top-action" aria-label="Settings">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
          </button>
        </span>
      }>
      {firstRun ? (
        <MHero label="Welcome" value="Add your first bank" sub={practice
          ? 'Practice mode: Plaid shows test banks. Tap Add a bank account below, pick any bank, and sign in with username user_good and password pass_good.'
          : 'Your accounts, spending and net worth fill in here once a bank is connected. Tap Add a bank account below.'} />
      ) : (
        <MHero
          muted={!has}
          hideToggle
          label={scrub ? `Net worth · ${shortDate(scrub.date)}` : past ? `Net worth · end of ${name}` : 'Net worth'}
          value={!data ? ' ' : scrub ? mask(wholeDollars(scrub.net)) : has ? mask(wholeDollars(worth.net)) : '—'}
          sub={!has ? `No balances saved for ${name}. History starts the day you link a bank.`
            : change != null ? <span className={change >= 0 ? 'ui-good' : 'ui-over'}>{change >= 0 ? '+' : '−'}{wholeDollars(Math.abs(change))} {past ? `in ${name}` : 'this month'}</span>
            : undefined}
        >
          {has && data && <MHeroTiles tiles={[{ label: 'Assets', value: mask(wholeDollars(worth.assets)) }, { label: 'Owed', value: wholeDollars(worth.owed) }]} />}
        </MHero>
      )}

      {has && !firstRun && <HistoryChart series={series} label="History" onScrub={setScrub} />}

      {attention.map((l) => (
        <div key={l.id} className="ui-notice">
          <p className="min-w-0">{
            l.error_code === 'NEW_ACCOUNTS_AVAILABLE' && l.status === 'ok' ? `${l.institution_name} has new accounts you can add.`
              : l.error_code === 'PENDING_DISCONNECT' || l.error_code === 'PENDING_EXPIRATION' ? `${l.institution_name} will disconnect within a week unless you sign in again.`
              : l.status === 'login_required' ? `${l.institution_name} needs you to sign in again.`
              : l.error_code === 'TOKEN_KEY_CHANGED' ? `${l.institution_name} can’t be read: APP_SECRET changed. Put the old one back, or remove and relink this bank in Settings.`
              : l.error_code === 'ERROR' ? `${l.institution_name} didn’t sync because of a problem in this app, not at your bank. Press Sync to try again; if it keeps happening, see “If something goes wrong” in the setup guide.`
              : `${l.institution_name} didn’t sync (${l.error_code}).`
          }</p>
          {(l.status === 'login_required' || l.error_code === 'NEW_ACCOUNTS_AVAILABLE') && <button onClick={() => link(l.id)} disabled={busy}>{l.status === 'ok' ? 'Add' : 'Reconnect'}</button>}
        </div>
      ))}
      {loading.length > 0 && <p className="ui-note">Plaid is still loading history for {loading.map((l) => l.institution_name).join(', ')}. It fills in on its own; pull it sooner with Sync.</p>}
      {start?.redirectMissing && (
        <p className="ui-note">
          Some big banks (Chase, Capital One, Bank of America) sign you in on their own site. To use them from your phone, add
          {' '}<b className="select-all">{start.redirectMissing}</b>{' '}under Allowed redirect URIs in dashboard.plaid.com → Developers → API.
        </p>
      )}

      {has && groups.map((g, i) => (
        <section key={g.key} className="ui-section" style={{ animationDelay: `${(i + 1) * 50}ms` }}>
          <MLabel tone={DOT[g.key]} total={owed(g.key) ? `−${money(g.total)}` : mask(money(g.total))}>{g.label}</MLabel>
          <div className="ui-card">
            {g.accounts.map((a) => {
              const extra = owed(g.key) ? liabilityLine(liabilityFor(a)) : null
              return (
                <button key={a.id} className="ui-row-btn" onClick={() => openAccount(a.id)}>
                  <BankTile name={loginFor(a)?.institution_name ?? a.name} logo={loginFor(a)?.logo} color={loginFor(a)?.primary_color} fallback={DOT[g.key]} />
                  <div className="ui-row-main">
                    <p className="ui-row-name">{a.name}{a.mask ? <span className="ui-row-mask"> ··{a.mask}</span> : null}</p>
                    <p className="ui-row-sub">{extra ?? `${loginFor(a)?.institution_name ?? ''} · ${past ? (a.balance_at ? `As of ${a.balance_at.slice(5, 10).replace('-', '/')}` : 'No balance saved') : syncedLabel(loginFor(a)?.last_synced_at ?? null)}`}</p>
                  </div>
                  <span className="ui-row-amount">{owed(g.key) ? `${a.current_balance ? '−' : ''}${money(a.current_balance)}` : mask(money(a.current_balance))}</span>
                </button>
              )
            })}
          </div>
        </section>
      ))}

      {data && (
        <section className="ui-section">
          <button onClick={() => link(null)} disabled={busy} className="ui-primary gold">Add a bank account</button>
          {/* Trust copy before Link opens (CONV-008). */}
          <p className="ui-note mt-2 text-center">Connects instantly through Plaid. This app never sees your bank password, and you can disconnect any time in Settings.</p>
        </section>
      )}
    </MoneyPage>
  )
}

/** Where an OAuth bank sends the owner back: finishes Link with the same token, then returns to the list (OAUTH-003). */
export function MoneyOAuth() {
  const navigate = useNavigate()
  const toast = useToast()
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      try {
        if (hasPendingLink()) {
          const r = await resumeLink(window.location.href)
          if (r.linked) toast('Linked')
        }
      } catch (e) { toast(errText(e), { tone: 'error' }) }
      navigate('/money', { replace: true })
    })()
  }, [navigate, toast])
  return (
    <MoneyPage title="Linking">
      <MHero label="Linking your bank" value="One moment" sub="Plaid sends you back here; the first sync starts on its own." />
    </MoneyPage>
  )
}
