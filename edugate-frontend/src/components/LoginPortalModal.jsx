import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { auth } from '../firebase'
import shared from 'edugate-shared'
import { getPortalPathForRole } from '../utils/portalPaths'

const PERSONNEL_ROLES = ['admin', 'faculty', 'cashier']
const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'
const FORGOT_PASSWORD_COOLDOWN_SECONDS = 60
const MAX_EMAIL_LENGTH = 254
const MAX_LOGIN_PASSWORD_LENGTH = 4096

export default function LoginPortalModal({ initialPortalRole, onClose }) {
  const navigate = useNavigate()
  const activePortalRole = initialPortalRole
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [isLoginRequestLoading, setIsLoginRequestLoading] = useState(false)
  const [isForgotPasswordRequestLoading, setIsForgotPasswordRequestLoading] = useState(false)
  const [forgotPasswordCooldownSeconds, setForgotPasswordCooldownSeconds] = useState(0)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (forgotPasswordCooldownSeconds <= 0) return
    const timer = window.setTimeout(() => {
      setForgotPasswordCooldownSeconds((seconds) => Math.max(0, seconds - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [forgotPasswordCooldownSeconds])

  function back() {
    navigate('/login')
    setError('')
    setStatus('')
    setEmail('')
    setPassword('')
  }

  function choosePortalRole(role) {
    navigate(role === 'student' ? '/login/student' : '/login/staff')
  }

  async function handleForgotPassword(event) {
    event.preventDefault()
    if (isForgotPasswordRequestLoading || forgotPasswordCooldownSeconds > 0) return
    setError('')
    setStatus('')
    setIsForgotPasswordRequestLoading(true)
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
        setForgotPasswordCooldownSeconds(Number.isFinite(seconds) && seconds > 0 ? seconds : 60)
        setStatus(result?.error || 'Too many password reset requests. Please wait before trying again.')
      } else if (!response.ok) {
        setError(result?.error || 'Could not process the password reset request. Please try again.')
      } else {
        setForgotPasswordCooldownSeconds(FORGOT_PASSWORD_COOLDOWN_SECONDS)
        setStatus(result?.message || 'If an account exists for this personal email, password reset instructions have been sent.')
      }
    } catch (error) {
      if (error instanceof shared.HttpError) {
        setError(error.message)
        return
      }
      setStatus('If an account exists for this personal email, password reset instructions have been sent.')
    } finally {
      setIsForgotPasswordRequestLoading(false)
    }
  }

  async function handleLogin(e) {
    e.preventDefault()
    setError('')
    if (email.length > MAX_EMAIL_LENGTH) {
      setError(`Email address must be ${MAX_EMAIL_LENGTH} characters or fewer.`)
      return
    }
    if (password.length > MAX_LOGIN_PASSWORD_LENGTH) {
      setError(`Password must be ${MAX_LOGIN_PASSWORD_LENGTH} characters or fewer.`)
      return
    }
    setIsLoginRequestLoading(true)
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password)
      const token = await cred.user.getIdTokenResult()
      const role = token.claims.role
      const allowed =
        activePortalRole === 'student' ? role === 'student' : PERSONNEL_ROLES.includes(role)

      if (!allowed) {
        await signOut(auth)
        setError(
          activePortalRole === 'student'
            ? 'This is not a student account. Use the Staff Portal.'
            : 'This is not a staff account. Use the Student Portal.'
        )
        return
      }
      navigate(getPortalPathForRole(role))
    } catch {
      setError('Incorrect email or password.')
    } finally {
      setIsLoginRequestLoading(false)
    }
  }

  const field =
    'w-full rounded-xl bg-page-surface px-4 py-3 outline-none focus:ring-2 focus:ring-soft-gold'

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-navy-deep/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="w-full max-w-sm rounded-[28px] border border-border-subtle bg-card-surface p-6 text-navy-primary shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          {activePortalRole ? (
            <button onClick={back} className="text-sm font-semibold text-navy-primary">
              ‹ Back
            </button>
          ) : (
            <h2 id="login-modal-title" className="text-lg font-bold">Log in</h2>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-page-surface text-text-secondary hover:bg-warm-beige"
          >
            ✕
          </button>
        </div>

        {!activePortalRole && (
          <div className="space-y-3">
            <button
              onClick={() => choosePortalRole('student')}
              className="w-full rounded-full border border-border-subtle py-3 font-semibold hover:bg-page-surface"
            >
              Student Portal
            </button>
            <button
              onClick={() => choosePortalRole('personnel')}
              className="w-full rounded-full bg-soft-gold py-3 font-semibold text-navy-primary hover:brightness-95"
            >
              Staff Portal
            </button>
          </div>
        )}

        {activePortalRole && (
          <form onSubmit={handleLogin} className="space-y-3">
            <h2 id="login-modal-title" className="text-xl font-bold">
              {activePortalRole === 'student' ? 'Student Portal' : 'Staff Portal'}
            </h2>
            <input
              type="email"
              value={email}
              maxLength={MAX_EMAIL_LENGTH}
              onChange={(e) => {
                setEmail(e.target.value)
                setError('')
                setStatus('')
              }}
              placeholder={activePortalRole === 'student' ? 'Personal email' : 'Staff email'}
              className={field}
              required
            />
            <div className="relative">
              <input
                type={isPasswordVisible ? 'text' : 'password'}
                value={password}
                maxLength={MAX_LOGIN_PASSWORD_LENGTH}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className={field + ' pr-16'}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                onClick={() => setIsPasswordVisible((visible) => !visible)}
                aria-label={isPasswordVisible ? 'Hide password' : 'Show password'}
                aria-pressed={isPasswordVisible}
                className="absolute inset-y-0 right-3 text-sm font-medium text-navy-primary"
              >
                {isPasswordVisible ? 'Hide' : 'Show'}
              </button>
            </div>
            {activePortalRole === 'student' && (
              <button
                type="button"
                onClick={handleForgotPassword}
                disabled={
                  isLoginRequestLoading ||
                  isForgotPasswordRequestLoading ||
                  forgotPasswordCooldownSeconds > 0 ||
                  !email.trim()
                }
                className="text-sm font-medium text-navy-primary hover:underline disabled:opacity-50"
              >
                {isForgotPasswordRequestLoading
                  ? 'Sending...'
                  : forgotPasswordCooldownSeconds > 0
                    ? `Try again in ${forgotPasswordCooldownSeconds}s`
                    : 'Forgot password?'}
              </button>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
            {status && <p role="status" className="text-sm text-green-700">{status}</p>}
            <button
              type="submit"
              disabled={isLoginRequestLoading}
              className="w-full rounded-full bg-soft-gold py-3 font-semibold text-navy-primary hover:brightness-95 disabled:opacity-50"
            >
              {isLoginRequestLoading ? 'Logging in...' : 'Log in'}
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body
  )
}