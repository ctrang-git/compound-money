/**
 * Where "back" goes when there's no history to pop (a cold launch straight into
 * a pushed page). Null on the tab roots, which have nowhere to go back to.
 */
export function parentOf(pathname: string, search: string): string | null {
  const roots = ['/money', '/money/investments', '/money/spending', '/money/goals']
  if (roots.includes(pathname) && !search) return null
  if (pathname.startsWith('/money/spending/')) return '/money/spending'
  if (pathname === '/money/settings') return '/money'
  if (roots.includes(pathname)) return pathname
  return null
}
