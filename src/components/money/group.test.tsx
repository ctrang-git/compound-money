import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MGroup } from './ui'

describe('MGroup', () => {
  it('keeps archived rows folded until asked, then folds them back', () => {
    render(<MGroup title="Trips" hidden={[<p key="a">Old trip</p>, <p key="b">Older trip</p>]} hiddenLabel="closed"><p>Live trip</p></MGroup>)
    expect(screen.getByText('Trips')).toBeTruthy()
    expect(screen.getByText('Live trip')).toBeTruthy()
    expect(screen.queryByText('Old trip')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Show closed \(2\)/ }))
    expect(screen.getByText('Old trip')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Hide closed/ }))
    expect(screen.queryByText('Old trip')).toBeNull()
  })
  it('shows no button when nothing is archived', () => {
    render(<MGroup title="Spending Funds"><p>Fund</p></MGroup>)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
