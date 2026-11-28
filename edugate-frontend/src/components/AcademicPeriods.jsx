import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'

const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const label = (p) => p.academicYear + ', ' + semesterName[p.semester]
const fmt = (iso) => new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })

// Once the academic year is over (January 1 after its second year), its dates are locked
const isLocked = (p) => new Date().getFullYear() >= Number(p.academicYear.slice(0, 4)) + 2

const pad = (n) => String(n).padStart(2, '0')
// ISO string -> the value a datetime-local input expects, in this computer's time zone
function toLocalInput(iso) {
  const d = new Date(iso)
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  )
}

const emptyForm = () => ({ semester: '1', enrollmentStart: '', enrollmentEnd: '' })

function statusLabel(p) {
  if (p.isCurrent) return 'Current'
  const now = new Date()
  if (new Date(p.enrollmentEnd) < now) return 'Past'
  if (new Date(p.enrollmentStart) > now) return 'Upcoming'
  return 'Not current'
}

export default function AcademicPeriods() {
  const thisYear = new Date().getFullYear()
  const [periods, setPeriods] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null) // { kind, period }
  const formRef = useRef(null)

  async function load(silent = false) {
    const data = await apiFetch('/api/academic-periods')
    if (Array.isArray(data)) setPeriods(data)
    else if (!silent) setNotice({ type: 'error', text: data.error || 'Could not load academic periods' })
    setLoading(false)
  }

  useEffect(() => {
    load()
    // refresh every minute so the status follows the schedule
    const id = setInterval(() => load(true), 60000)
    return () => clearInterval(id)
  }, [])

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  function resetForm() {
    setEditing(null)
    setForm(emptyForm())
  }

  function startEdit(p) {
    setEditing(p)
    setForm({
      semester: String(p.semester),
      enrollmentStart: toLocalInput(p.enrollmentStart),
      enrollmentEnd: toLocalInput(p.enrollmentEnd),
    })
    setNotice(null)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function buildPayload() {
    const start = new Date(form.enrollmentStart)
    const end = new Date(form.enrollmentEnd)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return { error: 'Enter both the opening and the closing date and time.' }
    }
    if (end <= start) return { error: 'The closing time must be after the opening time.' }
    if (end <= new Date()) return { error: 'The closing time must be in the future.' }

    const body = { enrollmentStart: start.toISOString(), enrollmentEnd: end.toISOString() }
    if (!editing) {
      body.academicYear = thisYear + '-' + (thisYear + 1)
      body.semester = Number(form.semester)
    }
    return { body }
  }

  async function save(body) {
    setBusy(true)
    const isEdit = editing !== null
    const data = await apiFetch(isEdit ? '/api/academic-periods/' + editing.id : '/api/academic-periods', {
      method: isEdit ? 'PATCH' : 'POST',
      body: JSON.stringify(body),
    })
    setBusy(false)
    if (data.error) {
      setNotice({ type: 'error', text: data.error })
      return
    }
    setNotice({ type: 'ok', text: isEdit ? 'Enrollment dates updated.' : 'Academic period added.' })
    resetForm()
    load()
  }

  function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setNotice(null)
    const result = buildPayload()
    if (result.error) {
      setNotice({ type: 'error', text: result.error })
      return
    }
    save(result.body)
  }

  async function run(path, options, okText) {
    setNotice(null)
    setBusy(true)
    const data = await apiFetch(path, options)
    setBusy(false)
    if (data.error) setNotice({ type: 'error', text: data.error })
    else setNotice({ type: 'ok', text: okText })
    load()
    return !data.error
  }

  const setOverride = (p, mode, okText) =>
    run('/api/academic-periods/' + p.id + '/override', {
      method: 'PATCH',
      body: JSON.stringify({ mode }),
    }, okText)

  async function handleConfirm() {
    const c = confirm
    setConfirm(null)
    const p = c.period
    if (c.kind === 'current') {
      await run('/api/academic-periods/' + p.id + '/current', { method: 'PATCH' }, label(p) + ' is now the current period.')
    } else if (c.kind === 'open') {
      await setOverride(p, 'open', 'Enrollment manually opened.')
    } else if (c.kind === 'close') {
      await setOverride(p, 'closed', 'Enrollment manually closed.')
    } else if (c.kind === 'delete') {
      const ok = await run('/api/academic-periods/' + p.id, { method: 'DELETE' }, p.id + ' deleted.')
      if (ok && editing && editing.id === p.id) resetForm()
    }
  }

  function dialogFor(c) {
    const current = periods.find((x) => x.isCurrent)
    switch (c.kind) {
      case 'current':
        return {
          title: 'Make ' + label(c.period) + ' the current period?',
          message: current
            ? 'Enrollment for ' + label(current) + ' will be closed and its manual setting cleared.'
            : 'Students will be able to enroll in it when its enrollment window opens.',
          confirmLabel: 'Set as current',
        }
      case 'open':
        return {
          title: 'Open enrollment now?',
          message: 'Students can enroll right away, even if the scheduled window has not started. It stays open until you close it or switch back to the schedule.',
          confirmLabel: 'Open now',
        }
      case 'close':
        return {
          title: 'Close enrollment now?',
          message: 'Students cannot enroll until you open it again or switch back to the schedule.',
          confirmLabel: 'Close now',
          danger: true,
        }
      default:
        return {
          title: 'Delete ' + c.period.id + '?',
          message: 'This removes the period for good. Use it only to fix a mistake. If personnel are assigned to it, remove them first.',
          confirmLabel: 'Delete',
          danger: true,
          requireText: c.period.id,
        }
    }
  }

  const input = 'rounded border p-2'
  const label2 = 'flex flex-col gap-1 text-sm text-gray-600'
  const noCurrent = !loading && periods.length > 0 && !periods.some((p) => p.isCurrent)

  return (
    <div>
      <h2 ref={formRef} className="mt-8 text-xl font-semibold">Academic periods</h2>
      <p className="mt-1 text-sm text-gray-600">
        Times use this computer's time zone. Only the current period can be open for enrollment.
      </p>

      {noCurrent && (
        <p className="mt-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          No academic period is set as current, so enrollment is closed for everyone. Use
          Set as current on a period below.
        </p>
      )}

      {editing && (
        <p className="mt-4 text-sm text-gray-600">
          Editing {label(editing)}. Only the enrollment dates can be changed.
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className={label2}>
          Academic year
          <div className="rounded border bg-gray-100 p-2 text-gray-800">
            {editing ? editing.academicYear : thisYear + '-' + (thisYear + 1)}
          </div>
          <span className="text-xs text-gray-500">
            {editing
              ? 'Cannot be changed after saving.'
              : 'Set automatically from the current year. Only this year can be created.'}
          </span>
        </div>
        <label className={label2}>
          Semester
          <select
            className={input + (editing ? ' bg-gray-100' : '')}
            value={form.semester}
            onChange={set('semester')}
            disabled={editing !== null}
          >
            <option value="1">1st semester</option>
            <option value="2">2nd semester</option>
            <option value="3">Summer</option>
          </select>
        </label>
        <label className={label2}>
          Enrollment opens
          <input className={input} type="datetime-local" value={form.enrollmentStart} onChange={set('enrollmentStart')} required />
        </label>
        <label className={label2}>
          Enrollment closes
          <input
            className={input}
            type="datetime-local"
            min={toLocalInput(new Date().toISOString())}
            value={form.enrollmentEnd}
            onChange={set('enrollmentEnd')}
            required
          />
        </label>
        <button
          disabled={busy}
          className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy ? 'Saving...' : editing ? 'Save dates' : 'Add academic period'}
        </button>
        {editing && (
          <button type="button" onClick={resetForm} className="rounded border border-blue-700 py-2 text-blue-700 hover:bg-blue-100">
            Cancel
          </button>
        )}
      </form>

      {notice && (
        <p className={'mt-3 text-sm ' + (notice.type === 'error' ? 'text-red-600' : 'text-green-700')}>
          {notice.text}
        </p>
      )}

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
              <tr key={p.id} className="border-b align-top">
                <td className="py-2 font-semibold">{label(p)}</td>
                <td>
                  {fmt(p.enrollmentStart)}
                  <br />
                  to {fmt(p.enrollmentEnd)}
                </td>
                <td>{statusLabel(p)}</td>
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
                    <button disabled={busy} onClick={() => setConfirm({ kind: 'current', period: p })} className="text-blue-700 hover:underline disabled:opacity-50">
                      Set as current
                    </button>
                  )}
                  {p.isCurrent && !p.enrollmentOpen && (
                    <button disabled={busy} onClick={() => setConfirm({ kind: 'open', period: p })} className="text-blue-700 hover:underline disabled:opacity-50">
                      Open now
                    </button>
                  )}
                  {p.isCurrent && p.enrollmentOpen && (
                    <button disabled={busy} onClick={() => setConfirm({ kind: 'close', period: p })} className="text-blue-700 hover:underline disabled:opacity-50">
                      Close now
                    </button>
                  )}
                  {p.isCurrent && p.override && (
                    <button disabled={busy} onClick={() => setOverride(p, null, 'Enrollment now follows the schedule.')} className="text-blue-700 hover:underline disabled:opacity-50">
                      Use schedule
                    </button>
                  )}
                  {isLocked(p) ? (
                    <span className="text-xs text-gray-400">Locked (academic year over)</span>
                  ) : (
                    <button disabled={busy} onClick={() => startEdit(p)} className="text-blue-700 hover:underline disabled:opacity-50">
                      Edit dates
                    </button>
                  )}
                  {!p.isCurrent && (
                    <button disabled={busy} onClick={() => setConfirm({ kind: 'delete', period: p })} className="text-red-600 hover:underline disabled:opacity-50">
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {loading && (
              <tr>
                <td colSpan="5" className="py-4 text-gray-500">Loading...</td>
              </tr>
            )}
            {!loading && periods.length === 0 && (
              <tr>
                <td colSpan="5" className="py-4 text-gray-500">No academic periods yet. Add your first one above.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {confirm && (
        <ConfirmDialog
          {...dialogFor(confirm)}
          onConfirm={handleConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  )
}