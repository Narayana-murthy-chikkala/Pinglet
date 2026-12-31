import { useSelector } from 'react-redux'

export default function Dashboard() {
  const user = useSelector((state) => state.auth.user)
  return <section>
    <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Welcome, {user.fullName}</h1>
    <p className="mt-3 text-sm leading-6 text-slate-600">Dashboard features are not yet available. Use the sidebar to explore your workspace.</p>
  </section>
}
