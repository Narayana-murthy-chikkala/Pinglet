import { Link, Route, Routes } from 'react-router-dom'
import Landing from './pages/Landing.jsx'
import Login from './pages/Login.jsx'
import Register from './pages/Register.jsx'
import { useEffect } from 'react'
import { useDispatch } from 'react-redux'
import { initializeSession } from './redux/slices/authSlice.js'
import ProtectedRoute from './components/ProtectedRoute.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Applications from './pages/Applications.jsx'
import ApiKeys from './pages/ApiKeys.jsx'
import DashboardLayout from './layouts/DashboardLayout.jsx'
import DashboardPlaceholder from './pages/DashboardPlaceholder.jsx'
import { dashboardPages } from './config/dashboardNavigation.js'

const implementedDashboardPages = { applications: Applications, 'api-keys': ApiKeys }

function RoutePlaceholder({ title }) {
  return <main className="grid min-h-screen place-items-center px-5"><div className="text-center"><h1 className="text-2xl font-semibold text-slate-900">{title}</h1><p className="mt-2 text-sm text-slate-600">This page will be available in a later step.</p><Link className="mt-5 inline-block text-sm font-medium text-blue-700 hover:text-blue-800" to="/">Return to NotifyHub</Link></div></main>
}

function App() {
  const dispatch = useDispatch()
  useEffect(() => { dispatch(initializeSession()) }, [dispatch])
  return <Routes>
    <Route path="/" element={<Landing />} />
    <Route element={<ProtectedRoute guestOnly />}>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
    </Route>
    <Route element={<ProtectedRoute />}>
      <Route path="/dashboard" element={<DashboardLayout />}>
        <Route index element={<Dashboard />} />
        {dashboardPages.filter((page) => page.path !== '/dashboard').map((page) => {
          const path = page.path.slice('/dashboard/'.length)
          const Page = implementedDashboardPages[path]
          const element = Page ? <Page /> : <DashboardPlaceholder title={page.title} />
          return <Route key={page.path} path={path} element={element} />
        })}
        <Route path="*" element={<DashboardPlaceholder title="Page not found" />} />
      </Route>
    </Route>
    <Route path="*" element={<RoutePlaceholder title="Page not found" />} />
  </Routes>
}

export default App
