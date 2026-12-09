import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'
import shared from 'edugate-shared'
import { readSessionValue, writeSessionValue } from '../utils/safeSessionState'

const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const dutyLabel = { on: 'On duty now', upcoming: 'Upcoming', ended: 'Ended' }
const periodName = (p) => p.academicYear + ', ' + semesterName[p.semester]
const localDate = (iso) => new Date(iso).toLocaleDateString('en-CA')
const today = () => new Date().toLocaleDateString('en-CA')

// Start with the enrollment window's dates, and never suggest an end date in the past
function defaultDates(period) {
  if (!period) return { startDate: '', endDate: '' }
  const end = localDate(period.enrollmentEnd)
  return { startDate: localDate(period.enrollmentStart), endDate: end < today() ? today() : end }
}

function checkDates({ startDate, endDate }) {
  if (!startDate) return { field: 'startDate', error: 'Enter a start date.' }
  if (!endDate) return { field: 'endDate', error: 'Enter an end date.' }
  if (endDate < startDate) return { field: 'endDate', error: 'The end date cannot be before the start date.' }
  if (endDate < today()) return { field: 'endDate', error: 'The end date must be today or later.' }
  return null
}

function dutyBadgeClass(a) {
  if (!a.active) return 'bg-red-50 text-red-700'
  if (a.dutyStatus === 'on') return 'bg-ios-blue/10 text-ios-blue'
  if (a.dutyStatus === 'upcoming') return 'bg-amber-50 text-amber-800'
  return 'bg-surface text-muted'
}

