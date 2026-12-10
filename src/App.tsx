import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router'
import { ErrorScreen } from './components/ErrorScreen'
import { Gate } from './components/Gate'
import { Shell } from './components/Shell'
import { ToastProvider } from './components/Toast'
import { SheetRoot } from './components/SheetRoot'
import { UpdatePrompt } from './components/UpdatePrompt'
import { MoneyOAuth, NetWorthView } from './components/money/NetWorthView'
import { SpendingView } from './components/money/SpendingView'
import { CategoriesView } from './components/money/CategoriesView'
import { GoalsView } from './components/money/GoalsView'
import { InvestmentsView } from './components/money/InvestmentsView'
import { SettingsView } from './components/money/SettingsView'

function Root() {
  return (
    <ToastProvider>
      <Gate>
        <Shell />
        <SheetRoot />
        <UpdatePrompt />
      </Gate>
    </ToastProvider>
  )
}

const pages: RouteObject[] = [
  { index: true, element: <Navigate to="/money" replace /> },
  { path: 'money', element: <NetWorthView /> },
  { path: 'money/oauth', element: <MoneyOAuth /> },
  { path: 'money/settings', element: <SettingsView /> },
  { path: 'money/spending', element: <SpendingView /> },
  { path: 'money/spending/categories', element: <CategoriesView /> },
  { path: 'money/investments', element: <InvestmentsView /> },
  { path: 'money/goals', element: <GoalsView /> },
  { path: '*', element: <Navigate to="/money" replace /> },
]

const router = createBrowserRouter([{ path: '/', element: <Root />, errorElement: <ErrorScreen />, children: pages }])

export default function App() {
  return <RouterProvider router={router} />
}
