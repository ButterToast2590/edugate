import { useEffect, useState } from 'react'
import { apiFetch } from '../api'

const emptyForm = { academicYear: '', semester: '1', enrollmentStart: '', enrollmentEnd: '' }
const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }

const fmt = (iso) =>
  new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })

export default function AcademicPeriods() {
  const [periods, setPeriods] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [message, setMessage] = useState('')

  async function load() {
    const data = await apiFetch('/api/academic-periods')
    if (Array.isArray(data)) setPeriods(data)
    else setMessage(data.error || 'Could not load academic periods')
  }

  useEffect(() => {
    load()
    // refresh every minute so the status follows the schedule
    const id = setInterval(load, 60000)
    return () => clearInterval(id)
  }, [])

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function handleSubmit(e) {
    e.preventDefault()
    setMessage('')
    const data = await apiFetch('/api/academic-periods', {
      method: 'POST',
      body: JSON.stringify({
        academicYear: form.academicYear,
        semester: Number(form.semester),
        enrollmentStart: new Date(form.enrollmentStart).toISOString(),
        enrollmentEnd: new Date(form.enrollmentEnd).toISOString(),
      }),
    })
    if (data.error) {
      setMessage(data.error)
      return
    }
    setForm(emptyForm)
    setMessage('Academic period saved.')
    load()
  }

  async function makeCurrent(id) {
    const data = await apiFetch('/api/academic-periods/' + id + '/current', { method: 'PATCH' })
    setMessage(data.error || id + ' is now the current period.')
    load()
  }

  async function setOverride(p, mode) {
    const data = await apiFetch('/api/academic-periods/' + p.id + '/override', {
      method: 'PATCH',
      body: JSON.stringify({ mode }),
    })
    if (data.error) setMessage(data.error)
    else if (mode === null) setMessage('Enrollment now follows the schedule.')
    else setMessage('Enrollment manually ' + (mode === 'open' ? 'opened.' : 'closed.'))
    load()
  }

  const input = 'rounded border p-2'
  const label = 'flex flex-col gap-1 text-sm text-gray-600'

  return (
    <div>
      <h2 className="mt-8 text-xl font-semibold">Academic periods</h2>

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className={label}>
          Academic year
          <input className={input} placeholder="e.g. 2026-2027" value={form.academicYear} onChange={set('academicYear')} required />
        </label>
        <label className={label}>
          Semester
          <select className={input} value={form.semester} onChange={set('semester')}>
            <option value="1">1st semester</option>
            <option value="2">2nd semester</option>
            <option value="3">Summer</option>
          </select>
        </label>
        <label className={label}>
          Enrollment opens
          <input className={input} type="datetime-local" value={form.enrollmentStart} onChange={set('enrollmentStart')} required />
        </label>
        <label className={label}>
          Enrollment closes
          <input className={input} type="datetime-local" value={form.enrollmentEnd} onChange={set('enrollmentEnd')} required />
        </label>
        <button className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800 sm:col-span-2">
          Add academic period
        </button>
      </form>

      {message && <p className="mt-3 text-sm text-gray-700">{message}</p>}

      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-gray-600">
              <th className="py-2">Period</th>
              <th>Schedule</th>
              <th>Status</th>
              <th>Enrollment</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.id} className="border-b">
                <td className="py-2 font-semibold">
                  {p.academicYear}, {semesterName[p.semester]}
                </td>
                <td>
                  {fmt(p.enrollmentStart)}
                  <br />
                  to {fmt(p.enrollmentEnd)}
                </td>
                <td>{p.isCurrent ? 'Current' : 'Previous / upcoming'}</td>
                <td>
                  {p.enrollmentOpen ? 'Open' : 'Closed'}
                  {p.isCurrent && (
                    <span className="block text-xs text-gray-500">
                      {p.override ? 'manual' : 'by schedule'}
                    </span>
                  )}
                </td>
                <td className="space-x-4 text-right">
                  {!p.isCurrent && (
                    <button onClick={() => makeCurrent(p.id)} className="text-blue-700 hover:underline">
                      Set as current
                    </button>
                  )}
                  {p.isCurrent && !p.enrollmentOpen && (
                    <button onClick={() => setOverride(p, 'open')} className="text-blue-700 hover:underline">
                      Open now
                    </button>
                  )}
                  {p.isCurrent && p.enrollmentOpen && (
                    <button onClick={() => setOverride(p, 'closed')} className="text-blue-700 hover:underline">
                      Close now
                    </button>
                  )}
                  {p.isCurrent && p.override && (
                    <button onClick={() => setOverride(p, null)} className="text-blue-700 hover:underline">
                      Use schedule
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {periods.length === 0 && (
              <tr>
                <td colSpan="5" className="py-4 text-gray-500">No academic periods yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}