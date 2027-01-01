const ENVIRONMENTS = new Set(['local', 'dev', 'preprod'])
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const parseAllowedOrigins = (allowedOrigins) => {
  const values = Array.isArray(allowedOrigins)
    ? allowedOrigins
    : typeof allowedOrigins === 'string'
      ? allowedOrigins.split(',')
      : []

  return values
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error(`Invalid Artillery target origin in allowlist: ${value}`)
      }
      if (url.pathname !== '/') throw new Error(`Allowlist entries must be origins without a path: ${value}`)
      return url.origin
    })
}

export const assertArtilleryTarget = ({ environment, target, allowedOrigins }) => {
  if (environment === 'prod') {
    throw new Error(
      'The production profile is disabled until an approved target and a safe data lifecycle are configured.'
    )
  }

  if (!ENVIRONMENTS.has(environment)) {
    throw new Error(`Unsupported load-test environment: ${environment}`)
  }

  if (typeof target !== 'string' || !target.trim()) {
    throw new Error(`ARTILLERY_TARGET_${environment.toUpperCase()} is required.`)
  }

  let url
  try {
    url = new URL(target)
  } catch {
    throw new Error(`The Artillery target for ${environment} must be an absolute HTTP(S) URL.`)
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('The Artillery target must use HTTP or HTTPS.')
  }
  if (url.username || url.password) {
    throw new Error('Do not put credentials in ARTILLERY_TARGET; use the test credential variables.')
  }
  if (url.search || url.hash) {
    throw new Error('ARTILLERY_TARGET must not contain query parameters or a fragment.')
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  if (environment === 'local') {
    if (!LOCAL_HOSTS.has(hostname)) {
      throw new Error(`Local tests may target only loopback hosts; received ${hostname}.`)
    }
    return url
  }

  if (url.protocol !== 'https:') {
    throw new Error(`${environment} targets must use HTTPS.`)
  }

  let allowed
  try {
    allowed = parseAllowedOrigins(allowedOrigins)
  } catch (error) {
    throw new Error(`Invalid ${environment} origin allowlist: ${error.message}`)
  }
  if (allowed.length === 0) {
    throw new Error(`ARTILLERY_ALLOWED_ORIGINS_${environment.toUpperCase()} must list approved HTTPS origins.`)
  }
  if (!allowed.includes(url.origin)) {
    throw new Error(`Target origin ${url.origin} is not in the ${environment} allowlist.`)
  }

  return url
}

export const assertArtilleryWritesEnabled = (acknowledgement) => {
  if (acknowledgement !== 'YES') {
    throw new Error(
      'This scenario creates persistent records. Set ARTILLERY_ALLOW_WRITES=YES for this run to acknowledge that data will remain.'
    )
  }
}
