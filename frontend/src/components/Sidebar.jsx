import { NavLink, Link } from 'react-router-dom'
import { Bell, X } from 'lucide-react'
import { dashboardNavigation } from '../config/dashboardNavigation.js'

export default function Sidebar({ collapsed = false, mobile = false, onClose, onNavigate }) {
  return <aside className="flex h-full flex-col bg-white">
    <div className={`flex h-20 shrink-0 items-center border-b border-slate-200 ${collapsed ? 'justify-center' : 'justify-between px-5'}`}>
      <Link to="/dashboard" onClick={onNavigate} aria-label="NotifyHub dashboard" className="flex items-center gap-2.5 rounded font-semibold tracking-tight text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-blue-600 text-white"><Bell size={17} strokeWidth={2.4} /></span>
        {!collapsed && <span>NotifyHub</span>}
      </Link>
      {mobile && <button type="button" aria-label="Close sidebar" onClick={onClose} className="grid size-9 place-items-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"><X size={20} /></button>}
    </div>
    <nav aria-label="Dashboard navigation" className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
      {dashboardNavigation.map((group, index) => <section key={group.label} aria-label={group.label} className={index ? 'mt-4 border-t border-slate-100 pt-4' : ''}>
        {!collapsed && <h2 className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.label}</h2>}
        <ul className="space-y-1">
          {group.items.map(({ title, path, icon: Icon }) => <li key={path}>
            <NavLink to={path} end onClick={onNavigate} aria-label={title} title={collapsed ? title : undefined} className={({ isActive }) => `flex min-h-10 items-center rounded-md text-sm focus-visible:outline-2 focus-visible:outline-blue-600 ${collapsed ? 'justify-center' : 'gap-3 px-3'} ${isActive ? 'bg-blue-50 font-semibold text-blue-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}>
              <Icon size={18} className="shrink-0" aria-hidden="true" />
              {!collapsed && <span>{title}</span>}
            </NavLink>
          </li>)}
        </ul>
      </section>)}
    </nav>
  </aside>
}
