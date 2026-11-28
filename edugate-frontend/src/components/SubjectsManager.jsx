import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'

const MAX_PREREQUISITES = 10
const emptyForm = { code: '', title: '', units: '', prerequisites: [] }
const cleanCode = (v) => v.toUpperCase().replace(/[^A-Z0-9-]/g, '')
const grade = (g) => Number(g).toFixed(2)

export default function SubjectsManager() {
  const [subjects, setSubjects] = useState([])
  const [gradeScale, setGradeScale] = useState({ options: [3], defaultGrade: 3 })
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [pick, setPick] = useState({ code: '', minGrade: '3' })
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ACTIVE')
  const [confirm, setConfirm] = useState(null) // { kind: 'delete' | 'deactivate', item }
  const formRef = useRef(null)

  async function load() {
    const data = await apiFetch('/api/subjects')
    if (Array.isArray(data)) setSubjects(data)
    else setNotice({ type: 'error', text: data.error || 'Could not load subjects' })
    setLoading(false)
  }

  useEffect(() => {
    async function init() {
      const scale = await apiFetch('/api/subjects/grade-options')
      if (scale.options) {
        setGradeScale(scale)
        setPick({ code: '', minGrade: String(scale.defaultGrade) })
      } else {
        setNotice({ type: 'error', text: scale.error || 'Could not load the grading scale' })
      }
      load()
    }
    init()
  }, [])

  const titleOf = (code) => subjects.find((s) => s.code === code)?.title || ''

  // Only active subjects, not the subject being edited, and not already added
  const pickable = subjects.filter(
    (s) =>
      s.status === 'ACTIVE' &&
      s.code !== form.code &&
      !form.prerequisites.some((p) => p.code === s.code)
  )

  const set = (key) => (e) =>
    setForm({ ...form, [key]: key === 'code' ? cleanCode(e.target.value) : e.target.value })

  function resetForm() {
    setEditing(null)
    setForm(emptyForm)
    setPick({ code: '', minGrade: String(gradeScale.defaultGrade) })
  }

  function startEdit(s) {
    setEditing(s)
    setForm({
      code: s.code,
      title: s.title,
      units: String(s.units),
      prerequisites: s.prerequisites.map((p) => ({ ...p })),
    })
    setPick({ code: '', minGrade: String(gradeScale.defaultGrade) })
    setNotice(null)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function addPrerequisite() {
    if (!pick.code) {
      setNotice({ type: 'error', text: 'Choose a subject to add as a prerequisite.' })
      return
    }
    if (form.prerequisites.length >= MAX_PREREQUISITES) {
      setNotice({ type: 'error', text: 'A subject can have at most ' + MAX_PREREQUISITES + ' prerequisites.' })
      return
    }
    setForm({
      ...form,
      prerequisites: [...form.prerequisites, { code: pick.code, minGrade: Number(pick.minGrade) }],
    })
    setPick({ ...pick, code: '' })
    setNotice(null)
  }

  function removePrerequisite(code) {
    setForm({ ...form, prerequisites: form.prerequisites.filter((p) => p.code !== code) })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setNotice(null)

    if (form.prerequisites.some((p) => p.code === form.code)) {
      setNotice({ type: 'error', text: 'A subject cannot be its own prerequisite.' })
      return
    }

    setBusy(true)
    const isEdit = editing !== null
    const data = await apiFetch(isEdit ? '/api/subjects/' + editing.code : '/api/subjects', {
      method: isEdit ? 'PATCH' : 'POST',
      body: JSON.stringify({
        code: form.code,
        title: form.title,
        units: Number(form.units),
        prerequisites: form.prerequisites,
      }),
    })
    setBusy(false)
    if (data.error) {
      setNotice({ type: 'error', text: data.error })
      return
    }
    setNotice({ type: 'ok', text: isEdit ? 'Subject updated.' : 'Subject added.' })
    resetForm()
    load()
  }

  async function changeStatus(s, activate) {
    setNotice(null)
    setBusy(true)
    const data = await apiFetch('/api/subjects/' + s.code + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ active: activate }),
    })
    setBusy(false)
    if (data.error) setNotice({ type: 'error', text: data.error })
    else setNotice({ type: 'ok', text: s.code + (activate ? ' activated.' : ' deactivated.') })
    load()
  }

  function toggleStatus(s) {
    if (busy) return
    if (s.status === 'INACTIVE') changeStatus(s, true)
    else setConfirm({ kind: 'deactivate', item: s })
  }

  async function deleteSubject(s) {
    setNotice(null)
    setBusy(true)
    const data = await apiFetch('/api/subjects/' + s.code, { method: 'DELETE' })
    setBusy(false)
    if (data.error) {
      setNotice({ type: 'error', text: data.error })
    } else {
      setNotice({ type: 'ok', text: s.code + ' deleted.' })
      if (editing && editing.code === s.code) resetForm()
    }
    load()
  }

  async function handleConfirm() {
    const { kind, item } = confirm
    setConfirm(null)
    if (kind === 'delete') await deleteSubject(item)
    else await changeStatus(item, false)
  }

  const q = search.trim().toLowerCase()
  const visible = subjects.filter(
    (s) =>
      (statusFilter === 'ALL' || s.status === statusFilter) &&
      (!q || s.code.toLowerCase().includes(q) || s.title.toLowerCase().includes(q))
  )

  const input = 'rounded border p-2'
  const label = 'flex flex-col gap-1 text-sm text-gray-600'

  return (
    <div>
      <h2 ref={formRef} className="mt-8 text-xl font-semibold">Subjects</h2>
      <p className="mt-1 text-sm text-gray-600">
        The subject catalog. Which subjects belong to which course is set in the curriculum.
      </p>

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className={label}>
          Subject code
          <input
            className={input + (editing ? ' bg-gray-100' : '')}
            placeholder="e.g. IT101"
            value={form.code}
            onChange={set('code')}
            maxLength={15}
            minLength={2}
            disabled={editing !== null}
            required
          />
          {!editing && (
            <span className="text-xs text-gray-500">Cannot be changed after saving, so double-check it.</span>
          )}
        </label>
        <label className={label}>
          Units
          <input
            className={input}
            type="number"
            step="0.5"
            min="0.5"
            max="12"
            placeholder="e.g. 3"
            value={form.units}
            onChange={set('units')}
            required
          />
        </label>
        <label className={label + ' sm:col-span-2'}>
          Title
          <input
            className={input}
            placeholder="e.g. Introduction to Computing"
            value={form.title}
            onChange={set('title')}
            maxLength={120}
            minLength={3}
            required
          />
        </label>

        <div className="sm:col-span-2">
          <p className="text-sm text-gray-600">Prerequisites (optional)</p>
          <div className="mt-1 flex flex-wrap gap-3">
            <select
              className={input + ' min-w-0 flex-1'}
              value={pick.code}
              onChange={(e) => setPick({ ...pick, code: e.target.value })}
            >
              <option value="">
                {pickable.length ? 'Choose a subject' : 'No other active subjects to choose from'}
              </option>
              {pickable.map((s) => (
                <option key={s.code} value={s.code}>{s.code} - {s.title}</option>
              ))}
            </select>
            <select
              className={input}
              value={pick.minGrade}
              onChange={(e) => setPick({ ...pick, minGrade: e.target.value })}
              aria-label="Required grade"
            >
              {gradeScale.options.map((g) => (
                <option key={g} value={g}>
                  {grade(g)} or better{g === gradeScale.defaultGrade ? ' (passing)' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addPrerequisite}
              className="rounded border border-blue-700 px-4 py-2 text-blue-700 hover:bg-blue-100"
            >
              Add prerequisite
            </button>
          </div>

          {form.prerequisites.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {form.prerequisites.map((p) => (
                <li key={p.code} className="flex items-center justify-between rounded bg-gray-100 px-3 py-2">
                  <span>
                    <span className="font-semibold">{p.code}</span>
                    {titleOf(p.code) && ' - ' + titleOf(p.code)}
                    <span className="text-gray-500"> (grade {grade(p.minGrade)} or better)</span>
                  </span>
                  <button type="button" onClick={() => removePrerequisite(p.code)} className="text-red-600 hover:underline">
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <button
          disabled={busy}
          className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy ? 'Saving...' : editing ? 'Save changes' : 'Add subject'}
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

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <input
          className={input + ' min-w-0 flex-1'}
          placeholder="Search by code or title"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className={input} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="ACTIVE">Active only</option>
          <option value="INACTIVE">Inactive only</option>
          <option value="ALL">All</option>
        </select>
      </div>
      <p className="mt-2 text-sm text-gray-500">
        Showing {visible.length} of {subjects.length} subjects
      </p>

      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-gray-600">
              <th className="py-2">Code</th>
              <th>Title</th>
              <th>Units</th>
              <th>Prerequisites</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((s) => (
              <tr key={s.code} className={'border-b ' + (s.status === 'INACTIVE' ? 'text-gray-400' : '')}>
                <td className="py-2 font-semibold">{s.code}</td>
                <td>{s.title}</td>
                <td>{s.units}</td>
                <td>
                  {s.prerequisites.length
                    ? s.prerequisites.map((p) => p.code + ' (' + grade(p.minGrade) + ')').join(', ')
                    : 'None'}
                </td>
                <td>{s.status === 'INACTIVE' ? 'Inactive' : 'Active'}</td>
                <td className="space-x-4 text-right">
                  <button onClick={() => startEdit(s)} className="text-blue-700 hover:underline">Edit</button>
                  <button onClick={() => toggleStatus(s)} disabled={busy} className="text-blue-700 hover:underline disabled:opacity-50">
                    {s.status === 'INACTIVE' ? 'Activate' : 'Deactivate'}
                  </button>
                  <button onClick={() => !busy && setConfirm({ kind: 'delete', item: s })} disabled={busy} className="text-red-600 hover:underline disabled:opacity-50">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {loading && (
              <tr>
                <td colSpan="6" className="py-4 text-gray-500">Loading...</td>
              </tr>
            )}
            {!loading && subjects.length === 0 && (
              <tr>
                <td colSpan="6" className="py-4 text-gray-500">No subjects yet. Add your first one above.</td>
              </tr>
            )}
            {!loading && subjects.length > 0 && visible.length === 0 && (
              <tr>
                <td colSpan="6" className="py-4 text-gray-500">No subjects match your search or filter.</td>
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
              ? 'This permanently deletes the subject and cannot be undone. Use it only to remove a mistake. If the subject is used anywhere, deactivate it instead.'
              : 'It can no longer be added as a prerequisite or offered. Existing records are kept, and you can activate it again later.'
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