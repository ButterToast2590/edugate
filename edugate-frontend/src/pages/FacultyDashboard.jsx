import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from '../components/ConfirmDialog'
import APSOUniversityLogo from '../components/APSOUniversityLogo'
import SignOutButton from '../components/SignOutButton'
import { useToast } from '../components/toastContext'
import {
  filterAndPaginateApplicantQueue,
  isApplicantQueueItemPinned,
} from '../lib/applicantQueue'
import {
  getCashierConfirmationCodeError,
  getCreditedUnitsError,
  getStudentLookupCodeError,
  MAX_CREDITED_UNITS,
} from '../utils/inputValidation'
import { formatStatusLabel } from '../utils/displayLabels'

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

const QUEUE_STATUS_BADGE = {
  PENDING_CLASS_REVIEW: { text: 'Class review', cls: 'bg-amber-100 text-amber-900' },
  PENDING_DOCUMENT_REVIEW: { text: 'Documents pending', cls: 'bg-amber-100 text-amber-900' },
  PENDING_CLASSIFICATION: { text: 'Classification pending', cls: 'bg-pale-oat text-navy-primary' },
  APPOINTMENT_BOOKED: { text: 'Appointment booked', cls: 'bg-blue-100 text-navy-primary' },
  APPOINTMENT_CANCELLED: { text: 'Appointment cancelled', cls: 'bg-red-100 text-red-800' },
  REVIEW_COMPLETE: { text: 'Review complete', cls: 'bg-emerald-100 text-emerald-900' },
}

const REVIEW_TABS = [
  { id: 'class-load', label: 'Class load review' },
  { id: 'checklist', label: 'Prior-term checklist' },
  { id: 'documents', label: 'Documents & appointment' },
]

