import { useOutlet, useLocation, useNavigate } from 'react-router'
import { cn } from '@/lib/cn'
import { useScrollLock } from '@/lib/scrollLock'
import { ChartIcon, TargetIcon, TrendIcon, WalletIcon } from './icons'

/** Money's four tabs. Net worth owns /money itself, the OAuth return and Settings. */
export const TABS = [
  { root: '/money', label: 'Net worth', Icon: WalletIcon, match: (p: string) => p === '/money' || p.startsWith('/money/oauth') || p.startsWith('/money/settings') },
  { root: '/money/investments', label: 'Investments', Icon: TrendIcon, match: (p: string) => p.startsWith('/money/investments') },
  { root: '/money/spending', label: 'Spending', Icon: ChartIcon, match: (p: string) => p.startsWith('/money/spending') },
  { root: '/money/goals', label: 'Plan', Icon: TargetIcon, match: (p: string) => p.startsWith('/money/goals') },
]

/**
 * The phone layout: one page above a tab bar. On a wider screen the same column sits
 * in the middle of the window. The tab bar is the column's last child rather than
 * position:fixed, so it stays at the bottom of the home-screen app on iOS.
 */
export function Shell() {
  const outlet = useOutlet()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  useScrollLock(true)
  return (
    <div className="ui-theme mx-auto flex h-full max-w-[560px] flex-col overflow-hidden bg-window" data-app="money">
      <main className="relative flex min-h-0 flex-1 overflow-hidden">{outlet}</main>
      <nav className="hide-with-keyboard vibrancy relative z-30 shrink-0 select-none" style={{ boxShadow: 'inset 0 0.5px 0 var(--separator)', paddingBottom: 'max(env(safe-area-inset-bottom), 8px)' }}>
        <div className="flex h-[var(--tabbar-h)] items-center px-2">
          {TABS.map(({ root, label, Icon, match }) => {
            const active = match(pathname)
            return (
              <button
                key={root}
                onClick={() => navigate(root)}
                aria-current={active ? 'page' : undefined}
                className={cn('press-icon flex h-full flex-1 flex-col items-center justify-center gap-0.5', active ? 'text-accent' : 'text-label-2')}
              >
                <Icon width={25} height={25} strokeWidth={active ? 2 : 1.7} />
                <span className="text-[10.5px] font-medium">{label}</span>
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
