// The apps inside the life app, in their fixed switching order (life-app
// overview → Navigation). Each has its own tab bar; holding the tab bar and
// sliding picks an app.

export type IconName = 'sun' | 'checklist' | 'books' | 'dumbbell' | 'chart' | 'list' | 'clock' | 'fork' | 'target' | 'wallet' | 'trend' | 'star' | 'calendar' | 'stack' | 'tray'

export interface Tab {
  root: string
  label: string
  icon: IconName
  /** Whether this tab is the current one; defaults to "the path starts with root". */
  match?: (pathname: string) => boolean
}

export interface App {
  id: string
  name: string
  home: string
  tabs: Tab[]
  /** Whether the capture button sits beside the tabs (Brain only; switch to it to capture). */
  capture: boolean
}

const WORKOUT_TABS = ['/workouts/progress', '/workouts/exercises', '/workouts/history']
/** Every Tasks screen that isn't Today, Upcoming or Inbox belongs to the Areas tab (lists, area and project pages). */
const TASKS_AREAS = ['/tasks/areas', '/tasks/area/', '/tasks/project/', '/tasks/anytime', '/tasks/someday', '/tasks/waiting', '/tasks/logbook']

export function buildApps({ workouts, food = false, money = false }: { workouts: boolean; food?: boolean; money?: boolean }): App[] {
  const out: App[] = [{
    id: 'brain',
    name: 'Brain',
    home: '/today',
    capture: true,
    tabs: [
      { root: '/today', label: 'Today', icon: 'sun' },
      { root: '/library', label: 'Library', icon: 'books' },
    ],
  }, {
    // Tasks slice 1b (T2): its own app, right after Brain.
    id: 'tasks',
    name: 'Tasks',
    home: '/tasks',
    capture: false,
    tabs: [
      { root: '/tasks', label: 'Today', icon: 'star', match: (p) => p === '/tasks' },
      { root: '/tasks/upcoming', label: 'Upcoming', icon: 'calendar' },
      { root: '/tasks/areas', label: 'Areas', icon: 'stack', match: (p) => TASKS_AREAS.some((t) => p.startsWith(t)) },
      { root: '/tasks/inbox', label: 'Inbox', icon: 'tray' },
    ],
  }]
  if (workouts) out.push({
    id: 'workouts',
    name: 'Workouts',
    home: '/workouts',
    capture: false,
    tabs: [
      // The Workout tab owns every workout screen that isn't another tab (active, routine, settings).
      { root: '/workouts', label: 'Workout', icon: 'dumbbell', match: (p) => p.startsWith('/workouts') && !WORKOUT_TABS.some((t) => p.startsWith(t)) },
      { root: '/workouts/progress', label: 'Progress', icon: 'chart' },
      { root: '/workouts/exercises', label: 'Exercises', icon: 'list' },
      { root: '/workouts/history', label: 'History', icon: 'clock' },
    ],
  })
  if (food) out.push({
    id: 'food',
    name: 'Food',
    home: '/food',
    capture: false,
    tabs: [
      { root: '/food', label: 'Today', icon: 'fork', match: (p) => p === '/food' },
      { root: '/food/library', label: 'Library', icon: 'list' },
      { root: '/food/progress', label: 'Progress', icon: 'chart' },
      { root: '/food/targets', label: 'Targets', icon: 'target' },
    ],
  })
  if (money) out.push({
    id: 'money',
    name: 'Money',
    home: '/money',
    capture: false,
    tabs: [
      // Net worth owns /money itself and the OAuth return; the other tabs own their own paths.
      { root: '/money', label: 'Net worth', icon: 'wallet', match: (p) => p === '/money' || p.startsWith('/money/oauth') },
      { root: '/money/investments', label: 'Investments', icon: 'trend' },
      { root: '/money/spending', label: 'Spending', icon: 'chart' },
      { root: '/money/goals', label: 'Plan', icon: 'target' },
    ],
  })
  return out
}

// ---- Desktop ---------------------------------------------------------------
// The desktop shows the same apps on a rail, and each app's tabs in the bar
// across the top. Brain gains the Graph there (the phone reaches it from a
// document); Tasks has none, because its own sidebar lists every list.

export interface DeskTab { root: string; label: string; match?: (pathname: string) => boolean }

const DESK_LABEL: Record<string, string> = { '/workouts': 'Overview' }

export function deskTabs(app: App): DeskTab[] {
  if (app.id === 'tasks') return []
  const tabs: DeskTab[] = app.tabs.map((t) => ({ root: t.root, label: DESK_LABEL[t.root] ?? t.label, match: t.match }))
  if (app.id === 'brain') tabs.push({ root: '/graph', label: 'Graph' })
  return tabs
}

export const deskTabMatches = (tab: DeskTab, pathname: string) => (tab.match ? tab.match(pathname) : pathname.startsWith(tab.root))

// ---- Theme (ui-system PR 1) -------------------------------------------------
// Every app is dark on the phone, on a base tinted ~5% (page) to ~8% (cards) with
// its accent; Money keeps its exact navy. Real hexes, not color-mix, because the
// status bar's theme-color needs one.

export type AppId = 'brain' | 'tasks' | 'workouts' | 'food' | 'money'

