import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { BottomSheet, SheetHeaderRow } from './BottomSheet'

// These pin the phone's sheets and headers; the desktop draws dialogs and an app bar instead.
vi.mock('@/lib/useMobile', () => ({ useIsMobile: () => true, isMobileNow: () => true }))

const open = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('BottomSheet', () => {
  it('half clamps to the half height; full and content do not', async () => {
    open(<>
      <BottomSheet open onClose={() => {}} size="half" label="Half"><p>a</p></BottomSheet>
      <BottomSheet open onClose={() => {}} size="full" label="Full"><p>b</p></BottomSheet>
    </>)
    expect((await screen.findByRole('dialog', { name: 'Half' })).style.maxHeight).toBe('var(--sheet-half)')
    expect(screen.getByRole('dialog', { name: 'Full' }).style.maxHeight).toBe('')
  })

  it('a close it starts slides out first, then tells the caller', async () => {
    const onClose = vi.fn()
    open(<BottomSheet open onClose={onClose} label="Sheet" header={<SheetHeaderRow title="T" onCancel action={<button>Save</button>} />}><p>body</p></BottomSheet>)
    await screen.findByRole('dialog', { name: 'Sheet' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).not.toHaveBeenCalled() // still sliding
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('Escape closes it', async () => {
    const onClose = vi.fn()
    open(<BottomSheet open onClose={onClose} label="Sheet"><p>body</p></BottomSheet>)
    await screen.findByRole('dialog', { name: 'Sheet' })
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})
