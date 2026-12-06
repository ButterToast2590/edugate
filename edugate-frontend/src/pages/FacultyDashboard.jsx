import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'
import ConfirmDialog from '../components/ConfirmDialog'
import { useToast } from '../components/toastContext'

const DEFAULT_DOCS = [
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate', category: 'CORE', required: true },
  { id: 'CHEST_XRAY_MEDICAL', label: 'Chest X-Ray / Medical Certificate', category: 'CORE', required: true },
  { id: 'FORM_137', label: 'Form 137 / Official Transcript', category: 'FOLLOW_UP', required: false },
]
const CORE_DOC_IDS = DEFAULT_DOCS.filter((doc) => doc.category === 'CORE').map((doc) => doc.id)

const SHIFT_BADGE = {
  ACTIVE_SHIFT: { text: 'Active shift (PHT)', cls: 'bg-ios-blue/10 text-ios-blue' },
  UPCOMING: { text: 'Before shift start', cls: 'bg-amber-50 text-amber-800' },
  SHIFT_ENDED: { text: 'Shift window ended', cls: 'bg-surface text-muted' },
  WRONG_DATE_FUTURE: { text: 'Scheduled for future date', cls: 'bg-amber-50 text-amber-800' },
  WRONG_DATE_PAST: { text: 'Past appointment date', cls: 'bg-red-50 text-red-700' },
  CANCELLED: { text: 'Cancelled', cls: 'bg-red-50 text-red-700' },
  NO_APPOINTMENT: { text: 'No slot booked yet', cls: 'bg-surface text-muted' },
}

