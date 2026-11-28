import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'

const emptyForm = { code: '', name: '', years: '4' }
const cleanCode = (v) => v.toUpperCase().replace(/[^A-Z0-9-]/g, '')

export default function ProgramsManager() {
  const [programs, setPrograms] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null) // { kind: 'delete' | 'deactivate', item }
  const formRef = useRef(null)

  async function load() {
    const data = await apiFetch('/api/programs')
    if (Array.isArray(data)) setPrograms(data)
    else setNotice({ type: 'error', text: data.error || 'Could not load courses' })
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const set = (key) => (e) =>
    setForm({ ...form, [key]: key === 'code' ? cleanCode(e.target.value) : e.target.value })

  function resetForm() {
    setEditing(null)
    setForm(emptyForm)
  }

  function startEdit(p) {
    setEditing(p)
    setForm({ code: p.code, name: p.name, years: String(p.years) })
    setNotice(null)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setNotice(null)
    setBusy(true)
    const isEdit = editing !== null
    const data = await apiFetch(isEdit ? '/api/programs/' + editing.code : '/api/programs', {
      method: isEdit ? 'PATCH' : 'POST',
      body: JSON.stringify({ code: form.code, name: form.name, years: Number(form.years) }),
    })
    setBusy(false)
    if (data.error) {
      setNotice({ type: 'error', text: data.error })
      return
    }
    setNotice({ type: 'ok', text: isEdit ? 'Course updated.' : 'Course added.' })
    resetForm()
    load()
  }

  async function changeStatus(p, activate) {
    setNotice(null)
    setBusy(true)
    const data = await apiFetch('/api/programs/' + p.code + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ active: activate }),
    })
    setBusy(false)
    if (data.error) setNotice({ type: 'error', text: data.error })
    else setNotice({ type: 'ok', text: p.code + (activate ? ' activated.' : ' deactivated.') })
    load()
  }

  function toggleStatus(p) {
    if (busy) return
    if (p.status === 'INACTIVE') changeStatus(p, true)
    else setConfirm({ kind: 'deactivate', item: p })
  }

  async function deleteProgram(p) {
    setNotice(null)
    setBusy(true)
    const data = await apiFetch('/api/programs/' + p.code, { method: 'DELETE' })
    setBusy(false)
    if (data.error) {
      setNotice({ type: 'error', text: data.error })
    } else {
      setNotice({ type: 'ok', text: p.code + ' deleted.' })
      if (editing && editing.code === p.code) resetForm()
    }
    load()
  }

  async function handleConfirm() {
    const { kind, item } = confirm
    setConfirm(null)
    if (kind === 'delete') await deleteProgram(item)
    else await changeStatus(item, false)
  }

  const input = 'rounded border p-2'
  const label = 'flex flex-col gap-1 text-sm text-gray-600'

  return (
    <div>
      <h2 ref={formRef} className="mt-8 text-xl font-semibold">Courses</h2>
      <p className="mt-1 text-sm text-gray-600">
        Degree programs such as BSIT. Subjects are managed in the Subjects tab.
      </p>

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className={label}>
          Course code
          <input
            className={input + (editing ? ' bg-gray-100' : '')}
            placeholder="e.g. BSIT"
            value={form.code}
            onChange={set('code')}
            maxLength={12}
            minLength={2}
            disabled={editing !== null}
            required
          />
          {!editing && (
            <span className="text-xs text-gray-500">Cannot be changed after saving, so double-check it.</span>
          )}
        </label>
        <label className={label}>
          Years to complete
          <select className={input} value={form.years} onChange={set('years')}>
            {[1, 2, 3, 4, 5, 6].map((y) => (
              <option key={y} value={y}>{y} {y === 1 ? 'year' : 'years'}</option>
            ))}
          </select>
        </label>
        <label className={label + ' sm:col-span-2'}>
          Course name
          <input
            className={input}
            placeholder="e.g. Bachelor of Science in Information Technology"
            value={form.name}
            onChange={set('name')}
            maxLength={100}
            minLength={3}
            required
          />
        </label>
        <button
          disabled={busy}
          className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy ? 'Saving...' : editing ? 'Save changes' : 'Add course'}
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
              <th className="py-2">Code</th>
              <th>Name</th>
              <th>Years</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {programs.map((p) => (
              <tr key={p.code} className={'border-b ' + (p.status === 'INACTIVE' ? 'text-gray-400' : '')}>
                <td className="py-2 font-semibold">{p.code}</td>
                <td>{p.name}</td>
                <td>{p.years}</td>
                <td>{p.status === 'INACTIVE' ? 'Inactive' : 'Active'}</td>
                <td className="space-x-4 text-right">
                  <button onClick={() => startEdit(p)} className="text-blue-700 hover:underline">Edit</button>
                  <button onClick={() => toggleStatus(p)} disabled={busy} className="text-blue-700 hover:underline disabled:opacity-50">
                    {p.status === 'INACTIVE' ? 'Activate' : 'Deactivate'}
                  </button>
                  <button onClick={() => !busy && setConfirm({ kind: 'delete', item: p })} disabled={busy} className="text-red-600 hover:underline disabled:opacity-50">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {!loading && programs.length === 0 && (
              <tr>
                <td colSpan="5" className="py-4 text-gray-500">No courses yet. Add your first one above.</td>
              </tr>
            )}
            {loading && (
              <tr>
                <td colSpan="5" className="py-4 text-gray-500">Loading...</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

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