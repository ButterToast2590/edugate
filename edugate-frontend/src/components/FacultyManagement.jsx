import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import PasswordDialog from './PasswordDialog'
import { useToast } from './toastContext'
import shared from 'edugate-shared'
import { normalizeStatus } from '../lib/status'

// Must match EMAIL_DOMAIN in the backend (routes/faculty.js)
const EMAIL_DOMAIN = 'apso.edu.ph'
const SUFFIX = '@' + EMAIL_DOMAIN
const ADMIN_DEPARTMENTS = [
  'Admissions',
  'Academic Affairs',
  'Enrollment Services',
  'Finance',
  'Registrar',
  'Student Affairs',
]

const {
  HttpError,
  cleanPersonName,
  cleanMobile,
  cleanFacultyLocalPart,
  readFirstName,
  readLastName,
  readDepartment,
  readMobile,
  readFacultyEmail,
} = shared

const emptyForm = { firstName: '', lastName: '', username: '', department: '', contactNumber: '' }
const fullName = (f) => [f.firstName, f.lastName].filter(Boolean).join(' ') || '(no name yet)'
const periods = (n) => n + (n === 1 ? ' enrollment period' : ' enrollment periods')

export default function FacultyManagement() {
  const toast = useToast()
  const [faculty, setFaculty] = useState([])
  const [departments, setDepartments] = useState([])
  const [departmentLoadError, setDepartmentLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [drawer, setDrawer] = useState(null) // { editing: faculty or null, initial: form values }
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null) // { kind: 'deactivate' | 'email' | 'reset', faculty?, body? }
  const [secret, setSecret] = useState(null) // { name, email, password }
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')

  async function load() {
    setLoading(true)
    try {
      const data = await apiFetch('/api/faculty')
      if (Array.isArray(data)) {
        if (
          data.some(
            (facultyMember) =>
              !facultyMember ||
              typeof facultyMember.uid !== 'string' ||
              !facultyMember.uid.trim()
          )
        ) {
          setFaculty([])
          setLoadError(
            'A School Personnel account has incomplete details. Refresh the page or contact an administrator.'
          )
          return
        }
        setFaculty(data.map((facultyMember) => ({
          ...facultyMember,
          status: normalizeStatus(facultyMember.status),
        })))
        setLoadError('')
      } else {
        setLoadError(data?.error || 'Could not load faculty')
      }
    } catch (error) {
      console.error('Could not load faculty:', error)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    apiFetch('/api/programs')
      .then((data) => {
        if (!Array.isArray(data)) {
          setDepartmentLoadError(data?.error || shared.MESSAGES.misunderstood)
          return
        }
        setDepartmentLoadError('')
        setDepartments(data.filter((program) => normalizeStatus(program.status) === 'ACTIVE')
          .map((program) => program.name)
          .filter(Boolean))
      })
      .catch((error) => {
        console.error('Could not load active departments:', error)
        setDepartmentLoadError(shared.MESSAGES.misunderstood)
      })
  }, [])

  function openDrawer(f) {
    if (busy) return
    const inDomain = f ? f.email.endsWith(SUFFIX) : false
    const initial = f
      ? {
          firstName: f.firstName || '',
          lastName: f.lastName || '',
          username: inDomain ? f.email.slice(0, -SUFFIX.length) : '',
          department: f.department || '',
          contactNumber: f.contactNumber || '',
        }
      : emptyForm
    setForm(initial)
    setFormError('')
    setFieldErrors({})
    setDrawer({ editing: f, initial })
  }

  const closeDrawer = () => setDrawer(null)

  const dirty =
    drawer !== null &&
    (form.firstName !== drawer.initial.firstName ||
      form.lastName !== drawer.initial.lastName ||
      form.username !== drawer.initial.username ||
      form.department !== drawer.initial.department ||
      form.contactNumber !== drawer.initial.contactNumber)

  const set = (key) => (e) => {
    const raw = e.target.value
    const value = ['firstName', 'lastName'].includes(key)
      ? cleanPersonName(raw)
      : key === 'username'
        ? cleanFacultyLocalPart(raw)
        : key === 'contactNumber'
          ? cleanMobile(raw)
          : raw
    setForm((current) => ({ ...current, [key]: value }))
    const errorKey = key === 'username' ? 'email' : key
    setFieldErrors((current) => ({ ...current, [errorKey]: '' }))
    setFormError('')
  }

  function buildPayload() {
    const editing = drawer?.editing || null
    let firstName
    let lastName
    let department
    let contactNumber
    try {
      firstName = readFirstName(form.firstName)
      lastName = readLastName(form.lastName)
      department = readDepartment(form.department, { required: true })
      contactNumber = readMobile(form.contactNumber, { required: true })
    } catch (error) {
      if (error instanceof HttpError) return { error: error.message, field: error.field }
      throw error
    }

    const body = { firstName, lastName, department, contactNumber }
    // New accounts need an email. When editing, a blank username keeps the current email.
    if (!editing || form.username) {
      let email
      try {
        email = readFacultyEmail(form.username + SUFFIX)
      } catch (error) {
        if (error instanceof HttpError) return { error: error.message, field: error.field }
        throw error
      }
      if (!editing || email !== editing.email) body.email = email
    }
    return { body }
  }

  async function save(body) {
    const editing = drawer?.editing || null
    setBusy(true)
    const isEdit = editing !== null
    const data = await apiFetch(isEdit ? '/api/faculty/' + editing.uid : '/api/faculty', {
      method: isEdit ? 'PATCH' : 'POST',
      body: JSON.stringify(body),
    })
    setBusy(false)
    if (data.error) {
      if (data.field) setFieldErrors((current) => ({ ...current, [data.field]: data.error }))
      else setFormError(data.error)
      return
    }
    if (isEdit) {
      toast.success(
        body.email
          ? 'School Personnel information and email updated. They must log in again with the new email.'
          : 'School Personnel information updated.'
      )
    } else {
      setSecret({
        name: body.firstName + ' ' + body.lastName,
        email: body.email,
        password: data.temporaryPassword,
      })
    }
    closeDrawer()
    load()
  }

  function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setFormError('')
    setFieldErrors({})
    let result
    try {
      result = buildPayload()
    } catch (error) {
      console.error('Could not validate School Personnel form:', error)
      setFormError(shared.MESSAGES.misunderstood)
      return
    }
    if (result.error) {
      if (result.field) setFieldErrors((current) => ({ ...current, [result.field]: result.error }))
      else setFormError(result.error)
      return
    }
    if (drawer?.editing && result.body.email) {
      setConfirm({ kind: 'email', body: result.body })
    } else {
      save(result.body)
    }
  }

  async function changeStatus(f, activate) {
    setBusy(true)
    const data = await apiFetch('/api/faculty/' + f.uid + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ active: activate }),
    })
    setBusy(false)
    if (data.error) toast.error(data.error)
    else toast.success(fullName(f) + (activate ? ' activated.' : ' deactivated.'))
    load()
  }

  function toggleStatus(f) {
    if (busy) return
    if (f.status === 'INACTIVE') changeStatus(f, true)
    else setConfirm({ kind: 'deactivate', faculty: f })
  }

  async function resetPassword(f) {
    setBusy(true)
    const data = await apiFetch('/api/faculty/' + f.uid + '/reset-password', { method: 'POST' })
    setBusy(false)
    if (data.error) {
      toast.error(data.error)
      return
    }
    setSecret({ name: fullName(f), email: f.email, password: data.temporaryPassword })
  }

  function askReset(f) {
    if (busy) return
    setConfirm({ kind: 'reset', faculty: f })
  }

  async function handleConfirm() {
    const c = confirm
    setConfirm(null)
    if (c.kind === 'deactivate') await changeStatus(c.faculty, false)
    else if (c.kind === 'email') await save(c.body)
    else await resetPassword(c.faculty)
  }

  function dialogFor(c) {
    if (c.kind === 'deactivate') {
      const n = c.faculty.assignmentCount
      return {
        title: 'Deactivate ' + fullName(c.faculty) + '?',
        message:
          'They will not be able to log in until you activate the account again. Their records are kept.' +
          (n > 0 ? ' They are assigned to ' + periods(n) + '. Those assignments stay, but show as inactive.' : ''),
        confirmLabel: 'Deactivate',
        danger: true,
      }
    }
    if (c.kind === 'email') {
      return {
        title: 'Change the login email?',
        message:
          'The email changes from ' +
          drawer.editing.email +
          ' to ' +
          c.body.email +
          '. They will be signed out and must log in with the new email.',
        confirmLabel: 'Change email',
      }
    }
    return {
      title: 'Reset password for ' + fullName(c.faculty) + '?',
      message:
        'A new temporary password is created and shown once. The old password stops working right away and they are signed out.',
      confirmLabel: 'Reset password',
      danger: true,
    }
  }

  const q = search.trim().toLowerCase()
  const visible = faculty.filter(
    (f) =>
      (statusFilter === 'ALL' || f.status === statusFilter) &&
      (!q ||
        fullName(f).toLowerCase().includes(q) ||
        f.email.toLowerCase().includes(q) ||
        (f.department || '').toLowerCase().includes(q))
  )

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key) =>
    field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const fieldError = (key) =>
    fieldErrors[key] ? <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors[key]}</span> : null
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'
  const outsideDomain = drawer?.editing && !drawer.editing.email.endsWith(SUFFIX)
  const departmentOptions = [...new Set([
    ...departments,
    ...ADMIN_DEPARTMENTS,
    ...(form.department && !departments.includes(form.department) && !ADMIN_DEPARTMENTS.includes(form.department)
      ? [form.department]
      : []),
  ])]

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">School Personnel management</h2>
          <p className="mt-1 text-sm text-muted">
            Manage School Personnel accounts, login details, and account status.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openDrawer(null)}
          disabled={busy}
          className="rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          Add School Personnel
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
          className="min-w-0 flex-1 rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue"
          placeholder="Search by name, email or department"
          maxLength={254}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ALL">All</option>
          <option value="ACTIVE">Active only</option>
          <option value="INACTIVE">Inactive only</option>
        </select>
      </div>
      <p className="mt-2 text-sm text-muted">
        Showing {visible.length} of {faculty.length} School Personnel
      </p>

      <div className="mt-3 overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="font-medium">Email</th>
              <th className="font-medium">Department</th>
              <th className="font-medium">Contact</th>
              <th className="font-medium">Enrollment duty</th>
              <th className="font-medium">Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((f) => {
              const inactive = f.status === 'INACTIVE'
              return (
                <tr
                  key={f.uid}
                  className={'border-b border-line last:border-0 ' + (inactive ? 'text-muted' : '')}
                >
                  <td className="px-4 py-3 font-semibold">{fullName(f)}</td>
                  <td>{f.email}</td>
                  <td>{f.department || '-'}</td>
                  <td>{f.contactNumber || '-'}</td>
                  <td>{f.assignmentCount > 0 ? periods(f.assignmentCount) : '-'}</td>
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
                    <button type="button" disabled={busy} onClick={() => openDrawer(f)} className={link}>
                      Edit
                    </button>
                    {!inactive && (
                      <button type="button" disabled={busy} onClick={() => askReset(f)} className={link}>
                        Reset password
                      </button>
                    )}
                    <button type="button" disabled={busy} onClick={() => toggleStatus(f)} className={link}>
                      {inactive ? 'Activate' : 'Deactivate'}
                    </button>
                  </td>
                </tr>
              )
            })}
            {loading && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-muted">Loading...</td>
              </tr>
            )}
            {!loading && !loadError && faculty.length === 0 && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-muted">
                  No School Personnel accounts yet. Click Add School Personnel to create the first one.
                </td>
              </tr>
            )}
            {!loading && !loadError && faculty.length > 0 && visible.length === 0 && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-muted">
                  No School Personnel match your search or filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {drawer && (
        <Drawer
          title={drawer.editing ? 'Edit School Personnel' : 'Add School Personnel'}
          description={
            drawer.editing
              ? 'Update this School Personnel account and its contact details.'
              : 'Create a School Personnel account. The temporary password is shown once after saving.'
          }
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
                form="faculty-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : drawer.editing ? 'Save changes' : 'Add School Personnel'}
              </button>
            </>
          )}
        >
          <form id="faculty-form" noValidate onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {formError}
              </p>
            )}
            <label className={label}>
              First name
              <input
                className={fieldClass('firstName')}
                value={form.firstName}
                onChange={set('firstName')}
                minLength={2}
                maxLength={50}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.firstName)}
                aria-describedby={fieldErrors.firstName ? 'faculty-first-name-error' : undefined}
                required
              />
              {fieldErrors.firstName && (
                <span id="faculty-first-name-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.firstName}
                </span>
              )}
            </label>
            <label className={label}>
              Last name
              <input
                className={fieldClass('lastName')}
                value={form.lastName}
                onChange={set('lastName')}
                minLength={2}
                maxLength={50}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.lastName)}
                aria-describedby={fieldErrors.lastName ? 'faculty-last-name-error' : undefined}
                required
              />
              {fieldErrors.lastName && (
                <span id="faculty-last-name-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.lastName}
                </span>
              )}
            </label>

            <div className={label}>
              <label htmlFor="faculty-username">Email</label>
              <div className="flex items-center gap-2">
                <input
                  id="faculty-username"
                  className={fieldClass('email') + ' min-w-0 flex-1'}
                  placeholder="e.g. jdelacruz"
                  value={form.username}
                  onChange={set('username')}
                  minLength={3}
                  maxLength={40}
                  disabled={busy}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'faculty-email-error' : undefined}
                  required={!drawer.editing}
                />
                <span className="text-sm text-muted">{SUFFIX}</span>
              </div>
              <span className="text-xs font-normal text-muted">
                {drawer.editing
                  ? outsideDomain
                    ? 'This account uses a different email. Leave it blank to keep it, or type a name to move it to ' + SUFFIX + '.'
                    : 'Changing the email signs them out.'
                  : 'A temporary password is created for you and shown once after saving.'}
              </span>
              {fieldError('email')}
            </div>

            <label className={label}>
              Department
              {departmentLoadError && (
                <span role="alert" className="text-sm font-normal text-red-600">
                  Active programs could not be loaded. {departmentLoadError}
                </span>
              )}
              <select
                className={fieldClass('department')}
                value={form.department}
                onChange={set('department')}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.department)}
                aria-describedby={fieldErrors.department ? 'faculty-department-error' : undefined}
                required
              >
                <option value="">Choose a department</option>
                {departmentOptions.map((department) => (
                  <option key={department} value={department}>{department}</option>
                ))}
              </select>
              {fieldErrors.department && (
                <span id="faculty-department-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.department}
                </span>
              )}
            </label>
            <label className={label}>
              Mobile number
              <input
                className={fieldClass('contactNumber')}
                type="tel"
                placeholder="e.g. 09171234567"
                inputMode="numeric"
                value={form.contactNumber}
                onChange={set('contactNumber')}
                minLength={11}
                maxLength={11}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.contactNumber)}
                aria-describedby={fieldErrors.contactNumber ? 'faculty-contact-error' : undefined}
                required
              />
              {fieldErrors.contactNumber && (
                <span id="faculty-contact-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.contactNumber}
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

      {secret && (
        <PasswordDialog
          name={secret.name}
          email={secret.email}
          password={secret.password}
          onDone={() => setSecret(null)}
        />
      )}
    </div>
  )
}