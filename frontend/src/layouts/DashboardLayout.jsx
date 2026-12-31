import { useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from '../components/Sidebar.jsx'
import { DashboardNavbar } from '../components/Navbar.jsx'
import { dashboardPages } from '../config/dashboardNavigation.js'

export default function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const dialogRef = useRef(null)
  const { pathname } = useLocation()
  const currentPage = dashboardPages.find((page) => page.path === pathname.replace(/\/+$/, ''))

  useEffect(() => {
    const dialog = dialogRef.current
    if (mobileOpen && !dialog.open) dialog.showModal()
    if (!mobileOpen && dialog.open) dialog.close()
    if (!mobileOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [mobileOpen])

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)')
    const closeOnDesktop = () => { if (desktop.matches) setMobileOpen(false) }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  return <div className="flex min-h-dvh bg-slate-50">
    <a href="#dashboard-content" className="sr-only z-50 rounded bg-white p-3 text-sm text-blue-700 focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
    <div id="desktop-sidebar" className={`sticky top-0 hidden h-dvh shrink-0 border-r border-slate-200 lg:block ${collapsed ? 'w-20' : 'w-64'}`}>
      <Sidebar collapsed={collapsed} />
    </div>
    <dialog ref={dialogRef} id="mobile-sidebar" aria-label="Workspace navigation" onCancel={() => setMobileOpen(false)} onClose={() => setMobileOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) setMobileOpen(false) }} className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[calc(100%-2rem)] border-0 p-0 backdrop:bg-slate-950/30">
      <Sidebar mobile onClose={() => setMobileOpen(false)} onNavigate={() => setMobileOpen(false)} />
    </dialog>
    <div className="min-w-0 flex-1">
      <DashboardNavbar title={currentPage?.title || 'Page not found'} collapsed={collapsed} mobileOpen={mobileOpen} onToggleDesktop={() => setCollapsed((value) => !value)} onToggleMobile={() => setMobileOpen(true)} />
      <main id="dashboard-content" tabIndex={-1} className="mx-auto w-full max-w-6xl px-5 py-8 outline-none sm:px-6 lg:px-8 lg:py-10"><Outlet /></main>
    </div>
  </div>
}
