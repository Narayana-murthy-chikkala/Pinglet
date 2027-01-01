import { useEffect, useRef, useState } from 'react'
import { Copy, X } from 'lucide-react'
import apiKeyService, { apiKeyError } from '../../services/apiKeyService.js'
import { inputClass } from '../applications/applicationDisplay.js'
import { ApiKeyDate, ApiKeyStatus } from './ApiKeyTable.jsx'
import { applicationLabel } from './apiKeyDisplay.js'

function DialogActions({ busy, onClose, label, pendingLabel, onConfirm, danger = false }) {
  const primary = danger
    ? 'rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700'
    : 'button-primary'
  return (
    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
      <button type="button" disabled={busy} className="button-secondary disabled:opacity-50" onClick={onClose}>Cancel</button>
      <button type={onConfirm ? 'button' : 'submit'} disabled={busy}
        className={primary + ' disabled:cursor-wait disabled:opacity-60'} onClick={onConfirm}>
        {busy ? pendingLabel : label}
      </button>
    </div>
  )
}

function GenerateForm({ applications, initialApplication, busy, failure, onGenerate, onClose }) {
  const [applicationId, setApplicationId] = useState(initialApplication.id)
  const [name, setName] = useState('')
  const [expiration, setExpiration] = useState('')
  const [errors, setErrors] = useState({})
  const [edited, setEdited] = useState(false)

  function submit(event) {
    event.preventDefault()
    if (busy) return

    const application = applications.find(({ id }) => id === applicationId)
    const keyName = name.trim()
    const date = expiration ? new Date(expiration) : null
    const nextErrors = {}
    if (!application?.isActive) nextErrors.application = 'Choose an active application.'
    if (!keyName || keyName.length > 120 || keyName.includes('\0')) {
      nextErrors.name = 'Enter a key name between 1 and 120 characters.'
    }
    if (event.currentTarget.elements.expiration.validity.badInput ||
        (date && (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now() || date.getUTCFullYear() > 9999))) {
      nextErrors.expiration = 'Enter a valid expiration date and time in the future.'
    }
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    setEdited(false)
    onGenerate(application, { name: keyName, ...(date && { expiresAt: date.toISOString() }) })
  }

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy} className="min-w-0 space-y-4" onChange={() => { setEdited(true); setErrors({}) }}>
        <div>
          <label htmlFor="generate-key-application" className="mb-1.5 block text-sm font-medium">Application</label>
          <select id="generate-key-application" className={inputClass} value={applicationId}
            onChange={(event) => setApplicationId(event.target.value)} aria-invalid={Boolean(errors.application)}
            aria-describedby={errors.application ? 'generate-key-application-error' : undefined}>
            {applications.map((application) => (
              <option key={application.id} value={application.id} disabled={!application.isActive}>
                {applicationLabel(application)}
              </option>
            ))}
          </select>
          {errors.application && <p id="generate-key-application-error" role="alert" className="mt-1 text-sm text-red-700">{errors.application}</p>}
        </div>
        <div>
          <label htmlFor="generate-key-name" className="mb-1.5 block text-sm font-medium">API key name</label>
          <input id="generate-key-name" className={inputClass} required maxLength={120} value={name}
            onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'generate-key-name-error' : undefined} />
          {errors.name && <p id="generate-key-name-error" role="alert" className="mt-1 text-sm text-red-700">{errors.name}</p>}
        </div>
        <div>
          <label htmlFor="generate-key-expiration" className="mb-1.5 block text-sm font-medium">
            Expiration date and time <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <input id="generate-key-expiration" name="expiration" type="datetime-local" className={inputClass}
            value={expiration} onChange={(event) => setExpiration(event.target.value)}
            aria-invalid={Boolean(errors.expiration)}
            aria-describedby={errors.expiration ? 'generate-key-expiration-error' : 'generate-key-expiration-help'} />
          {errors.expiration
            ? <p id="generate-key-expiration-error" role="alert" className="mt-1 text-sm text-red-700">{errors.expiration}</p>
            : <p id="generate-key-expiration-help" className="mt-1 text-xs text-slate-500">Uses your local time.</p>}
        </div>
        {!edited && failure && <p role="alert" className="text-sm text-red-700">{failure}</p>}
        <DialogActions busy={busy} onClose={onClose} label="Generate API key" pendingLabel="Generating…" />
      </fieldset>
    </form>
  )
}

