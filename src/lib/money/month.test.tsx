import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { getMoneyMonth, resetMoneyMonth, setMoneyMonth, useMoneyMonth, currentMonth } from './month'
import { shiftMonth } from './spending'

function Tab({ name }: { name: string }) {
  const { month } = useMoneyMonth()
  return <p>{name}: {month}</p>
}

afterEach(() => { resetMoneyMonth(); vi.useRealTimers() })

describe('the shared Money month', () => {
  it('starts at the current month', () => {
    expect(getMoneyMonth()).toBe(currentMonth())
  })

  it('is one value across tabs: changing it on one changes it on the others', () => {
    render(<><Tab name="Spending" /><Tab name="Goals" /></>)
    const prev = shiftMonth(currentMonth(), -1)
    act(() => setMoneyMonth(prev))
    expect(screen.getByText(`Spending: ${prev}`)).toBeTruthy()
    expect(screen.getByText(`Goals: ${prev}`)).toBeTruthy()
  })

  it('never goes past the current month', () => {
    setMoneyMonth(shiftMonth(currentMonth(), 3))
    expect(getMoneyMonth()).toBe(currentMonth())
  })

  it('resets to the current month on opening the app again (back after an hour away)', () => {
    vi.useFakeTimers()
    setMoneyMonth(shiftMonth(currentMonth(), -2))
    const vis = vi.spyOn(document, 'visibilityState', 'get')
    vis.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(10 * 60_000)
    vis.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'))
    expect(getMoneyMonth()).toBe(shiftMonth(currentMonth(), -2)) // ten minutes: kept
    vis.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(61 * 60_000)
    vis.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'))
    expect(getMoneyMonth()).toBe(currentMonth())
    vis.mockRestore()
  })
})
