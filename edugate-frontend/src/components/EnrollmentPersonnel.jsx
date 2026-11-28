import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'

const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const dutyLabel = { on: 'On duty now', upcoming: 'Upcoming', ended: 'Ended' }
const localDate = (iso) => new Date(iso).toLocaleDateString('en-CA')

export default function EnrollmentPersonnel() {
  const [periods, setPeriods] = useState([])
  const [periodId, setPeriodId] = useState('')
  const [data, setData] = useState({ assigned: [], unassigned: [] })
  const [form, setForm] = useState({ uid: '', startDate: '', endDate: '' })
  const [editing, setEditing] = useState(null)
  const [message, setMessage] = useState('')
  const [removeTarget, setRemoveTarget] = useState(null)

  const period = periods.find((p) => p.id === periodId)

  function resetForm() {
    setEditing(null)
    setForm({
      uid: '',
      startDate: period ? localDate(period.enrollmentStart) : '',
      endDate: period ? localDate(period.enrollmentEnd) : '',
    })
  }

  async function load() {
    if (!periodId) return
    const res = await apiFetch('/api/enrollment-personnel?periodId=' + encodeURIComponent(periodId))
    if (res.assigned) setData(res)
    else setMessage(res.error || 'Could not load enrollment personnel')
  }

  useEffect(() => {
    async function loadPeriods() {
      const list = await apiFetch('/api/academic-periods')
      if (!Array.isArray(list)) {
        setMessage(list.error || 'Could not load academic periods')
        return
      }
      setPeriods(list)
      const start = list.find((p) => p.isCurrent) || list[0]
      if (start) setPeriodId(start.id)
    }
    loadPeriods()
  }, [])

  useEffect(() => {
    if (!periodId) return
    resetForm()
    load()
  }, [periodId])

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function handleSubmit(e) {
    e.preventDefault()
    setMessage('')
    const isEdit = editing !== null
    const res = await apiFetch(
      isEdit
        ? '/api/enrollment-personnel/' + periodId + '/' + editing.uid
        : '/api/enrollment-personnel',
      {
        method: isEdit ? 'PATCH' : 'POST',
        body: JSON.stringify(
          isEdit
            ? { startDate: form.startDate, endDate: form.endDate }
            : { periodId, uid: form.uid, startDate: form.startDate, endDate: form.endDate }
        ),
      }
    )
    if (res.error) {
      setMessage(res.error)
      return
    }
    setMessage(isEdit ? 'Duty dates updated.' : 'Faculty assigned to enrollment duty.')
    resetForm()
    load()
  }

  function startEdit(a) {
    setEditing(a)
    setForm({ uid: a.uid, startDate: a.startDate, endDate: a.endDate })
    setMessage('')
  }

  async function handleRemove(a) {
    const res = await apiFetch('/api/enrollment-personnel/' + periodId + '/' + a.uid, {
      method: 'DELETE',
    })
    setMessage(res.error || a.name + ' removed from enrollment duty.')
    if (editing && editing.uid === a.uid) resetForm()
    load()
  }

  const input = 'rounded border p-2'
  const label = 'flex flex-col gap-1 text-sm text-gray-600'
  const onDutyCount = data.assigned.filter((a) => a.dutyStatus === 'on' && a.active).length

  return (
    <div>
      <h2 className="mt-8 text-xl font-semibold">Enrollment personnel</h2>

      {periods.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600">Add an academic period first.</p>
      ) : (
        <>
          <label className={label + ' mt-4 max-w-sm'}>
            Academic period
            <select className={input} value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.academicYear}, {semesterName[p.semester]}
                  {p.isCurrent ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </label>

          <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className={label + ' sm:col-span-2'}>
              Professor
              {editing ? (
                <span className="rounded border bg-gray-100 p-2 text-gray-800">
                  {editing.name} ({editing.email})
                </span>
              ) : (
                <select className={input} value={form.uid} onChange={set('uid')} required>
                  <option value="">Select an active faculty member</option>
                  {data.unassigned.map((f) => (
                    <option key={f.uid} value={f.uid}>
                      {f.name} ({f.email})
                    </option>
                  ))}
                </select>
              )}
            </label>
            <label className={label}>
              Duty starts
              <input className={input} type="date" value={form.startDate} onChange={set('startDate')} required />
            </label>
            <label className={label}>
              Duty ends
              <input className={input} type="date" value={form.endDate} onChange={set('endDate')} required />
            </label>
            <button className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800">
              {editing ? 'Save changes' : 'Assign to enrollment'}
            </button>
            {editing && (
              <button type="button" onClick={resetForm} className="rounded border border-blue-700 py-2 text-blue-700 hover:bg-blue-100">
                Cancel
              </button>
            )}
          </form>

          {message && <p className="mt-3 text-sm text-gray-700">{message}</p>}

          <h3 className="mt-8 font-semibold">
            Assigned personnel <span className="text-sm font-normal text-gray-500">({onDutyCount} on duty now)</span>
          </h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-gray-600">
                  <th className="py-2">Name</th>
                  <th>Email</th>
                  <th>Department</th>
                  <th>Duty dates</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.assigned.map((a) => (
                  <tr key={a.uid} className="border-b">
                    <td className="py-2 font-semibold">{a.name}</td>
                    <td>{a.email}</td>
                    <td>{a.department || '-'}</td>
                    <td>
                      {a.startDate} to {a.endDate}
                    </td>
                    <td className={a.active ? '' : 'text-red-600'}>
                      {a.active ? dutyLabel[a.dutyStatus] : 'Inactive account'}
                    </td>
                    <td className="space-x-4 text-right">
                      <button onClick={() => startEdit(a)} className="text-blue-700 hover:underline">
                        Edit dates
                      </button>
                      <button onClick={() => setRemoveTarget(a)} className="text-red-600 hover:underline">
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {data.assigned.length === 0 && (
                  <tr>
                    <td colSpan="6" className="py-4 text-gray-500">No one is assigned to this period yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <h3 className="mt-8 font-semibold">Unassigned faculty</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-gray-600">
                  <th className="py-2">Name</th>
                  <th>Email</th>
                  <th>Department</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.unassigned.map((f) => (
                  <tr key={f.uid} className="border-b">
                    <td className="py-2 font-semibold">{f.name}</td>
                    <td>{f.email}</td>
                    <td>{f.department || '-'}</td>
                    <td className="text-right">
                      <button
                        onClick={() => {
                          setEditing(null)
                          setForm({ ...form, uid: f.uid })
                        }}
                        className="text-blue-700 hover:underline"
                      >
                        Select
                      </button>
                    </td>
                  </tr>
                ))}
                {data.unassigned.length === 0 && (
                  <tr>
                    <td colSpan="4" className="py-4 text-gray-500">No unassigned active faculty.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
        {removeTarget && (<ConfirmDialog
          title={'Remove ' + removeTarget.name + '?'}
          message="They will be removed from enrollment duty for this period. Their faculty account is not affected."
          confirmLabel="Remove"
          danger
          onConfirm={() => {
            const a = removeTarget
            setRemoveTarget(null)
            handleRemove(a)
          }}
          onCancel={() => setRemoveTarget(null)}
        />
      )}
    </div>
  )
}