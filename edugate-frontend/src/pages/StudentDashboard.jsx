import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from '../components/ConfirmDialog'
import FreshmanPhaseOne from '../components/FreshmanPhaseOne'
import { useToast } from '../components/toastContext'

export const QUICK_SCORES = [95, 90, 85, 80, 75]

export function previewGradeFromRaw(rawText) {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) {
    return { valid: false, empty: true, gradePoint: null, error: null }
  }
  if (trimmed.includes(',') || /^-0(\.0+)?$/.test(trimmed)) {
    return { valid: false, empty: false, gradePoint: null, error: 'Enter 0 to 100 only' }
  }
  const pct = Number(trimmed)
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    return { valid: false, empty: false, gradePoint: null, error: 'Enter 0 to 100 only' }
  }

  let gp = 5
  if (pct >= 97.5) gp = 1
  else if (pct >= 94.5) gp = 1.25
  else if (pct >= 91.5) gp = 1.5
  else if (pct >= 88.5) gp = 1.75
  else if (pct >= 85.5) gp = 2
  else if (pct >= 81.5) gp = 2.25
  else if (pct >= 77.5) gp = 2.5
  else if (pct >= 75.5) gp = 2.75
  else if (pct >= 74.5) gp = 3

  return { valid: true, empty: false, gradePoint: gp, error: null }
}

export function formatDeadlinePH(iso) {
  if (!iso) return 'End of today (11:59 PM PHT)'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return (
    d.toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }) + ' PHT'
  )
}

