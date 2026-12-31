import { useEffect, useRef, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import applicationService, { applicationError } from '../../services/applicationService.js'
import { ApplicationStatus } from './ApplicationTable.jsx'
import { environmentLabels, formatApplicationDate, inputClass } from './applicationDisplay.js'

function FieldError({ id, error }) {
  return error && <p id={id} className="mt-1.5 text-sm text-red-700" role="alert">{error}</p>
}

function ApplicationForm({ application, busy, failure, onSave, onClose }) {
  const [name, setName] = useState(application?.name ?? '')
  const [description, setDescription] = useState(application?.description ?? '')
  const [environment, setEnvironment] = useState(application?.environment ?? 'DEVELOPMENT')
  const [errors, setErrors] = useState({})
  const [edited, setEdited] = useState(false)
  const serverError = edited ? null : failure
  const nameError = errors.name || serverError?.fields?.name ||
    (serverError?.code === 'APPLICATION_NAME_CONFLICT' ? serverError.message : null)
  const descriptionError = errors.description || serverError?.fields?.description
  const environmentError = errors.environment || serverError?.fields?.environment

  function handleSubmit(event) {
    event.preventDefault()
    if (busy) return

    const trimmedName = name.trim()
    const nextErrors = {}
    if (!trimmedName || trimmedName.length > 120 || trimmedName.includes('\0')) {
      nextErrors.name = 'Enter a name between 1 and 120 characters.'
    }
    if (description.length > 2000 || description.includes('\0')) {
      nextErrors.description = 'Enter a description of up to 2,000 characters.'
    }
    if (!Object.hasOwn(environmentLabels, environment)) nextErrors.environment = 'Choose an environment.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    setEdited(false)
    onSave({ name: trimmedName, description: description.trim() || null, environment })
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <fieldset disabled={busy} onChange={() => { setEdited(true); setErrors({}) }} className="min-w-0 space-y-4">
        <div>
          <label htmlFor="application-name" className="mb-1.5 block text-sm font-medium">Application name</label>
          <input id="application-name" required maxLength={120} className={inputClass}
            value={name} onChange={(event) => setName(event.target.value)}
            aria-invalid={Boolean(nameError)} aria-describedby={nameError ? 'application-name-error' : undefined} />
          <FieldError id="application-name-error" error={nameError} />
        </div>
        <div>
          <label htmlFor="application-description" className="mb-1.5 block text-sm font-medium">
            Description <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <textarea id="application-description" rows={3} maxLength={2000} className={inputClass + ' resize-y'}
            value={description} onChange={(event) => setDescription(event.target.value)}
            aria-invalid={Boolean(descriptionError)} aria-describedby={descriptionError ? 'application-description-error' : undefined} />
          <FieldError id="application-description-error" error={descriptionError} />
        </div>
        <div>
          <label htmlFor="application-environment" className="mb-1.5 block text-sm font-medium">Environment</label>
          <select id="application-environment" className={inputClass}
            value={environment} onChange={(event) => setEnvironment(event.target.value)}
            aria-invalid={Boolean(environmentError)} aria-describedby={environmentError ? 'application-environment-error' : undefined}>
            {Object.entries(environmentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <FieldError id="application-environment-error" error={environmentError} />
        </div>
        {serverError && !nameError && !descriptionError && !environmentError && <FieldError error={serverError.message} />}
        <DialogActions busy={busy} onClose={onClose} label={application ? 'Save changes' : 'Create application'} />
      </fieldset>
    </form>
  )
}

function DialogActions({ busy, onClose, label, onConfirm }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
      <button type="button" disabled={busy} className="button-secondary disabled:opacity-50" onClick={onClose}>Cancel</button>
      <button type={onConfirm ? 'button' : 'submit'} disabled={busy} className="button-primary disabled:cursor-wait disabled:opacity-60" onClick={onConfirm}>
        {busy ? 'Saving…' : label}
      </button>
    </div>
  )
}

function ApplicationDetails({ id }) {
  const [request, setRequest] = useState(0)
  const [result, setResult] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    applicationService.get(id, controller.signal).then(
      (application) => { if (!controller.signal.aborted) setResult({ application }) },
      (error) => { if (!controller.signal.aborted) setResult({ error: applicationError(error).message }) },
    )
    return () => controller.abort()
  }, [id, request])

  if (!result) return <p role="status" className="py-6 text-sm text-slate-600">Loading application details…</p>
  if (result.error) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-red-700">{result.error}</p>
        <button type="button" className="button-secondary" onClick={() => {
          setResult(null)
          setRequest((value) => value + 1)
        }}>Retry</button>
      </div>
    )
  }

  const { application } = result
  async function copyId() {
    try {
      await navigator.clipboard.writeText(application.id)
      setCopyStatus('Application ID copied.')
    } catch {
      setCopyStatus('Could not copy the ID. Select it to copy manually.')
    }
  }

  return (
    <dl className="grid gap-4 text-sm sm:grid-cols-2 [&_dt]:mb-1 [&_dt]:font-medium [&_dt]:text-slate-600">
      <div className="sm:col-span-2">
        <dt>Application ID</dt>
        <dd>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all rounded border border-slate-200 bg-slate-50 px-2 py-2 text-xs [overflow-wrap:anywhere]">{application.id}</code>
            <button type="button" aria-label="Copy application ID" title="Copy application ID" onClick={copyId}
              className="button-secondary shrink-0">
              {copyStatus === 'Application ID copied.' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            </button>
          </div>
          <span role="status" className="mt-1 block text-xs text-slate-600">{copyStatus}</span>
        </dd>
      </div>
      <div className="sm:col-span-2"><dt>Name</dt><dd className="[overflow-wrap:anywhere]">{application.name}</dd></div>
      <div className="sm:col-span-2"><dt>Description</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{application.description || 'No description'}</dd></div>
      <div><dt>Environment</dt><dd>{environmentLabels[application.environment]}</dd></div>
      <div><dt>Status</dt><dd><ApplicationStatus isActive={application.isActive} /></dd></div>
      <div><dt>Created</dt><dd><time dateTime={application.createdAt}>{formatApplicationDate(application.createdAt, true)}</time></dd></div>
      <div><dt>Last modified</dt><dd><time dateTime={application.updatedAt}>{formatApplicationDate(application.updatedAt, true)}</time></dd></div>
    </dl>
  )
}

