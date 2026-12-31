import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { login } from '../redux/slices/authSlice.js'
import { ArrowLeft, Bell, Eye, EyeOff, Mail } from 'lucide-react'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function Login() {
  const dispatch = useDispatch()
  const location = useLocation()
  const { loading, error } = useSelector((state) => state.auth)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    if (loading) return
    setNotice('')

    const nextErrors = {}
    if (!email.trim()) {
      nextErrors.email = 'Enter your email address.'
    } else if (!emailPattern.test(email.trim())) {
      nextErrors.email = 'Enter a valid email address.'
    }
    if (!password) nextErrors.password = 'Enter your password.'

    setErrors(nextErrors)
    if (Object.keys(nextErrors).length === 0) {
      const result = await dispatch(login({ email, password, rememberMe }))
      if (login.rejected.match(result)) setErrors(result.payload?.fields || {})
    }
  }

  function updateEmail(value) {
    setEmail(value)
    if (errors.email) setErrors((current) => ({ ...current, email: '' }))
  }

  function updatePassword(value) {
    setPassword(value)
    if (errors.password) setErrors((current) => ({ ...current, password: '' }))
  }

  return (
    <main className="grid min-h-screen bg-white md:grid-cols-2">
      <section className="flex min-h-screen flex-col px-6 py-6 sm:px-10 lg:px-16">
        <Link to="/" className="flex w-fit items-center gap-2 font-semibold tracking-tight text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600">
          <span className="grid size-8 place-items-center rounded-md bg-blue-600 text-white"><Bell size={17} strokeWidth={2.4} /></span>
          NotifyHub
        </Link>

        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <Link to="/" className="mb-8 inline-flex w-fit items-center gap-2 text-sm text-slate-500 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600">
            <ArrowLeft size={16} /> Back to home
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-950">Welcome back</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">Sign in to continue managing your notifications.</p>
          {location.state?.registered && <p role="status" className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Your account has been created. Sign in to continue.</p>}

          <form className="mt-8 space-y-5" onSubmit={handleSubmit} noValidate>
            <div>
              <label htmlFor="email" className="mb-2 block text-sm font-medium text-slate-800">Email address</label>
              <div className={`flex items-center gap-2 rounded-md border bg-white px-3 focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-1 ${errors.email ? 'border-red-500' : 'border-slate-300'}`}>
                <Mail size={17} className="shrink-0 text-slate-400" aria-hidden="true" />
                <input id="email" name="email" type="email" autoComplete="email" value={email} onChange={(event) => updateEmail(event.target.value)} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : undefined} className="min-h-11 w-full border-0 bg-transparent py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400" placeholder="you@example.com" />
              </div>
              {errors.email && <p id="email-error" className="mt-1.5 text-sm text-red-700" role="alert">{errors.email}</p>}
            </div>

            <div>
              <label htmlFor="password" className="mb-2 block text-sm font-medium text-slate-800">Password</label>
              <div className={`flex items-center rounded-md border bg-white focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-1 ${errors.password ? 'border-red-500' : 'border-slate-300'}`}>
                <input id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => updatePassword(event.target.value)} aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-error' : undefined} className="min-h-11 w-full bg-transparent px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400" placeholder="Enter your password" />
                <button type="button" onClick={() => setShowPassword((visible) => !visible)} className="mr-1 grid size-9 shrink-0 place-items-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {errors.password && <p id="password-error" className="mt-1.5 text-sm text-red-700" role="alert">{errors.password}</p>}
            </div>

            <div className="flex items-center justify-between gap-3 text-sm">
              <label className="inline-flex items-center gap-2 text-slate-600">
                <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} className="size-4 rounded border-slate-300 accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" />
                Remember me
              </label>
              <button type="button" onClick={() => setNotice('Password reset is not available yet. Please contact your workspace administrator when authentication is set up.')} className="font-medium text-blue-700 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">Forgot password?</button>
            </div>

            {notice && <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm leading-5 text-blue-900" role="status">{notice}</p>}
            {error?.message && <p role="alert" className="text-sm text-red-700">{error.message}</p>}

            <button type="submit" disabled={loading} className="button-primary min-h-11 w-full disabled:cursor-wait disabled:opacity-60">{loading ? 'Signing in…' : 'Sign in'}</button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-600">Don&apos;t have an account? <Link to="/register" className="font-semibold text-blue-700 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">Sign up</Link></p>
        </div>
      </section>

      <aside className="relative hidden flex-col justify-between border-l border-slate-200 bg-slate-50 p-10 lg:p-16 md:flex">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-500"><span className="size-2 rounded-full bg-blue-600" />One platform, every channel</div>
        <div className="mx-auto max-w-md py-12">
          <div className="mb-7 grid size-12 place-items-center rounded-lg border border-slate-200 bg-white text-blue-700"><Bell size={22} /></div>
          <h2 className="text-3xl font-semibold leading-tight tracking-tight text-slate-900">Keep every important message moving.</h2>
          <p className="mt-4 text-base leading-7 text-slate-600">NotifyHub brings email, SMS, push, and in-app notifications together through a unified API, with tools to manage delivery from one place.</p>
          <div className="mt-8 border-t border-slate-200 pt-5 text-sm text-slate-500">Built for teams creating connected product experiences.</div>
        </div>
        <p className="text-xs text-slate-500">NotifyHub · Multi-channel notifications</p>
      </aside>
    </main>
  )
}