export default function EnrollmentPersonnel() {
  const toast = useToast()
  const [restoredPeriodId] = useState(() =>
    readSessionValue(
      'edugate_admin_enrollment_period_v1',
      '',
      (value) => typeof value === 'string' && value.length <= 100
    )
  )
  const [periods, setPeriods] = useState([])
  const [periodId, setPeriodIdState] = useState(restoredPeriodId)
  const [loadingPeriods, setLoadingPeriods] = useState(true)
  const [periodsError, setPeriodsError] = useState('')
  const [data, setData] = useState({ assigned: [], unassigned: [], locked: false })
  const [loadingData, setLoadingData] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [selected, setSelected] = useState(new Set())
  const [dates, setDates] = useState({ startDate: '', endDate: '' })
  const [editDrawer, setEditDrawer] = useState(null) // { person, initial: { startDate, endDate } }
  const [editDates, setEditDates] = useState({ startDate: '', endDate: '' })
  const [editError, setEditError] = useState('')
  const [editFieldErrors, setEditFieldErrors] = useState({})
  const [assignError, setAssignError] = useState('')
  const [assignFieldErrors, setAssignFieldErrors] = useState({})
  const [assignDrawer, setAssignDrawer] = useState(null) // { initial: { selectedUids, startDate, endDate } }
  const [removeTarget, setRemoveTarget] = useState(null)
  const [busy, setBusy] = useState(false)

  function setPeriodId(nextPeriodId) {
    setPeriodIdState(nextPeriodId)
    writeSessionValue('edugate_admin_enrollment_period_v1', nextPeriodId)
  }

  const period = periods.find((p) => p.id === periodId)

  async function loadPeriods() {
    setLoadingPeriods(true)
    try {
      const list = await apiFetch('/api/academic-periods')
      if (Array.isArray(list)) {
        setPeriods(list)
        setPeriodsError('')
        const restoredPeriod = list.find((periodRecord) => periodRecord.id === restoredPeriodId)
        const start =
          restoredPeriod ||
          list.find((periodRecord) => periodRecord.isCurrent) ||
          list[0]
        if (start) setPeriodId(start.id)
      } else {
        setPeriodsError(list?.error || 'Could not load academic periods')
      }
    } catch (error) {
      console.error('Could not load academic periods for enrollment personnel:', error)
      setPeriodsError(shared.MESSAGES.misunderstood)
    } finally {
      setLoadingPeriods(false)
    }
  }

  async function load(id = periodId) {
    if (!id) return
    setLoadingData(true)
    try {
      const res = await apiFetch('/api/enrollment-personnel?periodId=' + encodeURIComponent(id))
      if (Array.isArray(res?.assigned) && Array.isArray(res?.unassigned)) {
        const personnel = [...res.assigned, ...res.unassigned]
        if (
          personnel.some(
            (person) => !person || typeof person.uid !== 'string' || !person.uid.trim()
          )
        ) {
          setData({ assigned: [], unassigned: [], locked: false })
          setLoadError(
            'A School Personnel account has incomplete details. Refresh the page or contact support.'
          )
          return
        }
        setData(res)
        setLoadError('')
        // Drop anyone who is no longer in the unassigned list
        setSelected((previous) =>
          new Set(
            [...previous].filter((uid) =>
              res.unassigned.some((facultyMember) => facultyMember.uid === uid)
            )
          )
        )
      } else {
        setLoadError(res?.error || 'Could not load enrollment personnel')
      }
    } catch (error) {
      console.error('Could not load enrollment personnel:', error)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoadingData(false)
    }
  }

  useEffect(() => {
    loadPeriods()
  }, [])

  useEffect(() => {
    if (!periodId) return
    setEditDrawer(null)
    setEditError('')
    setAssignError('')
    setAssignFieldErrors({})
    setSelected(new Set())
    setDates(defaultDates(periods.find((p) => p.id === periodId)))
    load(periodId)
  }, [periodId])

  function toggleOne(uid) {
    const next = new Set(selected)
    if (next.has(uid)) next.delete(uid)
    else next.add(uid)
    setSelected(next)
    setAssignError('')
  }

  const allSelected = data.unassigned.length > 0 && selected.size === data.unassigned.length
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(data.unassigned.map((facultyMember) => facultyMember.uid)))
    setAssignError('')
  }

  function openAssignDrawer() {
    if (busy || data.locked || !period || loadingData || data.unassigned.length === 0) return
    const initialDates = defaultDates(period)
    const initial = {
      selectedUids: [],
      ...initialDates,
    }
    setSelected(new Set())
    setDates(initialDates)
    setAssignError('')
    setAssignFieldErrors({})
    setAssignDrawer({ initial })
  }

  function closeAssignDrawer() {
    if (assignDrawer) {
      setSelected(new Set(assignDrawer.initial.selectedUids))
      setDates({
        startDate: assignDrawer.initial.startDate,
        endDate: assignDrawer.initial.endDate,
      })
    }
    setAssignDrawer(null)
    setAssignError('')
    setAssignFieldErrors({})
  }

  const assignDirty =
    assignDrawer !== null &&
    (selected.size !== assignDrawer.initial.selectedUids.length ||
      [...selected].some((uid) => !assignDrawer.initial.selectedUids.includes(uid)) ||
      dates.startDate !== assignDrawer.initial.startDate ||
      dates.endDate !== assignDrawer.initial.endDate)

  async function handleAssign(e) {
    e.preventDefault()
    if (busy || !assignDrawer) return
    setAssignError('')
    if (selected.size === 0) {
      setAssignError('Select at least one professor to assign.')
      return
    }
    const problem = checkDates(dates)
    if (problem) {
      setAssignFieldErrors((current) => ({ ...current, [problem.field]: problem.error }))
      return
    }

    setBusy(true)
    const res = await apiFetch('/api/enrollment-personnel', {
      method: 'POST',
      body: JSON.stringify({
        periodId,
        uids: [...selected],
        startDate: dates.startDate,
        endDate: dates.endDate,
      }),
    })
    setBusy(false)
    if (res.error) {
      if (['startDate', 'endDate'].includes(res.field)) {
        setAssignFieldErrors((current) => ({ ...current, [res.field]: res.error }))
      } else {
        setAssignError(res.error)
      }
      load()
      return
    }
    const n = selected.size
    toast.success(n + (n === 1 ? ' professor' : ' professors') + ' assigned to enrollment duty.')
    closeAssignDrawer()
    load()
  }

  function startEdit(a) {
    const initial = { startDate: a.startDate, endDate: a.endDate }
    setEditDates(initial)
    setEditError('')
    setEditFieldErrors({})
    setEditDrawer({ person: a, initial })
  }

  const closeEditDrawer = () => {
    setEditDrawer(null)
    setEditError('')
    setEditFieldErrors({})
  }

  const editDirty =
    editDrawer !== null &&
    (editDates.startDate !== editDrawer.initial.startDate ||
      editDates.endDate !== editDrawer.initial.endDate)

  async function saveEdit(e) {
    e.preventDefault()
    if (busy || !editDrawer) return
    setEditError('')
    const problem = checkDates(editDates)
    if (problem) {
      setEditFieldErrors((current) => ({ ...current, [problem.field]: problem.error }))
      return
    }
    setBusy(true)
    const res = await apiFetch('/api/enrollment-personnel/' + periodId + '/' + editDrawer.person.uid, {
      method: 'PATCH',
      body: JSON.stringify(editDates),
    })
    setBusy(false)
    if (res.error) {
      if (['startDate', 'endDate'].includes(res.field)) {
        setEditFieldErrors((current) => ({ ...current, [res.field]: res.error }))
      } else {
        setEditError(res.error)
      }
      return
    }
    toast.success('Duty dates updated.')
    closeEditDrawer()
    load()
  }

  async function doRemove(a) {
    setBusy(true)
    const res = await apiFetch('/api/enrollment-personnel/' + periodId + '/' + a.uid, { method: 'DELETE' })
    setBusy(false)
    if (res.error) toast.error(res.error)
    else toast.success(a.name + ' removed from enrollment duty.')
    if (editDrawer && editDrawer.person.uid === a.uid) closeEditDrawer()
    load()
  }

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'
  const onDutyCount = data.assigned.filter((a) => a.dutyStatus === 'on' && a.active).length
  const noOneOnDuty = period && period.isCurrent && !data.locked && !loadingData && !loadError && onDutyCount === 0

  return (
    <div>
      <div className="mt-8">
        <h2 className="text-xl font-semibold">Enrollment personnel</h2>
        <p className="mt-1 text-sm text-muted">
          Assign School Personnel to handle enrollment during a selected academic period.
        </p>
      </div>

      {loadingPeriods ? (
        <p className="mt-4 text-sm text-muted">Loading...</p>
      ) : periodsError ? (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {periodsError}{' '}
          <button
            type="button"
            onClick={loadPeriods}
            className="font-medium text-ios-blue hover:underline"
          >
            Try again
          </button>
        </p>
      ) : periods.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Add an academic period first.</p>
      ) : (
        <>
          <label className={label + ' mt-5 max-w-sm'}>
            Academic period
            <select
              className="w-full rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
              value={periodId}
              onChange={(e) => setPeriodId(e.target.value)}
              disabled={busy}
            >
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {periodName(p)}
                  {p.isCurrent ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </label>

          {data.locked && (
            <p className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">
              This academic year is over, so its personnel are kept as a record and cannot be changed.
            </p>
          )}
          {noOneOnDuty && (
            <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Nobody is on duty today for the current period. Assign professors below so enrollment has staff.
            </p>
          )}
          {!loadingData && loadError && (
            <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {loadError}{' '}
              <button
                type="button"
                onClick={() => load()}
                disabled={busy || loadingData}
                className="font-medium text-ios-blue hover:underline disabled:opacity-50"
              >
                Try again
              </button>
            </p>
          )}

          <div className="mt-8 flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              Assigned personnel <span className="text-sm font-normal text-muted">({onDutyCount} on duty now)</span>
            </h3>
          </div>

          <div className="mt-3 overflow-x-auto rounded-card border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="font-medium">Email</th>
                  <th className="font-medium">Department</th>
                  <th className="font-medium">Duty dates</th>
                  <th className="font-medium">Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.assigned.map((a) => (
                  <tr key={a.uid} className="border-b border-line last:border-0">
                    <td className="px-4 py-3 font-semibold">{a.name}</td>
                    <td>{a.email}</td>
                    <td>{a.department || '-'}</td>
                    <td>
                      {a.startDate} to {a.endDate}
                    </td>
                    <td>
                      <span className={'rounded-full px-2.5 py-0.5 text-xs font-medium ' + dutyBadgeClass(a)}>
                        {a.active ? dutyLabel[a.dutyStatus] : 'Inactive account'}
                      </span>
                    </td>
                    <td className="space-x-4 whitespace-nowrap px-4 text-right">
                      {!data.locked && (
                        <>
                          <button type="button" disabled={busy} onClick={() => startEdit(a)} className={link}>
                            Edit dates
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRemoveTarget(a)}
                            className="text-red-600 hover:underline disabled:opacity-50"
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {loadingData && (
                  <tr>
                    <td colSpan="6" className="px-4 py-6 text-muted">Loading...</td>
                  </tr>
                )}
                {!loadingData && !loadError && data.assigned.length === 0 && (
                  <tr>
                    <td colSpan="6" className="px-4 py-6 text-muted">No one is assigned to this period yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {!data.locked && (
            <>
              <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-base font-semibold">Assign School Personnel</h3>
                {data.unassigned.length > 0 && (
                  <button
                    type="button"
                    onClick={openAssignDrawer}
                    disabled={busy || loadingData}
                    className="rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
                  >
                    Assign personnel
                  </button>
                )}
              </div>
              {data.unassigned.length === 0 ? (
                <p className="mt-2 text-sm text-muted">
                  {loadingData
                    ? 'Loading...'
                    : 'Every active School Personnel account is already assigned to this period, or none are available yet.'}
                </p>
              ) : (
                <p className="mt-2 text-sm text-muted">
                  Select one or more unassigned School Personnel and set their duty dates.
                </p>
              )}
            </>
          )}
        </>
      )}

      {assignDrawer && (
        <Drawer
          title={'Assign enrollment duty for ' + periodName(period)}
          dirty={assignDirty}
          busy={busy}
          onClose={closeAssignDrawer}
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
                form="assign-personnel-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy
                  ? 'Saving...'
                  : selected.size > 0
                    ? 'Assign ' + selected.size + ' selected'
                    : 'Assign selected'}
              </button>
            </>
          )}
        >
          <form id="assign-personnel-form" onSubmit={handleAssign} className="space-y-4">
            <p className="text-sm text-muted">
              Select School Personnel for {periodName(period)} and choose their enrollment duty dates.
            </p>
            {assignError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {assignError}
              </p>
            )}

            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-muted">
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleAll}
                        disabled={busy}
                        aria-label="Select all School Personnel"
                      />
                    </th>
                    <th className="font-medium">Name</th>
                    <th className="font-medium">Email</th>
                    <th className="font-medium">Department</th>
                  </tr>
                </thead>
                <tbody>
                  {data.unassigned.map((facultyMember) => (
                    <tr key={facultyMember.uid} className="border-b border-line last:border-0">
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selected.has(facultyMember.uid)}
                          onChange={() => toggleOne(facultyMember.uid)}
                          disabled={busy}
                          aria-label={'Select ' + facultyMember.name}
                        />
                      </td>
                      <td className="font-semibold">{facultyMember.name}</td>
                      <td>{facultyMember.email}</td>
                      <td>{facultyMember.department || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <label className={label}>
              Duty starts
              <input
                className={field + (assignFieldErrors.startDate ? ' border border-red-500' : '')}
                type="date"
                value={dates.startDate}
                onChange={(e) => {
                  setDates({ ...dates, startDate: e.target.value })
                  setAssignFieldErrors((current) => ({ ...current, startDate: '' }))
                  setAssignError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(assignFieldErrors.startDate)}
                aria-describedby={assignFieldErrors.startDate ? 'assign-start-error' : undefined}
                required
              />
              {assignFieldErrors.startDate && (
                <span id="assign-start-error" role="alert" className="text-sm font-normal text-red-600">
                  {assignFieldErrors.startDate}
                </span>
              )}
            </label>
            <label className={label}>
              Duty ends
              <input
                className={field + (assignFieldErrors.endDate ? ' border border-red-500' : '')}
                type="date"
                min={today()}
                value={dates.endDate}
                onChange={(e) => {
                  setDates({ ...dates, endDate: e.target.value })
                  setAssignFieldErrors((current) => ({ ...current, endDate: '' }))
                  setAssignError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(assignFieldErrors.endDate)}
                aria-describedby={assignFieldErrors.endDate ? 'assign-end-error' : undefined}
                required
              />
              {assignFieldErrors.endDate && (
                <span id="assign-end-error" role="alert" className="text-sm font-normal text-red-600">
                  {assignFieldErrors.endDate}
                </span>
              )}
            </label>
          </form>
        </Drawer>
      )}

      {editDrawer && (
        <Drawer
          title="Edit duty dates"
          dirty={editDirty}
          busy={busy}
          onClose={closeEditDrawer}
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
                form="edit-duty-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save dates'}
              </button>
            </>
          )}
        >
          <form id="edit-duty-form" onSubmit={saveEdit} className="space-y-4">
            <p className="text-sm text-muted">
              Updating duty schedule for <span className="font-semibold text-ink">{editDrawer.person.name}</span> ({editDrawer.person.email}).
            </p>
            {editError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {editError}
              </p>
            )}
            <label className={label}>
              Duty starts
              <input
                className={field + (editFieldErrors.startDate ? ' border border-red-500' : '')}
                type="date"
                value={editDates.startDate}
                onChange={(e) => {
                  setEditDates({ ...editDates, startDate: e.target.value })
                  setEditFieldErrors((current) => ({ ...current, startDate: '' }))
                  setEditError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(editFieldErrors.startDate)}
                aria-describedby={editFieldErrors.startDate ? 'edit-start-error' : undefined}
                required
              />
              {editFieldErrors.startDate && (
                <span id="edit-start-error" role="alert" className="text-sm font-normal text-red-600">
                  {editFieldErrors.startDate}
                </span>
              )}
            </label>
            <label className={label}>
              Duty ends
              <input
                className={field + (editFieldErrors.endDate ? ' border border-red-500' : '')}
                type="date"
                min={today()}
                value={editDates.endDate}
                onChange={(e) => {
                  setEditDates({ ...editDates, endDate: e.target.value })
                  setEditFieldErrors((current) => ({ ...current, endDate: '' }))
                  setEditError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(editFieldErrors.endDate)}
                aria-describedby={editFieldErrors.endDate ? 'edit-end-error' : undefined}
                required
              />
              {editFieldErrors.endDate && (
                <span id="edit-end-error" role="alert" className="text-sm font-normal text-red-600">
                  {editFieldErrors.endDate}
                </span>
              )}
            </label>
          </form>
        </Drawer>
      )}

      {removeTarget && (
        <ConfirmDialog
          title={'Remove ' + removeTarget.name + '?'}
          message="They will be removed from enrollment duty for this period. Their School Personnel account is not affected."
          confirmLabel="Remove"
          danger
          requireText={removeTarget.email}
          onConfirm={() => {
            const a = removeTarget
            setRemoveTarget(null)
            doRemove(a)
          }}
          onCancel={() => setRemoveTarget(null)}
        />
      )}
    </div>
  )
}