function RevealKey({ secret, application, expiresAt, onClose }) {
  const [copyStatus, setCopyStatus] = useState('')

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(secret)
      setCopyStatus('API key copied.')
    } catch {
      setCopyStatus('Could not copy the API key. Select it to copy manually.')
    }
  }

  return (
    <div className="space-y-4">
      <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-6 text-amber-900">
        Copy and store this key securely. The complete API key will not be displayed again after you close this dialog.
      </p>
      <div>
        <label htmlFor="generated-api-key" className="mb-1.5 block text-sm font-medium">Complete API key</label>
        <div className="flex items-start gap-2">
          <textarea id="generated-api-key" rows={2} readOnly value={secret} spellCheck={false} autoComplete="off"
            onFocus={(event) => event.currentTarget.select()}
            className={inputClass + ' resize-none bg-slate-50 font-mono text-xs [overflow-wrap:anywhere]'} />
          <button type="button" className="button-secondary shrink-0" onClick={copyKey}>
            <Copy size={15} aria-hidden="true" /> Copy
          </button>
        </div>
        <p role="status" className="mt-1 text-xs text-slate-600">{copyStatus}</p>
      </div>
      <dl className="space-y-3 text-sm">
        <div><dt className="font-medium text-slate-600">Application</dt><dd className="mt-1 [overflow-wrap:anywhere]">{applicationLabel(application)}</dd></div>
        <div><dt className="font-medium text-slate-600">Expiration</dt><dd className="mt-1"><ApiKeyDate value={expiresAt} includeTime empty="No expiry" /></dd></div>
      </dl>
      <div className="flex justify-end border-t border-slate-200 pt-4">
        <button type="button" className="button-primary" onClick={onClose}>Done</button>
      </div>
    </div>
  )
}

function ApiKeyDetails({ application, keyId }) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    apiKeyService.get(application.id, keyId, controller.signal).then(
      (key) => { if (!controller.signal.aborted) setResult({ key }) },
      (error) => { if (!controller.signal.aborted) setResult({ error: apiKeyError(error) }) },
    )
    return () => controller.abort()
  }, [application.id, keyId, attempt])

  if (!result) return <p role="status" className="py-4 text-sm text-slate-600">Loading API key details…</p>
  if (result.error) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-red-700">{result.error}</p>
        <button type="button" className="button-secondary" onClick={() => {
          setResult(null)
          setAttempt((value) => value + 1)
        }}>Retry</button>
      </div>
    )
  }

  const { key } = result
  return (
    <dl className="grid gap-4 text-sm sm:grid-cols-2 [&_dt]:mb-1 [&_dt]:font-medium [&_dt]:text-slate-600">
      <div className="sm:col-span-2"><dt>Key name</dt><dd className="[overflow-wrap:anywhere]">{key.name}</dd></div>
      <div><dt>Key identifier</dt><dd><code className="text-xs">{key.maskedKey}</code></dd></div>
      <div><dt>Status</dt><dd><ApiKeyStatus status={key.status} /></dd></div>
      <div className="sm:col-span-2"><dt>Application</dt><dd className="[overflow-wrap:anywhere]">{applicationLabel(application)}</dd></div>
      <div><dt>Created</dt><dd><ApiKeyDate value={key.createdAt} includeTime /></dd></div>
      <div><dt>Expiration</dt><dd><ApiKeyDate value={key.expiresAt} includeTime empty="No expiry" /></dd></div>
      <div><dt>Last used</dt><dd><ApiKeyDate value={key.lastUsedAt} includeTime empty="Never" /></dd></div>
      {key.revokedAt && <div><dt>Revoked</dt><dd><ApiKeyDate value={key.revokedAt} includeTime /></dd></div>}
    </dl>
  )
}

const titles = {
  generate: 'Generate API key',
  reveal: 'Save your API key',
  details: 'API key details',
  revoke: 'Revoke API key',
}

export default function ApiKeyDialog({ dialog, applications, busy, failure, onClose, onGenerate, onRevoke }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    element.showModal()
    return () => { element.close() }
  }, [])

  return (
    <dialog ref={ref} aria-labelledby="api-key-dialog-title" onCancel={(event) => {
      event.preventDefault()
      if (!busy) onClose()
    }} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-0 text-slate-900 backdrop:bg-slate-950/30">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
        <h2 id="api-key-dialog-title" className="text-lg font-semibold">{titles[dialog.kind]}</h2>
        <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose}
          className="grid size-9 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50">
          <X size={19} aria-hidden="true" />
        </button>
      </div>
      <div className="px-5 py-5 sm:px-6">
        {dialog.kind === 'generate' && <GenerateForm applications={applications} initialApplication={dialog.application}
          busy={busy} failure={failure} onClose={onClose} onGenerate={onGenerate} />}
        {dialog.kind === 'reveal' && <RevealKey secret={dialog.secret} application={dialog.application}
          expiresAt={dialog.expiresAt} onClose={onClose} />}
        {dialog.kind === 'details' && <ApiKeyDetails application={dialog.application} keyId={dialog.keyId} />}
        {dialog.kind === 'revoke' && (
          <div className="space-y-4">
            <p className="text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">
              Revoke <strong>{dialog.name}</strong> for {dialog.application.name}? Revocation is permanent.
              Any integration using this key will lose access.
            </p>
            {failure && <p role="alert" className="text-sm text-red-700">{failure}</p>}
            <DialogActions busy={busy} onClose={onClose} label="Revoke API key" pendingLabel="Revoking…"
              onConfirm={() => onRevoke(dialog.application, dialog.keyId)} danger />
          </div>
        )}
      </div>
    </dialog>
  )
}
