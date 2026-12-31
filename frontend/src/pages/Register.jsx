import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useDispatch } from 'react-redux'
import authService from '../services/authService.js'
import { authenticationError } from '../services/api.js'
import { clearAuthError } from '../redux/slices/authSlice.js'
import { ArrowLeft, Bell, Eye, EyeOff, UserRound } from 'lucide-react'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function getPasswordStrength(password) {
  if (!password) return { score: 0, label: 'Not set' }
  const variety = [/[a-z]/.test(password), /[A-Z]/.test(password), /\d/.test(password), /[^A-Za-z0-9]/.test(password)].filter(Boolean).length
  const score = Math.min(4, (password.length >= 8 ? 1 : 0) + (password.length >= 12 ? 1 : 0) + (variety >= 2 ? 1 : 0) + (variety >= 3 ? 1 : 0))
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong']
  return { score, label: labels[score] }
}

function PasswordField({ id, label, value, onChange, visible, onToggle, error, autoComplete }) {
  const errorId = `${id}-error`
  return <div>
    <label htmlFor={id} className="mb-2 block text-sm font-medium text-slate-800">{label}</label>
    <div className={`flex items-center rounded-md border bg-white focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-1 ${error ? 'border-red-500' : 'border-slate-300'}`}>
      <input id={id} name={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} className="min-h-11 w-full bg-transparent px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400" placeholder={label} />
      <button type="button" onClick={onToggle} className="mr-1 grid size-9 shrink-0 place-items-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600" aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={visible}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </div>
    {error && <p id={errorId} className="mt-1.5 text-sm text-red-700" role="alert">{error}</p>}
  </div>
}

