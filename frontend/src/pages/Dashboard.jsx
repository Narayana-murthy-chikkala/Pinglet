import { useDispatch, useSelector } from 'react-redux'
import { logout } from '../redux/slices/authSlice.js'

export default function Dashboard() {
  const dispatch = useDispatch()
  const { user, loading } = useSelector((state) => state.auth)
  return <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-6 px-6">
    <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Welcome, {user.fullName}</h1>
    <button type="button" className="button-primary w-fit disabled:cursor-wait disabled:opacity-60" disabled={loading} onClick={() => dispatch(logout())}>{loading ? 'Signing out…' : 'Log out'}</button>
  </main>
}
