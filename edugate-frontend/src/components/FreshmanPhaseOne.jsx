import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiFetch } from '../api'
import {
  getAppointmentDateError,
  getCampusDate,
  getCampusOfficeStatus,
  getTodayInCampusTimezone,
  formatRemainingSlotLabel,
  isAppointmentWindowEnded,
  isValidCalendarDate,
} from '../lib/appointmentSchedule'

const DEFAULT_DOCS = [
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate', category: 'CORE', required: true },
  { id: 'CHEST_XRAY_MEDICAL', label: 'Chest X-Ray / Medical Certificate', category: 'CORE', required: true },
  { id: 'FORM_137', label: 'Form 137 / Official Transcript', category: 'FOLLOW_UP', required: false },
]

const AUDIT_META = {
  VERIFIED: {
    badge: 'Core Documents Received',
    badgeCls: 'border-slate-900/15 bg-slate-900 text-white',
    boxCls: 'border-white/85 bg-white/75',
    title: 'Core Requirements Received',
    summary:
      'School Personnel has recorded receipt of your core physical requirements. You do not need to request another appointment. Transfer and shiftee applicants still need Form 137 evaluation before classification.',
  },
  PARTIAL_HOLD: {
    badge: 'Document Review In Progress',
    badgeCls: 'border-slate-300/80 bg-white/85 text-slate-900',
    boxCls: 'border-white/85 bg-white/70',
    title: 'Some Core Requirements Are Still Needed',
    summary:
      'School Personnel recorded a partial document check. Do not re-book or repeat the queue pass flow—follow your updated deadline and School Personnel instructions.',
  },
  REJECTED: {
    badge: 'Requirements Need Attention',
    badgeCls: 'border-slate-900/20 bg-slate-800 text-white',
    boxCls: 'border-white/85 bg-white/70',
    title: 'School Personnel Review Needs Follow-Up',
    summary:
      'School Personnel flagged missing or invalid requirements during Phase 2 check-in. Do not repeat the slot booking flow—coordinate directly with School Personnel or enrollment staff.',
  },
}

function formatDuration(diffMs) {
  const totalSec = Math.max(0, Math.floor(diffMs / 1000))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
}

