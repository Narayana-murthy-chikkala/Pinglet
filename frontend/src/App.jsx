import { Link, Route, Routes } from 'react-router-dom'
import Landing from './pages/Landing.jsx'
import Login from './pages/Login.jsx'
import Register from './pages/Register.jsx'
import { useEffect } from 'react'
import { useDispatch } from 'react-redux'
import { initializeSession } from './redux/slices/authSlice.js'
import ProtectedRoute from './components/ProtectedRoute.jsx'
import Dashboard from './pages/Dashboard.jsx'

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
      <Route path="/dashboard" element={<Dashboard />} />
    </Route>
    <Route path="*" element={<RoutePlaceholder title="Page not found" />} />
  </Routes>
}

export default App
