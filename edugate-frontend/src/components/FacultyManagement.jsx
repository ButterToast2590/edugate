import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'

const emptyForm = {
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  department: '',
  contactNumber: '',
}

const fullName = (f) => [f.firstName, f.lastName].filter(Boolean).join(' ') || '(no name yet)'

export default function FacultyManagement() {
  const [faculty, setFaculty] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState(null)
  const [message, setMessage] = useState('')
  const [confirmTarget, setConfirmTarget] = useState(null)

  async function load() {
    const data = await apiFetch('/api/faculty')
    if (Array.isArray(data)) setFaculty(data)
    else setMessage(data.error || 'Could not load faculty')
  }

  useEffect(() => {
    load()
  }, [])

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  function startEdit(f) {
    setEditing(f)
    setForm({
      ...emptyForm,
      firstName: f.firstName,
      lastName: f.lastName,
      department: f.department,
      contactNumber: f.contactNumber,
    })
    setMessage('')
  }

  function cancelEdit() {
    setEditing(null)
    setForm(emptyForm)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setMessage('')
    const isEdit = editing !== null
    const data = await apiFetch(isEdit ? '/api/faculty/' + editing.uid : '/api/faculty', {
      method: isEdit ? 'PATCH' : 'POST',
      body: JSON.stringify(form),
    })
    if (data.error) {
      setMessage(data.error)
      return
    }
    setMessage(isEdit ? 'Faculty information updated.' : 'Faculty account created.')
    cancelEdit()
    load()
  }

  async function changeStatus(f, activate) {
    const data = await apiFetch('/api/faculty/' + f.uid + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ active: activate }),
    })
    setMessage(data.error || (activate ? 'Account activated.' : 'Account deactivated.'))
    load()
  }

  function toggleStatus(f) {
    if (f.status === 'INACTIVE') changeStatus(f, true)
    else setConfirmTarget(f)
  }

  const input = 'rounded border p-2'

  return (
    <div>
      <h2 className="mt-8 text-xl font-semibold">Faculty management</h2>

      {editing && (
        <p className="mt-2 text-sm text-gray-600">
          Editing {editing.email}. The email cannot be changed here.
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <input className={input} placeholder="First name" value={form.firstName} onChange={set('firstName')} required />
        <input className={input} placeholder="Last name" value={form.lastName} onChange={set('lastName')} required />
        {!editing && (
          <>
            <input className={input} type="email" placeholder="Faculty email (e.g. jdelacruz@apso.edu.ph)" value={form.email} onChange={set('email')} required />
            <input className={input} placeholder="Temporary password (min 8 characters)" value={form.password} onChange={set('password')} required />
          </>
        )}
        <input className={input} placeholder="Department (optional)" value={form.department} onChange={set('department')} />
        <input className={input} placeholder="Contact number (optional)" value={form.contactNumber} onChange={set('contactNumber')} />
        <button className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800">
          {editing ? 'Save changes' : 'Add faculty'}
        </button>
        {editing && (
          <button type="button" onClick={cancelEdit} className="rounded border border-blue-700 py-2 text-blue-700 hover:bg-blue-100">
            Cancel
          </button>
        )}
      </form>

      {message && <p className="mt-3 text-sm text-gray-700">{message}</p>}

      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-gray-600">
              <th className="py-2">Name</th>
              <th>Email</th>
              <th>Department</th>
              <th>Contact</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {faculty.map((f) => (
              <tr key={f.uid} className="border-b">
                <td className="py-2 font-semibold">{fullName(f)}</td>
                <td>{f.email}</td>
                <td>{f.department || '-'}</td>
                <td>{f.contactNumber || '-'}</td>
                <td className={f.status === 'INACTIVE' ? 'text-red-600' : ''}>
                  {f.status === 'INACTIVE' ? 'Inactive' : 'Active'}
                </td>
                <td className="space-x-4 text-right">
                  <button onClick={() => startEdit(f)} className="text-blue-700 hover:underline">
                    Edit
                  </button>
                  <button onClick={() => toggleStatus(f)} className="text-blue-700 hover:underline">
                    {f.status === 'INACTIVE' ? 'Activate' : 'Deactivate'}
                  </button>
                </td>
              </tr>
            ))}
            {faculty.length === 0 && (
              <tr>
                <td colSpan="6" className="py-4 text-gray-500">No faculty accounts yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
          {confirmTarget && (<ConfirmDialog
          title={'Deactivate ' + fullName(confirmTarget) + '?'}
          message="They will not be able to log in until you activate the account again. Their records are kept."
          confirmLabel="Deactivate"
          danger
          onConfirm={() => {
            const f = confirmTarget
            setConfirmTarget(null)
            changeStatus(f, false)
          }}
          onCancel={() => setConfirmTarget(null)}
        />
      )}
    </div>
  )
}