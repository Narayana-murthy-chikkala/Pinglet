import { useState } from 'react'
import { Activity, Bell, Check, CheckCheck, Clock3, Code2, Copy, Mail, MessageSquare, RefreshCw, Send, Server, Smartphone, Workflow } from 'lucide-react'

const channels = [
  { icon: Mail, name: 'Email', description: 'Send transactional and product updates to inboxes.' },
  { icon: MessageSquare, name: 'SMS', description: 'Reach people directly with concise text messages.' },
  { icon: Smartphone, name: 'Push notifications', description: 'Bring timely updates to mobile and web devices.' },
  { icon: Bell, name: 'In-app notifications', description: 'Keep important messages inside your product.' },
]

const features = [
  { icon: Workflow, title: 'Unified notification API', description: 'One consistent interface for every supported channel.' },
  { icon: Server, title: 'Reliable message queuing', description: 'Queue notification work for dependable processing.' },
  { icon: RefreshCw, title: 'Retries and failover', description: 'Retry transient delivery failures and support provider failover.' },
  { icon: Activity, title: 'Real-time delivery tracking', description: 'Follow delivery state changes as they happen.' },
  { icon: Code2, title: 'Distributed workers', description: 'Process channel workloads with scalable worker services.' },
  { icon: Clock3, title: 'Notification scheduling', description: 'Prepare messages to be sent at a chosen time.' },
  { icon: Mail, title: 'Reusable templates', description: 'Keep message content consistent across your app.' },
  { icon: CheckCheck, title: 'Delivery analytics', description: 'Review delivery outcomes across your notifications.' },
]

const requestCode = `const response = await fetch('https://api.notifyhub.dev/v1/notifications', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer YOUR_API_KEY',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    channel: 'email',
    to: 'alex@example.com',
    template: 'welcome',
    data: { name: 'Alex' },
  }),
});

const notification = await response.json();`

function SectionHeading({ eyebrow, title, description }) {
  return <div className="mx-auto mb-12 max-w-2xl text-center">
    <p className="mb-3 text-sm font-semibold text-blue-700">{eyebrow}</p>
    <h2 className="text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">{title}</h2>
    <p className="mt-4 text-base leading-7 text-slate-600">{description}</p>
  </div>
}

export function HeroSection() {
  return <section id="home" className="scroll-mt-20 border-b border-slate-200 bg-white">
    <div className="mx-auto grid max-w-6xl items-center gap-14 px-5 py-20 md:grid-cols-[1.05fr_.95fr] md:py-28">
      <div>
        <p className="mb-5 text-sm font-semibold text-blue-700">A clearer way to deliver updates</p>
        <h1 className="max-w-xl text-4xl font-semibold leading-tight tracking-tight text-slate-950 sm:text-5xl">One API. Every Notification Channel.</h1>
        <p className="mt-6 max-w-xl text-lg leading-8 text-slate-600">Send, manage, and monitor email, SMS, push, and in-app notifications through one developer-friendly platform.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a href="/register" className="button-primary px-5 py-3">Get started <Send size={16} /></a>
          <a href="#features" className="button-secondary px-5 py-3">Explore features</a>
        </div>
        <p className="mt-5 text-sm text-slate-500">A unified foundation for the messages your product sends.</p>
      </div>
      <DeliveryDiagram />
    </div>
  </section>
}

