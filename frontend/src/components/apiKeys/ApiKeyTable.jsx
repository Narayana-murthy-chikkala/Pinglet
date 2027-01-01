import { Ban, Eye } from 'lucide-react'
import { formatApplicationDate } from '../applications/applicationDisplay.js'
import { keyStatusLabels } from './apiKeyDisplay.js'

const statusClasses = {
  ACTIVE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  EXPIRED: 'border-amber-200 bg-amber-50 text-amber-900',
  REVOKED: 'border-slate-200 bg-slate-100 text-slate-700',
}
const cell = 'min-w-0 xl:table-cell xl:px-3 xl:py-3 xl:align-middle'
const action = 'inline-flex min-h-9 items-center gap-2 rounded px-2 text-sm text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent'

export function ApiKeyStatus({ status }) {
  return (
    <span className={'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ' + statusClasses[status]}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {keyStatusLabels[status]}
    </span>
  )
}

export function ApiKeyDate({ value, includeTime = false, empty = '—' }) {
  return value
    ? <time dateTime={value}>{formatApplicationDate(value, includeTime)}</time>
    : empty
}

function MobileLabel({ children }) {
  return <span aria-hidden="true" className="mb-0.5 block text-xs text-slate-500 xl:sr-only">{children}</span>
}

export default function ApiKeyTable({ records, application, onView, onRevoke }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <table aria-label="API keys" role="table" className="block w-full text-left text-sm xl:table xl:table-fixed">
        <thead role="rowgroup" className="sr-only border-b border-slate-200 bg-slate-50 text-xs text-slate-600 xl:not-sr-only xl:table-header-group">
          <tr role="row" className="[&_th]:px-3 [&_th]:py-3 [&_th]:font-medium">
            <th scope="col">Key name</th>
            <th scope="col" className="w-[17%]">Key identifier</th>
            <th scope="col" className="w-[14%]">Application</th>
            <th scope="col" className="w-[10%]">Status</th>
            <th scope="col" className="w-[12%]">Created</th>
            <th scope="col" className="w-[12%]">Expires</th>
            <th scope="col" className="w-[12%]">Last used</th>
            <th scope="col" className="w-21">Actions</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block divide-y divide-slate-200 text-slate-600 xl:table-row-group">
          {records.map((key) => (
            <tr key={key.id} role="row" className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-3 xl:table-row xl:p-0">
              <td role="cell" className={cell + ' col-span-full font-semibold text-slate-900'}>
                <span title={key.name} className="line-clamp-2 [overflow-wrap:anywhere]">{key.name}</span>
              </td>
              <td role="cell" className={cell + ' col-span-full'}>
                <code className="rounded bg-slate-50 px-1.5 py-1 font-mono text-xs text-slate-700 [overflow-wrap:anywhere]">{key.maskedKey}</code>
              </td>
              <td role="cell" className={cell + ' [overflow-wrap:anywhere]'}>
                <MobileLabel>Application</MobileLabel>
                {application.name}
              </td>
              <td role="cell" className={cell}>
                <MobileLabel>Status</MobileLabel>
                <ApiKeyStatus status={key.status} />
              </td>
              <td role="cell" className={cell}><MobileLabel>Created</MobileLabel><ApiKeyDate value={key.createdAt} /></td>
              <td role="cell" className={cell}><MobileLabel>Expires</MobileLabel><ApiKeyDate value={key.expiresAt} empty="No expiry" /></td>
              <td role="cell" className={cell}><MobileLabel>Last used</MobileLabel><ApiKeyDate value={key.lastUsedAt} empty="Never" /></td>
              <td role="cell" className={cell + ' col-span-full'}>
                <div className="-ml-2 flex items-center gap-1">
                  <button type="button" className={action} aria-label={'View ' + key.name} title="View details" onClick={() => onView(key)}>
                    <Eye size={16} aria-hidden="true" /> <span className="xl:sr-only">View</span>
                  </button>
                  <button type="button" className={action} disabled={key.status === 'REVOKED'}
                    aria-label={'Revoke ' + key.name} title={key.status === 'REVOKED' ? 'Already revoked' : 'Revoke key'}
                    onClick={() => onRevoke(key)}>
                    <Ban size={16} aria-hidden="true" /> <span className="xl:sr-only">Revoke</span>
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
