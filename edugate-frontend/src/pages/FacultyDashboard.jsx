import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'
import ConfirmDialog from '../components/ConfirmDialog'
import { useToast } from '../components/toastContext'

const DEFAULT_DOCS = [
  { id: 'FORM_138', label: 'Form 138 / Report Card (Original & Copy)' },
  { id: 'GOOD_MORAL', label: 'Certificate of Good Moral Character' },
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate' },
  { id: 'ID_PHOTOS', label: '2x2 ID Photos (2 pcs)' },
]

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
  const [decision, setDecision] = useState('VERIFIED')
  const [newDeadline, setNewDeadline] = useState('')
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmAction, setConfirmAction] = useState(null) // { type: 'save' | 'signout' | 'clear' }

  const docsList = record?.requiredDocs?.length ? record.requiredDocs : DEFAULT_DOCS
  const appt = record?.appointment || null

  const initialCheckedKey = JSON.stringify([...(appt?.phase2Audit?.verifiedDocIds || [])].sort())
  const currentCheckedKey = JSON.stringify([...checkedDocs].sort())
  const dirty =
    Boolean(appt) &&
    !saving &&
    (currentCheckedKey !== initialCheckedKey ||
      decision !== (appt?.phase2Audit?.decision || 'VERIFIED') ||
      notes.trim() !== (appt?.phase2Audit?.notes || '') ||
      Boolean(newDeadline))

  function hydrateAuditForm(data) {
    setRecord(data)
    const existingVerified = data?.appointment?.phase2Audit?.verifiedDocIds
    const initialIds = Array.isArray(existingVerified)
      ? existingVerified
      : Array.isArray(data?.appointment?.checkedDocIds)
        ? data.appointment.checkedDocIds
        : []
    setCheckedDocs(new Set(initialIds))
    setDecision(data?.appointment?.phase2Audit?.decision || 'VERIFIED')
    setNotes(data?.appointment?.phase2Audit?.notes || '')
    setNewDeadline('')
    setFormError('')
  }

  function resetLookupView() {
    setCodeInput('')
    setLookupError('')
    setRecord(null)
    setFormError('')
    setNewDeadline('')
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
    else next.add(docId)
    setCheckedDocs(next)
  }

  function validateAuditForm() {
    if (!appt?.uid) return 'Look up a student code first.'
    if (decision === 'VERIFIED' && checkedDocs.size < docsList.length) {
      return 'Check all required physical documents to mark as fully verified, or choose Partial docs — extend deadline.'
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
          verifiedDocIds: [...checkedDocs],
          notes: notes.trim(),
          newDeadline: newDeadline || undefined,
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
              enrollmentDeadline: res.enrollmentDeadline ?? prev.appointment.enrollmentDeadline,
              phase2Audit: res.phase2Audit,
            },
          }
        : prev
    )
    setNewDeadline('')
    toast.success('Phase 2 physical document audit saved.')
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
          <h1 className="text-2xl font-bold text-ink sm:text-3xl">Faculty Phase 2 Check-In</h1>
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
          Enter student enrollment code or queue code
        </label>
        <p className="mt-1 text-xs text-muted sm:text-sm">
          Type or paste the student&apos;s enrollment code (e.g. ENR-2026-0001) or queue code (e.g. Q-20261202-AM-001) to load their registration details.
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

      {/* Student Registration Info & Phase 2 Physical Document Audit */}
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
                  {appt.applicantType} ({appt.studentType}) · Year {appt.yearLevel}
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
                  {appt.date || appt.windowLabel ? `${appt.date || '—'} · ${appt.windowLabel || appt.windowId || '—'}` : 'Not booked'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Current Phase 2 audit status</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {appt.phase2Audit?.decision || 'Pending Phase 2 check'}
                </dd>
              </div>
            </dl>
          </section>

          <form onSubmit={handleSaveClick} className="rounded-card border border-line bg-white p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-ink">Phase 2 Physical Document Checklist</h3>
            <p className="mt-1 text-xs text-muted sm:text-sm">
              Check each physical requirement presented by the student.
            </p>

            <div className="mt-4 space-y-2.5">
              {docsList.map((doc) => {
                const isChecked = checkedDocs.has(doc.id)
                return (
                  <label
                    key={doc.id}
                    className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface/60 px-3.5 py-3 text-sm hover:bg-surface"
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={saving}
                      onChange={() => toggleDoc(doc.id)}
                      className="h-4 w-4 accent-ios-blue"
                    />
                    <span className="font-medium text-ink">{doc.label}</span>
                  </label>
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
            </div>

            <label className="mt-4 flex flex-col gap-1.5 text-sm font-medium text-ink">
              Faculty remarks (optional)
              <textarea
                rows={2}
                maxLength={400}
                value={notes}
                disabled={saving}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Example: Submitted 3 of 4 requirements; remaining document scheduled for Friday."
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
                {saving ? 'Saving audit...' : 'Save Phase 2 audit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmAction?.type === 'save' && (
        <ConfirmDialog
          title="Save Phase 2 document audit?"
          message={
            newDeadline
              ? `This will record ${checkedDocs.size} of ${docsList.length} verified documents (${decision}) and update the student's deadline to ${newDeadline}.`
              : `This will record ${checkedDocs.size} of ${docsList.length} verified documents with status ${decision}.`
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