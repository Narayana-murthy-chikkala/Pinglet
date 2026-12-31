import { useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { AppWindow, ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react'
import ApplicationDialog from '../components/applications/ApplicationDialog.jsx'
import ApplicationTable from '../components/applications/ApplicationTable.jsx'
import { environmentLabels, inputClass } from '../components/applications/applicationDisplay.js'
import { loadApplications, resetApplicationMutation, saveApplication } from '../redux/slices/applicationSlice.js'

const defaultQuery = { page: 1, limit: 20, search: '', sortBy: 'createdAt', sortOrder: 'desc' }

function ApplicationFilters({ search, onSearch, query, onChange }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="min-w-0">
        <label htmlFor="application-search" className="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <div className="relative">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500" />
          <input id="application-search" type="search" maxLength={120} placeholder="Search by name"
            value={search} onChange={(event) => onSearch(event.target.value)} className={inputClass + ' pl-9'} />
        </div>
      </div>
      <div>
        <label htmlFor="application-environment-filter" className="mb-1.5 block text-sm font-medium text-slate-700">Environment</label>
        <select id="application-environment-filter" className={inputClass} value={query.environment ?? ''}
          onChange={(event) => onChange({ environment: event.target.value || undefined })}>
          <option value="">All environments</option>
          {Object.entries(environmentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="application-status-filter" className="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="application-status-filter" className={inputClass} value={query.isActive ?? ''}
          onChange={(event) => onChange({ isActive: event.target.value || undefined })}>
          <option value="">All statuses</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </select>
      </div>
      <div>
        <label htmlFor="application-sort" className="mb-1.5 block text-sm font-medium text-slate-700">Sort by</label>
        <select id="application-sort" className={inputClass} value={[query.sortBy, query.sortOrder].join(':')}
          onChange={(event) => {
            const [sortBy, sortOrder] = event.target.value.split(':')
            onChange({ sortBy, sortOrder })
          }}>
          <option value="createdAt:desc">Newest first</option>
          <option value="createdAt:asc">Oldest first</option>
          <option value="name:asc">Name A–Z</option>
          <option value="name:desc">Name Z–A</option>
        </select>
      </div>
    </div>
  )
}

function ApplicationPagination({ pagination, onPage }) {
  const { page, limit, total, totalPages } = pagination
  return (
    <nav aria-label="Applications pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <p>Showing {(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total} applications</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1}
          className="button-secondary disabled:cursor-not-allowed disabled:opacity-50">
          <ChevronLeft size={16} aria-hidden="true" /> Previous
        </button>
        <span className="px-1">Page {page} of {totalPages}</span>
        <button type="button" onClick={() => onPage(page + 1)} disabled={page >= totalPages}
          className="button-secondary disabled:cursor-not-allowed disabled:opacity-50">
          Next <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </nav>
  )
}

export default function Applications() {
  const dispatch = useDispatch()
  const list = useSelector((state) => state.applications)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(defaultQuery)
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [notice, setNotice] = useState('')
  const waitingForSearch = search.trim() !== query.search
  const busy = list.mutation.status === 'pending'

  useEffect(() => {
    if (!waitingForSearch) return
    const timer = setTimeout(() => {
      setQuery((current) => ({ ...current, search: search.trim(), page: 1 }))
    }, 300)
    return () => clearTimeout(timer)
  }, [search, waitingForSearch])

  useEffect(() => {
    if (waitingForSearch) return
    const request = dispatch(loadApplications(query))
    let current = true
    request.then((result) => {
      if (!current || !loadApplications.fulfilled.match(result)) return
      const { page, totalPages } = result.payload.pagination
      const lastPage = Math.max(1, totalPages)
      if (page > lastPage) setQuery((previous) => ({ ...previous, page: lastPage }))
    })
    return () => {
      current = false
      request.abort()
    }
  }, [dispatch, query, reload, waitingForSearch])

  function openDialog(action, application) {
    dispatch(resetApplicationMutation())
    setNotice('')
    setDialog({ action, application })
  }

  async function handleSave(values) {
    const { action, application } = dialog
    const result = await dispatch(saveApplication({ action, id: application?.id, values }))
    if (!saveApplication.fulfilled.match(result)) return

    if (action === 'create') setNotice('Application created.')
    if (action === 'edit') setNotice('Application updated.')
    if (action === 'status') setNotice(values.isActive ? 'Application activated.' : 'Application deactivated.')
    setDialog(null)
    if (action === 'create') setQuery((current) => ({ ...current, page: 1 }))
    setReload((value) => value + 1)
  }

  const loading = waitingForSearch || list.query !== query || list.status === 'idle' || list.status === 'pending'
  const failed = !loading && list.status === 'failed'
  const empty = !loading && !failed && list.records.length === 0
  const filtered = Boolean(query.search || query.environment || query.isActive)

  return (
    <section aria-labelledby="applications-heading">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 id="applications-heading" className="text-2xl font-semibold tracking-tight text-slate-900">Applications</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">Manage the applications you use to send notifications through NotifyHub.</p>
        </div>
        <button type="button" className="button-primary" onClick={() => openDialog('create')}>
          <Plus size={17} aria-hidden="true" /> Create application
        </button>
      </div>

      <ApplicationFilters search={search} onSearch={setSearch} query={query}
        onChange={(filters) => setQuery((current) => ({ ...current, ...filters, page: 1 }))} />

      {notice && <p role="status" className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

      <div className="mt-5" aria-busy={loading}>
        {loading && <p role="status" className="rounded-lg border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-600">Loading applications…</p>}
        {failed && (
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="font-semibold text-slate-900">Could not load applications</h2>
            <p role="alert" className="mt-2 text-sm text-red-700">{list.error?.message || 'Please try again.'}</p>
            <button type="button" className="button-secondary mt-4" onClick={() => setReload((value) => value + 1)}>Retry</button>
          </div>
        )}
        {empty && (
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-10 text-center">
            <AppWindow size={22} aria-hidden="true" className="mx-auto mb-3 text-slate-500" />
            <h2 className="font-semibold text-slate-900">{filtered ? 'No matching applications' : 'No applications yet'}</h2>
            <p className="mt-2 text-sm text-slate-600">
              {filtered ? 'Try a different search or clear the filters.' : 'Create an application to register a project with NotifyHub.'}
            </p>
            {filtered ? (
              <button type="button" className="button-secondary mt-4" onClick={() => {
                setSearch('')
                setQuery((current) => ({ ...current, page: 1, search: '', environment: undefined, isActive: undefined }))
              }}>Clear filters</button>
            ) : (
              <button type="button" className="button-secondary mt-4" onClick={() => openDialog('create')}>Create application</button>
            )}
          </div>
        )}
        {!loading && !failed && !empty && (
          <>
            <ApplicationTable records={list.records} onAction={openDialog} />
            <ApplicationPagination pagination={list.pagination} onPage={(page) => setQuery((current) => ({ ...current, page }))} />
          </>
        )}
      </div>

      {dialog && <ApplicationDialog dialog={dialog} busy={busy} failure={list.mutation.error}
        onClose={() => setDialog(null)} onSave={handleSave} />}
    </section>
  )
}
