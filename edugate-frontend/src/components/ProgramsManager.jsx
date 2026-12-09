import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'
import shared from 'edugate-shared'
import { normalizeStatus } from '../lib/status'

const emptyForm = { code: '', name: '', years: '4' }
const { cleanCode, HttpError, readCourseCode, readCourseName, readYears } = shared

export default function ProgramsManager() {
  const toast = useToast()
  const [programs, setPrograms] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [drawer, setDrawer] = useState(null) // { editing: program or null, initial: form values }
  const [form, setForm] = useState(emptyForm)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null) // { kind: 'delete' | 'deactivate', item }

  async function load() {
    setLoading(true)
    try {
      const data = await apiFetch('/api/programs')
      if (Array.isArray(data)) {
        setPrograms(data.map((program) => ({ ...program, status: normalizeStatus(program.status) })))
        setLoadError('')
      } else {
        setLoadError(data?.error || 'Could not load courses')
      }
    } catch (error) {
      console.error('Could not load courses:', error)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  function openDrawer(program) {
    if (busy) return
    const initial = program
      ? { code: program.code, name: program.name, years: String(program.years) }
      : emptyForm
    setForm(initial)
    setFormError('')
    setFieldErrors({})
    setDrawer({ editing: program, initial })
  }

  const closeDrawer = () => setDrawer(null)

  const dirty =
    drawer !== null &&
    (form.code !== drawer.initial.code ||
      form.name !== drawer.initial.name ||
      form.years !== drawer.initial.years)

  const set = (key) => (e) => {
    const value = key === 'code' ? cleanCode(e.target.value) : e.target.value
    setForm({ ...form, [key]: value })
    setFieldErrors((current) => ({ ...current, [key]: '' }))
    setFormError('')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setFormError('')
    setFieldErrors({})
    let courseCode
    let courseName
    let years
    try {
      courseCode = readCourseCode(form.code)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      setFieldErrors({ code: error.message })
      return
    }
    try {
      courseName = readCourseName(form.name)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      setFieldErrors({ name: error.message })
      return
    }
    try {
      years = readYears(Number(form.years))
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      setFieldErrors({ years: error.message })
      return
    }
    setBusy(true)
    const editing = drawer.editing
    const data = await apiFetch(editing ? '/api/programs/' + editing.code : '/api/programs', {
      method: editing ? 'PATCH' : 'POST',
      body: JSON.stringify({ code: courseCode, name: courseName, years }),
    })
    setBusy(false)
    if (data.error) {
      if (data.field) setFieldErrors((current) => ({ ...current, [data.field]: data.error }))
      else setFormError(data.error)
      return
    }
    toast.success(form.code + (editing ? ' updated.' : ' added.'))
    closeDrawer()
    load()
  }

  async function changeStatus(p, activate) {
    setBusy(true)
    const data = await apiFetch('/api/programs/' + p.code + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ active: activate }),
    })
    setBusy(false)
    if (data.error) toast.error(data.error)
    else toast.success(p.code + (activate ? ' activated.' : ' deactivated.'))
    load()
  }

  function toggleStatus(p) {
    if (busy) return
    if (p.status === 'INACTIVE') changeStatus(p, true)
    else setConfirm({ kind: 'deactivate', item: p })
  }

  async function deleteProgram(p) {
    setBusy(true)
    const data = await apiFetch('/api/programs/' + p.code, { method: 'DELETE' })
    setBusy(false)
    if (data.error) toast.error(data.error)
    else toast.success(p.code + ' deleted.')
    load()
  }

  async function handleConfirm() {
    const { kind, item } = confirm
    setConfirm(null)
    if (kind === 'delete') await deleteProgram(item)
    else await changeStatus(item, false)
  }

  const visiblePrograms = useMemo(() => {
    const query = search.trim().toLowerCase()
    return programs.filter((program) => {
      const matchesSearch =
        !query ||
        String(program.code || '').toLowerCase().includes(query) ||
        String(program.name || '').toLowerCase().includes(query)
      const matchesStatus = statusFilter === 'ALL' || program.status === statusFilter
      return matchesSearch && matchesStatus
    })
  }, [programs, search, statusFilter])

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key) => field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Courses</h2>
          <p className="mt-1 text-sm text-muted">
            Manage degree programs and their course codes. Subjects are managed in the Subject catalog.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openDrawer(null)}
          disabled={busy}
          className="rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          Add course
        </button>
      </div>

      {!loading && loadError && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button
            type="button"
            onClick={load}
            disabled={busy}
            className="font-medium text-ios-blue hover:underline disabled:opacity-50"
          >
            Try again
          </button>
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <input
          aria-label="Search courses by code or name"
          className="min-w-0 flex-1 rounded-xl border border-border-subtle bg-card-surface px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-soft-gold"
          placeholder="Search by course code or name"
          maxLength={120}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="Filter courses by status"
          className="rounded-xl border border-border-subtle bg-card-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-soft-gold"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          <option value="ALL">All statuses</option>
          <option value="ACTIVE">Active only</option>
          <option value="INACTIVE">Inactive only</option>
        </select>
      </div>
      {!loading && !loadError && (
        <p className="mt-2 text-sm text-muted">
          Showing {visiblePrograms.length} of {programs.length} courses
        </p>
      )}

      <div className="mt-3 overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-3 font-medium">Code</th>
              <th className="font-medium">Name</th>
              <th className="font-medium">Years</th>
              <th className="font-medium">Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visiblePrograms.map((p) => {
              const inactive = p.status === 'INACTIVE'
              return (
                <tr key={p.code} className={'border-b border-line last:border-0 ' + (inactive ? 'text-muted' : '')}>
                  <td className="px-4 py-3 font-semibold">{p.code}</td>
                  <td>{p.name}</td>
                  <td>{p.years}</td>
                  <td>
                    <span
                      className={
                        'rounded-full px-2.5 py-0.5 text-xs font-medium ' +
                        (inactive ? 'bg-surface text-muted' : 'bg-ios-blue/10 text-ios-blue')
                      }
                    >
                      {inactive ? 'Inactive' : 'Active'}
                    </span>
                  </td>
                  <td className="space-x-4 whitespace-nowrap px-4 text-right">
                    <button onClick={() => openDrawer(p)} disabled={busy} className={link}>
                      Edit
                    </button>
                    <button onClick={() => toggleStatus(p)} disabled={busy} className={link}>
                      {inactive ? 'Activate' : 'Deactivate'}
                    </button>
                    <button
                      onClick={() => setConfirm({ kind: 'delete', item: p })}
                      disabled={busy}
                      className="text-red-600 hover:underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              )
            })}
            {loading && (
              <tr>
                <td colSpan="5" className="px-4 py-6 text-muted">Loading...</td>
              </tr>
            )}
            {!loading && !loadError && programs.length === 0 && (
              <tr>
                <td colSpan="5" className="px-4 py-6 text-muted">
                  No courses yet. Click Add course to create the first one.
                </td>
              </tr>
            )}
            {!loading && !loadError && programs.length > 0 && visiblePrograms.length === 0 && (
              <tr>
                <td colSpan="5" className="px-4 py-6 text-muted">
                  No courses match your search or status filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {drawer && (
        <Drawer
          title={drawer.editing ? 'Edit course' : 'Add course'}
          description="Manage the course name, code, and expected years to completion."
          dirty={dirty}
          busy={busy}
          onClose={closeDrawer}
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
                form="program-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : drawer.editing ? 'Save changes' : 'Add course'}
              </button>
            </>
          )}
        >
          <form id="program-form" noValidate onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {formError}
              </p>
            )}
            <label className={label}>
              Course code
              <input
                className={fieldClass('code')}
                placeholder="e.g. BSIT"
                value={form.code}
                onChange={set('code')}
                maxLength={20}
                minLength={2}
                disabled={drawer.editing !== null || busy}
                aria-invalid={Boolean(fieldErrors.code)}
                aria-describedby={fieldErrors.code ? 'course-code-error' : undefined}
                required
              />
              {fieldErrors.code && (
                <span id="course-code-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.code}
                </span>
              )}
              {!drawer.editing && (
                <span className="text-xs font-normal text-muted">
                  Cannot be changed after saving, so double-check it.
                </span>
              )}
            </label>
            <label className={label}>
              Course name
              <input
                className={fieldClass('name')}
                placeholder="e.g. Bachelor of Science in Information Technology"
                value={form.name}
                onChange={set('name')}
                maxLength={100}
                minLength={3}
                disabled={busy}
                autoFocus={drawer.editing !== null}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? 'course-name-error' : undefined}
                required
              />
              {fieldErrors.name && (
                <span id="course-name-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.name}
                </span>
              )}
            </label>
            <label className={label}>
              Years to complete
              <select
                className={fieldClass('years')}
                value={form.years}
                onChange={set('years')}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.years)}
                aria-describedby={fieldErrors.years ? 'course-years-error' : undefined}
              >
                {[1, 2, 3, 4, 5, 6].map((y) => (
                  <option key={y} value={y}>
                    {y} {y === 1 ? 'year' : 'years'}
                  </option>
                ))}
              </select>
              {fieldErrors.years && (
                <span id="course-years-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.years}
                </span>
              )}
            </label>
          </form>
        </Drawer>
      )}

      {confirm && (
        <ConfirmDialog
          title={(confirm.kind === 'delete' ? 'Delete ' : 'Deactivate ') + confirm.item.code + '?'}
          message={
            confirm.kind === 'delete'
              ? 'This permanently deletes the course and cannot be undone. Use it only to remove a mistake. If the course is used anywhere, deactivate it instead.'
              : 'It can no longer be chosen for new records. Existing records are kept, and you can activate it again later.'
          }
          confirmLabel={confirm.kind === 'delete' ? 'Delete permanently' : 'Deactivate'}
          danger
          requireText={confirm.kind === 'delete' ? confirm.item.code : ''}
          onConfirm={handleConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  )
}