import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Menu, X, Bell, PanelLeftClose, PanelLeftOpen, ChevronDown, ChevronRight, Settings, LogOut } from 'lucide-react'
import { useDispatch, useSelector } from 'react-redux'
import { logout } from '../redux/slices/authSlice.js'

export function DashboardNavbar({ title, collapsed, mobileOpen, onToggleDesktop, onToggleMobile }) {
  const dispatch = useDispatch()
  const { user, loading } = useSelector((state) => state.auth)
  const [profileOpen, setProfileOpen] = useState(false)
  const profileRef = useRef(null)
  const profileButtonRef = useRef(null)
  const initials = user.fullName.trim().split(/\s+/).slice(0, 2).map((name) => name[0]).join('').toUpperCase()

  useEffect(() => {
    if (!profileOpen) return
    function closeOutside(event) {
      if (!profileRef.current?.contains(event.target)) setProfileOpen(false)
    }
    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        setProfileOpen(false)
        profileButtonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [profileOpen])

  return <header className="sticky top-0 z-10 flex h-20 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
    <div className="flex min-w-0 items-center gap-3">
      <button type="button" onClick={onToggleDesktop} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} aria-controls="desktop-sidebar" className="hidden size-9 shrink-0 place-items-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 lg:grid">{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</button>
      <button type="button" onClick={onToggleMobile} aria-label="Open sidebar" aria-expanded={mobileOpen} aria-controls="mobile-sidebar" className="grid size-9 shrink-0 place-items-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 lg:hidden"><Menu size={20} /></button>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-900">{title}</p>
        {title !== 'Dashboard' && <nav aria-label="Breadcrumb" className="mt-1 hidden items-center gap-1.5 text-xs text-slate-500 sm:flex"><Link to="/dashboard" className="rounded hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600">Dashboard</Link><ChevronRight size={12} aria-hidden="true" /><span aria-current="page" className="truncate">{title}</span></nav>}
      </div>
    </div>
    <div ref={profileRef} className="relative shrink-0" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setProfileOpen(false) }}>
      <button ref={profileButtonRef} type="button" aria-label={`Profile menu for ${user.fullName}`} aria-expanded={profileOpen} aria-controls="profile-options" onClick={() => setProfileOpen((open) => !open)} className="flex items-center gap-2.5 rounded-md p-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600">
        <span aria-hidden="true" className="grid size-8 place-items-center rounded-full border border-slate-200 bg-slate-50 text-xs font-semibold">{initials}</span><span className="hidden max-w-40 truncate sm:block">{user.fullName}</span><ChevronDown size={15} aria-hidden="true" />
      </button>
      {profileOpen && <div id="profile-options" className="absolute right-0 top-full mt-2 w-60 rounded-md border border-slate-200 bg-white p-1.5" aria-label="Profile options">
        <div className="border-b border-slate-100 px-3 py-2.5"><p className="truncate text-sm font-semibold text-slate-900">{user.fullName}</p><p className="mt-0.5 truncate text-xs text-slate-500">{user.email}</p></div>
        <Link to="/dashboard/settings" onClick={() => setProfileOpen(false)} className="mt-1 flex items-center gap-2.5 rounded px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"><Settings size={16} aria-hidden="true" />Account settings</Link>
        <button type="button" disabled={loading} onClick={() => dispatch(logout())} className="flex w-full items-center gap-2.5 rounded px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60"><LogOut size={16} aria-hidden="true" />{loading ? 'Signing out…' : 'Log out'}</button>
      </div>}
    </div>
  </header>
}

const links = [
  ['Features', '#features'],
  ['How it works', '#how-it-works'],
  ['Developers', '#developers'],
]

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <header className="sticky top-0 z-20 border-b border-[var(--color-border)] bg-white/95 backdrop-blur">
      <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5" aria-label="Main navigation">
        <a href="#home" className="flex items-center gap-2 font-semibold tracking-tight text-slate-900" onClick={() => setMenuOpen(false)}>
          <span className="grid size-8 place-items-center rounded-md bg-blue-600 text-white"><Bell size={17} strokeWidth={2.4} /></span>
          NotifyHub
        </a>
        <div className="hidden items-center gap-8 md:flex">
          <a href="#home" className="nav-link">Home</a>
          {links.map(([label, href]) => <a className="nav-link" href={href} key={href}>{label}</a>)}
        </div>
        <div className="hidden items-center gap-3 md:flex">
          <Link to="/login" className="nav-link px-3 py-2">Log in</Link>
          <Link to="/register" className="button-primary">Get started</Link>
        </div>
        <button className="grid size-10 place-items-center rounded-md text-slate-700 hover:bg-slate-100 md:hidden" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X size={21} /> : <Menu size={21} />}
        </button>
      </nav>
      {menuOpen && <div className="border-t border-[var(--color-border)] bg-white px-5 py-4 md:hidden">
        <div className="mx-auto flex max-w-6xl flex-col gap-1">
          <a href="#home" className="mobile-link" onClick={() => setMenuOpen(false)}>Home</a>
          {links.map(([label, href]) => <a className="mobile-link" href={href} key={href} onClick={() => setMenuOpen(false)}>{label}</a>)}
          <div className="mt-3 flex gap-3 border-t border-slate-100 pt-4">
            <Link to="/login" className="button-secondary flex-1" onClick={() => setMenuOpen(false)}>Log in</Link>
            <Link to="/register" className="button-primary flex-1" onClick={() => setMenuOpen(false)}>Get started</Link>
          </div>
        </div>
      </div>}
    </header>
  )
}
