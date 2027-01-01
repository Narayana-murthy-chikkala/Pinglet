import { environmentLabels } from '../applications/applicationDisplay.js'

export const keyStatusLabels = { ACTIVE: 'Active', EXPIRED: 'Expired', REVOKED: 'Revoked' }

export function applicationLabel(application) {
  const label = application.name + ' · ' + environmentLabels[application.environment]
  return application.isActive ? label : label + ' (inactive)'
}
