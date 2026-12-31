export const environmentLabels = { DEVELOPMENT: 'Development', PRODUCTION: 'Production' }

export const inputClass = 'w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600'

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function formatApplicationDate(value, includeTime = false) {
  return (includeTime ? dateTime : date).format(new Date(value))
}
