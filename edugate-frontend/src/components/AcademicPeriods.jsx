import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'

const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const periodLabel = (p) => p.academicYear + ', ' + semesterName[p.semester]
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

function statusBadge(p) {
  if (p.isCurrent) return { text: 'Current', cls: 'bg-ios-blue/10 text-ios-blue' }
  const now = new Date()
  if (new Date(p.enrollmentEnd) < now) return { text: 'Past', cls: 'bg-surface text-muted' }
  if (new Date(p.enrollmentStart) > now) return { text: 'Upcoming', cls: 'bg-amber-50 text-amber-800' }
  return { text: 'Not current', cls: 'bg-surface text-muted' }
}

export default function AcademicPeriods() {
  const toast = useToast()
  const thisYear = new Date().getFullYear()
  const [periods, setPeriods] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [formInitial, setFormInitial] = useState(emptyForm())
  const [editing, setEditing] = useState(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null) // { kind, period }

  async function load(silent = false) {
    if (!silent) setLoading(true)
    const data = await apiFetch('/api/academic-periods')
    if (Array.isArray(data)) {
      setPeriods(data)
      setLoadError('')
    } else if (!silent) {
      setLoadError(data.error || 'Could not load academic periods')
    }
    setLoading(false)
  }

  useEffect(() => {
    load()
    // refresh every minute so the status follows the schedule
    const id = setInterval(() => load(true), 60000)
    return () => clearInterval(id)
  }, [])

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value })
    setFieldErrors((current) => ({ ...current, [key]: '' }))
    setFormError('')
  }

  function resetForm() {
    setEditing(null)
    const initialForm = emptyForm()
    setForm(initialForm)
    setFormInitial(initialForm)
    setDrawerOpen(false)
    setFormError('')
    setFieldErrors({})
  }

  function startAdd() {
    if (busy) return
    setEditing(null)
    const initialForm = emptyForm()
    setForm(initialForm)
    setFormInitial(initialForm)
    setFormError('')
    setFieldErrors({})
    setDrawerOpen(true)
  }

  function startEdit(p) {
    if (busy) return
    const initialForm = {
      semester: String(p.semester),
      enrollmentStart: toLocalInput(p.enrollmentStart),
      enrollmentEnd: toLocalInput(p.enrollmentEnd),
    }
    setEditing(p)
    setForm(initialForm)
    setFormInitial(initialForm)
    setFormError('')
    setFieldErrors({})
    setDrawerOpen(true)
  }

  function buildPayload() {
    if (!form.enrollmentStart) {
      return { error: 'Enter the opening date and time.', field: 'enrollmentStart' }
    }
    if (!form.enrollmentEnd) {
      return { error: 'Enter the closing date and time.', field: 'enrollmentEnd' }
    }
    const start = new Date(form.enrollmentStart)
    const end = new Date(form.enrollmentEnd)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return { error: 'Enter a valid date and time.', field: 'enrollmentStart' }
    }
    if (end <= start) return { error: 'The closing time must be after the opening time.', field: 'enrollmentEnd' }
    if (end - start < 24 * 60 * 60 * 1000) {
      return { error: 'Enrollment window must be at least 24 hours long.', field: 'enrollmentEnd' }
    }
    if (end <= new Date()) return { error: 'The closing time must be in the future.', field: 'enrollmentEnd' }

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
      if (['semester', 'enrollmentStart', 'enrollmentEnd'].includes(data.field)) {
        setFieldErrors((current) => ({ ...current, [data.field]: data.error }))
      } else {
        setFormError(data.error)
      }
      return
    }
    toast.success(isEdit ? 'Enrollment dates updated.' : 'Academic period added.')
    resetForm()
    load()
  }

  function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setFormError('')
    const result = buildPayload()
    if (result.error) {
      if (result.field) setFieldErrors((current) => ({ ...current, [result.field]: result.error }))
      else setFormError(result.error)
      return
    }
    save(result.body)
  }

  async function run(path, options, okText) {
    setBusy(true)
    const data = await apiFetch(path, options)
    setBusy(false)
    if (data.error) {
      toast.error(data.error)
      return false
    }
    toast.success(okText)
    load()
    return true
  }

  const setOverride = (p, mode, okText) =>
    run(
      '/api/academic-periods/' + p.id + '/override',
      {
        method: 'PATCH',
        body: JSON.stringify({ mode }),
      },
      okText
    )

  async function handleConfirm() {
    const c = confirm
    setConfirm(null)
    const p = c.period
    if (c.kind === 'current') {
      await run('/api/academic-periods/' + p.id + '/current', { method: 'PATCH' }, periodLabel(p) + ' is now the current period.')
    } else if (c.kind === 'open') {
      await setOverride(p, 'open', 'Enrollment manually opened.')
    } else if (c.kind === 'close') {
      await setOverride(p, 'closed', 'Enrollment manually closed.')
    } else if (c.kind === 'delete') {
      const ok = await run(
        '/api/academic-periods/' + p.id,
        { method: 'DELETE' },
        periodLabel(p) + ' deleted.'
      )
      if (ok && editing && editing.id === p.id) resetForm()
    }
  }

  function dialogFor(c) {
    const current = periods.find((x) => x.isCurrent)
    switch (c.kind) {
      case 'current':
        return {
          title: 'Make ' + periodLabel(c.period) + ' the current period?',
          message: current
            ? 'Enrollment for ' + periodLabel(current) + ' will be closed and its manual setting cleared.'
            : 'Students will be able to enroll in it when its enrollment window opens.',
          confirmLabel: 'Set as current',
        }
      case 'open':
        return {
          title: 'Open enrollment now?',
          message:
            'Students can enroll right away, even if the scheduled window has not started. It stays open until you close it or switch back to the schedule.',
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
          title: 'Delete ' + periodLabel(c.period) + '?',
          message:
            'This permanently removes the period. Current periods cannot be deleted; set another period as current first. Remove any offerings and enrollment personnel assigned to it before deleting.',
          confirmLabel: 'Delete',
          danger: true,
          requireText: periodLabel(c.period),
        }
    }
  }

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key) => field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const formLabel = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'
  const noCurrent = !loading && !loadError && periods.length > 0 && !periods.some((p) => p.isCurrent)
  const dirty =
    drawerOpen &&
    (form.semester !== formInitial.semester ||
      form.enrollmentStart !== formInitial.enrollmentStart ||
      form.enrollmentEnd !== formInitial.enrollmentEnd)

  return (
    <div>
      <div className="mt-8 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Academic periods</h2>
          <p className="mt-1 text-sm text-muted">
            Times use this computer&apos;s time zone. Enrollment windows must be at least 24 hours.
            Only the current period can be open for enrollment.
          </p>
        </div>
        <button
          type="button"
          onClick={startAdd}
          disabled={busy}
          className="shrink-0 rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          Add academic period
        </button>
      </div>

      {!loading && loadError && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button
            type="button"
            onClick={() => load()}
            disabled={busy}
            className="font-medium text-ios-blue hover:underline disabled:opacity-50"
          >
            Try again
          </button>
        </p>
      )}

      {noCurrent && (
        <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          No academic period is set as current, so enrollment is closed for everyone. Use
          Set as current on a period below.
        </p>
      )}

      <div className="mt-6 overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-3 font-medium">Period</th>
              <th className="font-medium">Schedule</th>
              <th className="font-medium">Status</th>
              <th className="font-medium">Enrollment</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => {
              const badge = statusBadge(p)
              return (
                <tr key={p.id} className="border-b border-line align-top last:border-0">
                  <td className="px-4 py-3 font-semibold">{periodLabel(p)}</td>
                  <td className="py-3">
                    {fmt(p.enrollmentStart)}
                    <br />
                    to {fmt(p.enrollmentEnd)}
                  </td>
                  <td className="py-3">
                    <span className={'rounded-full px-2.5 py-0.5 text-xs font-medium ' + badge.cls}>
                      {badge.text}
                    </span>
                  </td>
                  <td className="py-3">
                    {p.enrollmentOpen ? 'Open' : 'Closed'}
                    {p.isCurrent && (
                      <span className="block text-xs text-muted">
                        {p.override ? 'manual' : 'by schedule'}
                      </span>
                    )}
                  </td>
                  <td className="space-x-4 whitespace-nowrap px-4 py-3 text-right">
                    {!p.isCurrent && (
                      <button
                        disabled={busy}
                        onClick={() => setConfirm({ kind: 'current', period: p })}
                        className={link}
                      >
                        Set as current
                      </button>
                    )}
                    {p.isCurrent && !p.enrollmentOpen && (
                      <button
                        disabled={busy}
                        onClick={() => setConfirm({ kind: 'open', period: p })}
                        className={link}
                      >
                        Open now
                      </button>
                    )}
                    {p.isCurrent && p.enrollmentOpen && (
                      <button
                        disabled={busy}
                        onClick={() => setConfirm({ kind: 'close', period: p })}
                        className={link}
                      >
                        Close now
                      </button>
                    )}
                    {p.isCurrent && p.override && (
                      <button
                        disabled={busy}
                        onClick={() => setOverride(p, null, 'Enrollment now follows the schedule.')}
                        className={link}
                      >
                        Use schedule
                      </button>
                    )}
                    {isLocked(p) ? (
                      <span className="text-xs text-muted">Locked (academic year over)</span>
                    ) : (
                      <button
                        disabled={busy}
                        onClick={() => startEdit(p)}
                        className={link}
                      >
                        Edit dates
                      </button>
                    )}
                    {!p.isCurrent && (
                      <button
                        disabled={busy}
                        onClick={() => setConfirm({ kind: 'delete', period: p })}
                        className="text-red-600 hover:underline disabled:opacity-50"
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
            {loading && (
              <tr>
                <td colSpan="5" className="px-4 py-6 text-muted">Loading...</td>
              </tr>
            )}
            {!loading && !loadError && periods.length === 0 && (
              <tr>
                <td colSpan="5" className="px-4 py-6 text-muted">
                  No academic periods yet. Add your first one to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {drawerOpen && (
        <Drawer
          wide
          title={editing ? 'Edit academic period' : 'Add academic period'}
          dirty={dirty}
          busy={busy}
          onClose={() => setDrawerOpen(false)}
          footer={({ requestClose }) => (
            <>
              <button
                type="button"
                onClick={requestClose}
                disabled={busy}
                className="flex-1 rounded-full border border-line py-2.5 font-medium hover:bg-surface disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="academic-period-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : editing ? 'Save dates' : 'Add academic period'}
              </button>
            </>
          )}
        >
          <form id="academic-period-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
            {editing && (
              <p className="text-sm text-muted sm:col-span-2">
                Editing <span className="font-semibold text-ink">{periodLabel(editing)}</span>. Only the enrollment dates can be changed.
              </p>
            )}
            {formError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">
                {formError}
              </p>
            )}

            <div className={formLabel}>
              Academic year
              <div className="rounded-xl bg-surface px-4 py-3 text-sm text-ink">
                {editing ? editing.academicYear : thisYear + '-' + (thisYear + 1)}
              </div>
              <span className="text-xs font-normal text-muted">
                {editing
                  ? 'Cannot be changed after saving.'
                  : 'Set automatically from the current year. Only this year can be created.'}
              </span>
            </div>

            <label className={formLabel}>
              Semester
              <select
                className={fieldClass('semester') + (editing ? ' bg-surface/70' : '')}
                value={form.semester}
                onChange={set('semester')}
                disabled={editing !== null || busy}
                aria-invalid={Boolean(fieldErrors.semester)}
                aria-describedby={fieldErrors.semester ? 'period-semester-error' : undefined}
              >
                <option value="1">1st semester</option>
                <option value="2">2nd semester</option>
                <option value="3">Summer</option>
              </select>
              {fieldErrors.semester && (
                <span id="period-semester-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.semester}
                </span>
              )}
            </label>

            <label className={formLabel}>
              Enrollment opens
              <input
                className={fieldClass('enrollmentStart')}
                type="datetime-local"
                value={form.enrollmentStart}
                onChange={set('enrollmentStart')}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.enrollmentStart)}
                aria-describedby={fieldErrors.enrollmentStart ? 'period-start-error' : undefined}
                required
              />
              {fieldErrors.enrollmentStart && (
                <span id="period-start-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.enrollmentStart}
                </span>
              )}
            </label>

            <label className={formLabel}>
              Enrollment closes
              <input
                className={fieldClass('enrollmentEnd')}
                type="datetime-local"
                min={form.enrollmentStart
                  ? toLocalInput(new Date(new Date(form.enrollmentStart).getTime() + 24 * 60 * 60 * 1000).toISOString())
                  : toLocalInput(new Date().toISOString())}
                value={form.enrollmentEnd}
                onChange={set('enrollmentEnd')}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.enrollmentEnd)}
                aria-describedby={fieldErrors.enrollmentEnd ? 'period-end-error' : undefined}
                required
              />
              {fieldErrors.enrollmentEnd && (
                <span id="period-end-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.enrollmentEnd}
                </span>
              )}
            </label>
          </form>
        </Drawer>
      )}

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