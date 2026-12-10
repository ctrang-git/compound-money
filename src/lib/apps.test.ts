import { describe, expect, it } from 'vitest'
import { appIndexFor, buildApps, deskTabMatches, deskTabs, isTabRoot, launchScreen, readLast, rememberScreen, screenFor, stopFor, tabMatches } from './apps'

const apps = buildApps({ workouts: true })
const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('apps', () => {
  it('keeps the fixed order and drops Workouts when it is off', () => {
    expect(apps.map((a) => a.id)).toEqual(['brain', 'tasks', 'workouts'])
    expect(buildApps({ workouts: false }).map((a) => a.id)).toEqual(['brain', 'tasks'])
    expect(buildApps({ workouts: true, food: true, money: true }).map((a) => a.id)).toEqual(['brain', 'tasks', 'workouts', 'food', 'money'])
    expect(apps.map((a) => a.capture)).toEqual([true, false, false])
  })
  it('Brain keeps Today and Library; Tasks has Today, Upcoming, Areas and Inbox (slice 1b)', () => {
    expect(apps[0].tabs.map((t) => t.label)).toEqual(['Today', 'Library'])
    expect(apps[1].tabs.map((t) => t.root)).toEqual(['/tasks', '/tasks/upcoming', '/tasks/areas', '/tasks/inbox'])
    const [today, upcoming, areas] = apps[1].tabs
    expect(tabMatches(today, '/tasks')).toBe(true)
    expect(tabMatches(today, '/tasks/upcoming')).toBe(false)
    expect(tabMatches(upcoming, '/tasks/upcoming')).toBe(true)
    for (const p of ['/tasks/areas', '/tasks/area/a1', '/tasks/project/p1', '/tasks/anytime', '/tasks/someday', '/tasks/waiting', '/tasks/logbook']) {
      expect(tabMatches(areas, p)).toBe(true)
      expect(appIndexFor(apps, p)).toBe(1)
    }
    expect(appIndexFor(apps, '/today')).toBe(0)
  })
  it('puts each screen in its app', () => {
    expect(appIndexFor(apps, '/library/projects/x')).toBe(0)
    expect(appIndexFor(apps, '/workouts/active')).toBe(2)
    expect(appIndexFor(apps, '/workouts/history')).toBe(2)
    expect(appIndexFor(apps, '/thought/abc')).toBe(0)
  })
  it('lights the Workout tab for workout screens that are not other tabs', () => {
    const [workout, progress] = apps[2].tabs
    expect(tabMatches(workout, '/workouts/routine/1')).toBe(true)
    expect(tabMatches(workout, '/workouts/progress')).toBe(false)
    expect(tabMatches(progress, '/workouts/progress')).toBe(true)
  })
  it('knows the tab roots', () => {
    expect(isTabRoot(apps, '/workouts/history')).toBe(true)
    expect(isTabRoot(apps, '/workouts/active')).toBe(false)
  })
  it('steps one app per stop from where the hold began, without wrapping', () => {
    expect(stopFor(0, 20, 3)).toBe(0)
    expect(stopFor(0, 30, 3)).toBe(1)
    expect(stopFor(0, 110, 3)).toBe(2)
    expect(stopFor(0, 400, 3)).toBe(2)
    expect(stopFor(1, -60, 3)).toBe(0)
    expect(stopFor(0, -200, 3)).toBe(0)
  })
  it('returns to the last screen of each app, and launches into the last app', () => {
    const s = memory()
    expect(launchScreen(apps, readLast(s))).toBe('/today')
    rememberScreen(s, 'brain', '/library?f=projects')
    rememberScreen(s, 'workouts', '/workouts/routine/1')
    const last = readLast(s)
    expect(screenFor(apps, 0, last)).toBe('/library?f=projects')
    expect(launchScreen(apps, last)).toBe('/workouts/routine/1')
  })
  it('falls back to home when the remembered screen is gone or bad', () => {
    expect(screenFor(apps, 2, { app: 'workouts', screens: { workouts: '/today' } })).toBe('/workouts')
    const s = memory()
    s.setItem('ob-apps-last', '{not json')
    expect(launchScreen(apps, readLast(s))).toBe('/today')
  })
})

describe('desktop tabs', () => {
  const all = buildApps({ workouts: true, food: true, money: true })
  const of = (id: string) => deskTabs(all.find((a) => a.id === id)!)

  it('Brain gains the Graph; Tasks has none (its sidebar lists every list)', () => {
    expect(of('brain').map((t) => t.label)).toEqual(['Today', 'Library', 'Graph'])
    expect(of('tasks')).toEqual([])
  })

  it('Workouts opens on Overview, and the other apps keep the phone\'s tabs', () => {
    expect(of('workouts').map((t) => t.label)).toEqual(['Overview', 'Progress', 'Exercises', 'History'])
    expect(of('money').map((t) => t.label)).toEqual(['Net worth', 'Investments', 'Spending', 'Plan'])
  })

  it('matches a tab the way the phone does', () => {
    const on = (id: string, path: string) => of(id).filter((t) => deskTabMatches(t, path)).map((t) => t.label)
    expect(on('workouts', '/workouts/routine/abc')).toEqual(['Overview'])
    expect(on('workouts', '/workouts/history/abc')).toEqual(['History'])
    expect(on('brain', '/graph')).toEqual(['Graph'])
    expect(on('money', '/money/spending/categories')).toEqual(['Spending'])
  })
})