export interface Theme {
  page: string
  card: string
  sheet: string
  tile: string
  line: string
  hero: string
  accent: string
  /** Text and icons on a solid accent fill. */
  onAccent: string
  /** The hero's big number (and selected chips): champagne in Money, the accent elsewhere. */
  heroValue: string
  /** Any other variables an app sets for itself. */
  extra?: Record<string, string>
}

const tinted = (page: string, card: string, sheet: string, tile: string, line: string, from: string, to: string, accent: string): Theme =>
  ({ page, card, sheet, tile, line, hero: `linear-gradient(145deg, ${from} 0%, ${to} 100%)`, accent, onAccent: page, heroValue: accent })

export const THEMES: Record<AppId, Theme> = {
  brain: tinted('#0F0F18', '#1C1B29', '#181723', '#282638', '#2C2A3E', '#1B1A28', '#2A2A42', '#8B7CF6'),
  tasks: tinted('#0A1315', '#142224', '#111D1F', '#1D3032', '#203537', '#132224', '#1B3839', '#2DD4BF'),
  workouts: tinted('#14100E', '#251D1A', '#1F1916', '#342925', '#3A2D29', '#241C19', '#3C2D24', '#FB923C'),
  food: tinted('#0A1010', '#141D1C', '#111918', '#1D2927', '#202D2B', '#131C1B', '#1C2C29', '#2E8B57'),
  money: {
    page: '#0b0f17', card: '#141a26', sheet: '#111723', tile: '#1c2333', line: '#1f2738',
    hero: 'linear-gradient(145deg, #121a30 0%, #18233f 55%, #1f2d52 100%)',
    accent: '#5b8cff', onAccent: '#ffffff', heroValue: '#efd9a0',
    extra: {
      '--sidebar': 'rgba(14, 19, 29, 0.86)',
      '--label': 'rgba(255, 255, 255, 0.9)',
      '--label-2': 'rgba(232, 236, 244, 0.55)',
      '--label-3': 'rgba(232, 236, 244, 0.28)',
      '--separator': 'rgba(255, 255, 255, 0.08)',
      '--fill': 'rgba(120, 130, 150, 0.22)',
      // What Money showed before on the (dark) phone, so it stays pixel-identical.
      '--list': '#000000',
      '--grouped': '#1c1c1e',
      '--cash': '#5b8cff',
      '--investments': '#a78bfa',
      '--credit': '#f472b6',
      '--other': '#fb923c',
    },
  },
}

const soft = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

/** The CSS variables for an app's theme; put them on an element with the ui-theme class. */
export function appTheme(id: string): Record<string, string> {
  const t = THEMES[id as AppId] ?? THEMES.brain
  return {
    '--window': t.page,
    '--list': t.page,
    '--grouped': t.card,
    '--card': t.card,
    '--sheet': t.sheet,
    '--tile': t.tile,
    '--line': t.line,
    '--hero': t.hero,
    '--accent': t.accent,
    '--accent-soft': soft(t.accent, 0.18),
    '--on-accent': t.onAccent,
    '--hero-value': t.heroValue,
    ...t.extra,
  }
}

export const tabMatches = (tab: Tab, pathname: string) => (tab.match ? tab.match(pathname) : pathname.startsWith(tab.root))

/** The app a screen belongs to. Screens no app claims (a thought, the graph) belong to the first. */
export function appIndexFor(apps: App[], pathname: string): number {
  const i = apps.findIndex((a) => a.tabs.some((t) => tabMatches(t, pathname)))
  return i < 0 ? 0 : i
}

/** Every tab root: these have no "back". */
export const isTabRoot = (apps: App[], pathname: string) => apps.some((a) => a.tabs.some((t) => t.root === pathname))

export const STOP_PX = 50

/** Which app a slide of dx points at: one stop per STOP_PX from where the hold began, clamped (no wraparound). */
export function stopFor(start: number, dx: number, count: number, step = STOP_PX): number {
  return Math.min(count - 1, Math.max(0, start + Math.round(dx / step)))
}

// Each app remembers its last screen; the app opens to the last app used.

const LAST_KEY = 'ob-apps-last'

interface Last { app: string; screens: Record<string, string> }

export function readLast(storage: Pick<Storage, 'getItem'> | null): Last {
  try {
    const v = JSON.parse(storage?.getItem(LAST_KEY) ?? 'null')
    if (v && typeof v.app === 'string' && v.screens && typeof v.screens === 'object') return v
  } catch { /* private mode or bad data */ }
  return { app: '', screens: {} }
}

export function rememberScreen(storage: Pick<Storage, 'getItem' | 'setItem'> | null, app: string, screen: string) {
  const last = readLast(storage)
  last.app = app
  last.screens[app] = screen
  try { storage?.setItem(LAST_KEY, JSON.stringify(last)) } catch { /* ignore */ }
}

/** Where switching to an app lands: its last screen if that still belongs to it, else its home. */
export function screenFor(apps: App[], index: number, last: Last): string {
  const app = apps[index]
  const s = last.screens[app.id]
  return s && appIndexFor(apps, s.split('?')[0]) === index ? s : app.home
}

/** Where a cold launch lands. */
export function launchScreen(apps: App[], last: Last): string {
  const i = apps.findIndex((a) => a.id === last.app)
  return screenFor(apps, i < 0 ? 0 : i, last)
}

export const safeStorage = (): Storage | null => { try { return window.localStorage } catch { return null } }