export default function Register() {
  const navigate = useNavigate()
  const dispatch = useDispatch()
  const [loading, setLoading] = useState(false)
  const [serverError, setServerError] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState('')
  const strength = getPasswordStrength(password)

  async function handleSubmit(event) {
    event.preventDefault()
    if (loading) return
    setNotice('')
    setServerError('')

    const nextErrors = {}
    if (!fullName.trim()) nextErrors.fullName = 'Enter your full name.'
    if (!email.trim()) nextErrors.email = 'Enter your email address.'
    else if (!emailPattern.test(email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!password) nextErrors.password = 'Create a password.'
    else if (password.length < 8) nextErrors.password = 'Use at least 8 characters.'
    if (!confirmPassword) nextErrors.confirmPassword = 'Confirm your password.'
    else if (password !== confirmPassword) nextErrors.confirmPassword = 'Passwords do not match.'
    if (!acceptedTerms) nextErrors.terms = 'Accept the terms to continue.'

    setErrors(nextErrors)
    if (Object.keys(nextErrors).length === 0) {
      setLoading(true)
      try {
        await authService.register({ fullName, email, password })
        dispatch(clearAuthError())
        navigate('/login', { replace: true, state: { registered: true } })
      } catch (error) {
        const failure = authenticationError(error)
        setErrors(failure.fields)
        setServerError(failure.message)
      } finally {
        setLoading(false)
      }
    }
  }

  function clearError(field) {
    if (errors[field]) setErrors((current) => ({ ...current, [field]: '' }))
  }

  return <main className="grid min-h-screen bg-white md:grid-cols-2">
    <section className="flex min-h-screen flex-col px-6 py-6 sm:px-10 lg:px-16">
      <Link to="/" className="flex w-fit items-center gap-2 font-semibold tracking-tight text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"><span className="grid size-8 place-items-center rounded-md bg-blue-600 text-white"><Bell size={17} strokeWidth={2.4} /></span>NotifyHub</Link>
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
        <Link to="/" className="mb-6 inline-flex w-fit items-center gap-2 text-sm text-slate-500 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"><ArrowLeft size={16} /> Back to home</Link>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">Create your account</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">Set up your NotifyHub account to bring your notifications together.</p>

        <form className="mt-7 space-y-4" onSubmit={handleSubmit} noValidate>
          <div>
            <label htmlFor="fullName" className="mb-2 block text-sm font-medium text-slate-800">Full name</label>
            <div className={`flex items-center gap-2 rounded-md border bg-white px-3 focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-1 ${errors.fullName ? 'border-red-500' : 'border-slate-300'}`}><UserRound size={17} className="shrink-0 text-slate-400" aria-hidden="true" /><input id="fullName" name="fullName" type="text" autoComplete="name" value={fullName} onChange={(event) => { setFullName(event.target.value); clearError('fullName') }} aria-invalid={Boolean(errors.fullName)} aria-describedby={errors.fullName ? 'fullName-error' : undefined} className="min-h-11 w-full bg-transparent py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400" placeholder="Your name" /></div>
            {errors.fullName && <p id="fullName-error" className="mt-1.5 text-sm text-red-700" role="alert">{errors.fullName}</p>}
          </div>

          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium text-slate-800">Email address</label>
            <div className={`flex items-center rounded-md border bg-white px-3 focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-1 ${errors.email ? 'border-red-500' : 'border-slate-300'}`}><input id="email" name="email" type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); clearError('email') }} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : undefined} className="min-h-11 w-full bg-transparent py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400" placeholder="you@example.com" /></div>
            {errors.email && <p id="email-error" className="mt-1.5 text-sm text-red-700" role="alert">{errors.email}</p>}
          </div>

          <PasswordField id="password" label="Password" value={password} onChange={(value) => { setPassword(value); clearError('password') }} visible={showPassword} onToggle={() => setShowPassword((visible) => !visible)} error={errors.password} autoComplete="new-password" />
          <div aria-live="polite" className="-mt-2">
            <div className="flex gap-1" aria-hidden="true">{[1, 2, 3, 4].map((bar) => <span key={bar} className={`h-1 flex-1 rounded-full ${strength.score >= bar ? (strength.score < 2 ? 'bg-amber-500' : strength.score < 4 ? 'bg-blue-500' : 'bg-emerald-600') : 'bg-slate-200'}`} />)}</div>
            <p className="mt-1 text-xs text-slate-500">Password strength: <span className="font-medium text-slate-700">{strength.label}</span>. Use at least 8 characters.</p>
          </div>

          <PasswordField id="confirmPassword" label="Confirm password" value={confirmPassword} onChange={(value) => { setConfirmPassword(value); clearError('confirmPassword') }} visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((visible) => !visible)} error={errors.confirmPassword} autoComplete="new-password" />

          <div>
            <label className="flex items-start gap-2.5 text-sm leading-5 text-slate-600">
              <input type="checkbox" checked={acceptedTerms} onChange={(event) => { setAcceptedTerms(event.target.checked); clearError('terms') }} aria-invalid={Boolean(errors.terms)} aria-describedby={errors.terms ? 'terms-error' : undefined} className="mt-0.5 size-4 shrink-0 rounded border-slate-300 accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" />
              <span>I agree to the <a href="#terms" onClick={(event) => { event.preventDefault(); setNotice('Terms and Privacy Policy details will be available before registration is enabled.') }} className="font-medium text-blue-700 hover:text-blue-800">Terms</a> and <a href="#privacy" onClick={(event) => { event.preventDefault(); setNotice('Terms and Privacy Policy details will be available before registration is enabled.') }} className="font-medium text-blue-700 hover:text-blue-800">Privacy Policy</a>.</span>
            </label>
            {errors.terms && <p id="terms-error" className="mt-1.5 text-sm text-red-700" role="alert">{errors.terms}</p>}
          </div>

          {notice && <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm leading-5 text-blue-900" role="status">{notice}</p>}
          {serverError && <p role="alert" className="text-sm text-red-700">{serverError}</p>}
          <button type="submit" disabled={loading} className="button-primary min-h-11 w-full disabled:cursor-wait disabled:opacity-60">{loading ? 'Creating account…' : 'Create account'}</button>
        </form>
        <p className="mt-5 text-center text-sm text-slate-600">Already have an account? <Link to="/login" className="font-semibold text-blue-700 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">Sign in</Link></p>
      </div>
    </section>

    <aside className="relative hidden flex-col justify-between border-l border-slate-200 bg-slate-50 p-10 lg:p-16 md:flex">
      <div className="flex items-center gap-2 text-sm font-medium text-slate-500"><span className="size-2 rounded-full bg-blue-600" />One platform, every channel</div>
      <div className="mx-auto max-w-md py-12"><div className="mb-7 grid size-12 place-items-center rounded-lg border border-slate-200 bg-white text-blue-700"><Bell size={22} /></div><h2 className="text-3xl font-semibold leading-tight tracking-tight text-slate-900">Make every message part of one workflow.</h2><p className="mt-4 text-base leading-7 text-slate-600">Connect email, SMS, push, and in-app notifications through a unified API built for application messaging.</p><div className="mt-8 border-t border-slate-200 pt-5 text-sm text-slate-500">A shared foundation for your notification channels.</div></div>
      <p className="text-xs text-slate-500">NotifyHub · Multi-channel notifications</p>
    </aside>
  </main>
}