export default function StudentDashboard() {
  const toastCtx = useToast()
  const showToast = (message, type = 'info') => {
    if (typeof toastCtx === 'function') return toastCtx(message, type)
    if (typeof toastCtx?.showToast === 'function') return toastCtx.showToast(message, type)
    if (typeof toastCtx?.toast === 'function') return toastCtx.toast(message, type)
    if (typeof toastCtx?.notify === 'function') return toastCtx.notify(message, type)
  }

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('enroll')
  const [offeringScope, setOfferingScope] = useState('curriculum')
  const [selectedIds, setSelectedIds] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [droppingId, setDroppingId] = useState('')
  const [confirmDrop, setConfirmDrop] = useState(null)

  const [rawInputs, setRawInputs] = useState({})
  const [savedRawMap, setSavedRawMap] = useState({})
  const [checklistFilter, setChecklistFilter] = useState('all')
  const [savingCode, setSavingCode] = useState('')
  const [savingBatch, setSavingBatch] = useState(false)
  const [deletingCode, setDeletingCode] = useState('')

  async function loadPortal() {
    setLoading(true)
    setError('')
    try {
      const res = await apiFetch('/api/students/me')
      setData(res)

      const nextRaw = {}
      const nextSaved = {}
      for (const item of res.curriculum || []) {
        if (item.gradeSource === 'STUDENT_SELF_INPUT' && item.rawGrade !== null && item.rawGrade !== undefined) {
          const strVal = String(item.rawGrade)
          nextRaw[item.subjectCode] = strVal
          nextSaved[item.subjectCode] = strVal
        }
      }
      setRawInputs(nextRaw)
      setSavedRawMap(nextSaved)
    } catch (err) {
      setError(err.message || 'Could not load student portal')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPortal()
  }, [])

  const visibleOfferings = useMemo(() => {
    const list = data?.offerings || []
    if (offeringScope === 'curriculum') {
      return list.filter((o) => o.inCurriculum)
    }
    return list
  }, [data, offeringScope])

  const dirtyCodes = useMemo(() => {
    const list = []
    for (const item of data?.curriculum || []) {
      if (item.verificationStatus === 'VERIFIED') continue
      const currentDraft = String(rawInputs[item.subjectCode] ?? '').trim()
      const baseline = String(savedRawMap[item.subjectCode] ?? '').trim()
      if (currentDraft !== '' && currentDraft !== baseline) {
        list.push(item.subjectCode)
      }
    }
    return list
  }, [data, rawInputs, savedRawMap])

  const groupedCurriculum = useMemo(() => {
    const dirtySet = new Set(dirtyCodes)
    const filtered = (data?.curriculum || []).filter((item) => {
      if (checklistFilter === 'pending') return item.status === 'PENDING'
      if (checklistFilter === 'passed') return item.status === 'PASSED'
      if (checklistFilter === 'unsaved') return dirtySet.has(item.subjectCode)
      return true
    })

    const map = new Map()
    for (const item of filtered) {
      const key = `Year ${item.year} • Term ${item.semester}`
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(item)
    }
    return Array.from(map.entries())
  }, [data, checklistFilter, dirtyCodes])

  const activeEnrollments = useMemo(
    () => (data?.currentEnrollments || []).filter((e) => e.status !== 'DROPPED'),
    [data]
  )

  const totalUnits = useMemo(
    () => activeEnrollments.reduce((sum, e) => sum + Number(e.units || 0), 0),
    [activeEnrollments]
  )

  function toggleOffering(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  async function handleEnrollSubmit(e) {
    e.preventDefault()
    if (selectedIds.length === 0) {
      showToast('Select at least one class offering first', 'error')
      return
    }
    setSubmitting(true)
    try {
      await apiFetch('/api/students/me/enroll', {
        method: 'POST',
        body: JSON.stringify({ offeringIds: selectedIds }),
      })
      showToast('Submitted subjects for final faculty check', 'success')
      setSelectedIds([])
      await loadPortal()
      setTab('enrollment')
    } catch (err) {
      showToast(err.message || 'Could not submit enrollment', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConfirmDrop() {
    if (!confirmDrop) return
    const target = confirmDrop
    setConfirmDrop(null)
    setDroppingId(target.id)
    try {
      await apiFetch('/api/students/me/drop', {
        method: 'POST',
        body: JSON.stringify({ enrollmentId: target.id }),
      })
      showToast(`Dropped ${target.subjectCode}`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || 'Could not drop subject', 'error')
    } finally {
      setDroppingId('')
    }
  }

  function onRawChange(subjectCode, value) {
    setRawInputs((prev) => ({ ...prev, [subjectCode]: value }))
  }

  async function handleSaveSingleGrade(subjectCode) {
    const rawVal = String(rawInputs[subjectCode] ?? '').trim()
    const preview = previewGradeFromRaw(rawVal)
    if (!preview.valid) {
      showToast(preview.error || `Enter a valid 0–100 grade for ${subjectCode}`, 'error')
      return
    }

    setSavingCode(subjectCode)
    try {
      await apiFetch('/api/students/me/grades', {
        method: 'POST',
        body: JSON.stringify({ subjectCode, rawGrade: rawVal }),
      })
      showToast(`Saved ${subjectCode} (${preview.gradePoint.toFixed(2)}) — pending faculty check`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || `Could not save grade for ${subjectCode}`, 'error')
    } finally {
      setSavingCode('')
    }
  }

  async function handleSaveBatchGrades() {
    if (dirtyCodes.length === 0) {
      showToast('Type a 0–100 grade on at least one subject first', 'info')
      return
    }
    if (dirtyCodes.length > 15) {
      showToast('Save 15 subjects or fewer at a time', 'error')
      return
    }

    const payload = []
    for (const code of dirtyCodes) {
      const rawVal = String(rawInputs[code] ?? '').trim()
      const preview = previewGradeFromRaw(rawVal)
      if (!preview.valid) {
        showToast(`${code}: ${preview.error || 'Invalid 0–100 score'}`, 'error')
        return
      }
      payload.push({ subjectCode: code, rawGrade: rawVal })
    }

    setSavingBatch(true)
    try {
      await apiFetch('/api/students/me/grades', {
        method: 'POST',
        body: JSON.stringify({ grades: payload }),
      })
      showToast(`Saved ${payload.length} subject grade(s) — pending faculty check`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || 'Could not save grades', 'error')
    } finally {
      setSavingBatch(false)
    }
  }

  async function handleRemoveGrade(subjectCode) {
    setDeletingCode(subjectCode)
    try {
      await apiFetch(`/api/students/me/grades/${encodeURIComponent(subjectCode)}`, {
        method: 'DELETE',
      })
      showToast(`Cleared grade for ${subjectCode}`, 'success')
      setRawInputs((prev) => {
        const next = { ...prev }
        delete next[subjectCode]
        return next
      })
      setSavedRawMap((prev) => {
        const next = { ...prev }
        delete next[subjectCode]
        return next
      })
      await loadPortal()
    } catch (err) {
      showToast(err.message || `Could not clear grade for ${subjectCode}`, 'error')
    } finally {
      setDeletingCode('')
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-100 via-sky-50/70 to-indigo-50/60 p-6 text-sm text-slate-600">
        Loading student portal...
      </div>
    )
  }
  if (error) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-100 via-sky-50/70 to-indigo-50/60 p-6">
        <div className="mx-auto max-w-6xl rounded-3xl border border-white/80 bg-white/75 p-4 text-sm text-slate-800 shadow-sm backdrop-blur-xl">
          {error}
        </div>
      </div>
    )
  }

  const { profile, currentPeriod } = data

  const isInitialFreshman =
    String(profile.applicantType || '').toUpperCase() === 'FRESHMAN' &&
    Number(profile.yearLevel || 1) === 1 &&
    profile.lifecycleStatus !== 'CONVERTED_TO_STUDENT' &&
    activeEnrollments.length === 0

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-sky-50/70 to-indigo-50/60">
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="rounded-[28px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_34px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-900">
                {profile.firstName} {profile.lastName}
              </h1>
              <p className="mt-0.5 text-sm text-slate-600">
                {profile.programCode} • Year {profile.yearLevel} • {profile.studentType} ({profile.applicantType})
              </p>
              <p className="mt-1.5 text-xs text-slate-500">
                Enrollment No. <span className="font-mono font-semibold text-slate-800">{profile.enrollmentNumber || 'Pending'}</span> • Deadline{' '}
                <span className="font-medium text-slate-800">{formatDeadlinePH(profile.enrollmentDeadline)}</span>
              </p>
            </div>

            {profile.email && (
              <div className="rounded-2xl border border-white/80 bg-white/60 px-3.5 py-2 text-xs text-slate-600 backdrop-blur-md">
                {profile.email}
              </div>
            )}
          </div>

          <div className="mt-4 rounded-2xl border border-white/80 bg-white/55 px-4 py-2.5 text-xs text-slate-700 backdrop-blur-md">
            {currentPeriod ? (
              <>
                Active Period: <strong className="text-slate-900">{currentPeriod.label}</strong> •{' '}
                {currentPeriod.enrollmentOpen ? (
                  <span className="font-medium text-[#007AFF]">Enrollment open</span>
                ) : (
                  <span className="font-medium text-slate-500">Enrollment closed</span>
                )}
              </>
            ) : (
              <span className="text-slate-500">No active academic period set</span>
            )}
          </div>
        </div>

        {isInitialFreshman ? (
          <FreshmanPhaseOne profile={profile} showToast={showToast} onBooked={loadPortal} />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setTab('enroll')}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                  tab === 'enroll'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                }`}
              >
                Enroll in classes
              </button>
              <button
                type="button"
                onClick={() => setTab('enrollment')}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                  tab === 'enrollment'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                }`}
              >
                My enrollment ({activeEnrollments.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('checklist')}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                  tab === 'checklist'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                }`}
              >
                Curriculum checklist
              </button>
            </div>

            {tab === 'enroll' && (
              <form onSubmit={handleEnrollSubmit} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex rounded-full border border-white/80 bg-white/65 p-1 backdrop-blur-xl">
                    <button
                      type="button"
                      onClick={() => setOfferingScope('curriculum')}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        offeringScope === 'curriculum'
                          ? 'bg-[#007AFF] text-white shadow-sm'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      My curriculum
                    </button>
                    <button
                      type="button"
                      onClick={() => setOfferingScope('all')}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        offeringScope === 'all'
                          ? 'bg-[#007AFF] text-white shadow-sm'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      All open offerings
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || !currentPeriod?.enrollmentOpen || selectedIds.length === 0}
                    className="rounded-full bg-[#007AFF] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-600 disabled:opacity-45 sm:text-sm"
                  >
                    {submitting ? 'Submitting...' : `Submit ${selectedIds.length} for faculty check`}
                  </button>
                </div>

                <div className="overflow-x-auto rounded-[24px] border border-white/85 bg-white/75 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200/70 bg-white/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="p-3.5">Pick</th>
                        <th className="p-3.5">Subject</th>
                        <th className="p-3.5">Section</th>
                        <th className="p-3.5">Units</th>
                        <th className="p-3.5">Slots</th>
                        <th className="p-3.5">Status / Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60">
                      {visibleOfferings.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-5 text-center text-slate-500">
                            No class offerings found for this filter.
                          </td>
                        </tr>
                      ) : (
                        visibleOfferings.map((o) => {
                          const eligible = o.eligibility === 'ELIGIBLE'
                          const checked = selectedIds.includes(o.id)
                          return (
                            <tr key={o.id} className={!eligible ? 'bg-white/35 text-slate-400' : 'hover:bg-white/45'}>
                              <td className="p-3.5">
                                <input
                                  type="checkbox"
                                  disabled={!eligible}
                                  checked={checked}
                                  onChange={() => toggleOffering(o.id)}
                                  className="h-4 w-4 rounded accent-[#007AFF]"
                                />
                              </td>
                              <td className="p-3.5">
                                <div className="font-semibold text-slate-900">{o.subjectCode}</div>
                                <div className="text-xs text-slate-600">{o.subjectTitle}</div>
                              </td>
                              <td className="p-3.5 text-slate-800">{o.section}</td>
                              <td className="p-3.5 text-slate-800">{o.units}</td>
                              <td className="p-3.5 text-slate-700">
                                {o.enrolledCount}/{o.maxSlots}
                              </td>
                              <td className="p-3.5 text-xs">
                                {eligible ? (
                                  <span className="font-medium text-slate-800">
                                    Eligible{o.usesUnverifiedPrereq ? ' • unverified prior grade' : ''}
                                  </span>
                                ) : (
                                  <span className="text-slate-500">{o.blockReason}</span>
                                )}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </form>
            )}

            {tab === 'enrollment' && (
              <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">
                    Current Load ({currentPeriod?.label || 'Active Period'})
                  </h2>
                  <span className="rounded-full border border-white/80 bg-white/70 px-3 py-1 text-xs font-semibold text-slate-800">
                    Total Units: {totalUnits}
                  </span>
                </div>

                {activeEnrollments.length === 0 ? (
                  <p className="text-sm text-slate-500">No subjects submitted yet for this period.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200/70 bg-white/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="p-3">Subject</th>
                          <th className="p-3">Section</th>
                          <th className="p-3">Units</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60">
                        {activeEnrollments.map((enr) => (
                          <tr key={enr.id} className="hover:bg-white/45">
                            <td className="p-3">
                              <div className="font-semibold text-slate-900">{enr.subjectCode}</div>
                              <div className="text-xs text-slate-600">{enr.subjectTitle}</div>
                            </td>
                            <td className="p-3 text-slate-800">{enr.section}</td>
                            <td className="p-3 text-slate-800">{enr.units}</td>
                            <td className="p-3">
                              <span className="rounded-full border border-slate-200/80 bg-white/70 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                                {enr.status}
                              </span>
                            </td>
                            <td className="p-3">
                              {enr.status === 'PENDING_FACULTY_CHECK' && (
                                <button
                                  type="button"
                                  disabled={droppingId === enr.id}
                                  onClick={() => setConfirmDrop(enr)}
                                  className="rounded-full border border-slate-300/80 bg-white/75 px-3 py-1 text-xs font-medium text-slate-800 transition hover:bg-white disabled:opacity-50"
                                >
                                  {droppingId === enr.id ? 'Dropping...' : 'Drop'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === 'checklist' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-white/85 bg-white/75 p-4 text-xs text-slate-700 backdrop-blur-2xl">
                  <div>
                    Enter a raw grade (<strong className="text-slate-900">0–100</strong>) to preview the{' '}
                    <strong className="text-slate-900">1.00–5.00</strong> grade point. Self-inputted grades stay{' '}
                    <strong className="text-slate-900">UNVERIFIED</strong> until faculty confirms them.
                  </div>
                  <button
                    type="button"
                    disabled={savingBatch || dirtyCodes.length === 0}
                    onClick={handleSaveBatchGrades}
                    className="rounded-full bg-[#007AFF] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-600 disabled:opacity-40"
                  >
                    {savingBatch ? 'Saving all...' : `Save all changes (${dirtyCodes.length})`}
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[
                    ['all', 'All subjects'],
                    ['pending', 'Pending'],
                    ['passed', 'Passed'],
                    ['unsaved', `Unsaved edits (${dirtyCodes.length})`],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setChecklistFilter(key)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        checklistFilter === key
                          ? 'bg-slate-900 text-white'
                          : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {groupedCurriculum.length === 0 ? (
                  <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 text-sm text-slate-500 backdrop-blur-2xl">
                    No subjects match this filter.
                  </div>
                ) : (
                  groupedCurriculum.map(([groupTitle, items]) => (
                    <div
                      key={groupTitle}
                      className="rounded-[24px] border border-white/85 bg-white/75 p-4 shadow-[0_8px_26px_rgba(15,23,42,0.04)] backdrop-blur-2xl sm:p-5"
                    >
                      <h3 className="mb-3 text-sm font-semibold text-slate-900">{groupTitle}</h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-slate-200/70 bg-white/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            <tr>
                              <th className="p-2.5">Subject</th>
                              <th className="p-2.5">Status</th>
                              <th className="p-2.5">Raw (0–100)</th>
                              <th className="p-2.5">Auto Grade</th>
                              <th className="p-2.5">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {items.map((item) => {
                              const code = item.subjectCode
                              const isVerified = item.verificationStatus === 'VERIFIED'
                              const isSelfInput = item.gradeSource === 'STUDENT_SELF_INPUT'
                              const draftRaw = rawInputs[code] ?? ''
                              const preview = previewGradeFromRaw(draftRaw)
                              const isDirty =
                                !isVerified &&
                                String(draftRaw).trim() !== '' &&
                                String(draftRaw).trim() !== String(savedRawMap[code] ?? '').trim()

                              const displayGrade = preview.valid
                                ? preview.gradePoint.toFixed(2)
                                : item.grade !== null && item.grade !== undefined
                                  ? Number(item.grade).toFixed(2)
                                  : '—'

                              return (
                                <tr key={code} className={isDirty ? 'bg-white/70' : 'hover:bg-white/40'}>
                                  <td className="p-2.5">
                                    <div className="font-semibold text-slate-900">{code}</div>
                                    <div className="text-xs text-slate-600">{item.subjectTitle}</div>
                                  </td>
                                  <td className="p-2.5 text-xs">
                                    <span className="font-medium text-slate-800">{item.status}</span>
                                    {item.verificationStatus === 'UNVERIFIED' && (
                                      <span className="ml-1.5 rounded-full border border-slate-200 bg-white/80 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                        UNVERIFIED
                                      </span>
                                    )}
                                    {isVerified && (
                                      <span className="ml-1.5 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-white">
                                        VERIFIED
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2.5">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      placeholder="0–100"
                                      disabled={isVerified || savingCode === code || savingBatch}
                                      value={draftRaw}
                                      onChange={(e) => onRawChange(code, e.target.value)}
                                      className="w-24 rounded-xl border border-slate-300/80 bg-white/80 px-2.5 py-1 text-xs text-slate-900 disabled:bg-slate-100/70"
                                    />
                                    {!isVerified && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {QUICK_SCORES.map((q) => (
                                          <button
                                            key={q}
                                            type="button"
                                            disabled={savingCode === code || savingBatch}
                                            onClick={() => onRawChange(code, String(q))}
                                            className="rounded-full border border-white/80 bg-white/70 px-2 py-0.5 text-[10px] text-slate-600 transition hover:bg-white disabled:opacity-40"
                                          >
                                            {q}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                    {preview.error && (
                                      <div className="mt-1 text-[11px] font-medium text-slate-800">
                                        {preview.error}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-xs">
                                    <span className="inline-block rounded-full border border-white/80 bg-white/75 px-2.5 py-1 font-semibold text-slate-900">
                                      {displayGrade}
                                    </span>
                                    {isDirty && (
                                      <div className="mt-1 text-[11px] font-medium text-[#007AFF]">
                                        Unsaved
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5">
                                    <div className="flex flex-wrap gap-1.5">
                                      {!isVerified && (
                                        <button
                                          type="button"
                                          disabled={savingCode === code || savingBatch || !preview.valid}
                                          onClick={() => handleSaveSingleGrade(code)}
                                          className="rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-40"
                                        >
                                          {savingCode === code ? 'Saving...' : 'Save'}
                                        </button>
                                      )}
                                      {isSelfInput && !isVerified && (
                                        <button
                                          type="button"
                                          disabled={deletingCode === code || savingBatch}
                                          onClick={() => handleRemoveGrade(code)}
                                          className="rounded-full border border-slate-300/80 bg-white/75 px-2.5 py-1 text-xs text-slate-700 transition hover:bg-white disabled:opacity-50"
                                        >
                                          {deletingCode === code ? 'Clearing...' : 'Clear'}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}

        {confirmDrop && (
          <ConfirmDialog
            title="Drop subject"
            message={`Remove ${confirmDrop.subjectCode} (${confirmDrop.section}) from your current enrollment submission?`}
            confirmLabel="Drop subject"
            danger
            onConfirm={handleConfirmDrop}
            onCancel={() => setConfirmDrop(null)}
          />
        )}
      </div>
    </div>
  )
}