function formatDateTimePH(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })} PHT`
}

function formatDatePH(dateValue) {
  if (!dateValue) return '—'
  const parsedDate = new Date(`${String(dateValue).slice(0, 10)}T12:00:00+08:00`)
  if (Number.isNaN(parsedDate.getTime())) return '—'
  return parsedDate.toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatCurrency(amountCents) {
  return 'PHP ' + (Number(amountCents || 0) / 100).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function getApplicantClassification(appointment) {
  if (appointment?.classificationStatus !== 'ASSIGNED') return 'Classification pending'
  return formatStatusLabel(appointment.studentType)
}

function getReviewStatusClass(status) {
  if (['APPROVED', 'VERIFIED', 'RECEIVED'].includes(status)) {
    return 'bg-emerald-100 text-emerald-900'
  }
  if (['REJECTED', 'CANCELLED'].includes(status)) return 'bg-red-100 text-red-800'
  return 'bg-amber-100 text-amber-900'
}

export default function FacultyDashboard() {
  const toast = useToast()

  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
  const [codeInput, setCodeInput] = useState('')
  const [searching, setSearching] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const [applicantQueue, setApplicantQueue] = useState([])
  const [queueLoading, setQueueLoading] = useState(true)
  const [queueError, setQueueError] = useState('')
  const [queueStatusFilter, setQueueStatusFilter] = useState('ALL')
  const [queuePage, setQueuePage] = useState(1)
  const [pinnedLookupCodes, setPinnedLookupCodes] = useState([])
  const queueItemRefs = useRef(new Map())
  const [activeReviewTab, setActiveReviewTab] = useState('class-load')

  const [record, setRecord] = useState(null)
  const [checkedDocs, setCheckedDocs] = useState(new Set())
  const [toFollowDocIds, setToFollowDocIds] = useState(new Set())
  const [decision, setDecision] = useState('VERIFIED')
  const [newDeadline, setNewDeadline] = useState('')
  const [followUpDeadline, setFollowUpDeadline] = useState('')
  const [creditedUnits, setCreditedUnits] = useState('')
  const [classificationSaving, setClassificationSaving] = useState(false)
  const [reviewingChecklistCode, setReviewingChecklistCode] = useState('')
  const [reviewingEnrollmentId, setReviewingEnrollmentId] = useState('')
  const [paymentPlanKey, setPaymentPlanKey] = useState('')
  const [paymentPlanSaving, setPaymentPlanSaving] = useState(false)
  const [loadReviewNotes, setLoadReviewNotes] = useState('')
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState('')
  const [gradeReviewError, setGradeReviewError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmAction, setConfirmAction] = useState(null)

  const queuePageResult = useMemo(
    () =>
      filterAndPaginateApplicantQueue(applicantQueue, {
        statusFilter: queueStatusFilter,
        page: queuePage,
        pageSize: 10,
        pinnedLookupCodes,
      }),
    [applicantQueue, pinnedLookupCodes, queuePage, queueStatusFilter]
  )
  const pinnedVisibleApplicant = queuePageResult.applicants.find((applicant) =>
    isApplicantQueueItemPinned(applicant, pinnedLookupCodes)
  )
  const pinnedVisibleApplicantCode = pinnedVisibleApplicant?.lookupCode

  useEffect(() => {
    if (!pinnedVisibleApplicantCode) return undefined
    const applicantElement = queueItemRefs.current.get(pinnedVisibleApplicantCode)
    if (!applicantElement) return undefined
    applicantElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    applicantElement.focus({ preventScroll: true })
    return undefined
  }, [pinnedVisibleApplicantCode])

  const docsList = record?.requiredDocs?.length ? record.requiredDocs : DEFAULT_DOCS
  const appt = record?.appointment || null
  const activeLookupCode = appt?.enrollmentNumber || appt?.queueNumber || ''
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

  const updateApplicantQueue = useCallback((response) => {
    setQueueLoading(false)
    if (response.error) {
      setApplicantQueue([])
      setQueueError(response.error)
      return
    }
    setQueueError('')
    setApplicantQueue(Array.isArray(response.applicants) ? response.applicants : [])
  }, [])

  const loadApplicantQueue = useCallback(async () => {
    const response = await apiFetch('/api/faculty-appointments/review-queue')
    updateApplicantQueue(response)
  }, [updateApplicantQueue])

  useEffect(() => {
    let isCurrent = true
    apiFetch('/api/faculty-appointments/review-queue').then((response) => {
      if (isCurrent) updateApplicantQueue(response)
    })
    return () => {
      isCurrent = false
    }
  }, [updateApplicantQueue])

  function retryApplicantQueue() {
    setMobileNavigationOpen(false)
    setQueueLoading(true)
    setQueueError('')
    loadApplicantQueue()
  }

  function hydrateAuditForm(data) {
    setRecord(data)
    setPaymentPlanKey(data?.paymentAssessment?.selectedPlan?.id || '')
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
    setPinnedLookupCodes([])
    setQueuePage(1)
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
    setPaymentPlanKey('')
    setActiveReviewTab('class-load')
  }

  async function loadApplicantByCode(lookupCode) {
    if (searching || saving) return
    setLookupError('')

    setSearching(true)
    const res = await apiFetch(
      '/api/faculty-appointments/freshman-appointments/lookup?q=' + encodeURIComponent(lookupCode)
    )
    setSearching(false)

    if (res.error) {
      setRecord(null)
      setLookupError(res.error)
      return
    }

    setQueuePage(1)
    setPinnedLookupCodes([
      lookupCode,
      res.appointment?.enrollmentNumber,
      res.appointment?.queueNumber,
    ].filter(Boolean))
    hydrateAuditForm(res)
    setActiveReviewTab(res.enrollments?.length ? 'class-load' : 'documents')
  }

  function requestApplicantLookup(rawLookupCode) {
    const lookupCode = String(rawLookupCode || '').trim()
    const applicantCodeError = getStudentLookupCodeError(lookupCode)
    const cashierCodeError = getCashierConfirmationCodeError(lookupCode)
    if (applicantCodeError && cashierCodeError) {
      setLookupError(
        'Enter a valid enrollment number, appointment queue code, or cashier handoff code.'
      )
      return
    }

    setMobileNavigationOpen(false)
    setCodeInput(lookupCode)
    setLookupError('')
    if (
      dirty &&
      appt &&
      lookupCode !== appt.enrollmentNumber &&
      lookupCode !== appt.queueNumber
    ) {
      setConfirmAction({ type: 'lookup', lookupCode })
      return
    }
    loadApplicantByCode(lookupCode)
  }

  function runLookup(event) {
    event?.preventDefault()
    setMobileNavigationOpen(false)
    if (searching || saving) return
    requestApplicantLookup(codeInput)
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
    loadApplicantQueue()
    toast.success(
      res.documentSubmissionStatus === 'RECEIVED'
        ? 'Core document receipt and School Personnel review saved.'
        : 'Document review saved; core requirements remain pending.'
    )
  }

  async function saveCreditedUnits(e) {
    e.preventDefault()
    if (!appt?.uid || classificationSaving) return
    const unitsText = String(appt.isNewApplicant ? record?.verifiedCreditedUnits ?? 0 : creditedUnits)
    const creditedUnitsError = getCreditedUnitsError(unitsText)
    if (creditedUnitsError) {
      setFormError(creditedUnitsError)
      return
    }
    const units = Number(unitsText)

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
    loadApplicantQueue()
    toast.success(`Assigned ${formatStatusLabel(res.studentType)} based on ${res.creditedUnits} credited units.`)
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
    loadApplicantQueue()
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
    loadApplicantQueue()
    if (activeLookupCode) loadApplicantByCode(activeLookupCode)
    toast.success(`Class request ${reviewDecision.toLowerCase()}.`)
  }

  async function assignPaymentPlan() {
    if (!appt?.uid || !paymentPlanKey || paymentPlanSaving) return
    setPaymentPlanSaving(true)
    setFormError('')
    const res = await apiFetch(
      `/api/faculty-appointments/students/${encodeURIComponent(appt.uid)}/payment-plan`,
      {
        method: 'POST',
        body: JSON.stringify({ planId: paymentPlanKey }),
      }
    )
    setPaymentPlanSaving(false)
    if (res.error) {
      setFormError(res.error)
      return
    }
    setRecord((current) =>
      current
        ? {
            ...current,
            paymentAssessment: {
              ...current.paymentAssessment,
              ...res.assessment,
              confirmationCode: res.cashierConfirmation?.code || '',
            },
          }
        : current
    )
    setFormError('')
    toast.success(`Payment plan assigned. Cashier code ${res.cashierConfirmation.code} is ready.`)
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
    text: formatStatusLabel(record?.shiftStatus),
    cls: 'bg-surface text-muted',
  }
  const studentDisplayName =
    typeof appt?.studentName === 'string' &&
    appt.studentName.trim() &&
    appt.studentName !== appt.uid
      ? appt.studentName
      : 'Name unavailable'

  return (
    <div className="min-h-screen bg-page-surface lg:flex">
      <header className="flex items-center justify-between gap-4 border-b border-border-subtle bg-card-surface px-4 py-3 lg:hidden">
        <div className="flex items-center gap-3">
          <APSOUniversityLogo className="h-10 w-10" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
              School Personnel
            </p>
            <p className="text-sm font-bold text-navy-primary">Applicant review</p>
          </div>
        </div>
        <button
          type="button"
          aria-controls="faculty-navigation"
          aria-expanded={mobileNavigationOpen}
          aria-label={mobileNavigationOpen ? 'Close navigation menu' : 'Open navigation menu'}
          onClick={() => setMobileNavigationOpen((isOpen) => !isOpen)}
          className="flex items-center gap-2 rounded-full border border-border-subtle bg-card-surface px-4 py-2 text-sm font-semibold text-navy-primary hover:bg-page-surface"
        >
          <span aria-hidden="true" className="flex flex-col gap-1">
            <span className="h-0.5 w-4 rounded bg-current" />
            <span className="h-0.5 w-4 rounded bg-current" />
            <span className="h-0.5 w-4 rounded bg-current" />
          </span>
          {mobileNavigationOpen ? 'Close menu' : 'Menu'}
        </button>
      </header>
      <aside
        id="faculty-navigation"
        className={`${mobileNavigationOpen ? 'flex' : 'hidden'} max-h-[calc(100vh-4rem)] w-full flex-col overflow-y-auto border-b border-border-subtle bg-card-surface lg:sticky lg:top-0 lg:flex lg:h-screen lg:max-h-none lg:w-[330px] lg:shrink-0 lg:overflow-visible lg:border-b-0 lg:border-r`}
      >
        <div className="flex items-center gap-3 px-5 py-5">
          <APSOUniversityLogo className="h-11 w-11" />
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-text-secondary">
              APSO University
            </p>
            <h1 className="mt-1 text-lg font-bold leading-tight text-navy-primary">
              Applicant review
            </h1>
          </div>
        </div>

        <form onSubmit={runLookup} noValidate className="px-4 pb-4">
          <label htmlFor="student-code-input" className="block text-sm font-semibold text-navy-primary">
            Quick applicant lookup
          </label>
          <p className="mt-1 text-xs leading-5 text-text-secondary">
            Search with an enrollment number, appointment queue code, or cashier handoff code.
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <input
              id="student-code-input"
              type="text"
              minLength={1}
              maxLength={128}
              required
              value={codeInput}
              disabled={searching || saving}
              onChange={(event) => {
                const nextLookupCode = event.target.value
                setCodeInput(nextLookupCode)
                setQueuePage(1)
                if (!nextLookupCode.trim()) setPinnedLookupCodes([])
              }}
              placeholder="Enrollment, queue, or handoff code"
              className="w-full rounded-xl border border-border-subtle bg-page-surface px-3.5 py-2.5 text-sm text-navy-primary outline-none placeholder:text-text-secondary focus:border-soft-gold focus:ring-2 focus:ring-soft-gold/40 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={searching || saving}
              className="w-full rounded-full bg-soft-gold px-4 py-2.5 text-sm font-semibold text-navy-primary hover:brightness-95 disabled:opacity-50"
            >
              {searching ? 'Looking up applicant…' : 'Find applicant'}
            </button>
            {(codeInput || pinnedLookupCodes.length > 0) && (
              <button
                type="button"
                disabled={searching || saving}
                onClick={() => {
                  setMobileNavigationOpen(false)
                  setCodeInput('')
                  setPinnedLookupCodes([])
                  setQueuePage(1)
                  setLookupError('')
                }}
                className="w-full rounded-full border border-border-subtle bg-card-surface px-4 py-2 text-sm font-semibold text-navy-primary hover:border-soft-gold disabled:opacity-50"
              >
                Clear lookup
              </button>
            )}
          </div>

          {lookupError && (
            <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {lookupError}
            </p>
          )}
        </form>

        {record && (
          <nav
            aria-label="Applicant review sections"
            className="border-t border-border-subtle px-4 py-4 lg:hidden"
          >
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-text-secondary">
              Review sections
            </h2>
            <div className="mt-2 space-y-2">
              {REVIEW_TABS.map((reviewTab) => (
                <button
                  key={reviewTab.id}
                  type="button"
                  aria-current={activeReviewTab === reviewTab.id ? 'page' : undefined}
                  onClick={() => {
                    setActiveReviewTab(reviewTab.id)
                    setMobileNavigationOpen(false)
                  }}
                  className={`w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold ${
                    activeReviewTab === reviewTab.id
                      ? 'bg-pale-oat text-navy-primary'
                      : 'bg-page-surface text-text-secondary hover:text-navy-primary'
                  }`}
                >
                  {reviewTab.label}
                </button>
              ))}
            </div>
          </nav>
        )}

        <div className="flex max-h-80 flex-1 flex-col overflow-y-auto border-t border-border-subtle px-3 py-4 lg:max-h-none">
          <div className="mb-3 flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-text-secondary">
              Applicant queue
            </h2>
            <span className="rounded-full bg-pale-oat px-2.5 py-1 text-xs font-semibold text-navy-primary">
              {applicantQueue.length}
            </span>
          </div>

          <label htmlFor="applicant-queue-status" className="sr-only">
            Filter applicants by review status
          </label>
          <select
            id="applicant-queue-status"
            value={queueStatusFilter}
            onChange={(event) => {
              setQueueStatusFilter(event.target.value)
              setQueuePage(1)
              setMobileNavigationOpen(false)
            }}
            className="mb-3 w-full rounded-xl border border-border-subtle bg-page-surface px-3 py-2 text-sm text-navy-primary outline-none focus:border-soft-gold focus:ring-2 focus:ring-soft-gold/40"
          >
            <option value="ALL">All</option>
            <option value="PENDING">Pending</option>
            <option value="DONE">Done</option>
          </select>

          {queueLoading && (
            <p role="status" className="rounded-xl bg-page-surface px-3 py-3 text-sm text-text-secondary">
              Loading applicant queue…
            </p>
          )}
          {queueError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <p>{queueError}</p>
              <button
                type="button"
                onClick={retryApplicantQueue}
                className="mt-2 font-semibold underline"
              >
                Try again
              </button>
            </div>
          )}
          {!queueLoading && !queueError && queuePageResult.filteredCount === 0 && (
            <p className="rounded-xl bg-page-surface px-3 py-3 text-sm leading-5 text-text-secondary">
              {applicantQueue.length === 0
                ? 'No applicants are currently in the review queue. You can still look up a student above.'
                : 'No applicants match this status filter.'}
            </p>
          )}

          <div className="space-y-2">
            {queuePageResult.applicants.map((applicant) => {
              const applicantQueueBadge =
                QUEUE_STATUS_BADGE[applicant.queueStatus] || {
                  text: formatStatusLabel(applicant.queueStatus),
                  cls: 'bg-page-surface text-text-secondary',
                }
              const isSelected = activeLookupCode === applicant.lookupCode
              const isPinned = isApplicantQueueItemPinned(applicant, pinnedLookupCodes)
              return (
                <button
                  key={applicant.lookupCode}
                  ref={(element) => {
                    if (element) queueItemRefs.current.set(applicant.lookupCode, element)
                    else queueItemRefs.current.delete(applicant.lookupCode)
                  }}
                  type="button"
                  disabled={searching || saving}
                  onClick={() => {
                    setMobileNavigationOpen(false)
                    requestApplicantLookup(applicant.lookupCode)
                  }}
                  aria-current={isSelected || isPinned ? 'true' : undefined}
                  className={`w-full rounded-2xl border p-3 text-left transition ${
                    isSelected || isPinned
                      ? 'border-soft-gold bg-pale-oat shadow-md ring-2 ring-soft-gold/40'
                      : 'border-border-subtle bg-card-surface hover:border-soft-gold/70 hover:bg-page-surface'
                  } disabled:cursor-wait disabled:opacity-60`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-navy-primary">
                      {applicant.studentName}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {isPinned && (
                        <span className="rounded-full bg-soft-gold px-2 py-1 text-[10px] font-semibold text-navy-primary">
                          Lookup match
                        </span>
                      )}
                      <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${applicantQueueBadge.cls}`}>
                        {applicantQueueBadge.text}
                      </span>
                    </span>
                  </span>
                  <span className="mt-2 block truncate text-xs text-text-secondary">
                    {applicant.programCode || applicant.programName || 'Program unassigned'}
                    {' · Year '}
                    {applicant.yearLevel || '—'}
                  </span>
                  <span className="mt-1 block truncate text-xs text-text-secondary">
                    {getApplicantClassification(applicant)}
                  </span>
                </button>
              )
            })}
          </div>

          {!queueLoading && !queueError && queuePageResult.filteredCount > 0 && (
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
              <span className="text-xs text-text-secondary">
                Page {queuePageResult.page} of {queuePageResult.pageCount}
                {' · '}
                {queuePageResult.filteredCount} applicants
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={queuePageResult.page <= 1}
                  onClick={() => {
                    setQueuePage(queuePageResult.page - 1)
                    setMobileNavigationOpen(false)
                  }}
                  className="rounded-full border border-border-subtle px-3 py-1.5 text-xs font-semibold text-navy-primary disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={queuePageResult.page >= queuePageResult.pageCount}
                  onClick={() => {
                    setQueuePage(queuePageResult.page + 1)
                    setMobileNavigationOpen(false)
                  }}
                  className="rounded-full border border-border-subtle px-3 py-1.5 text-xs font-semibold text-navy-primary disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-border-subtle px-4 py-4">
          <SignOutButton
            className="flex justify-center"
            disabled={saving || searching}
            warning={dirty ? 'Unsaved review changes will be discarded.' : ''}
            onClick={() => setMobileNavigationOpen(false)}
          />
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-7 sm:py-8 lg:h-screen lg:overflow-y-auto">
        <div className="mx-auto max-w-7xl">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-text-secondary">
                School Personnel workspace
              </p>
              <h2 className="mt-1 text-2xl font-bold text-navy-primary sm:text-3xl">
                Enrollment review
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-text-secondary">
                Review applicant documents, prior-term credits, and submitted class loads.
              </p>
            </div>
            {appt && (
              <button
                type="button"
                disabled={searching || saving}
                onClick={handleClearClick}
                className="rounded-full border border-border-subtle bg-card-surface px-4 py-2 text-sm font-semibold text-navy-primary hover:bg-pale-oat disabled:opacity-50"
              >
                Clear applicant
              </button>
            )}
          </header>

      {appt && (
        <div className="mt-6 space-y-6">
          <section className="rounded-[28px] border border-border-subtle bg-card-surface p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap gap-2">
                  {appt.enrollmentNumber && (
                    <span className="rounded-full bg-page-surface px-3 py-1 text-xs font-semibold text-navy-primary">
                      Enrollment {appt.enrollmentNumber}
                    </span>
                  )}
                  {appt.queueNumber && (
                    <span className="rounded-full bg-pale-oat px-3 py-1 text-xs font-semibold text-navy-primary">
                      Queue {appt.queueNumber}
                    </span>
                  )}
                </div>
                <h3 className="mt-3 text-2xl font-bold text-navy-primary sm:text-3xl">
                  {studentDisplayName}
                </h3>
                <p className="mt-2 text-sm text-text-secondary">
                  {appt.programName || appt.programCode || 'Program unassigned'}
                  {' · '}
                  {formatStatusLabel(appt.admitType || appt.applicantType)}
                  {' · '}
                  {getApplicantClassification(appt)}
                  {' · Year '}
                  {appt.yearLevel || '—'}
                </p>
                <p className="mt-1 text-sm text-text-secondary">
                  {appt.personalEmail || appt.email || 'Email unavailable'}
                  {' · '}
                  {appt.contactNumber || 'Contact number not provided'}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${badge.cls}`}>
                {badge.text}
              </span>
            </div>
            <div className="mt-5 grid gap-3 border-t border-border-subtle pt-4 sm:grid-cols-2">
              <div className="rounded-2xl bg-page-surface px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
                  Requirements deadline
                </p>
                <p className="mt-1 text-sm font-semibold text-navy-primary">
                  {formatDateTimePH(appt.enrollmentDeadline)}
                </p>
              </div>
              <div className="rounded-2xl bg-page-surface px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
                  Appointment slot
                </p>
                <p className="mt-1 text-sm font-semibold text-navy-primary">
                  {appt.date
                    ? `${formatDatePH(appt.date)} · ${appt.windowLabel || 'Time not assigned'} (PHT)`
                    : 'No appointment scheduled'}
                </p>
              </div>
            </div>
          </section>

          <nav
            aria-label="Applicant review sections"
            className="flex gap-2 overflow-x-auto rounded-full border border-border-subtle bg-card-surface p-1.5"
          >
            {REVIEW_TABS.map((reviewTab) => {
              const tabCount =
                reviewTab.id === 'class-load'
                  ? record.enrollments?.length || 0
                  : reviewTab.id === 'checklist'
                    ? record.checklistGrades?.length || 0
                    : null
              return (
                <button
                  key={reviewTab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeReviewTab === reviewTab.id}
                  onClick={() => setActiveReviewTab(reviewTab.id)}
                  className={`shrink-0 rounded-full px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
                    activeReviewTab === reviewTab.id
                      ? 'bg-soft-gold text-navy-primary shadow-sm'
                      : 'text-text-secondary hover:bg-page-surface hover:text-navy-primary'
                  }`}
                >
                  {reviewTab.label}
                  {tabCount !== null && (
                    <span className="ml-2 rounded-full bg-white/70 px-2 py-0.5 text-[10px]">
                      {tabCount}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {activeReviewTab === 'checklist' && (
            <div role="tabpanel" className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
              <p className="text-xs font-medium text-text-secondary">Verified passing credits</p>
              <p className="mt-2 text-2xl font-bold text-navy-primary">
                {record.verifiedCreditedUnits ?? 0}
                <span className="ml-1 text-sm font-medium">units</span>
              </p>
            </div>
            <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
              <p className="text-xs font-medium text-text-secondary">Applicant classification</p>
              <p className="mt-2 text-lg font-bold text-navy-primary">
                {getApplicantClassification(appt)}
              </p>
            </div>
            <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
              <p className="text-xs font-medium text-text-secondary">Checklist status</p>
              <p className="mt-2 text-lg font-bold text-navy-primary">
                {record.checklistComplete ? 'Complete' : 'In progress'}
              </p>
            </div>
          </div>

          {!record.checklistGrades?.length && !appt.isNewApplicant && (
            <section className="rounded-[24px] border border-border-subtle bg-card-surface p-6">
              <h3 className="font-semibold text-navy-primary">No prior-term checklist to review</h3>
              <p className="mt-2 text-sm leading-6 text-text-secondary">
                This applicant has not submitted prior-term grades for review.
              </p>
            </section>
          )}

          {(record.checklistGrades?.length > 0 || appt.isNewApplicant) && (
            <section className="rounded-[24px] border border-border-subtle bg-card-surface p-4 sm:p-6">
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
                            <div>{formatStatusLabel(grade.status)}</div>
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
                      ? 'School Personnel-verified credits from checklist'
                      : 'Credited units after credential evaluation'}
                    <input
                      type="number"
                      min="0"
                      max={MAX_CREDITED_UNITS}
                      step="0.01"
                      value={
                        appt.isNewApplicant
                          ? String(record.verifiedCreditedUnits ?? 0)
                          : creditedUnits
                      }
                      readOnly={appt.isNewApplicant}
                      disabled={classificationSaving || saving || appt.isNewApplicant}
                      onChange={(e) => setCreditedUnits(e.target.value)}
                      aria-describedby="credited-units-help"
                      className="rounded-xl bg-surface px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                    />
                    <span id="credited-units-help" className="sr-only">
                      Enter credited units as a number from 0 to {MAX_CREDITED_UNITS}.
                    </span>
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
                  Assigned {formatStatusLabel(appt.studentType)} with {appt.academicCreditedUnits ?? 0} credited units.
                </p>
              )}
            </section>
          )}

          </div>
          )}

          {activeReviewTab === 'class-load' && (
            <section role="tabpanel" className="rounded-[24px] border border-border-subtle bg-card-surface p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold text-navy-primary">Class load review</h3>
                  <p className="mt-1 text-sm text-text-secondary">
                Approve a class request only after the applicant&apos;s core documents and academic classification are complete.
                  </p>
                </div>
                <span className="rounded-full bg-pale-oat px-3 py-1 text-xs font-semibold text-navy-primary">
                  {(record.enrollments || []).filter((enrollment) => enrollment.status === 'PENDING_FACULTY_CHECK').length} awaiting review
                </span>
              </div>
              {record.paymentAssessment ? (
                <div className="mt-5 rounded-[20px] border border-[#D8CBB4] bg-[#FCFBF8] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#4D5870]">Payment assessment</p>
                      <p className="mt-1 text-2xl font-bold text-[#1F2A44]">
                        {formatCurrency(record.paymentAssessment.totalCents)}
                      </p>
                      <p className="mt-1 text-xs text-[#4D5870]">
                        {record.paymentAssessment.units} approved units · {record.paymentAssessment.periodLabel}
                      </p>
                    </div>
                    {record.paymentAssessment.confirmationCode && (
                      <div className="rounded-xl bg-[#F4EBD6] px-4 py-3 text-right">
                        <p className="text-xs font-semibold text-[#4D5870]">Cashier code</p>
                        <p className="mt-1 font-mono text-sm font-bold tracking-widest text-[#1F2A44]">
                          {record.paymentAssessment.confirmationCode}
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {record.paymentAssessment.paymentOptions?.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        disabled={paymentPlanSaving}
                        onClick={() => setPaymentPlanKey(option.id)}
                        aria-pressed={paymentPlanKey === option.id}
                        className={`rounded-xl border p-3 text-left transition ${
                          paymentPlanKey === option.id
                            ? 'border-[#C6A75E] bg-[#F4EBD6] ring-2 ring-[#C6A75E]/30'
                            : 'border-[#D8CBB4] bg-white hover:bg-[#F7F2E9]'
                        }`}
                      >
                        <p className="font-semibold text-[#1F2A44]">{option.label}</p>
                        <p className="mt-1 text-sm text-[#4D5870]">
                          {formatCurrency(option.downPaymentCents)} due · {formatCurrency(option.remainingCents)} remaining
                        </p>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!paymentPlanKey || paymentPlanSaving}
                    onClick={assignPaymentPlan}
                    className="mt-4 rounded-full bg-[#C6A75E] px-5 py-2.5 text-sm font-semibold text-[#1F2A44] hover:bg-[#B9974F] disabled:opacity-50"
                  >
                    {paymentPlanSaving ? 'Assigning...' : 'Assign plan & generate Cashier code'}
                  </button>
                </div>
              ) : (
                <p className="mt-4 rounded-[20px] border border-dashed border-[#D8CBB4] bg-[#FCFBF8] p-4 text-sm text-[#4D5870]">
                  The assessed payment plan appears after all class requests are finalized and a tuition fee schedule is configured.
                </p>
              )}
              {record.enrollments?.length > 0 ? (
                <>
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
                        <td className="p-3">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${getReviewStatusClass(enrollment.status)}`}>
                            {formatStatusLabel(enrollment.status)}
                          </span>
                        </td>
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
                </>
              ) : (
                <div className="mt-5 rounded-2xl border border-dashed border-border-subtle bg-page-surface p-6 text-center">
                  <h4 className="font-semibold text-navy-primary">No class requests yet</h4>
                  <p className="mt-2 text-sm text-text-secondary">
                    Submitted class loads will appear here when they are ready for School Personnel review.
                  </p>
                </div>
              )}
            </section>
          )}

          {activeReviewTab === 'documents' && (
            <div role="tabpanel" className="space-y-5">
              <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
                  <p className="text-xs font-medium text-text-secondary">Email & contact</p>
                  <p className="mt-2 break-words text-sm font-semibold text-navy-primary">
                    {appt.personalEmail || appt.email || 'Email unavailable'}
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">{appt.contactNumber || 'Contact number not provided'}</p>
                </div>
                <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
                  <p className="text-xs font-medium text-text-secondary">Requirements deadline</p>
                  <p className="mt-2 text-sm font-semibold text-navy-primary">
                    {formatDateTimePH(appt.enrollmentDeadline)}
                  </p>
                </div>
                <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
                  <p className="text-xs font-medium text-text-secondary">Appointment window (PHT)</p>
                  <p className="mt-2 text-sm font-semibold text-navy-primary">
                    {appt.date
                      ? `${formatDatePH(appt.date)} · ${appt.windowLabel || 'Time not assigned'}`
                      : 'No appointment scheduled'}
                  </p>
                </div>
                <div className="rounded-2xl border border-border-subtle bg-card-surface p-4">
                  <p className="text-xs font-medium text-text-secondary">Form 137 follow-up deadline</p>
                  <p className="mt-2 text-sm font-semibold text-navy-primary">
                    {formatDateTimePH(appt.followUpDeadlines?.FORM_137)}
                  </p>
                </div>
              </section>
              <p className="rounded-2xl border border-soft-gold/60 bg-warm-beige px-4 py-3 text-sm leading-6 text-navy-primary">
                Verify physical core documents in person. Form 137 may be recorded as To Follow / Pending Release when appropriate.
              </p>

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
                        {isChecked ? 'Received' : doc.category === 'CORE' ? 'Required' : 'Follow-up'}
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
              School Personnel remarks (optional)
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
        </div>
      )}
      {!appt && (
        <section className="rounded-[28px] border border-border-subtle bg-card-surface p-8 text-center shadow-sm sm:p-12">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-pale-oat text-2xl text-navy-primary">
            ✓
          </div>
          <h3 className="mt-4 text-xl font-bold text-navy-primary">Choose an applicant to begin</h3>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-text-secondary">
            Select a person from the queue or search by enrollment number or appointment code to open their review dossier.
          </p>
        </section>
      )}
        </div>
      </main>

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

      {confirmAction?.type === 'lookup' && (
        <ConfirmDialog
          title="Open a different applicant?"
          message="Your unsaved review changes will be discarded when you switch applicants."
          confirmLabel="Continue"
          danger
          onConfirm={() => {
            const lookupCode = confirmAction.lookupCode
            setConfirmAction(null)
            loadApplicantByCode(lookupCode)
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}

    </div>
  )
}