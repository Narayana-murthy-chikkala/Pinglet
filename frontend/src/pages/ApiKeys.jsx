import { useEffect, useRef, useState } from 'react'
import { nanoid } from '@reduxjs/toolkit'
import { useDispatch, useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight, KeyRound, Plus, Search } from 'lucide-react'
import ApiKeyDialog from '../components/apiKeys/ApiKeyDialog.jsx'
import ApiKeyTable from '../components/apiKeys/ApiKeyTable.jsx'
import { applicationLabel, keyStatusLabels } from '../components/apiKeys/apiKeyDisplay.js'
import { inputClass } from '../components/applications/applicationDisplay.js'
import { apiKeyOperationStarted, apiKeyOperationFinished, loadApiKeys, resetApiKeyOperation } from '../redux/slices/apiKeySlice.js'
import apiKeyService, { apiKeyError } from '../services/apiKeyService.js'
import applicationService from '../services/applicationService.js'

const defaultQuery = { applicationId: '', page: 1, limit: 20, search: '', sortOrder: 'desc' }

async function loadApplicationOptions(signal) {
  const options = new Map()
  let page = 1
  let totalPages
  do {
    const result = await applicationService.list({ page, limit: 100, sortBy: 'name', sortOrder: 'asc' }, signal)
    for (const application of result.applications) options.set(application.id, application)
    totalPages = result.pagination.totalPages
    page += 1
  } while (page <= totalPages)
  return [...options.values()]
}

