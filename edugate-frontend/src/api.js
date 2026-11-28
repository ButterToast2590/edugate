import { auth } from './firebase'

export async function apiFetch(path, options = {}) {
  const user = auth.currentUser
  if (!user) return { error: 'You are logged out. Please log in again.' }

  let token
  try {
    token = await user.getIdToken()
  } catch {
    return { error: 'Your session has ended. Please log in again.' }
  }

  let res
  try {
    res = await fetch('http://localhost:5000' + path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
        Authorization: 'Bearer ' + token,
      },
    })
  } catch {
    return { error: 'Cannot reach the server. Check your connection and that the backend is running.' }
  }

  try {
    return await res.json()
  } catch {
    return { error: 'Unexpected server response (' + res.status + '). Restart the backend and try again.' }
  }
}