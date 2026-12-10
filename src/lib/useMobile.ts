// Compound Money is a phone app: every screen uses the phone layout, and on a
// wider window the same column sits in the middle (components/Shell.tsx).
// Compound's desktop layouts are still in components/money/desktop for later.

export const isMobileNow = () => true

export function useIsMobile(): boolean {
  return true
}
