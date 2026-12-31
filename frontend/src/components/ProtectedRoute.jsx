import { useSelector } from 'react-redux'
import { Navigate, Outlet } from 'react-router-dom'

export default function ProtectedRoute({ guestOnly = false }) {
  const { status, initialized, initializing } = useSelector((state) => state.auth)
  if (!initialized || initializing) {
    return <main className="grid min-h-screen place-items-center"><p role="status" className="text-sm text-slate-600">Checking your session…</p></main>
  }
  const authenticated = status === 'authenticated'
  if (guestOnly && authenticated) return <Navigate to="/dashboard" replace />
  if (!guestOnly && !authenticated) return <Navigate to="/login" replace />
  return <Outlet />
}