function DeliveryDiagram() {
  const destinations = [{ icon: Mail, label: 'Email' }, { icon: MessageSquare, label: 'SMS' }, { icon: Smartphone, label: 'Push' }, { icon: Bell, label: 'In-app' }]
  return <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 sm:p-7" aria-label="A single API request routes to email, SMS, push, and in-app channels">
    <div className="mb-5 flex items-center justify-between text-xs font-medium text-slate-500"><span>NOTIFICATION FLOW</span><span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-500" />Unified API</span></div>
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-md bg-blue-50 text-blue-700"><Code2 size={18} /></span><div><p className="text-sm font-semibold text-slate-800">API request</p><p className="mt-0.5 font-mono text-xs text-slate-500">POST /v1/notifications</p></div><span className="ml-auto rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">ACCEPTED</span></div>
    </div>
    <div className="mx-auto h-6 w-px bg-slate-300" /><div className="mb-3 flex items-center justify-center gap-2 text-xs text-slate-500"><span className="h-px w-7 bg-slate-300" /><span className="rounded-full border border-slate-200 bg-white px-3 py-1.5">Route by channel</span><span className="h-px w-7 bg-slate-300" /></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{destinations.map(({ icon: Icon, label }) => <div key={label} className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-3 text-sm font-medium text-slate-700"><Icon size={16} className="text-blue-700" />{label}</div>)}</div>
  </div>
}

export function ChannelsSection() {
  return <section className="section-wrap"><SectionHeading eyebrow="CHANNELS" title="One place for every message" description="Choose the right channel for each update while keeping your integration consistent." />
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{channels.map(({ icon: Icon, name, description }) => <article key={name} className="rounded-lg border border-slate-200 bg-white p-5"><span className="mb-5 grid size-10 place-items-center rounded-md bg-blue-50 text-blue-700"><Icon size={19} /></span><h3 className="font-semibold text-slate-900">{name}</h3><p className="mt-2 text-sm leading-6 text-slate-600">{description}</p></article>)}</div>
  </section>
}

export function FeaturesSection() {
  return <section id="features" className="section-wrap scroll-mt-20 border-y border-slate-200 bg-white"><SectionHeading eyebrow="PLATFORM CAPABILITIES" title="Built for notification workflows" description="The building blocks to send messages, handle delivery work, and understand outcomes." />
    <div className="grid gap-x-8 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">{features.map(({ icon: Icon, title, description }) => <article key={title} className="flex gap-3"><span className="mt-0.5 text-blue-700"><Icon size={19} /></span><div><h3 className="text-sm font-semibold text-slate-900">{title}</h3><p className="mt-2 text-sm leading-6 text-slate-600">{description}</p></div></article>)}</div>
  </section>
}

export function HowItWorksSection() {
  const steps = ['Register your application', 'Generate an API key', 'Send a notification request', 'Track notification delivery']
  return <section id="how-it-works" className="section-wrap scroll-mt-20"><SectionHeading eyebrow="HOW IT WORKS" title="From integration to delivery" description="A straightforward workflow to connect an application and send its first message." />
    <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{steps.map((step, index) => <li key={step} className="border-t border-slate-300 pt-4"><span className="text-sm font-semibold text-blue-700">0{index + 1}</span><h3 className="mt-3 font-semibold text-slate-900">{step}</h3></li>)}</ol>
  </section>
}

export function DeveloperSection() {
  const [copied, setCopied] = useState(false)
  async function copyRequest() {
    try {
      await navigator.clipboard.writeText(requestCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  return <section id="developers" className="section-wrap scroll-mt-20 border-y border-slate-200 bg-white"><SectionHeading eyebrow="FOR DEVELOPERS" title="A familiar request shape" description="A preview of how an application could submit a notification. The API is illustrative and is not connected to a live backend." />
    <div className="mx-auto grid max-w-5xl overflow-hidden rounded-lg border border-slate-200 lg:grid-cols-[1.35fr_.65fr]">
      <div className="min-w-0 bg-slate-950 text-slate-100"><div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><span className="text-xs font-medium text-slate-300">JavaScript · API preview</span><button onClick={copyRequest} className="inline-flex items-center gap-2 rounded px-2 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-white" aria-label="Copy JavaScript API request">{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy'}</button></div><pre className="overflow-x-auto p-4 text-xs leading-6 sm:p-5"><code>{requestCode}</code></pre></div>
      <div className="border-t border-slate-200 bg-slate-50 p-5 lg:border-l lg:border-t-0"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Illustrative response</p><pre className="mt-4 overflow-x-auto rounded-md border border-slate-200 bg-white p-4 text-xs leading-6 text-slate-700"><code>{`{
  "id": "ntf_example",
  "status": "queued",
  "channel": "email",
  "createdAt": "2025-01-15T10:30:00Z"
}`}</code></pre><p className="mt-4 text-xs leading-5 text-slate-500">Example only. Endpoint, fields, and response are subject to change.</p></div>
    </div>
  </section>
}

export function CallToActionSection() {
  return <section className="section-wrap"><div className="flex flex-col items-start justify-between gap-6 rounded-lg border border-slate-200 bg-white p-7 sm:flex-row sm:items-center sm:p-9"><div><h2 className="text-2xl font-semibold tracking-tight text-slate-900">Bring your notifications together.</h2><p className="mt-2 text-sm leading-6 text-slate-600">Start with a unified approach to your application messaging.</p></div><a href="/register" className="button-primary shrink-0 px-5 py-3">Get started <Send size={16} /></a></div></section>
}
