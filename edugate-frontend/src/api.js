import { auth } from './firebase'

export async function apiFetch(path, options = {}) {
  const token = await auth.currentUser.getIdToken()
  const res = await fetch('http://localhost:5000' + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
      Authorization: 'Bearer ' + token,
    },
  })
  return res.json()
}