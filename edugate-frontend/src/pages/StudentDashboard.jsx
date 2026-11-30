import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { sendEmailVerification, signOut } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'
import ConfirmDialog from '../components/ConfirmDialog'
import { useToast } from '../components/toastContext'

const semesterText = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }

const tabs = [
  { id: 'enroll', label: 'Enroll in classes' },
  { id: 'current', label: 'My enrollment' },
  { id: 'curriculum', label: 'Curriculum checklist' },
]

function formatDeadline(iso) {
  if (!iso) return 'End of day (11:59 PM)'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'End of day (11:59 PM)'
  return d.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function StudentDashboard() {
  const navigate = useNavigate()
  const toast = useToast()
  const [tab, setTab] = useState('enroll')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedIds, setSelectedIds] = useState([])
  const [scopeFilter, setScopeFilter] = useState('CURRICULUM')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [dropTarget, setDropTarget] = useState(null)

  async function load() {
    setLoading(true)
    const res = await apiFetch('/api/students/me')
    if (res.profile) {
      setData(res)
      setError('')
      setSelectedIds([])
      if (res.profile.studentType === 'IRREGULAR') {
        setScopeFilter('ALL')
      }
    } else {
      setError(res.error || 'Could not load student portal')
    }
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  async function handleResendVerification() {
    if (!auth.currentUser) return
    setBusy(true)
    try {
      await sendEmailVerification(auth.currentUser)
      toast.success('Verification email sent. Check your inbox or spam folder.')
    } catch {
      toast.error('Could not send verification email right now. Try again shortly.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSyncVerification() {
    setBusy(true)
    try {
      if (auth.currentUser) {
        await auth.currentUser.reload()
      }
      const res = await apiFetch('/api/students/me/verify-email-sync', { method: 'POST' })
      if (res.error) {
        toast.error(res.error)
      } else if (res.emailVerified) {
        toast.success('Email verified.')
      } else {
        toast.info('Email is not marked verified yet.')
      }
      await load()
    } finally {
      setBusy(false)
    }
  }

  function toggleSelect(offering) {
    if (offering.eligibility !== 'ELIGIBLE') return
    setSelectedIds((prev) => {
      if (prev.includes(offering.id)) {
        return prev.filter((id) => id !== offering.id)
      }
      const sameSubjectIds = (data?.offerings || [])
        .filter((o) => o.subjectCode === offering.subjectCode)
        .map((o) => o.id)
      return [...prev.filter((id) => !sameSubjectIds.includes(id)), offering.id]
    })
  }

  async function handleEnroll() {
    if (busy || selectedIds.length === 0) return
    setBusy(true)
    const res = await apiFetch('/api/students/me/enroll', {
      method: 'POST',
      body: JSON.stringify({ offeringIds: selectedIds }),
    })
    setBusy(false)

    if (res.error) {
      toast.error(res.error)
      return
    }
    toast.success('Submitted for final faculty check.')
    await load()
    setTab('current')
  }

  async function handleDrop(item) {
    setBusy(true)
    const res = await apiFetch('/api/students/me/drop', {
      method: 'POST',
      body: JSON.stringify({ enrollmentId: item.id }),
    })
    setBusy(false)

    if (res.error) {
      toast.error(res.error)
      return
    }
    toast.success(`${item.subjectCode} (${item.section}) dropped.`)
    load()
  }

  const profile = data?.profile
  const currentPeriod = data?.currentPeriod
  const offerings = data?.offerings || []
  const currentEnrollments = data?.currentEnrollments || []
  const curriculum = data?.curriculum || []

  const selectedOfferings = offerings.filter((o) => selectedIds.includes(o.id))
  const selectedUnits = selectedOfferings.reduce((sum, o) => sum + Number(o.units || 0), 0)
  const activeEnrollments = currentEnrollments.filter((e) => e.status !== 'DROPPED')
  const enrolledUnits = activeEnrollments.reduce((sum, e) => sum + Number(e.units || 0), 0)

  const q = search.trim().toLowerCase()
  const visibleOfferings = offerings.filter(
    (o) =>
      (scopeFilter === 'ALL' || o.inCurriculum) &&
      (!q ||
        o.subjectCode.toLowerCase().includes(q) ||
        o.subjectTitle.toLowerCase().includes(q) ||
        o.section.toLowerCase().includes(q) ||
        o.instructor.toLowerCase().includes(q))
  )

  const groupedCurriculum = []
  const groupMap = new Map()
  for (const item of curriculum) {
    const key = `${item.year}-${item.semester}`
    if (!groupMap.has(key)) {
      const group = {
        key,
        title: `Year ${item.year} — ${semesterText[item.semester] || item.semester}`,
        items: [],
      }
      groupMap.set(key, group)
      groupedCurriculum.push(group)
    }
    groupMap.get(key).items.push(item)
  }

  const pageInput =
    'rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue'

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
          <h1 className="text-3xl font-bold text-ink">Student Portal</h1>
          {profile && (
            <p className="mt-1 text-sm text-muted">
              {profile.firstName} {profile.lastName} ·{' '}
              <span className="font-medium text-ink">
                {profile.studentNumber || profile.enrollmentNumber}
              </span>{' '}
              · {profile.programCode} (Year {profile.yearLevel} ·{' '}
              {profile.studentType === 'IRREGULAR' ? 'Irregular' : 'Regular'})
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="rounded-full border border-line bg-white px-5 py-2 text-sm font-medium text-ink hover:bg-surface"
        >
          Sign out
        </button>
      </div>

      {profile && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-card border border-line bg-white px-5 py-4 text-sm">
          <div className="space-y-1">
            <div>
              <span className="text-muted">Enrollment No.: </span>
              <span className="font-semibold text-ink">{profile.enrollmentNumber || '-'}</span>
              <span className="ml-3 text-muted">Deadline: </span>
              <span className="font-medium text-ink">{formatDeadline(profile.enrollmentDeadline)}</span>
            </div>
            <div className="text-xs text-muted">
              Email:{' '}
              <span className="font-medium text-ink">
                {profile.lifecycleStatus === 'CONVERTED_TO_STUDENT' && profile.institutionalEmail
                  ? profile.institutionalEmail
                  : profile.personalEmail}
              </span>{' '}
              ·{' '}
              {profile.emailVerified ? (
                <span className="font-medium text-green-700">Verified</span>
              ) : (
                <span className="font-medium text-amber-800">Unverified</span>
              )}
              {profile.lifecycleStatus === 'CONVERTED_TO_STUDENT' && (
                <span className="ml-2 rounded-full bg-green-50 px-2 py-0.5 text-green-700">
                  Converted to student account
                </span>
              )}
            </div>
          </div>

          {!profile.emailVerified && profile.lifecycleStatus !== 'CONVERTED_TO_STUDENT' && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleResendVerification}
                className="rounded-full border border-line bg-white px-4 py-1.5 text-xs font-medium text-ink hover:bg-surface disabled:opacity-50"
              >
                Resend link
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSyncVerification}
                className="rounded-full bg-ios-blue px-4 py-1.5 text-xs font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                I verified my email
              </button>
            </div>
          )}
        </div>
      )}

      <nav className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={
              'pb-2.5 text-sm font-medium transition-colors ' +
              (tab === t.id
                ? 'border-b-2 border-ios-blue text-ios-blue'
                : 'text-muted hover:text-ink')
            }
          >
            {t.label}
            {t.id === 'current' && activeEnrollments.length > 0
              ? ` (${activeEnrollments.length})`
              : ''}
          </button>
        ))}
      </nav>

      {loading && <p className="mt-8 text-sm text-muted">Loading student portal...</p>}

      {!loading && error && (
        <div className="mt-8 rounded-card border border-line bg-white p-6 text-sm text-red-600">
          {error}{' '}
          <button type="button" onClick={load} className="font-medium text-ios-blue hover:underline">
            Try again
          </button>
        </div>
      )}

      {!loading && !error && data && tab === 'enroll' && (
        <div>
          <div className="mt-8 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Open subject offerings</h2>
              <p className="mt-1 text-sm text-muted">
                {currentPeriod
                  ? `${currentPeriod.label} · ${
                      currentPeriod.enrollmentOpen
                        ? 'Enrollment is open. Selections go to final faculty check.'
                        : 'Enrollment is currently closed.'
                    }`
                  : 'No current academic period is set yet.'}
              </p>
            </div>

            {selectedIds.length > 0 && currentPeriod?.enrollmentOpen && (
              <button
                type="button"
                onClick={handleEnroll}
                disabled={busy}
                className="rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy
                  ? 'Submitting...'
                  : `Submit ${selectedIds.length} subject${selectedIds.length > 1 ? 's' : ''} (${selectedUnits} units) for faculty check`}
              </button>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <select
              className={pageInput}
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              aria-label="Offering filter"
            >
              <option value="CURRICULUM">{profile.programCode} curriculum subjects</option>
              <option value="ALL">All open offerings (irregular / cross-course)</option>
            </select>

            <input
              className={pageInput + ' min-w-0 flex-1'}
              placeholder="Search by subject code, title, section, or instructor"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <p className="mt-2 text-sm text-muted">
            Showing {visibleOfferings.length} of {offerings.length} offerings
          </p>

          <div className="mt-3 overflow-x-auto rounded-card border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="px-4 py-3 font-medium">Pick</th>
                  <th className="font-medium">Subject</th>
                  <th className="font-medium">Section</th>
                  <th className="font-medium">Schedule</th>
                  <th className="font-medium">Instructor</th>
                  <th className="font-medium">Slots</th>
                  <th className="px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleOfferings.map((o) => {
                  const eligible = o.eligibility === 'ELIGIBLE'
                  const checked = selectedIds.includes(o.id)
                  return (
                    <tr
                      key={o.id}
                      onClick={() => toggleSelect(o)}
                      className={
                        'border-b border-line last:border-0 ' +
                        (eligible
                          ? 'cursor-pointer hover:bg-surface/60 ' + (checked ? 'bg-ios-blue/5' : '')
                          : 'text-muted')
                      }
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!eligible}
                          onChange={() => toggleSelect(o)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select ${o.subjectCode} section ${o.section}`}
                        />
                      </td>
                      <td>
                        <span className="font-semibold">{o.subjectCode}</span> — {o.subjectTitle}{' '}
                        <span className="text-xs text-muted">({o.units}u)</span>
                      </td>
                      <td className="font-medium">{o.section}</td>
                      <td className="text-xs">
                        {o.schedule || '-'}
                        {o.room ? <span className="block text-muted">Room: {o.room}</span> : null}
                      </td>
                      <td>{o.instructor || '-'}</td>
                      <td>
                        {o.enrolledCount}/{o.maxSlots}
                      </td>
                      <td className="px-4">
                        {eligible ? (
                          <span className="rounded-full bg-ios-blue/10 px-2.5 py-0.5 text-xs font-medium text-ios-blue">
                            Eligible
                          </span>
                        ) : (
                          <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted">
                            {o.blockReason}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {visibleOfferings.length === 0 && (
                  <tr>
                    <td colSpan="7" className="px-4 py-6 text-muted">
                      {offerings.length === 0
                        ? 'No subject offerings have been posted for the current academic period yet.'
                        : 'No offerings match your current filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && !error && data && tab === 'current' && (
        <div>
          <div className="mt-8 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">My enrollment</h2>
              <p className="mt-1 text-sm text-muted">
                {currentPeriod ? currentPeriod.label : 'Current period'} · Total load:{' '}
                <span className="font-medium text-ink">
                  {activeEnrollments.length} subject{activeEnrollments.length === 1 ? '' : 's'} ({enrolledUnits} units)
                </span>
              </p>
            </div>
            {currentPeriod?.enrollmentOpen && (
              <button
                type="button"
                onClick={() => setTab('enroll')}
                className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface"
              >
                Add more subjects
              </button>
            )}
          </div>

          <div className="mt-4 overflow-x-auto rounded-card border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="px-4 py-3 font-medium">Subject</th>
                  <th className="font-medium">Section</th>
                  <th className="font-medium">Schedule</th>
                  <th className="font-medium">Instructor</th>
                  <th className="font-medium">Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {activeEnrollments.map((e) => (
                  <tr key={e.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3">
                      <span className="font-semibold">{e.subjectCode}</span> — {e.subjectTitle}{' '}
                      <span className="text-xs text-muted">({e.units}u)</span>
                    </td>
                    <td className="font-medium">{e.section}</td>
                    <td className="text-xs">
                      {e.schedule || '-'}
                      {e.room ? <span className="block text-muted">Room: {e.room}</span> : null}
                    </td>
                    <td>{e.instructor || '-'}</td>
                    <td>
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        {e.status === 'PENDING_FACULTY_CHECK'
                          ? 'Pending final faculty check'
                          : e.status}
                      </span>
                    </td>
                    <td className="px-4 text-right">
                      {e.status === 'PENDING_FACULTY_CHECK' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDropTarget(e)}
                          className="text-red-600 hover:underline disabled:opacity-50"
                        >
                          Drop
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {activeEnrollments.length === 0 && (
                  <tr>
                    <td colSpan="6" className="px-4 py-6 text-muted">
                      No subjects submitted for this period yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && !error && data && tab === 'curriculum' && (
        <div>
          <div className="mt-8">
            <h2 className="text-xl font-semibold">{profile.programCode} Curriculum checklist</h2>
            <p className="mt-1 text-sm text-muted">
              Track completed subjects (1.00–3.00 passing), current load, and remaining requirements.
            </p>
          </div>

          {groupedCurriculum.length === 0 ? (
            <div className="mt-4 rounded-card border border-line bg-white p-6 text-sm text-muted">
              No curriculum has been set up for {profile.programCode} yet.
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {groupedCurriculum.map((group) => {
                const totalUnits = group.items.reduce((sum, i) => sum + Number(i.units || 0), 0)
                return (
                  <div key={group.key} className="overflow-x-auto rounded-card border border-line bg-white">
                    <div className="flex items-center justify-between border-b border-line bg-surface/50 px-4 py-3">
                      <h3 className="text-sm font-semibold">{group.title}</h3>
                      <span className="text-xs text-muted">
                        {group.items.length} subjects · {totalUnits} units
                      </span>
                    </div>
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="px-4 py-2.5 font-medium">Code</th>
                          <th className="font-medium">Title</th>
                          <th className="font-medium">Units</th>
                          <th className="font-medium">Prerequisites</th>
                          <th className="px-4 font-medium">Progress</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.items.map((item) => (
                          <tr key={item.subjectCode} className="border-b border-line last:border-0">
                            <td className="px-4 py-2.5 font-semibold">{item.subjectCode}</td>
                            <td>{item.subjectTitle}</td>
                            <td>{item.units}</td>
                            <td className="text-xs text-muted">
                              {item.prerequisites.length
                                ? item.prerequisites
                                    .map((p) => `${p.code} (${Number(p.minGrade).toFixed(2)})`)
                                    .join(', ')
                                : 'None'}
                            </td>
                            <td className="px-4">
                              {item.status === 'PASSED' && (
                                <span className="rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-medium text-green-700">
                                  Passed ({Number(item.grade).toFixed(2)})
                                </span>
                              )}
                              {item.status === 'ENROLLED' && (
                                <span className="rounded-full bg-ios-blue/10 px-2.5 py-0.5 text-xs font-medium text-ios-blue">
                                  Enrolled
                                </span>
                              )}
                              {item.status === 'PENDING' && (
                                <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted">
                                  Not taken
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {dropTarget && (
        <ConfirmDialog
          title={`Drop ${dropTarget.subjectCode} (${dropTarget.section})?`}
          message="This removes the subject from your faculty-check queue and frees your slot."
          confirmLabel="Drop subject"
          danger
          onConfirm={() => {
            const target = dropTarget
            setDropTarget(null)
            handleDrop(target)
          }}
          onCancel={() => setDropTarget(null)}
        />
      )}
    </div>
  )
}