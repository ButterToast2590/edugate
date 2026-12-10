import { auth } from './firebase'

const TIMEOUT_MS = 10000

// Stops waiting after a while, so one stuck step cannot leave a page on "Loading..." forever
function withTimeout(promise, ms) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms)
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

export async function apiFetch(path, options = {}) {
  const user = auth.currentUser
  if (!user) return { error: 'You are logged out. Please log in again.' }

  let token
  try {
    token = await withTimeout(user.getIdToken(), TIMEOUT_MS)
  } catch (err) {
    if (err.message === 'timeout') {
      return { error: 'Could not refresh your login in time. Check your connection and try again.' }
    }
    return { error: 'Your session has ended. Please log in again.' }
  }

  const isWrite = Boolean(options.method) && options.method.toUpperCase() !== 'GET'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  let res
  try {
    res = await fetch('http://localhost:5000' + path, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
        Authorization: 'Bearer ' + token,
      },
    })
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        error: isWrite
          ? 'The request timed out. Your change may still have been saved, so check the list before trying again.'
          : 'The request timed out. The server or database took too long to respond.',
      }
    }
    return { error: 'Cannot reach the server. Check your connection and that the backend is running.' }
  } finally {
    clearTimeout(timer)
  }

  try {
    const data = await res.json()
    if (!res.ok && data && typeof data === 'object' && !Array.isArray(data)) {
      return { ...data, httpStatus: res.status }
    }
    return data
  } catch {
    return {
      error: `The server returned an unexpected response (HTTP ${res.status}). Check the backend URL and try again.`,
      httpStatus: res.status,
    }
  }
}