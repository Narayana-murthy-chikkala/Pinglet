const { createHash } = require('node:crypto')

function fingerprint(value) {
  const json = JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
  })
  return createHash('sha256').update(json).digest('hex')
}

function notificationFingerprint(request) {
  const deliveries = [...request.deliveries].sort((a, b) => a.channel.localeCompare(b.channel))
  return fingerprint({ ...request, metadata: request.metadata ?? {}, deliveries })
}

module.exports = { fingerprint, notificationFingerprint }
