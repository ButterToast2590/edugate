const TIMEOUT_MS = 10000
const REFERENCE_CACHE_TTL_MS = 30000
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const REFERENCE_GET_ENDPOINTS = new Set([
  '/api/programs',
  '/api/subjects',
  '/api/curricula',
  '/api/faculty',
  '/api/rooms',
  '/api/academic-periods',
  '/api/tuition-fees',
  '/api/payment-plan-percentages',
  '/api/tuition-fees/payment-plan-percentages',
  '/api/audit-logs',
  '/api/admin/audit-logs',
  '/api/offerings',
  '/api/enrollment-personnel',
  '/api/cashier-accounts',
  '/api/grade-options',
  '/api/subjects/grade-options',
])

function withTimeout(promise, ms) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms)
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

function cloneJson(value) {
  if (value === undefined) return value
  return JSON.parse(JSON.stringify(value))
}

function requestHeadersKey(headers) {
  if (headers instanceof Headers) {
    return JSON.stringify([...headers.entries()].sort(([left], [right]) => left.localeCompare(right)))
  }
  return JSON.stringify(
    Object.entries(headers || {}).sort(([left], [right]) => left.localeCompare(right))
  )
}

function endpointPath(path, baseUrl) {
  try {
    return new URL(path, baseUrl).pathname.replace(/\/+$/, '') || '/'
  } catch {
    return String(path).split('?')[0].replace(/\/+$/, '') || '/'
  }
}

function isReferenceGetEndpoint(path, baseUrl) {
  const pathname = endpointPath(path, baseUrl)
  return (
    REFERENCE_GET_ENDPOINTS.has(pathname) ||
    /^\/api\/curricula\/[^/]+$/.test(pathname)
  )
}

function tokenError(error) {
  if (error.message === 'timeout') {
    return { error: 'Could not refresh your login in time. Check your connection and try again.' }
  }
  return { error: 'Your session has ended. Please log in again.' }
}

export function createApiClient({
  getCurrentUser,
  fetchImpl = globalThis.fetch,
  baseUrl = 'http://localhost:5000',
  timeoutMs = TIMEOUT_MS,
  now = Date.now,
}) {
  const referenceCache = new Map()
  const inFlightGets = new Map()
  let cacheGeneration = 0

  function invalidateReferenceCache() {
    cacheGeneration += 1
    referenceCache.clear()
  }

  async function sendRequest(path, options, method, token) {
    const isWrite = MUTATING_METHODS.has(method)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response
    try {
      response = await fetchImpl(baseUrl + path, {
        ...options,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...options.headers,
          Authorization: 'Bearer ' + token,
        },
      })
    } catch (error) {
      if (error?.name === 'AbortError') {
        return {
          data: {
            error: isWrite
              ? 'The request timed out. Your change may still have been saved, so check the list before trying again.'
              : 'The request timed out. The server or database took too long to respond.',
          },
          ok: false,
        }
      }
      return {
        data: { error: 'Cannot reach the server. Check your connection and that the backend is running.' },
        ok: false,
      }
    } finally {
      clearTimeout(timer)
    }

    try {
      const data = await response.json()
      if (!response.ok && data && typeof data === 'object' && !Array.isArray(data)) {
        return { data: { ...data, httpStatus: response.status }, ok: false }
      }
      return { data, ok: response.ok }
    } catch {
      return {
        data: {
          error: `The server returned an unexpected response (HTTP ${response.status}). Check the backend URL and try again.`,
          httpStatus: response.status,
        },
        ok: false,
      }
    }
  }

  function apiFetch(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase()
    if (MUTATING_METHODS.has(method)) invalidateReferenceCache()
    else if (method === 'GET' && options.cache === 'reload') invalidateReferenceCache()

    const user = getCurrentUser()
    if (!user) return Promise.resolve({ error: 'You are logged out. Please log in again.' })

    const request = async () => {
      let token
      try {
        token = await withTimeout(Promise.resolve().then(() => user.getIdToken()), timeoutMs)
      } catch (error) {
        return tokenError(error)
      }

      const bypassCache = options.cache === 'reload' || options.cache === 'no-store'
      const cacheable =
        method === 'GET' &&
        options.cache !== 'no-store' &&
        isReferenceGetEndpoint(path, baseUrl)
      const cacheKey = JSON.stringify([
        String(user.uid || ''),
        token,
        String(path),
        requestHeadersKey(options.headers),
      ])
      const generationAtStart = cacheGeneration

      if (cacheable && options.cache !== 'reload') {
        const entry = referenceCache.get(cacheKey)
        if (entry && entry.expiresAt > now()) return cloneJson(entry.data)
        if (entry) referenceCache.delete(cacheKey)
      }

      if (method !== 'GET') {
        const { data } = await sendRequest(path, options, method, token)
        return data
      }

      const inFlightKey = JSON.stringify([generationAtStart, cacheKey])
      const existingRequest = inFlightGets.get(inFlightKey)
      if (existingRequest && !bypassCache) return existingRequest

      const requestPromise = sendRequest(path, options, method, token)
        .then(({ data, ok }) => {
          const errorPayload =
            data && typeof data === 'object' && !Array.isArray(data) && Boolean(data.error)
          if (ok && !errorPayload && cacheable && cacheGeneration === generationAtStart) {
            referenceCache.set(cacheKey, {
              data: cloneJson(data),
              expiresAt: now() + REFERENCE_CACHE_TTL_MS,
            })
          }
          return data
        })
        .finally(() => {
          if (inFlightGets.get(inFlightKey) === requestPromise) {
            inFlightGets.delete(inFlightKey)
          }
        })

      inFlightGets.set(inFlightKey, requestPromise)
      return requestPromise
    }

    const requestPromise = request()
    return MUTATING_METHODS.has(method)
      ? requestPromise.finally(invalidateReferenceCache)
      : requestPromise
  }

  return apiFetch
}
