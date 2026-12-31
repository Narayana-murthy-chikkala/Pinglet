import {
  LayoutDashboard, Send, FileText, Megaphone, CalendarClock, AppWindow,
  KeyRound, BookOpen, Plug, ListOrdered, Cpu, ScrollText, BarChart3, Settings,
} from 'lucide-react'

export const dashboardNavigation = [
  { label: 'Overview', items: [{ title: 'Dashboard', path: '/dashboard', icon: LayoutDashboard }] },
  { label: 'Notification Management', items: [
    { title: 'Notifications', path: '/dashboard/notifications', icon: Send },
    { title: 'Templates', path: '/dashboard/templates', icon: FileText },
    { title: 'Campaigns', path: '/dashboard/campaigns', icon: Megaphone },
    { title: 'Scheduled Notifications', path: '/dashboard/scheduled', icon: CalendarClock },
  ] },
  { label: 'Developer', items: [
    { title: 'Applications', path: '/dashboard/applications', icon: AppWindow },
    { title: 'API Keys', path: '/dashboard/api-keys', icon: KeyRound },
    { title: 'API Documentation', path: '/dashboard/api-docs', icon: BookOpen },
  ] },
  { label: 'Infrastructure', items: [
    { title: 'Providers', path: '/dashboard/providers', icon: Plug },
    { title: 'Queues', path: '/dashboard/queues', icon: ListOrdered },
    { title: 'Workers', path: '/dashboard/workers', icon: Cpu },
    { title: 'Delivery Logs', path: '/dashboard/delivery-logs', icon: ScrollText },
  ] },
  { label: 'Insights', items: [{ title: 'Analytics', path: '/dashboard/analytics', icon: BarChart3 }] },
  { label: 'Account', items: [{ title: 'Settings', path: '/dashboard/settings', icon: Settings }] },
]

export const dashboardPages = dashboardNavigation.flatMap((group) => group.items)
