import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { auth } from '../firebase'

const PERSONNEL_ROLES = ['admin', 'faculty', 'cashier']

export default function Login() {
  const [tab, setTab] = useState('student')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  const tabClass = (name) =>
    `flex-1 py-2 font-semibold ${
      tab === name
        ? 'border-b-2 border-blue-700 text-blue-700'
        : 'text-gray-500'
    }`

  async function handleLogin(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password)
      const token = await cred.user.getIdTokenResult()
      const role = token.claims.role

      const allowed =
        tab === 'student' ? role === 'student' : PERSONNEL_ROLES.includes(role)

      if (!allowed) {
        await signOut(auth)
        setError(
          tab === 'student'
            ? 'This is not a student account. Try the School Personnel tab.'
            : 'This is not a school personnel account. Try the Student Portal tab.'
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

  return (
    <div className="flex min-h-screen items-center justify-center bg-blue-50 p-6">
      <form
        onSubmit={handleLogin}
        className="w-full max-w-sm rounded-xl bg-white p-6 shadow"
      >
        <h1 className="mb-4 text-center text-2xl font-bold text-blue-800">
          Log In
        </h1>
        <div className="mb-4 flex">
          <button type="button" onClick={() => setTab('student')} className={tabClass('student')}>
            Student Portal
          </button>
          <button type="button" onClick={() => setTab('personnel')} className={tabClass('personnel')}>
            School Personnel
          </button>
        </div>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={tab === 'student' ? 'Student email' : 'Staff email'}
          className="mb-3 w-full rounded border p-2"
          required
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          className="mb-4 w-full rounded border p-2"
          required
        />
        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {loading ? 'Logging in...' : 'Log In'}
        </button>
      </form>
    </div>
  )
}