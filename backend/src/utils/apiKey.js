const { createHash, randomBytes } = require('node:crypto')
const { ApplicationEnvironment } = require('@prisma/client')

const environmentPrefixes = new Map([
  [ApplicationEnvironment.DEVELOPMENT, 'nh_test_'],
  [ApplicationEnvironment.PRODUCTION, 'nh_live_'],
])

function generateApiKey(environment) {
  const prefix = environmentPrefixes.get(environment)
  if (!prefix) throw new Error('Unsupported application environment.')

  // Six random bytes form the public identifier. The remaining 32 are secret.
  const key = prefix + randomBytes(38).toString('base64url')
  return {
    key,
    keyPrefix: key.slice(0, prefix.length + 8),
    keyHash: hashApiKey(key),
  }
}

function hashApiKey(key) {
  return createHash('sha256').update(key).digest('hex')
}

function getApiKeyEnvironment(key) {
  if (typeof key !== 'string' || key.length !== 59) return null
  for (const [environment, prefix] of environmentPrefixes) {
    if (key.startsWith(prefix) && /^[A-Za-z0-9_-]{51}$/.test(key.slice(prefix.length))) {
      return environment
    }
  }
  return null
}

module.exports = { generateApiKey, hashApiKey, getApiKeyEnvironment }
