import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from '../firebase'

export default function RequireRole({ roles, children }) {
  const [state, setState] = useState({ loading: true, role: null })

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setState({ loading: false, role: null })
        return
      }
      const token = await user.getIdTokenResult()
      setState({ loading: false, role: token.claims.role || null })
    })
    return unsubscribe
  }, [])

  if (state.loading) return <p className="p-8 text-gray-600">Loading...</p>
  if (!state.role) return <Navigate to="/login" replace />
  if (!roles.includes(state.role)) return <Navigate to={'/' + state.role} replace />
  return children
}