function formatDateTimePH(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function FacultyDashboard() {
  const navigate = useNavigate()
  const toast = useToast()

  const [codeInput, setCodeInput] = useState('')
  const [searching, setSearching] = useState(false)
  const [lookupError, setLookupError] = useState('')

  const [record, setRecord] = useState(null) // { requiredDocs, shiftStatus, qrMismatch, appointment }
  const [checkedDocs, setCheckedDocs] = useState(new Set())
  const [toFollowDocIds, setToFollowDocIds] = useState(new Set())
  const [decision, setDecision] = useState('VERIFIED')
  const [newDeadline, setNewDeadline] = useState('')
  const [followUpDeadline, setFollowUpDeadline] = useState('')
  const [creditedUnits, setCreditedUnits] = useState('')
  const [classificationSaving, setClassificationSaving] = useState(false)
  const [reviewingChecklistCode, setReviewingChecklistCode] = useState('')
  const [reviewingEnrollmentId, setReviewingEnrollmentId] = useState('')
  const [loadReviewNotes, setLoadReviewNotes] = useState('')
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState('')
  const [gradeReviewError, setGradeReviewError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmAction, setConfirmAction] = useState(null) // { type: 'save' | 'signout' | 'clear' }

  const docsList = record?.requiredDocs?.length ? record.requiredDocs : DEFAULT_DOCS
  const appt = record?.appointment || null
  const savedDocumentStatuses = appt?.documentStatuses || {}
  const initialReceivedDocs =
    Object.keys(savedDocumentStatuses).length > 0
      ? Object.entries(savedDocumentStatuses).filter(([, status]) => status === 'RECEIVED').map(([id]) => id)
      : appt?.phase2Audit?.receivedDocIds || appt?.phase2Audit?.verifiedDocIds || []

  const initialCheckedKey = JSON.stringify([...initialReceivedDocs].sort())
  const currentCheckedKey = JSON.stringify([...checkedDocs].sort())
  const initialToFollowKey = JSON.stringify([...(appt?.toFollowDocIds || appt?.phase2Audit?.toFollowDocIds || [])].sort())
  const currentToFollowKey = JSON.stringify([...toFollowDocIds].sort())
  const dirty =
    Boolean(appt) &&
    !saving &&
    (currentCheckedKey !== initialCheckedKey ||
      currentToFollowKey !== initialToFollowKey ||
      decision !== (appt?.phase2Audit?.decision || 'VERIFIED') ||
      notes.trim() !== (appt?.phase2Audit?.notes || '') ||
      Boolean(newDeadline) ||
      followUpDeadline !== String(appt?.followUpDeadlines?.FORM_137 || '').slice(0, 10) ||
      Boolean(loadReviewNotes.trim()) ||
      (!appt?.isNewApplicant && creditedUnits !== String(appt?.academicCreditedUnits ?? '')))

  function hydrateAuditForm(data) {
    setRecord(data)
    const savedStatuses = data?.appointment?.documentStatuses || {}
    const existingReceived =
      data?.appointment?.phase2Audit?.receivedDocIds ||
      data?.appointment?.phase2Audit?.verifiedDocIds ||
      data?.appointment?.receivedDocIds
    const initialIds = Array.isArray(existingReceived)
      ? existingReceived
      : Object.entries(savedStatuses).filter(([, status]) => status === 'RECEIVED').map(([id]) => id)
    setCheckedDocs(new Set(initialIds))
    setToFollowDocIds(
      new Set(data?.appointment?.toFollowDocIds || data?.appointment?.phase2Audit?.toFollowDocIds || [])
    )
    setDecision(data?.appointment?.phase2Audit?.decision || 'VERIFIED')
    setNotes(data?.appointment?.phase2Audit?.notes || '')
    setNewDeadline('')
    setFollowUpDeadline(String(data?.appointment?.followUpDeadlines?.FORM_137 || '').slice(0, 10))
    setCreditedUnits(
      data?.appointment?.isNewApplicant
        ? String(data?.verifiedCreditedUnits ?? 0)
        : data?.appointment?.academicCreditedUnits === null ||
          data?.appointment?.academicCreditedUnits === undefined
        ? ''
        : String(data.appointment.academicCreditedUnits)
    )
    setFormError('')
    setGradeReviewError('')
  }

  function resetLookupView() {
    setCodeInput('')
    setLookupError('')
    setRecord(null)
    setFormError('')
    setNewDeadline('')
    setFollowUpDeadline('')
    setCreditedUnits('')
    setGradeReviewError('')
    setToFollowDocIds(new Set())
    setCheckedDocs(new Set())
    setLoadReviewNotes('')
    setNotes('')
  }

  async function runLookup(e) {
    e?.preventDefault()
    if (searching || saving) return
    setLookupError('')

    const trimmed = codeInput.trim()
    if (!trimmed) {
      setLookupError('Enter an enrollment code (e.g. ENR-2026-0001) or queue code first.')
      return
    }

    setSearching(true)
    const res = await apiFetch(
      '/api/faculty-appointments/freshman-appointments/lookup?q=' + encodeURIComponent(trimmed)
    )
    setSearching(false)

    if (res.error) {
      setRecord(null)
      setLookupError(res.error)
      return
    }

    hydrateAuditForm(res)
  }

  function toggleDoc(docId) {
    if (saving) return
    const next = new Set(checkedDocs)
    if (next.has(docId)) next.delete(docId)
    else {
      next.add(docId)
      setToFollowDocIds((current) => {
        const toFollow = new Set(current)
        toFollow.delete(docId)
        return toFollow
      })
      if (docId === 'FORM_137') setFollowUpDeadline('')
    }
    setCheckedDocs(next)
  }

  function toggleToFollow(docId) {
    if (saving) return
    const next = new Set(toFollowDocIds)
    if (next.has(docId)) next.delete(docId)
    else {
      next.add(docId)
      setCheckedDocs((current) => {
        const received = new Set(current)
        received.delete(docId)
        return received
      })
    }
    if (docId === 'FORM_137' && !next.has(docId)) setFollowUpDeadline('')
    setToFollowDocIds(next)
  }

  function validateAuditForm() {
    if (!appt?.uid) return 'Look up a student code first.'
    if (!appt.date || !['PENDING', 'BOOKED', 'RECEIVED'].includes(appt.status)) {
      return 'A pending document-submission appointment is required before recording receipt.'
    }
    if (decision === 'VERIFIED' && CORE_DOC_IDS.some((id) => !checkedDocs.has(id))) {
      return 'Mark both core requirements as received to set the review to Verified.'
    }
    if (notes.trim().length > 400) {
      return 'Notes must be 400 characters or fewer.'
    }
    return ''
  }

  function handleSaveClick(e) {
    e.preventDefault()
    if (saving) return
    const err = validateAuditForm()
    if (err) {
      setFormError(err)
      return
    }
    setFormError('')
    setConfirmAction({ type: 'save' })
  }

  async function executeSaveAudit() {
    if (!appt?.uid || saving) return
    setSaving(true)
    const res = await apiFetch(
      '/api/faculty-appointments/freshman-appointments/' + encodeURIComponent(appt.uid) + '/audit',
      {
        method: 'POST',
        body: JSON.stringify({
          decision,
          receivedDocIds: [...checkedDocs],
          toFollowDocIds: [...toFollowDocIds],
          notes: notes.trim(),
          newDeadline: newDeadline || undefined,
          followUpDeadline: followUpDeadline || undefined,
        }),
      }
    )
    setSaving(false)

    if (res.error) {
      setFormError(res.error)
      return
    }

    setRecord((prev) =>
      prev
        ? {
            ...prev,
            appointment: {
              ...prev.appointment,
              status: res.status || prev.appointment.status,
              documentSubmissionStatus: res.documentSubmissionStatus || prev.appointment.documentSubmissionStatus,
              documentStatuses: res.documentStatuses || prev.appointment.documentStatuses,
              followUpDeadlines: res.followUpDeadlines || prev.appointment.followUpDeadlines,
              toFollowDocIds: res.phase2Audit?.toFollowDocIds || [],
              academicCredentialsReceived:
                res.academicCredentialsReceived ?? prev.appointment.academicCredentialsReceived,
              studentType: res.studentType || prev.appointment.studentType,
              classificationStatus: res.classificationStatus || prev.appointment.classificationStatus,
              enrollmentDeadline: res.enrollmentDeadline ?? prev.appointment.enrollmentDeadline,
              phase2Audit: res.phase2Audit,
            },
          }
        : prev
    )
    setNewDeadline('')
    setFollowUpDeadline(String(res.followUpDeadlines?.FORM_137 || '').slice(0, 10))
    toast.success(
      res.documentSubmissionStatus === 'RECEIVED'
        ? 'Core document receipt and faculty review saved.'
        : 'Document review saved; core requirements remain pending.'
    )
  }

  async function saveCreditedUnits(e) {
    e.preventDefault()
    if (!appt?.uid || classificationSaving) return
    const units = Number(appt.isNewApplicant ? record?.verifiedCreditedUnits ?? 0 : creditedUnits)
    if (
      !Number.isFinite(units) ||
      units < 0 ||
      (!appt.isNewApplicant && creditedUnits.trim() === '')
    ) {
      setFormError('Enter a credited-unit total of zero or more.')
      return
    }

    setClassificationSaving(true)
    const res = await apiFetch(
      '/api/faculty-appointments/students/' + encodeURIComponent(appt.uid) + '/classification',
      { method: 'POST', body: JSON.stringify({ creditedUnits: units }) }
    )
    setClassificationSaving(false)
    if (res.error) {
      setFormError(res.error)
      return
    }
    setRecord((prev) =>
      prev
        ? {
            ...prev,
            appointment: {
              ...prev.appointment,
              studentType: res.studentType,
              classificationStatus: res.classificationStatus,
              academicCreditedUnits: res.creditedUnits,
            },
          }
        : prev
    )
    setFormError('')
    toast.success(`Assigned ${res.studentType} based on ${res.creditedUnits} credited units.`)
  }

  async function reviewChecklistGrade(subjectCode, gradeDecision) {
    if (!appt?.uid || reviewingChecklistCode) return
    setReviewingChecklistCode(subjectCode)
    const res = await apiFetch(
      `/api/faculty-appointments/students/${encodeURIComponent(appt.uid)}/checklist/${encodeURIComponent(subjectCode)}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ decision: gradeDecision }),
      }
    )
    setReviewingChecklistCode('')
    if (res.error) {
      setGradeReviewError(res.error)
      return
    }

    const checklistGrades = (record?.checklistGrades || []).map((grade) =>
      grade.subjectCode === subjectCode
        ? { ...grade, status: res.status, reviewNotes: res.reviewNotes || '' }
        : grade
    )
    const verifiedCreditedUnits = checklistGrades.reduce(
      (total, grade) => {
        const isThroughCurrentTerm =
          Number(grade.year) < Number(appt.yearLevel) ||
          (Number(grade.year) === Number(appt.yearLevel) &&
            Number(grade.semester) <= Number(record?.currentSemester))
        return isThroughCurrentTerm &&
          grade.status === 'VERIFIED' &&
          Number(grade.grade) >= 1 &&
          Number(grade.grade) <= 3
          ? total + Number(grade.units || 0)
          : total
      },
      0
    )
    setRecord((previousRecord) =>
      previousRecord
        ? {
            ...previousRecord,
            checklistGrades,
            verifiedCreditedUnits,
            checklistComplete:
              res.status === 'REJECTED' ? false : previousRecord.checklistComplete,
            checklistGradeReviewPending: checklistGrades.some((grade) => {
              const isPriorTerm =
                Number(grade.year) < Number(appt.yearLevel) ||
                (Number(grade.year) === Number(appt.yearLevel) &&
                  Number(grade.semester) < Number(previousRecord.currentSemester))
              return isPriorTerm && ['UNVERIFIED', 'REJECTED'].includes(grade.status)
            }),
          }
        : previousRecord
    )
    setCreditedUnits(String(verifiedCreditedUnits))
    setGradeReviewError('')
    toast.success(gradeDecision === 'VERIFIED' ? 'Checklist grade verified.' : 'Checklist grade rejected.')
  }

  async function reviewEnrollment(enrollmentId, reviewDecision) {
    if (!appt?.uid || reviewingEnrollmentId) return
    setReviewingEnrollmentId(enrollmentId)
    const res = await apiFetch(
      `/api/faculty-appointments/students/${encodeURIComponent(appt.uid)}/enrollments/${encodeURIComponent(enrollmentId)}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ decision: reviewDecision, notes: loadReviewNotes.trim() }),
      }
    )
    setReviewingEnrollmentId('')
    if (res.error) {
      setFormError(res.error)
      return
    }
    setRecord((prev) =>
      prev
        ? {
            ...prev,
            enrollments: (prev.enrollments || []).map((enrollment) =>
              enrollment.id === enrollmentId
                ? { ...enrollment, status: res.status, facultyCheckStatus: res.status, facultyReviewNotes: loadReviewNotes.trim() }
                : enrollment
            ),
          }
        : prev
    )
    setLoadReviewNotes('')
    setFormError('')
    toast.success(`Class request ${reviewDecision.toLowerCase()}.`)
  }

  async function doSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  function handleSignOutClick() {
    if (saving) return
    if (dirty) {
      setConfirmAction({ type: 'signout' })
      return
    }
    doSignOut()
  }

  function handleClearClick() {
    if (searching || saving) return
    if (dirty) {
      setConfirmAction({ type: 'clear' })
      return
    }
    resetLookupView()
  }

  const badge = SHIFT_BADGE[record?.shiftStatus] || {
    text: record?.shiftStatus || 'Status',
    cls: 'bg-surface text-muted',
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
          <h1 className="text-2xl font-bold text-ink sm:text-3xl">Applicant Document & Enrollment Review</h1>
        </div>
        <button
          type="button"
          onClick={handleSignOutClick}
          disabled={saving}
          className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50"
        >
          Sign out
        </button>
      </div>

      {/* Code Lookup (Enrollment Code / Queue Code / Optional QR JSON) */}
      <form
        onSubmit={runLookup}
        className="mt-6 rounded-card border border-line bg-white p-4 sm:p-6"
      >
        <label htmlFor="student-code-input" className="block text-sm font-semibold text-ink">
          Enter student enrollment number, queue code, UID, or paste a QR payload
        </label>
        <p className="mt-1 text-xs text-muted sm:text-sm">
          Find a New applicant by enrollment number, appointment queue code, UID, or QR payload.
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            id="student-code-input"
            type="text"
            value={codeInput}
            disabled={searching || saving}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="e.g. ENR-2026-0001 or Q-20261202-AM-001"
            className="w-full flex-1 rounded-xl bg-surface px-4 py-2.5 text-sm font-medium text-ink outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={searching || saving}
            className="w-full rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50 sm:w-auto"
          >
            {searching ? 'Looking up...' : 'Get student data'}
          </button>
          {appt && (
            <button
              type="button"
              disabled={searching || saving}
              onClick={handleClearClick}
              className="w-full rounded-full border border-line px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50 sm:w-auto"
            >
              Clear
            </button>
          )}
        </div>

        {lookupError && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {lookupError}
          </p>
        )}
      </form>

      {/* Student Registration Info, Document Receipt, and Faculty Load Review */}
      {appt && (
        <div className="mt-6 space-y-6">
          <section className="rounded-card border border-line bg-white p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Enrollment # {appt.enrollmentNumber || '—'}
                  {appt.queueNumber ? ` · Queue ${appt.queueNumber}` : ''}
                </p>
                <h2 className="mt-0.5 text-xl font-bold text-ink">{appt.studentName}</h2>
                <p className="text-sm text-muted">
                  {appt.programCode ? `${appt.programCode} · ` : ''}
                  {appt.admitType || appt.applicantType} ·{' '}
                  {appt.classificationStatus === 'ASSIGNED' ? appt.studentType : 'Classification pending'} · Year {appt.yearLevel}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${badge.cls}`}>
                {badge.text}
              </span>
            </div>

            {record?.qrMismatch && (
              <p className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 sm:text-sm">
                QR details differ slightly from the saved appointment record—verify code and date below.
              </p>
            )}

            <dl className="mt-4 grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Personal email & contact</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {appt.personalEmail || appt.email || '—'}
                  {appt.contactNumber ? ` · ${appt.contactNumber}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Requirements deadline</dt>
                <dd className="mt-0.5 font-medium text-ink">{formatDateTimePH(appt.enrollmentDeadline)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Appointment window (PHT)</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {appt.date || appt.windowLabel ? `${appt.date || '—'} · ${appt.windowLabel || appt.windowId || '—'}` : 'Not requested'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Document-submission status</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {appt.documentSubmissionStatus || 'NOT_REQUESTED'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Form 137 follow-up deadline</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {formatDateTimePH(appt.followUpDeadlines?.FORM_137)}
                </dd>
              </div>
            </dl>
          </section>

          {(record.checklistGrades?.length > 0 || appt.isNewApplicant) && (
            <section className="rounded-card border border-line bg-white p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-semibold text-ink">Prior-term grade checklist</h3>
                  <p className="mt-1 text-sm text-muted">
                    Student-reported grades do not count as credit or satisfy prerequisites until verified.
                  </p>
                </div>
                <span className="rounded-full bg-surface px-3 py-1 text-xs font-semibold text-ink">
                  {record.checklistComplete ? 'Prior checklist complete' : 'Prior checklist incomplete'}
                </span>
              </div>
              {record.checklistGradeReviewPending && (
                <p className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
                  Review or reject the pending prior-term grades before assigning an academic path.
                </p>
              )}
              {gradeReviewError && (
                <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                  {gradeReviewError}
                </p>
              )}
              {record.checklistGrades?.length > 0 ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                      <tr>
                        <th className="p-3">Subject</th>
                        <th className="p-3">Term</th>
                        <th className="p-3">Reported grade</th>
                        <th className="p-3">Review status</th>
                        <th className="p-3">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {record.checklistGrades.map((grade) => (
                        <tr key={grade.subjectCode}>
                          <td className="p-3">
                            <div className="font-semibold text-ink">{grade.subjectCode}</div>
                            <div className="text-xs text-muted">
                              {grade.subjectTitle} · {grade.units} units
                            </div>
                          </td>
                          <td className="p-3">Year {grade.year}, Semester {grade.semester}</td>
                          <td className="p-3">
                            {grade.grade === null
                              ? 'Not taken'
                              : `${Number(grade.grade).toFixed(2)} (${grade.rawGrade ?? '—'}%)`}
                          </td>
                          <td className="p-3">
                            <div>{grade.status}</div>
                            {grade.reviewNotes && (
                              <div className="max-w-xs text-xs text-muted">{grade.reviewNotes}</div>
                            )}
                          </td>
                          <td className="p-3">
                            {['UNVERIFIED', 'REJECTED'].includes(grade.status) ? (
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={Boolean(reviewingChecklistCode)}
                                  onClick={() => reviewChecklistGrade(grade.subjectCode, 'VERIFIED')}
                                  className="rounded-full bg-ios-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                                >
                                  {reviewingChecklistCode === grade.subjectCode ? 'Saving...' : 'Verify grade'}
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(reviewingChecklistCode)}
                                  onClick={() =>
                                    setConfirmAction({
                                      type: 'reject-checklist-grade',
                                      subjectCode: grade.subjectCode,
                                    })
                                  }
                                  className="rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                                >
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-muted">No review needed</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted">
                  No prior-term checklist grades have been reported yet.
                </p>
              )}
              <p className="mt-3 text-sm text-ink">
                Verified passing credits: <strong>{record.verifiedCreditedUnits ?? 0} units</strong>
              </p>
            </section>
          )}

          {['TRANSFEREE', 'SHIFTEE'].includes(String(appt.applicantType || '').toUpperCase()) && (
            <section className="rounded-card border border-line bg-white p-4 sm:p-6">
              <h3 className="text-lg font-semibold text-ink">Academic classification</h3>
              {appt.academicCredentialsReceived && appt.documentSubmissionStatus === 'RECEIVED' ? (
                <form onSubmit={saveCreditedUnits} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium text-ink">
                    {appt.isNewApplicant
                      ? 'Faculty-verified credits from checklist'
                      : 'Credited units after credential evaluation'}
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={
                        appt.isNewApplicant
                          ? String(record.verifiedCreditedUnits ?? 0)
                          : creditedUnits
                      }
                      readOnly={appt.isNewApplicant}
                      disabled={classificationSaving || saving || appt.isNewApplicant}
                      onChange={(e) => setCreditedUnits(e.target.value)}
                      className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={
                      classificationSaving ||
                      saving ||
                      (appt.isNewApplicant &&
                        (!record.checklistComplete || record.checklistGradeReviewPending))
                    }
                    className="rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
                  >
                    {classificationSaving ? 'Saving...' : 'Assign classification'}
                  </button>
                </form>
              ) : (
                <p className="mt-2 text-sm text-muted">
                  Classification is pending until the student’s academic credentials are received.
                </p>
              )}
              {appt.classificationStatus === 'ASSIGNED' && (
                <p className="mt-3 text-sm text-ink">
                  Assigned {appt.studentType} with {appt.academicCreditedUnits ?? 0} credited units.
                </p>
              )}
            </section>
          )}

          {record.enrollments?.length > 0 && (
            <section className="rounded-card border border-line bg-white p-4 sm:p-6">
              <h3 className="text-lg font-semibold text-ink">Class load review</h3>
              <p className="mt-1 text-xs text-muted sm:text-sm">
                Approve a class request only after the applicant&apos;s core documents and academic classification are complete.
              </p>
              {record.enrollments.some((enrollment) => enrollment.status === 'PENDING_FACULTY_CHECK') && (
                <label className="mt-4 flex flex-col gap-1.5 text-sm font-medium text-ink">
                  Review note (optional)
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={loadReviewNotes}
                    disabled={Boolean(reviewingEnrollmentId)}
                    onChange={(e) => setLoadReviewNotes(e.target.value)}
                    className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                  />
                </label>
              )}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <tr>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Section</th>
                      <th className="p-3">Schedule / Room</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {record.enrollments.map((enrollment) => (
                      <tr key={enrollment.id}>
                        <td className="p-3">
                          <div className="font-semibold text-ink">{enrollment.subjectCode}</div>
                          <div className="text-xs text-muted">{enrollment.subjectTitle}</div>
                        </td>
                        <td className="p-3">{enrollment.section}</td>
                        <td className="p-3">
                          {enrollment.schedule || 'To be announced'}
                          <div className="text-xs text-muted">{enrollment.room || 'Room TBA'}</div>
                        </td>
                        <td className="p-3">{enrollment.status}</td>
                        <td className="p-3">
                          {enrollment.status === 'PENDING_FACULTY_CHECK' ? (
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={Boolean(reviewingEnrollmentId)}
                                onClick={() => reviewEnrollment(enrollment.id, 'APPROVED')}
                                className="rounded-full bg-ios-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                              >
                                {reviewingEnrollmentId === enrollment.id ? 'Saving...' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(reviewingEnrollmentId)}
                                onClick={() => setConfirmAction({ type: 'reject-enrollment', enrollmentId: enrollment.id })}
                                className="rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-muted">{enrollment.facultyReviewNotes || '—'}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {!appt.date || !['PENDING', 'BOOKED', 'RECEIVED'].includes(appt.status) ? (
            <p className="rounded-card border border-line bg-white p-4 text-sm text-muted sm:p-6">
              A student must request a document-submission appointment before staff can record physical document receipt.
            </p>
          ) : (
          <form onSubmit={handleSaveClick} className="rounded-card border border-line bg-white p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-ink">Physical Document Receipt</h3>
            <p className="mt-1 text-xs text-muted sm:text-sm">
              Mark core documents Received only after physical verification. Form 137 can remain To Follow / Pending Release.
            </p>

            <div className="mt-4 space-y-2.5">
              {docsList.map((doc) => {
                const isChecked = checkedDocs.has(doc.id)
                return (
                  <div key={doc.id} className="rounded-xl border border-line bg-surface/60 px-3.5 py-3 text-sm">
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={saving}
                        onChange={() => toggleDoc(doc.id)}
                        className="h-4 w-4 accent-ios-blue"
                      />
                      <span className="flex-1 font-medium text-ink">{doc.label}</span>
                      <span className="text-[10px] font-semibold text-muted">
                        {isChecked ? 'RECEIVED' : doc.category === 'CORE' ? 'CORE' : 'FOLLOW-UP'}
                      </span>
                    </label>
                    {doc.category === 'FOLLOW_UP' && (
                      <label className="mt-2 flex cursor-pointer items-center gap-2 pl-7 text-xs text-amber-800">
                        <input
                          type="checkbox"
                          checked={toFollowDocIds.has(doc.id)}
                          disabled={saving || isChecked}
                          onChange={() => toggleToFollow(doc.id)}
                          className="h-3.5 w-3.5 accent-amber-600"
                        />
                        To Follow / Pending Release
                      </label>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Audit decision
                <select
                  value={decision}
                  disabled={saving}
                  onChange={(e) => setDecision(e.target.value)}
                  className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                >
                  <option value="VERIFIED">All required docs verified</option>
                  <option value="PARTIAL_HOLD">Partial docs — keep on hold / extend</option>
                  <option value="REJECTED">Missing or invalid requirements</option>
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Adjust deadline (optional, PHT)
                <input
                  type="date"
                  value={newDeadline}
                  disabled={saving}
                  onChange={(e) => setNewDeadline(e.target.value)}
                  className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Form 137 follow-up deadline (optional, PHT)
                <input
                  type="date"
                  value={followUpDeadline}
                  disabled={saving || checkedDocs.has('FORM_137') || !toFollowDocIds.has('FORM_137')}
                  onChange={(e) => setFollowUpDeadline(e.target.value)}
                  className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                />
              </label>
            </div>

            <label className="mt-4 flex flex-col gap-1.5 text-sm font-medium text-ink">
              Faculty remarks (optional)
              <textarea
                rows={2}
                maxLength={400}
                value={notes}
                disabled={saving}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Record document condition, follow-up instructions, or review notes."
                className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
              />
            </label>

            {formError && (
              <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                {formError}
              </p>
            )}

            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-full bg-ios-blue px-6 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50 sm:w-auto"
              >
                {saving ? 'Saving review...' : 'Save document review'}
              </button>
            </div>
          </form>
          )}
        </div>
      )}

      {confirmAction?.type === 'save' && (
        <ConfirmDialog
          title="Save document review?"
          message={
            newDeadline
              ? `This will save the received and follow-up document statuses, record ${decision}, and update the student's general requirements deadline to ${newDeadline}.`
              : `This will save the received and follow-up document statuses with review decision ${decision}.`
          }
          confirmLabel={saving ? 'Saving...' : 'Confirm & save'}
          danger={decision === 'REJECTED'}
          onConfirm={() => {
            setConfirmAction(null)
            executeSaveAudit()
          }}
          onCancel={() => {
            if (!saving) setConfirmAction(null)
          }}
        />
      )}

      {confirmAction?.type === 'reject-enrollment' && (
        <ConfirmDialog
          title="Reject this class request?"
          message="The student will need to select and submit another offering. The seat will be released."
          confirmLabel={reviewingEnrollmentId ? 'Rejecting...' : 'Reject class request'}
          danger
          onConfirm={() => {
            const enrollmentId = confirmAction.enrollmentId
            setConfirmAction(null)
            reviewEnrollment(enrollmentId, 'REJECTED')
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}

      {confirmAction?.type === 'reject-checklist-grade' && (
        <ConfirmDialog
          title="Reject this reported grade?"
          message="The grade will not count toward credit or prerequisites. The student can correct and resubmit it."
          confirmLabel={reviewingChecklistCode ? 'Rejecting...' : 'Reject reported grade'}
          danger
          onConfirm={() => {
            const subjectCode = confirmAction.subjectCode
            setConfirmAction(null)
            reviewChecklistGrade(subjectCode, 'REJECTED')
          }}
          onCancel={() => {
            if (!reviewingChecklistCode) setConfirmAction(null)
          }}
        />
      )}

      {confirmAction?.type === 'clear' && (
        <ConfirmDialog
          title="Discard unsaved audit changes?"
          message="You have unsaved changes on this student's checklist. Clearing now will discard them."
          confirmLabel="Clear anyway"
          danger
          onConfirm={() => {
            setConfirmAction(null)
            resetLookupView()
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}

      {confirmAction?.type === 'signout' && (
        <ConfirmDialog
          title="Discard unsaved audit changes?"
          message="You have unsaved Phase 2 document changes. Signing out now will discard them."
          confirmLabel="Sign out"
          danger
          onConfirm={() => {
            setConfirmAction(null)
            doSignOut()
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </div>
  )
}