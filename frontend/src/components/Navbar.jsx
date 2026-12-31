import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Menu, X, Bell } from 'lucide-react'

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
