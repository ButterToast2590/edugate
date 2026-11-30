import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { sendEmailVerification, signInWithEmailAndPassword } from 'firebase/auth'
import { auth } from '../firebase'

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'

export default function Register() {
  const navigate = useNavigate()
  const [programs, setPrograms] = useState([])
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    programCode: '',
    applicantType: 'FRESHMAN',
    yearLevel: '1',
    contactNumber: '',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch(API + '/api/students/programs')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setPrograms(data)
          if (data[0]) setForm((f) => ({ ...f, programCode: f.programCode || data[0].code }))
        }
      })
      .catch(() => {})
  }, [])

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  const mappedClassification =
    form.applicantType === 'FRESHMAN' ? 'Regular' : 'Irregular'

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)

    try {
      const res = await fetch(API + '/api/students/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          yearLevel: Number(form.yearLevel),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Could not complete registration')
        setBusy(false)
        return
      }

      const cred = await signInWithEmailAndPassword(auth, form.email.trim(), form.password)
      await sendEmailVerification(cred.user).catch(() => {})
      await cred.user.getIdToken(true)
      navigate('/student')
    } catch {
      setError('Could not connect to the server. Make sure the backend is running.')
      setBusy(false)
    }
  }

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'

  return (
    <div className="mx-auto max-w-lg px-6 py-10">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
          <h1 className="text-2xl font-bold text-ink">Student Registration</h1>
        </div>
        <Link
          to="/"
          className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface"
        >
          Back home
        </Link>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 rounded-card border border-line bg-white p-6">
        <p className="text-sm text-muted">
          Register with your personal email to get your Enrollment Number (valid until the end of today) and verification link.
        </p>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-4">
          <label className={label}>
            First name
            <input
              className={field}
              placeholder="e.g. Juan"
              value={form.firstName}
              onChange={set('firstName')}
              required
            />
          </label>
          <label className={label}>
            Last name
            <input
              className={field}
              placeholder="e.g. Dela Cruz"
              value={form.lastName}
              onChange={set('lastName')}
              required
            />
          </label>
        </div>

        <label className={label}>
          Personal email address
          <input
            type="email"
            className={field}
            placeholder="you@example.com"
            value={form.email}
            onChange={set('email')}
            required
          />
        </label>

        <label className={label}>
          Password
          <input
            type="password"
            className={field}
            placeholder="At least 6 characters"
            value={form.password}
            onChange={set('password')}
            minLength={6}
            required
          />
        </label>

        <label className={label}>
          Applicant type
          <select className={field} value={form.applicantType} onChange={set('applicantType')}>
            <option value="FRESHMAN">Freshman (Regular)</option>
            <option value="TRANSFEREE">Transferee (Irregular)</option>
            <option value="SHIFTEE">Shiftee (Irregular)</option>
          </select>
          <span className="text-xs font-normal text-muted">
            Classification: <strong className="text-ink">{mappedClassification}</strong>
          </span>
        </label>

        <label className={label}>
          Course / Program
          <select
            className={field}
            value={form.programCode}
            onChange={set('programCode')}
            required
          >
            <option value="">Choose a course</option>
            {programs.map((p) => (
              <option key={p.code} value={p.code}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-4">
          <label className={label}>
            Year level
            <select className={field} value={form.yearLevel} onChange={set('yearLevel')}>
              <option value="1">1st Year</option>
              <option value="2">2nd Year</option>
              <option value="3">3rd Year</option>
              <option value="4">4th Year</option>
            </select>
          </label>
          <label className={label}>
            Contact number (optional)
            <input
              className={field}
              placeholder="e.g. 09171234567"
              value={form.contactNumber}
              onChange={set('contactNumber')}
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-ios-blue py-3 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          {busy ? 'Creating account...' : 'Create account & get Enrollment Number'}
        </button>

        <p className="text-center text-sm text-muted">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-ios-blue hover:underline">
            Log in
          </Link>
        </p>
      </form>
    </div>
  )
}