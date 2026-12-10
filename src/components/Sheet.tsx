import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { BottomSheet, SheetHeaderRow, type SheetSize } from './BottomSheet'

/**
 * The iOS bottom sheet for Food, Money and Workouts: BottomSheet with a
 * title row in its grab zone. `size` follows the touch-controls spec
 * (decision 2): half for looking at or acting on one thing, full for typing
 * or long lists.
 */
export function Sheet({ open, onClose, title, action, size, children, className }: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  /** A header button on the right (Save); adds Cancel on the left. */
  action?: ReactNode
  size: SheetSize
  children: ReactNode
  className?: string
}) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      size={size}
      className={className}
      label={typeof title === 'string' ? title : undefined}
      // The action sits in the header so the keyboard can never cover it (iOS sheets do the same).
      header={(title || action) ? <SheetHeaderRow title={title} onCancel={action ? true : undefined} action={action} /> : undefined}
    >
      {children}
    </BottomSheet>
  )
}

/** A full-width row button inside a sheet. */
export function SheetButton({ children, onClick, tone }: { children: ReactNode; onClick: () => void; tone?: 'red' | 'accent' }) {
  return (
    <button
      onClick={onClick}
      className={cn('hairline-b flex h-12 w-full items-center px-4 text-left text-[16px] active:bg-fill',
        tone === 'red' ? 'text-red' : tone === 'accent' ? 'text-accent' : '')}
    >
      {children}
    </button>
  )
}
