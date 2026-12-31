import { Link } from 'react-router-dom'
import { Bell } from 'lucide-react'
import Navbar from '../components/Navbar.jsx'
import { CallToActionSection, ChannelsSection, DeveloperSection, FeaturesSection, HeroSection, HowItWorksSection } from '../components/LandingSections.jsx'

function Footer() {
  return <footer className="border-t border-slate-200 bg-white">
    <div className="mx-auto flex max-w-6xl flex-col gap-7 px-5 py-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-sm"><a href="#home" className="flex w-fit items-center gap-2 font-semibold text-slate-900"><span className="grid size-7 place-items-center rounded bg-blue-600 text-white"><Bell size={15} /></span>NotifyHub</a><p className="mt-3 text-sm leading-6 text-slate-600">A unified platform to send, manage, and monitor application notifications.</p></div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600"><a className="hover:text-blue-700" href="#features">Features</a><a className="hover:text-blue-700" href="#how-it-works">How it works</a><a className="hover:text-blue-700" href="#developers">Developers</a><Link className="hover:text-blue-700" to="/login">Log in</Link></div>
      <p className="text-xs text-slate-500">© 2026 NotifyHub</p>
    </div>
  </footer>
}

export default function Landing() {
  return <><Navbar /><main><HeroSection /><ChannelsSection /><FeaturesSection /><HowItWorksSection /><DeveloperSection /><CallToActionSection /></main><Footer /></>
}