export default function ApplicationDialog({ dialog, busy, failure, onClose, onSave }) {
  const ref = useRef(null)
  const { action, application } = dialog
  const statusAction = application?.isActive ? 'Deactivate' : 'Activate'
  const titles = { create: 'Create application', edit: 'Edit application', view: 'Application details', status: statusAction + ' application' }

  useEffect(() => {
    const element = ref.current
    element.showModal()
    return () => { element.close() }
  }, [])

  function close(event) {
    event.preventDefault()
    if (!busy) onClose()
  }

  return (
    <dialog ref={ref} aria-labelledby="application-dialog-title" onCancel={close}
      onClick={(event) => { if (event.target === event.currentTarget) close(event) }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-0 text-slate-900 backdrop:bg-slate-950/30">
      <div>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 id="application-dialog-title" className="text-lg font-semibold">{titles[action]}</h2>
          <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50">
            <X size={19} aria-hidden="true" />
          </button>
        </div>
        <div className="px-5 py-5 sm:px-6">
          {action === 'view' && <ApplicationDetails id={application.id} />}
          {(action === 'create' || action === 'edit') && (
            <ApplicationForm application={application} busy={busy} failure={failure} onSave={onSave} onClose={onClose} />
          )}
          {action === 'status' && (
            <div className="space-y-4">
              <p className="text-sm leading-6 text-slate-600 [overflow-wrap:anywhere]">
                {statusAction} <strong className="font-semibold text-slate-900">{application.name}</strong>?
                {application.isActive && ' Deactivation preserves the application record. You can activate it again at any time.'}
              </p>
              <FieldError error={failure?.message} />
              <DialogActions busy={busy} onClose={onClose} label={statusAction}
                onConfirm={() => onSave({ isActive: !application.isActive })} />
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}
