import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { auth } from '../firebase'
import shared from 'edugate-shared'

const PERSONNEL_ROLES = ['admin', 'faculty', 'cashier']
const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'
const FORGOT_PASSWORD_COOLDOWN_SECONDS = 60

export default function LoginModal({ onClose }) {
  const navigate = useNavigate()
  const [portal, setPortal] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [forgotLoading, setForgotLoading] = useState(false)
  const [forgotCooldown, setForgotCooldown] = useState(0)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (forgotCooldown <= 0) return
    const timer = window.setTimeout(() => {
      setForgotCooldown((seconds) => Math.max(0, seconds - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [forgotCooldown])

  function back() {
    setPortal(null)
    setError('')
    setStatus('')
    setEmail('')
    setPassword('')
  }

  async function handleForgotPassword(event) {
    event.preventDefault()
    if (forgotLoading || forgotCooldown > 0) return
    setError('')
    setStatus('')
    setForgotLoading(true)
    try {
      const personalEmail = shared.readStudentEmail(email)
      const response = await fetch(API + '/api/students/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: personalEmail }),
      })
      const result = await response.json().catch(() => null)
      if (response.status === 429) {
        const retryHeader = response.headers.get('Retry-After')
        const seconds = Number(result?.retryAfterSeconds || retryHeader || 60)
        setForgotCooldown(Number.isFinite(seconds) && seconds > 0 ? seconds : 60)
        setStatus(result?.error || 'Too many password reset requests. Please wait before trying again.')
      } else if (!response.ok) {
        setError(result?.error || 'Could not process the password reset request. Please try again.')
      } else {
        setForgotCooldown(FORGOT_PASSWORD_COOLDOWN_SECONDS)
        setStatus(result?.message || 'If an account exists for this personal email, password reset instructions have been sent.')
      }
    } catch (error) {
      if (error instanceof shared.HttpError) {
        setError(error.message)
        return
      }
      setStatus('If an account exists for this personal email, password reset instructions have been sent.')
    } finally {
      setForgotLoading(false)
    }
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
              onChange={(e) => {
                setEmail(e.target.value)
                setError('')
                setStatus('')
              }}
              placeholder={portal === 'student' ? 'Personal email' : 'School Personnel email'}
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
            {portal === 'student' && (
              <button
                type="button"
                onClick={handleForgotPassword}
                disabled={loading || forgotLoading || forgotCooldown > 0 || !email.trim()}
                className="text-sm font-medium text-ios-blue hover:underline disabled:opacity-50"
              >
                {forgotLoading
                  ? 'Sending...'
                  : forgotCooldown > 0
                    ? `Try again in ${forgotCooldown}s`
                    : 'Forgot password?'}
              </button>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
            {status && <p role="status" className="text-sm text-green-700">{status}</p>}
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