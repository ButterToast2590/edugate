import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { auth } from '../firebase'

const PERSONNEL_ROLES = ['admin', 'faculty', 'cashier']

export default function LoginModal({ onClose }) {
  const navigate = useNavigate()
  const [portal, setPortal] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function back() {
    setPortal(null)
    setError('')
    setPassword('')
  }

  async function handleLogin(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password)
      const token = await cred.user.getIdTokenResult()
      const role = token.claims.role
      const allowed =
        portal === 'student' ? role === 'student' : PERSONNEL_ROLES.includes(role)

      if (!allowed) {
        await signOut(auth)
        setError(
          portal === 'student'
            ? 'This is not a student account. Use the School Personnel Portal.'
            : 'This is not a school personnel account. Use the Student Portal.'
        )
        return
      }
      navigate('/' + role)
    } catch {
      setError('Incorrect email or password.')
    } finally {
      setLoading(false)
    }
  }

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-card bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          {portal ? (
            <button onClick={back} className="text-sm font-semibold text-ios-blue">
              ‹ Back
            </button>
          ) : (
            <h2 className="text-lg font-bold">Log in</h2>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-surface text-muted hover:bg-line"
          >
            ✕
          </button>
        </div>

        {!portal && (
          <div className="space-y-3">
            <button
              onClick={() => setPortal('student')}
              className="w-full rounded-full border border-line py-3 font-semibold hover:bg-surface"
            >
              Student Portal
            </button>
            <button
              onClick={() => setPortal('personnel')}
              className="w-full rounded-full bg-ios-blue py-3 font-semibold text-white hover:bg-ios-blue-dark"
            >
              School Personnel Portal
            </button>
          </div>
        )}

        {portal && (
          <form onSubmit={handleLogin} className="space-y-3">
            <h2 className="text-xl font-bold">
              {portal === 'student' ? 'Student Portal' : 'School Personnel Portal'}
            </h2>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={portal === 'student' ? 'Student email' : 'Staff email'}
              className={field}
              required
            />
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className={field + ' pr-16'}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-3 text-sm font-medium text-ios-blue"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-full bg-ios-blue py-3 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
            >
              {loading ? 'Logging in...' : 'Log in'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}