function Filters({ applications, query, search, onSearch, onChange }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="min-w-0">
        <label htmlFor="key-filter-application" className="mb-1.5 block text-sm font-medium text-slate-700">Application</label>
        <select id="key-filter-application" className={inputClass} value={query.applicationId}
          onChange={(event) => onChange({ applicationId: event.target.value })}>
          {applications.map((application) => (
            <option key={application.id} value={application.id}>{applicationLabel(application)}</option>
          ))}
        </select>
      </div>
      <div className="min-w-0">
        <label htmlFor="key-filter-search" className="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <div className="relative">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500" />
          <input id="key-filter-search" type="search" maxLength={120} placeholder="Search by key name"
            value={search} onChange={(event) => onSearch(event.target.value)} className={inputClass + ' pl-9'} />
        </div>
      </div>
      <div>
        <label htmlFor="key-filter-status" className="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="key-filter-status" className={inputClass} value={query.status ?? ''}
          onChange={(event) => onChange({ status: event.target.value || undefined })}>
          <option value="">All statuses</option>
          {Object.entries(keyStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="key-filter-sort" className="mb-1.5 block text-sm font-medium text-slate-700">Sort by</label>
        <select id="key-filter-sort" className={inputClass} value={query.sortOrder}
          onChange={(event) => onChange({ sortOrder: event.target.value })}>
          <option value="desc">Newest first</option>
          <option value="asc">Oldest first</option>
        </select>
      </div>
    </div>
  )
}

function Pagination({ pagination, onPage }) {
  const { page, limit, total, totalPages } = pagination
  return (
    <nav aria-label="API key pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <p>Showing {(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total} API keys</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page === 1}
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

function LoadError({ title, message, onRetry }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-900">{title}</h2>
      <p role="alert" className="mt-2 text-sm text-red-700">{message}</p>
      <button type="button" className="button-secondary mt-4" onClick={onRetry}>Retry</button>
    </div>
  )
}

export default function ApiKeys() {
  const dispatch = useDispatch()
  const list = useSelector((state) => state.apiKeys)
  const [catalog, setCatalog] = useState(null)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(defaultQuery)
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [notice, setNotice] = useState('')
  const pendingOperation = useRef(null)
  const application = catalog?.applications?.find(({ id }) => id === query.applicationId)
  const waitingForSearch = search.trim() !== query.search
  const busy = list.operation.status === 'pending'

  useEffect(() => {
    const controller = new AbortController()
    loadApplicationOptions(controller.signal).then(
      (applications) => {
        if (controller.signal.aborted) return
        setCatalog({ applications })
        setQuery((current) => {
          if (applications.some(({ id }) => id === current.applicationId)) return current
          const selected = applications.find(({ isActive }) => isActive) ?? applications[0]
          return { ...current, applicationId: selected?.id ?? '', page: 1 }
        })
      },
      (error) => { if (!controller.signal.aborted) setCatalog({ error: apiKeyError(error) }) },
    )
    return () => controller.abort()
  }, [catalogAttempt])

  useEffect(() => {
    if (!waitingForSearch) return
    const timer = setTimeout(() => {
      setQuery((current) => ({ ...current, search: search.trim(), page: 1 }))
    }, 300)
    return () => clearTimeout(timer)
  }, [search, waitingForSearch])

  useEffect(() => {
    if (!application || waitingForSearch) return
    const request = dispatch(loadApiKeys(query))
    let current = true
    request.then((result) => {
      if (!current || !loadApiKeys.fulfilled.match(result)) return
      const { page, totalPages } = result.payload.pagination
      const lastPage = Math.max(1, totalPages)
      if (page > lastPage) setQuery((previous) => ({ ...previous, page: lastPage }))
    })
    return () => {
      current = false
      request.abort()
    }
  }, [application, dispatch, query, reload, waitingForSearch])

  useEffect(() => () => {
    const operation = pendingOperation.current
    if (!operation) return
    operation.controller.abort()
    dispatch(apiKeyOperationFinished({ requestId: operation.requestId, status: 'idle' }))
  }, [dispatch])

  function openDialog(values) {
    dispatch(resetApiKeyOperation())
    setNotice('')
    setDialog({ ...values, application })
  }

  async function runOperation(operation, onSuccess) {
    if (pendingOperation.current) return
    const controller = new AbortController()
    const requestId = nanoid()
    pendingOperation.current = { controller, requestId }
    dispatch(apiKeyOperationStarted(requestId))
    try {
      const result = await operation(controller.signal)
      if (controller.signal.aborted) return
      onSuccess(result)
      dispatch(apiKeyOperationFinished({ requestId, status: 'succeeded' }))
    } catch (error) {
      if (!controller.signal.aborted) {
        dispatch(apiKeyOperationFinished({ requestId, status: 'failed', error: apiKeyError(error) }))
      }
    } finally {
      pendingOperation.current = null
    }
  }

  function generateKey(selected, values) {
    return runOperation((signal) => apiKeyService.create(selected.id, values, signal), ({ key, apiKey }) => {
      setDialog({ kind: 'reveal', secret: key, application: selected, expiresAt: apiKey.expiresAt })
      setNotice('API key generated.')
      setQuery((current) => ({ ...current, applicationId: selected.id, page: 1 }))
      setReload((value) => value + 1)
    })
  }

  function revokeKey(selected, keyId) {
    return runOperation((signal) => apiKeyService.revoke(selected.id, keyId, signal), () => {
      setDialog(null)
      setNotice('API key revoked.')
      setReload((value) => value + 1)
    })
  }

  const loading = waitingForSearch || list.query !== query || ['idle', 'pending'].includes(list.status)
  const filtered = Boolean(query.search || query.status)

  return (
    <section aria-labelledby="api-keys-heading">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 id="api-keys-heading" className="text-2xl font-semibold tracking-tight text-slate-900">API Keys</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">Generate and manage credentials for your applications.</p>
        </div>
        <button type="button" className="button-primary disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!application?.isActive} onClick={() => openDialog({ kind: 'generate' })}>
          <Plus size={17} aria-hidden="true" /> Generate API key
        </button>
      </div>

      {!catalog && <p role="status" className="text-sm text-slate-600">Loading applications…</p>}
      {catalog?.error && <LoadError title="Could not load applications" message={catalog.error} onRetry={() => {
        setCatalog(null)
        setCatalogAttempt((value) => value + 1)
      }} />}
      {catalog?.applications?.length === 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">No applications yet</h2>
          <p className="mt-2 text-sm text-slate-600">Register an application before generating an API key.</p>
          <Link className="button-secondary mt-4" to="/dashboard/applications">Go to Applications</Link>
        </div>
      )}
      {application && (
        <>
          <Filters applications={catalog.applications} query={query} search={search} onSearch={setSearch}
            onChange={(filters) => setQuery((current) => ({ ...current, ...filters, page: 1 }))} />
          {!application.isActive && <p className="mt-3 text-sm text-slate-600">Activate this application before generating new keys.</p>}
          {notice && <p role="status" className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
          <div className="mt-5">
            {loading ? (
              <p role="status" className="rounded-lg border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-600">Loading API keys…</p>
            ) : list.status === 'failed' ? (
              <LoadError title="Could not load API keys" message={list.error} onRetry={() => setReload((value) => value + 1)} />
            ) : list.records.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white px-5 py-10 text-center">
                <KeyRound size={22} aria-hidden="true" className="mx-auto mb-3 text-slate-500" />
                <h2 className="font-semibold text-slate-900">{filtered ? 'No matching API keys' : 'No API keys yet'}</h2>
                <p className="mt-2 text-sm text-slate-600">
                  {filtered ? 'Try a different search or clear the filters.' : 'This application has no API keys.'}
                </p>
                {filtered ? (
                  <button type="button" className="button-secondary mt-4" onClick={() => {
                    setSearch('')
                    setQuery((current) => ({ ...current, search: '', status: undefined, page: 1 }))
                  }}>Clear filters</button>
                ) : application.isActive && (
                  <button type="button" className="button-secondary mt-4" onClick={() => openDialog({ kind: 'generate' })}>Generate API key</button>
                )}
              </div>
            ) : (
              <>
                <ApiKeyTable records={list.records} application={application}
                  onView={(key) => openDialog({ kind: 'details', keyId: key.id })}
                  onRevoke={(key) => openDialog({ kind: 'revoke', keyId: key.id, name: key.name })} />
                <Pagination pagination={list.pagination} onPage={(page) => setQuery((current) => ({ ...current, page }))} />
              </>
            )}
          </div>
        </>
      )}
      {dialog && <ApiKeyDialog key={dialog.kind} dialog={dialog} applications={catalog.applications}
        busy={busy} failure={list.operation.error} onClose={() => setDialog(null)}
        onGenerate={generateKey} onRevoke={revokeKey} />}
    </section>
  )
}
