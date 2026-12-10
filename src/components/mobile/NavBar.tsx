import { useCallback, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { parentOf } from '@/lib/nav'

/** Pop the stack; with no history (cold launch into a page) go to the parent instead. */
export function useBack() {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const parent = parentOf(pathname, search)
  const back = useCallback(() => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else if (parent) navigate(parent, { replace: true })
  }, [navigate, parent])
  return parent ? back : null
}

export const BackChevron = () => (
  <svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 2 2 10l8 8" />
  </svg>
)

/** iOS navigation bar for pushed pages: back on the left, title centred, actions right. */
export function NavBar({ backLabel, title, right }: { backLabel?: string; title?: ReactNode; right?: ReactNode }) {
  const back = useBack()
  return (
    <header className="vibrancy hairline-b pt-safe z-10 shrink-0">
      <div className="grid h-11 grid-cols-[1fr_auto_1fr] items-center px-2">
        <div className="min-w-0">
          {back && (
            <button onClick={back} className="flex h-11 max-w-full items-center gap-1.5 pr-2 pl-1 text-[17px] text-accent">
              <BackChevron />
              <span className="truncate">{backLabel ?? 'Back'}</span>
            </button>
          )}
        </div>
        <h1 className="max-w-[52vw] truncate text-center text-[17px] font-semibold">{title}</h1>
        <div className="flex min-w-0 items-center justify-end gap-3 pr-2 text-[17px] text-accent">{right}</div>
      </div>
    </header>
  )
}