function formatDateTimePH(iso) {
  if (!iso) return null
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

function buildFallbackEndAt(appointment) {
  if (appointment?.endAt) return appointment.endAt
  if (!appointment?.date || !appointment?.windowId) return null
  const endHour = appointment.windowId === 'PM_01_05' ? '17' : '12'
  return `${appointment.date}T${endHour}:00:00+08:00`
}

function getShiftTimerStatus(appointment, nowMs) {
  if (!appointment?.date) return { label: 'Status', text: '—', tone: 'text-slate-900' }

  const todayManila = getTodayInCampusTimezone()
  if (appointment.date > todayManila) {
    return {
      label: 'Shift status',
      text: `Scheduled for ${appointment.date} (timer starts on visit date)`,
      tone: 'text-navy-primary',
    }
  }
  if (appointment.date < todayManila) {
    return {
      label: 'Shift status',
      text: 'Scheduled date passed — contact School Personnel or reschedule',
      tone: 'text-slate-600',
    }
  }

  const startMs = appointment.startAt ? new Date(appointment.startAt).getTime() : NaN
  const endIso = buildFallbackEndAt(appointment)
  const endMs = endIso ? new Date(endIso).getTime() : NaN

  if (!Number.isNaN(startMs) && nowMs < startMs) {
    return {
      label: 'Shift starts in',
      text: formatDuration(startMs - nowMs),
      tone: 'text-slate-900',
    }
  }

  if (!Number.isNaN(endMs) && nowMs <= endMs) {
    return {
      label: 'Active shift — ends in',
      text: formatDuration(endMs - nowMs),
      tone: 'text-navy-primary',
    }
  }

  return {
    label: 'Shift status',
    text: 'Shift window ended for today',
    tone: 'text-slate-600',
  }
}

export default function FreshmanPhaseOne({
  profile,
  showToast,
  onBooked,
  isEnrollmentOpen = false,
  hasCurrentAcademicPeriod = false,
  enrollmentStart = '',
  enrollmentEnd = '',
}) {
  const initialToday = getTodayInCampusTimezone()
  const initialEnrollmentStartDate = getCampusDate(enrollmentStart)
  const initialSelectedDate =
    initialEnrollmentStartDate > initialToday ? initialEnrollmentStartDate : initialToday
  const [selectedDate, setSelectedDate] = useState(initialSelectedDate)
  const [serverDateBounds, setServerDateBounds] = useState(null)
  const [slots, setSlots] = useState([])
  const [selectedWindowId, setSelectedWindowId] = useState('AM_08_12')
  const [dateAvailability, setDateAvailability] = useState(null)
  const [availabilityError, setAvailabilityError] = useState('')
  const [serverEnrollmentOpen, setServerEnrollmentOpen] = useState(null)
  const [serverEnrollmentClosedReason, setServerEnrollmentClosedReason] = useState('')
  const [requiredDocs, setRequiredDocs] = useState(DEFAULT_DOCS)
  const [checkedDocs, setCheckedDocs] = useState([])
  const [toFollowDocIds, setToFollowDocIds] = useState([])
  const [holidayNote, setHolidayNote] = useState(
    'Fixed appointment windows are 8:00 AM – 12:00 PM and 1:00 PM – 5:00 PM (PHT). Configured holidays and campus closures are unavailable.'
  )
  const [appointment, setAppointment] = useState(null)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [booking, setBooking] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const slotRequestVersion = useRef(0)
  const visitDateInputRef = useRef(null)
  const todayInManila = getTodayInCampusTimezone(new Date(nowMs))
  const enrollmentStartDate =
    serverDateBounds?.enrollmentStartDate || getCampusDate(enrollmentStart)
  const maximumDate = serverDateBounds?.maximumDate || getCampusDate(enrollmentEnd)
  const minimumDate =
    serverDateBounds?.minimumDate ||
    (enrollmentStartDate > todayInManila ? enrollmentStartDate : todayInManila)

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const fetchSlotData = useCallback(async (dateVal, preserveWindowSelection = false) => {
    const requestVersion = ++slotRequestVersion.current
    const dateError = getAppointmentDateError(
      dateVal,
      todayInManila,
      maximumDate,
      enrollmentStartDate
    )
    setLoadingSlots(true)
    setAvailabilityError('')
    setSlots([])
    setDateAvailability({
      date: dateVal,
      isAvailable: false,
      unavailableReason: dateError || 'Checking appointment availability...',
    })
    if (dateError) {
      setAvailabilityError(dateError)
      setLoadingSlots(false)
      return
    }

    try {
      const res = await apiFetch(`/api/students/me/appointment-slots?date=${encodeURIComponent(dateVal)}`)
      if (res.error) throw new Error(res.error)
      if (requestVersion !== slotRequestVersion.current) return
      if (
        typeof res.enrollmentOpen !== 'boolean' ||
        (res.enrollmentOpen &&
          (!isValidCalendarDate(res.enrollmentStartDate) ||
            !isValidCalendarDate(res.minimumDate) ||
            !isValidCalendarDate(res.maximumDate) ||
            res.enrollmentStartDate > res.maximumDate ||
            res.minimumDate > res.maximumDate)) ||
        !res.dateAvailability ||
        typeof res.dateAvailability.isAvailable !== 'boolean' ||
        !Array.isArray(res.slots) ||
        res.slots.some(
          (slot) =>
            typeof slot.isAvailable !== 'boolean' ||
            !Number.isSafeInteger(slot.capacity) ||
            slot.capacity < 0 ||
            !Number.isSafeInteger(slot.remaining) ||
            slot.remaining < 0 ||
            slot.remaining > slot.capacity ||
            typeof slot.isFull !== 'boolean' ||
            slot.isFull !== (slot.remaining === 0)
        )
      ) {
        throw new Error('Appointment availability could not be confirmed. Refresh and try again.')
      }

      setSlots(res.slots || [])
      setServerDateBounds({
        enrollmentStartDate: res.enrollmentStartDate || '',
        minimumDate: res.minimumDate || '',
        maximumDate: res.maximumDate || '',
      })
      setDateAvailability({ date: dateVal, ...res.dateAvailability })
      setServerEnrollmentOpen(res.enrollmentOpen)
      setServerEnrollmentClosedReason(res.enrollmentClosedReason || '')
      if (Array.isArray(res.requiredDocs) && res.requiredDocs.length > 0) {
        setRequiredDocs(res.requiredDocs)
      }
      if (res.holidayNote) setHolidayNote(res.holidayNote)
      setAppointment(res.appointment || null)

      if (res.appointment?.checkedDocIds?.length) {
        setCheckedDocs(res.appointment.checkedDocIds)
      }
      setToFollowDocIds(
        res.appointment?.toFollowDocIds ||
          Object.entries(res.appointment?.documentStatuses || {})
            .filter(([, status]) => status === 'TO_FOLLOW')
            .map(([id]) => id)
      )
      if (res.appointment?.windowId && !preserveWindowSelection) {
        setSelectedWindowId(res.appointment.windowId)
      }
    } catch (err) {
      if (requestVersion !== slotRequestVersion.current) return
      const message = err.message || 'Could not load appointment availability.'
      setSlots([])
      setDateAvailability({
        date: dateVal,
        isAvailable: false,
        unavailableReason: message,
      })
      setAvailabilityError(message)
    } finally {
      if (requestVersion === slotRequestVersion.current) setLoadingSlots(false)
    }
  }, [enrollmentStartDate, maximumDate, todayInManila])

  useEffect(() => {
    const loadTimer = window.setTimeout(() => {
      fetchSlotData(selectedDate)
    }, 0)
    return () => window.clearTimeout(loadTimer)
  }, [fetchSlotData, selectedDate])

  const phase2Status = useMemo(() => {
    const raw =
      profile?.freshmanPhase2Status ||
      appointment?.phase2Audit?.decision ||
      ''
    const upper = String(raw).trim().toUpperCase()
    return ['VERIFIED', 'PARTIAL_HOLD', 'REJECTED'].includes(upper) ? upper : ''
  }, [profile, appointment])

  const isPhase2Locked = Boolean(phase2Status) || appointment?.status === 'RECEIVED'
  const auditMeta = phase2Status ? AUDIT_META[phase2Status] : null

  const verifiedDocIds = useMemo(() => {
    if (Array.isArray(profile?.freshmanVerifiedDocIds)) return profile.freshmanVerifiedDocIds
    if (Array.isArray(appointment?.phase2Audit?.verifiedDocIds)) return appointment.phase2Audit.verifiedDocIds
    return []
  }, [profile, appointment])

  const missingDocIds = useMemo(() => {
    if (Array.isArray(profile?.freshmanMissingDocIds)) return profile.freshmanMissingDocIds
    if (Array.isArray(appointment?.phase2Audit?.missingDocIds)) return appointment.phase2Audit.missingDocIds
    return requiredDocs.map((d) => d.id).filter((id) => !verifiedDocIds.includes(id))
  }, [profile, appointment, requiredDocs, verifiedDocIds])

  const auditNotes =
    profile?.freshmanPhase2Notes ??
    appointment?.phase2Audit?.notes ??
    ''

  const auditTimestamp =
    profile?.freshmanPhase2AuditedAt ??
    appointment?.phase2Audit?.auditedAt ??
    null

  const docLabelMap = useMemo(() => {
    const map = new Map()
    for (const d of requiredDocs) map.set(d.id, d.label)
    return map
  }, [requiredDocs])

  function toggleCoreRequirements() {
    if (isPhase2Locked || booking || cancelling) return
    const coreDocumentIds = requiredDocs
      .filter((document) => document.category === 'CORE')
      .map((document) => document.id)
    if (coreDocumentIds.length === 0) return

    setCheckedDocs((previousDocumentIds) => {
      const allCoreDocumentsChecked = coreDocumentIds.every((documentId) =>
        previousDocumentIds.includes(documentId)
      )
      return allCoreDocumentsChecked
        ? previousDocumentIds.filter((documentId) => !coreDocumentIds.includes(documentId))
        : [...new Set([...previousDocumentIds, ...coreDocumentIds])]
    })
  }

  function toggleToFollow(docId) {
    if (isPhase2Locked || booking || cancelling) return
    setToFollowDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    )
  }

  const allDocsChecked = useMemo(
    () =>
      requiredDocs.some((doc) => doc.category === 'CORE') &&
      requiredDocs
        .filter((doc) => doc.category === 'CORE')
        .every((doc) => checkedDocs.includes(doc.id)),
    [requiredDocs, checkedDocs]
  )

  const shiftTimer = useMemo(() => getShiftTimerStatus(appointment, nowMs), [appointment, nowMs])
  const currentTime = useMemo(() => new Date(nowMs), [nowMs])
  const currentTodayInManila = useMemo(
    () => getTodayInCampusTimezone(currentTime),
    [currentTime]
  )
  const campusOfficeStatus = useMemo(
    () => getCampusOfficeStatus(currentTime),
    [currentTime]
  )
  const todayShiftsEnded =
    selectedDate === currentTodayInManila &&
    isAppointmentWindowEnded(selectedDate, 'AM_08_12', currentTime) &&
    isAppointmentWindowEnded(selectedDate, 'PM_01_05', currentTime)
  const schedulingClosed = !isEnrollmentOpen || serverEnrollmentOpen === false
  const schedulingClosedReason = !hasCurrentAcademicPeriod
    ? 'No active academic period is configured. Appointment scheduling is unavailable.'
    : serverEnrollmentClosedReason ||
      'Enrollment is closed. Appointment scheduling is unavailable until enrollment opens.'
  const canSchedule = !schedulingClosed
  const selectedSlot = slots.find(
    (slot) => slot.id === selectedWindowId && slot.date === selectedDate
  )
  const hasActiveAppointmentForSelectedSlot =
    Boolean(appointment) &&
    ['BOOKED', 'PENDING'].includes(appointment.status) &&
    appointment.date === selectedDate &&
    appointment.windowId === selectedWindowId
  const selectedSlotWindowEnded = isAppointmentWindowEnded(
    selectedDate,
    selectedWindowId,
    currentTime
  )
  const activeAppointmentWindowEnded = Boolean(
    appointment?.date &&
      appointment?.windowId &&
      isAppointmentWindowEnded(appointment.date, appointment.windowId, currentTime)
  )
  const canSelectSelectedSlot =
    Boolean(selectedSlot?.isAvailable) &&
    !selectedSlotWindowEnded &&
    !hasActiveAppointmentForSelectedSlot

  function handleVisitDateChange(event) {
    const nextDate = event.target.value
    const dateError = getAppointmentDateError(
      nextDate,
      currentTodayInManila,
      maximumDate,
      enrollmentStartDate
    )
    if (dateError) {
      setAvailabilityError(dateError)
      return
    }
    setAvailabilityError('')
    setSelectedDate(nextDate)
  }

  function handleWindowSelection(windowId) {
    setSelectedWindowId(windowId)
    fetchSlotData(selectedDate, true)
  }

  function handleChangeSlot() {
    const visitDateInput = visitDateInputRef.current
    visitDateInput?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    visitDateInput?.focus({ preventScroll: true })
  }

  async function handleBookPass(e) {
    e.preventDefault()
    if (isPhase2Locked) {
      showToast('Phase 2 audit is already recorded; repeat booking is locked.', 'info')
      return
    }
    if (schedulingClosed) {
      showToast(schedulingClosedReason, 'error')
      return
    }
    const dateError = getAppointmentDateError(
      selectedDate,
      currentTodayInManila,
      maximumDate,
      enrollmentStartDate
    )
    if (dateError) {
      setAvailabilityError(dateError)
      showToast(dateError, 'error')
      return
    }
    if (
      dateAvailability?.date !== selectedDate ||
      !dateAvailability.isAvailable
    ) {
      const message =
        dateAvailability?.unavailableReason ||
        'Date availability has not been confirmed. Choose another date or try again.'
      showToast(message, 'error')
      return
    }
    if (!canSelectSelectedSlot) {
      const message =
        (hasActiveAppointmentForSelectedSlot
          ? 'You already have an active appointment for this date and time window. Choose another slot or cancel your current appointment first.'
          : selectedSlotWindowEnded
          ? `The ${selectedWindowId.startsWith('AM') ? 'morning' : 'afternoon'} appointment window has ended for today. Choose the next available open day.`
          : selectedSlot?.unavailableReason) ||
        'Choose an available appointment time window.'
      showToast(message, 'error')
      return
    }
    if (!allDocsChecked) {
      showToast('Confirm that you will bring both core requirements before requesting an appointment', 'error')
      return
    }
    setBooking(true)
    try {
      const res = await apiFetch('/api/students/me/appointments', {
        method: 'POST',
        body: JSON.stringify({
          date: selectedDate,
          windowId: selectedWindowId,
          checkedDocIds: checkedDocs,
          toFollowDocIds,
        }),
      })
      if (res.error && res.httpStatus === 409) {
        showToast(res.error, 'error')
        await fetchSlotData(selectedDate, true)
        return
      }
      if (res.error) throw new Error(res.error)
      setAppointment(res.appointment)
      showToast(`Appointment requested. Queue code: ${res.appointment.queueNumber}`, 'success')
      await fetchSlotData(selectedDate)
      if (onBooked) await onBooked()
    } catch (err) {
      showToast(err.message || 'Could not generate queue pass', 'error')
      await fetchSlotData(selectedDate, true)
    } finally {
      setBooking(false)
    }
  }

  async function handleCancelPass() {
    if (isPhase2Locked) {
      showToast('Phase 2 audit is already recorded; slot changes are locked.', 'info')
      return
    }
    setCancelling(true)
    try {
      const result = await apiFetch('/api/students/me/appointments', { method: 'DELETE' })
      if (result.error) throw new Error(result.error)
      setAppointment(null)
      showToast('Appointment released. You can pick another slot.', 'info')
      await fetchSlotData(selectedDate)
      if (onBooked) await onBooked()
    } catch (err) {
      showToast(err.message || 'Could not cancel appointment', 'error')
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div className="space-y-6">
      {!isPhase2Locked && (
        <div className="rounded-[24px] border border-white/85 bg-white/70 p-4 text-xs text-slate-700 shadow-[0_8px_26px_rgba(15,23,42,0.04)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-5">
          <div className="font-semibold text-slate-900">New Applicant Document Submission Appointment</div>
          <p className="mt-1">
            Welcome, <strong className="text-slate-900">{profile?.firstName || 'Applicant'}</strong>. Confirm the
            core documents you will bring, choose a visit slot, and request an appointment. Form 137 can be marked
            To Follow if it has not been released yet.
          </p>
          <p className="mt-1.5 text-slate-500">
            <strong className="text-slate-700">Schedule Note:</strong> {holidayNote}
          </p>
        </div>
      )}

      {isPhase2Locked && auditMeta && (
        <div
          className={`rounded-[28px] border p-5 shadow-[0_10px_34px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-6 ${auditMeta.boxCls}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`inline-block rounded-full border px-3 py-0.5 text-xs font-semibold ${auditMeta.badgeCls}`}>
              {auditMeta.badge}
            </span>
            {auditTimestamp && (
              <span className="text-xs text-slate-500">
                Audited: <strong className="font-medium text-slate-800">{formatDateTimePH(auditTimestamp)}</strong>
              </span>
            )}
          </div>

          <h2 className="mt-3 text-lg font-semibold tracking-tight text-slate-900">{auditMeta.title}</h2>
          <p className="mt-1 text-xs text-slate-600 sm:text-sm">{auditMeta.summary}</p>

          <div className="mt-4 grid gap-3 rounded-2xl border border-white/85 bg-white/65 p-4 text-xs shadow-[inset_0_1px_1px_rgba(255,255,255,0.85)] backdrop-blur-xl sm:grid-cols-2">
            <div>
              <div className="font-semibold text-slate-900">Received core documents</div>
              {verifiedDocIds.length === 0 ? (
                <p className="mt-1 text-slate-500">None marked received</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700">
                  {verifiedDocIds.map((id) => (
                    <li key={id}>{docLabelMap.get(id) || id}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="font-semibold text-slate-900">Core requirements still needed</div>
              {missingDocIds.length === 0 ? (
                <p className="mt-1.5 font-medium text-navy-primary">All required documents accounted for</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700">
                  {missingDocIds.map((id) => (
                    <li key={id}>{docLabelMap.get(id) || id}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="sm:col-span-2">
              <div className="font-semibold text-slate-900">Form 137 / Official Transcript</div>
              <p className="mt-1 text-slate-700">
                {appointment?.documentStatuses?.FORM_137 === 'RECEIVED'
                  ? 'Received by School Personnel'
                  : appointment?.documentStatuses?.FORM_137 === 'TO_FOLLOW'
                    ? 'To Follow / Pending Release'
                    : 'Not yet recorded as received'}
                {profile?.followUpDeadlines?.FORM_137
                  ? ` · Due ${formatDateTimePH(profile.followUpDeadlines.FORM_137)}`
                  : ''}
              </p>
            </div>
          </div>

          {auditNotes && (
            <div className="mt-3 rounded-2xl border border-white/85 bg-white/65 p-3.5 text-xs text-slate-800 backdrop-blur-xl">
              <span className="font-semibold text-slate-900">School Personnel remarks:</span> {auditNotes}
            </div>
          )}

          {profile?.enrollmentDeadline && (
            <p className="mt-3 text-xs text-slate-600">
              Current requirements deadline:{' '}
              <strong className="font-semibold text-slate-900">{formatDateTimePH(profile.enrollmentDeadline)}</strong>
            </p>
          )}
        </div>
      )}

      {appointment && ['BOOKED', 'PENDING'].includes(appointment.status) && !isPhase2Locked && (
        <div className="rounded-[28px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_34px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1.5">
              <span className="inline-block rounded-full border border-white/80 bg-white/80 px-3 py-0.5 text-xs font-semibold text-slate-900">
                Document Appointment Pending
              </span>
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                Queue No.: {appointment.queueNumber}
              </h2>
              <p className="text-sm text-slate-700">
                Date: <strong className="text-slate-900">{appointment.date}</strong> • Window:{' '}
                <strong className="text-slate-900">{appointment.windowLabel}</strong>
              </p>
              <p className="text-xs text-slate-600">
                {shiftTimer.label}: <strong className={shiftTimer.tone}>{shiftTimer.text}</strong>
              </p>
              <p className="text-xs text-slate-500">
                Present this queue code to School Personnel when you arrive. Your documents remain Pending until staff
                record receipt.
              </p>
              <div className="pt-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={cancelling || booking}
                    onClick={handleChangeSlot}
                    className="rounded-full border border-soft-gold/60 bg-warm-beige/70 px-3.5 py-1.5 text-xs font-semibold text-navy-primary shadow-sm transition hover:bg-warm-beige disabled:opacity-50"
                  >
                    Change slot
                  </button>
                  <button
                    type="button"
                    disabled={cancelling || booking}
                    onClick={handleCancelPass}
                    className="rounded-full border border-white/85 bg-white/75 px-3.5 py-1.5 text-xs font-medium text-slate-800 shadow-sm transition hover:bg-white disabled:opacity-50"
                  >
                    {cancelling ? 'Cancelling...' : 'Cancel appointment'}
                  </button>
                </div>
              </div>
            </div>

            <div className="w-full lg:max-w-xl">
              <div className="rounded-[28px] border border-white/60 bg-white/45 p-5 shadow-[0_14px_40px_rgba(15,23,42,0.08)] backdrop-blur-2xl">
                <p className="text-[11px] font-medium tracking-wide text-slate-600">Queue code</p>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="font-mono text-lg font-semibold tracking-wide text-slate-900">
                    {appointment.queueNumber || profile?.freshmanQueueNumber || '—'}
                  </span>
                  <button
                    type="button"
                    disabled={!appointment.queueNumber && !profile?.freshmanQueueNumber}
                    onClick={async () => {
                      const queueCode = appointment.queueNumber || profile?.freshmanQueueNumber || ''
                      if (!queueCode) return
                      try {
                        await navigator.clipboard?.writeText(queueCode)
                        showToast?.(`Copied ${queueCode}`, 'info')
                      } catch {
                        // Ignore clipboard permission errors on restricted contexts
                      }
                    }}
                    className="rounded-full border border-white/80 bg-white/65 px-3.5 py-1 text-xs font-medium text-slate-900 shadow-sm transition hover:bg-white/85 disabled:opacity-50"
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {!isPhase2Locked && (
        <form onSubmit={handleBookPass} className="grid gap-6 md:grid-cols-2">
          {schedulingClosed && (
            <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 md:col-span-2">
              <strong>Appointment scheduling is closed.</strong> {schedulingClosedReason}
            </div>
          )}
          <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_8px_28px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
            <h3 className="text-sm font-semibold text-slate-900">1. Requirements to Be Submitted</h3>
            <p className="mt-1 text-xs text-slate-500">
              Confirm the core requirements you plan to submit. Form 137 may follow when released.
            </p>

            <div className="mt-4 space-y-2.5">
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border-subtle bg-card-surface p-4 text-xs text-navy-primary transition hover:border-soft-gold">
                <input
                  type="checkbox"
                  checked={allDocsChecked}
                  disabled={booking || cancelling || !canSchedule}
                  onChange={toggleCoreRequirements}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded accent-soft-gold"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">Core requirements</span>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                      allDocsChecked
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-warm-beige text-navy-primary'
                    }`}>
                      {allDocsChecked ? 'Available' : 'Pending'}
                    </span>
                  </span>
                  <span className="mt-1 block leading-5 text-text-secondary">
                    {requiredDocs
                      .filter((document) => document.category === 'CORE')
                      .map((document) => document.label)
                      .join(' and ')}
                  </span>
                </span>
              </label>

              <div role="note" className="rounded-2xl border border-soft-gold/60 bg-warm-beige px-4 py-3 text-xs leading-5 text-navy-primary">
                <strong className="block">Important Reminder</strong>
                Core requirements must be submitted in order to validate the registration.
              </div>

              {requiredDocs
                .filter((document) => document.category !== 'CORE')
                .map((document) => {
                  const isToFollow = toFollowDocIds.includes(document.id)
                  return (
                    <label
                      key={document.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/80 bg-white/60 p-3 text-xs text-slate-800 transition hover:bg-white/85"
                    >
                      <input
                        type="checkbox"
                        checked={isToFollow}
                        disabled={booking || cancelling || !canSchedule}
                        onChange={() => toggleToFollow(document.id)}
                        className="h-4 w-4 rounded accent-soft-gold"
                      />
                      <span className="flex-1">{document.label}</span>
                      <span className="rounded-full bg-page-surface px-2.5 py-1 text-[10px] font-semibold text-text-secondary">
                        {isToFollow ? 'Pending release' : 'Optional'}
                      </span>
                    </label>
                  )
                })}
            </div>
          </div>

          <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_8px_28px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
            <h3 className="text-sm font-semibold text-slate-900">2. Fixed Schedule Slot Selection</h3>
            <p className="mt-1 text-xs text-slate-500">
              Select a date and fixed time window ({holidayNote})
            </p>

            {appointment && ['BOOKED', 'PENDING'].includes(appointment.status) && (
              <p className="mt-3 rounded-xl border border-soft-gold/50 bg-warm-beige/50 px-3 py-2 text-xs leading-5 text-navy-primary">
                {activeAppointmentWindowEnded
                  ? 'Your booked window has ended. You can still cancel or choose another available date and shift; your current appointment remains active until the change is confirmed.'
                  : 'Choose another available date and shift to update your appointment. Your current slot remains active until the change is confirmed.'}
              </p>
            )}

            <div className="mt-3">
              <label htmlFor="appointment-visit-date" className="block text-xs font-medium text-slate-700">Visit Date</label>
              <input
                id="appointment-visit-date"
                ref={visitDateInputRef}
                type="date"
                min={minimumDate}
                max={maximumDate || undefined}
                value={selectedDate}
                disabled={booking || cancelling || !canSchedule}
                onChange={handleVisitDateChange}
                className="mt-1 w-full rounded-2xl border border-white/85 bg-white/80 px-3.5 py-2 text-xs text-slate-900 disabled:opacity-50"
              />
              <p className="mt-1 text-[11px] leading-5 text-text-secondary">
                Past dates are unavailable.
                {enrollmentStartDate && maximumDate
                  ? ` Choose a date within the enrollment period: ${enrollmentStartDate} to ${maximumDate}.`
                  : maximumDate
                    ? ` Choose a date on or before ${maximumDate}, the enrollment closing date.`
                    : ''}
              </p>
            </div>

            <div
              role="status"
              className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
                campusOfficeStatus.isOpen
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-border-subtle bg-page-surface text-text-secondary'
              }`}
            >
              <p className="font-semibold">
                Campus Office Status: {campusOfficeStatus.label}
              </p>
              <p className="mt-1">
                Manila time {campusOfficeStatus.timeLabel}. Office hours are 7:00 AM–7:00 PM.
              </p>
            </div>

            {availabilityError && (
              <p role="alert" className="mt-2 text-xs font-medium text-red-700">
                {availabilityError}
              </p>
            )}
            {todayShiftsEnded && (
              <p role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
                Today’s appointment shifts have ended. Please select the next available open day.
              </p>
            )}
            {!availabilityError &&
              dateAvailability?.date === selectedDate &&
              !dateAvailability.isAvailable &&
              !loadingSlots && (
              <p role="status" className="mt-2 text-xs font-medium text-amber-900">
                {dateAvailability.unavailableReason || 'This date is unavailable under the appointment schedule.'}
              </p>
            )}

            <div className="mt-4 space-y-2">
              {loadingSlots ? (
                <div className="text-xs text-slate-500">Checking slot availability...</div>
              ) : slots.length > 0 ? (
                slots.map((slot) => {
                  const picked = selectedWindowId === slot.id
                  const slotWindowEnded = isAppointmentWindowEnded(
                    selectedDate,
                    slot.id,
                    currentTime
                  )
                  const hasActiveAppointmentInSlot =
                    Boolean(appointment) &&
                    ['BOOKED', 'PENDING'].includes(appointment.status) &&
                    appointment.date === selectedDate &&
                    appointment.windowId === slot.id
                  const slotIsAvailable =
                    slot.isAvailable && !slotWindowEnded && !hasActiveAppointmentInSlot
                  const slotUnavailableReason = slotWindowEnded
                    ? `The ${slot.id.startsWith('AM') ? 'morning' : 'afternoon'} appointment window has ended for today. Choose the next available open day.`
                    : hasActiveAppointmentInSlot
                      ? 'You already have an active appointment for this date and time window. Choose another slot or cancel your current appointment first.'
                    : slot.unavailableReason
                  return (
                    <label
                      key={slot.id}
                      className={`flex cursor-pointer items-center justify-between rounded-2xl border p-3 text-xs transition ${
                        !slotIsAvailable
                          ? 'cursor-not-allowed border-white/60 bg-white/35 text-slate-400'
                          : picked
                            ? 'border-soft-gold bg-warm-beige/70 text-slate-900 shadow-sm'
                            : 'border-white/80 bg-white/60 hover:bg-white/85'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          name="fixedSlot"
                          disabled={!slotIsAvailable || booking || cancelling || !canSchedule}
                          checked={picked}
                          onChange={() => handleWindowSelection(slot.id)}
                          className="accent-soft-gold"
                        />
                        <span className="font-medium">{slot.label}</span>
                      </div>
                      <span className="font-semibold">
                        {slot.remaining === 0 || slotIsAvailable
                          ? formatRemainingSlotLabel(slot.remaining)
                          : slotUnavailableReason || (slot.isFull ? 'Full' : 'Unavailable')}
                      </span>
                    </label>
                  )
                })
              ) : !availabilityError ? (
                <p role="status" className="text-xs text-slate-500">
                  No appointment windows are available for this date.
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={
                booking ||
                cancelling ||
                !profile?.emailVerified ||
                !allDocsChecked ||
                loadingSlots ||
                !canSchedule ||
                dateAvailability?.date !== selectedDate ||
                !dateAvailability?.isAvailable ||
                !canSelectSelectedSlot
              }
              className="mt-5 w-full rounded-full bg-soft-gold px-4 py-2.5 text-xs font-semibold text-navy-primary shadow-sm transition hover:brightness-95 disabled:opacity-40"
            >
              {!profile?.emailVerified
                ? 'Verify email to request appointment'
                : booking
                ? 'Requesting appointment...'
                : appointment?.status === 'PENDING'
                  ? 'Update appointment request'
                  : 'Request Appointment'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}