import { Eye, Pencil, Power } from 'lucide-react'
import { environmentLabels, formatApplicationDate } from './applicationDisplay.js'

const cellClass = 'min-w-0 xl:table-cell xl:px-4 xl:py-3 xl:align-top'
const mobileLabel = 'mb-0.5 block text-xs text-slate-500 xl:sr-only'
const actionClass = 'inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600'

export function ApplicationStatus({ isActive }) {
  return (
    <span className={'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ' +
      (isActive ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-100 text-slate-700')}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {isActive ? 'Active' : 'Inactive'}
    </span>
  )
}

export default function ApplicationTable({ records, onAction }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <table aria-label="Applications" role="table" className="block w-full text-left text-sm xl:table xl:table-fixed">
        <thead role="rowgroup" className="sr-only border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 xl:not-sr-only xl:table-header-group">
          <tr role="row">
            <th scope="col" className="w-[19%] px-4 py-3 font-medium">Application name</th>
            <th scope="col" className="px-4 py-3 font-medium">Description</th>
            <th scope="col" className="w-29 px-4 py-3 font-medium">Environment</th>
            <th scope="col" className="w-25 px-4 py-3 font-medium">Status</th>
            <th scope="col" className="w-32 px-4 py-3 font-medium">Created date</th>
            <th scope="col" className="w-58 px-4 py-3 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block divide-y divide-slate-200 xl:table-row-group">
          {records.map((application) => {
            const statusAction = application.isActive ? 'Deactivate' : 'Activate'
            return (
              <tr key={application.id} role="row" className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-3 xl:table-row xl:p-0">
                <td role="cell" className={cellClass + ' col-span-full font-semibold text-slate-900 [overflow-wrap:anywhere]'}>
                  {application.name}
                </td>
                <td role="cell" className={cellClass + ' col-span-full text-slate-600'}>
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">{application.description || '—'}</span>
                </td>
                <td role="cell" className={cellClass + ' text-slate-700'}>
                  <span className={mobileLabel} aria-hidden="true">Environment</span>
                  {environmentLabels[application.environment]}
                </td>
                <td role="cell" className={cellClass}>
                  <span className={mobileLabel} aria-hidden="true">Status</span>
                  <ApplicationStatus isActive={application.isActive} />
                </td>
                <td role="cell" className={cellClass + ' text-slate-600'}>
                  <span className={mobileLabel} aria-hidden="true">Created</span>
                  <time dateTime={application.createdAt}>{formatApplicationDate(application.createdAt)}</time>
                </td>
                <td role="cell" className={cellClass + ' col-span-full -ml-2'}>
                  <div className="flex flex-wrap items-center gap-1 xl:-ml-2">
                    <button type="button" className={actionClass} aria-label={'View ' + application.name} onClick={() => onAction('view', application)}>
                      <Eye size={14} aria-hidden="true" /> View
                    </button>
                    <button type="button" className={actionClass} aria-label={'Edit ' + application.name} onClick={() => onAction('edit', application)}>
                      <Pencil size={14} aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className={actionClass} aria-label={statusAction + ' ' + application.name} onClick={() => onAction('status', application)}>
                      <Power size={14} aria-hidden="true" /> {statusAction}
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
