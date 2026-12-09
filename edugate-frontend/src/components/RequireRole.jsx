import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from '../firebase'
import { getPortalPathForRole } from '../utils/portalPaths'

const APPLICATION_ROLES = ['student', 'admin', 'faculty', 'cashier']

export default function RequireRole({ roles, children }) {
  const location = useLocation()
  const [authState, setAuthState] = useState({
    isAuthLoading: true,
    isAuthenticated: false,
    role: null,
    error: '',
  })
  const authCheckVersion = useRef(0)

  useEffect(() => {
    let isMounted = true
    let unsubscribe = () => {}

    auth.authStateReady()
      .then(() => {
        if (!isMounted) return
        unsubscribe = onAuthStateChanged(
          auth,
          async (user) => {
            const currentAuthCheckVersion = ++authCheckVersion.current
            if (!user) {
              setAuthState({
                isAuthLoading: false,
                isAuthenticated: false,
                role: null,
                error: '',
              })
              return
            }

            setAuthState((current) => ({ ...current, isAuthLoading: true, error: '' }))
            try {
              const token = await user.getIdTokenResult()
              if (!isMounted || currentAuthCheckVersion !== authCheckVersion.current) return
              setAuthState({
                isAuthLoading: false,
                isAuthenticated: true,
                role: token.claims.role || null,
                error: '',
              })
            } catch {
              if (!isMounted || currentAuthCheckVersion !== authCheckVersion.current) return
              setAuthState({
                isAuthLoading: false,
                isAuthenticated: true,
                role: null,
                error: 'Your signed-in role could not be verified. Refresh to try again.',
              })
            }
          },
          () => {
            if (!isMounted) return
            setAuthState({
              isAuthLoading: false,
              isAuthenticated: false,
              role: null,
              error: 'Your sign-in state could not be verified. Refresh to try again.',
            })
          }
        )
      })
      .catch(() => {
        if (!isMounted) return
        setAuthState({
          isAuthLoading: false,
          isAuthenticated: false,
          role: null,
          error: 'Your sign-in state could not be verified. Refresh to try again.',
        })
      })

    return () => {
      isMounted = false
      unsubscribe()
    }
  }, [])

  if (authState.isAuthLoading) {
    return <p role="status" className="p-8 text-text-secondary">Checking your sign-in...</p>
  }
  if (authState.error) {
    return <p role="alert" className="p-8 text-text-secondary">{authState.error}</p>
  }
  if (!authState.isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />
  }
  if (!authState.role || !APPLICATION_ROLES.includes(authState.role)) {
    return <Navigate to="/login" replace />
  }
  if (!roles.includes(authState.role)) {
    return <Navigate to={getPortalPathForRole(authState.role)} replace />
  }
  return children
}