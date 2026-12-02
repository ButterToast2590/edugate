import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../api'
import { AppointmentQrBox } from './AppointmentQrBox'

const DEFAULT_DOCS = [
  { id: 'FORM_138', label: 'Form 138 / Report Card (Original & Copy)' },
  { id: 'GOOD_MORAL', label: 'Certificate of Good Moral Character' },
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate' },
  { id: 'ID_PHOTOS', label: '2x2 ID Photos (2 pcs)' },
]

const AUDIT_META = {
  VERIFIED: {
    badge: 'Phase 2 Verified',
    badgeCls: 'border-slate-900/15 bg-slate-900 text-white',
    boxCls: 'border-white/85 bg-white/75',
    title: 'Physical Requirements Verified',
    summary:
      'Faculty has verified your Phase 2 physical requirements. You do not need to book another freshman queue slot—proceed with your next enrollment step.',
  },
  PARTIAL_HOLD: {
    badge: 'Partial Docs / On Hold',
    badgeCls: 'border-slate-300/80 bg-white/85 text-slate-900',
    boxCls: 'border-white/85 bg-white/70',
    title: 'Partial Requirements Recorded (On Hold)',
    summary:
      'Faculty recorded a partial document check. Do not re-book or repeat the queue pass flow—follow your updated deadline and faculty instructions.',
  },
  REJECTED: {
    badge: 'Requirements Not Accepted',
    badgeCls: 'border-slate-900/20 bg-slate-800 text-white',
    boxCls: 'border-white/85 bg-white/70',
    title: 'Phase 2 Audit Marked Incomplete / Rejected',
    summary:
      'Faculty flagged missing or invalid requirements during Phase 2 check-in. Do not repeat the slot booking flow—coordinate directly with faculty or enrollment staff.',
  },
}

function todayManilaISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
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

  const todayManila = todayManilaISO()
  if (appointment.date > todayManila) {
    return {
      label: 'Shift status',
      text: `Scheduled for ${appointment.date} (timer starts on visit date)`,
      tone: 'text-[#007AFF]',
    }
  }
  if (appointment.date < todayManila) {
    return {
      label: 'Shift status',
      text: 'Scheduled date passed — contact faculty or reschedule',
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
      tone: 'text-[#007AFF]',
    }
  }

  return {
    label: 'Shift status',
    text: 'Shift window ended for today',
    tone: 'text-slate-600',
  }
}

export default function FreshmanPhaseOne({ profile, showToast, onBooked }) {
  const [selectedDate, setSelectedDate] = useState(todayManilaISO())
  const [slots, setSlots] = useState([])
  const [selectedWindowId, setSelectedWindowId] = useState('AM_08_12')
  const [requiredDocs, setRequiredDocs] = useState(DEFAULT_DOCS)
  const [checkedDocs, setCheckedDocs] = useState([])
  const [holidayNote, setHolidayNote] = useState(
    'Fixed schedule is 8:00 AM – 12:00 PM and 1:00 PM – 5:00 PM (PHT). Schedules may differ on holidays or campus closures.'
  )
  const [appointment, setAppointment] = useState(null)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [booking, setBooking] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [nowMs, setNowMs] = useState(Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  async function fetchSlotData(dateVal) {
    setLoadingSlots(true)
    try {
      const res = await apiFetch(`/api/students/me/appointment-slots?date=${encodeURIComponent(dateVal)}`)
      setSlots(res.slots || [])
      if (Array.isArray(res.requiredDocs) && res.requiredDocs.length > 0) {
        setRequiredDocs(res.requiredDocs)
      }
      if (res.holidayNote) setHolidayNote(res.holidayNote)
      setAppointment(res.appointment || null)

      if (res.appointment?.checkedDocIds?.length) {
        setCheckedDocs(res.appointment.checkedDocIds)
      }
      if (res.appointment?.windowId) {
        setSelectedWindowId(res.appointment.windowId)
      }
    } catch (err) {
      showToast(err.message || 'Could not load fixed schedule slots', 'error')
    } finally {
      setLoadingSlots(false)
    }
  }

  useEffect(() => {
    fetchSlotData(selectedDate)
  }, [selectedDate])

  const phase2Status = useMemo(() => {
    const raw =
      profile?.freshmanPhase2Status ||
      appointment?.phase2Audit?.decision ||
      ''
    const upper = String(raw).trim().toUpperCase()
    return ['VERIFIED', 'PARTIAL_HOLD', 'REJECTED'].includes(upper) ? upper : ''
  }, [profile, appointment])

  const isPhase2Locked = Boolean(phase2Status)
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

  function toggleDoc(docId) {
    if (isPhase2Locked || booking || cancelling) return
    setCheckedDocs((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    )
  }

  const allDocsChecked = useMemo(
    () => requiredDocs.length > 0 && requiredDocs.every((d) => checkedDocs.includes(d.id)),
    [requiredDocs, checkedDocs]
  )

  const shiftTimer = useMemo(() => getShiftTimerStatus(appointment, nowMs), [appointment, nowMs])

  async function handleBookPass(e) {
    e.preventDefault()
    if (isPhase2Locked) {
      showToast('Phase 2 audit is already recorded; repeat booking is locked.', 'info')
      return
    }
    if (!allDocsChecked) {
      showToast('Check all required admission documents before booking a slot', 'error')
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
        }),
      })
      setAppointment(res.appointment)
      showToast(`Priority queue pass ${res.appointment.queueNumber} generated`, 'success')
      if (onBooked) await onBooked()
    } catch (err) {
      showToast(err.message || 'Could not generate queue pass', 'error')
      await fetchSlotData(selectedDate)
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
      await apiFetch('/api/students/me/appointments', { method: 'DELETE' })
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
          <div className="font-semibold text-slate-900">Freshman Pre-Enrollment Consultation Required</div>
          <p className="mt-1">
            Welcome, <strong className="text-slate-900">{profile?.firstName || 'Freshman'}</strong>. Confirm your
            physical admission requirements below, pick a fixed time slot, and bring your queue pass for faculty
            verification before official section encoding.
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
              <div className="font-semibold text-slate-900">Verified physical documents</div>
              {verifiedDocIds.length === 0 ? (
                <p className="mt-1 text-slate-500">None marked verified</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700">
                  {verifiedDocIds.map((id) => (
                    <li key={id}>{docLabelMap.get(id) || id}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="font-semibold text-slate-900">Pending / missing documents</div>
              {missingDocIds.length === 0 ? (
                <p className="mt-1.5 font-medium text-[#007AFF]">All required documents accounted for</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700">
                  {missingDocIds.map((id) => (
                    <li key={id}>{docLabelMap.get(id) || id}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {auditNotes && (
            <div className="mt-3 rounded-2xl border border-white/85 bg-white/65 p-3.5 text-xs text-slate-800 backdrop-blur-xl">
              <span className="font-semibold text-slate-900">Faculty remarks:</span> {auditNotes}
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

      {appointment && appointment.status === 'BOOKED' && !isPhase2Locked && (
        <div className="rounded-[28px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_34px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1.5">
              <span className="inline-block rounded-full border border-white/80 bg-white/80 px-3 py-0.5 text-xs font-semibold text-slate-900">
                Digital Priority Pass Active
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
                Student pass preview only — present this QR code or give your queue code at the Freshman Priority Lane so
                faculty can verify your live record and physical documents during your shift.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  disabled={cancelling || booking}
                  onClick={handleCancelPass}
                  className="rounded-full border border-white/85 bg-white/75 px-3.5 py-1.5 text-xs font-medium text-slate-800 shadow-sm transition hover:bg-white disabled:opacity-50"
                >
                  {cancelling ? 'Releasing...' : 'Change / Cancel slot'}
                </button>
              </div>
            </div>

            <div className="w-full lg:max-w-xl">
              <AppointmentQrBox
                payload={appointment.qrPayload || appointment.queueNumber}
                queueNumber={appointment.queueNumber || profile?.freshmanQueueNumber || ''}
                onCopy={(val) => showToast?.(`Copied ${val}`, 'info')}
              />
            </div>
          </div>
        </div>
      )}

      {!isPhase2Locked && (
        <form onSubmit={handleBookPass} className="grid gap-6 md:grid-cols-2">
          <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_8px_28px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
            <h3 className="text-sm font-semibold text-slate-900">1. Admission Requirements Checklist</h3>
            <p className="mt-1 text-xs text-slate-500">
              Tick every item you will bring physically for faculty verification:
            </p>

            <div className="mt-4 space-y-2.5">
              {requiredDocs.map((doc) => {
                const isChecked = checkedDocs.includes(doc.id)
                return (
                  <label
                    key={doc.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/80 bg-white/60 p-3 text-xs text-slate-800 transition hover:bg-white/85"
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={booking || cancelling}
                      onChange={() => toggleDoc(doc.id)}
                      className="h-4 w-4 rounded accent-[#007AFF]"
                    />
                    <span>{doc.label}</span>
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

            <div className="mt-3">
              <label className="block text-xs font-medium text-slate-700">Visit Date</label>
              <input
                type="date"
                min={todayManilaISO()}
                value={selectedDate}
                disabled={booking || cancelling}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="mt-1 w-full rounded-2xl border border-white/85 bg-white/80 px-3.5 py-2 text-xs text-slate-900 disabled:opacity-50"
              />
            </div>

            <div className="mt-4 space-y-2">
              {loadingSlots ? (
                <div className="text-xs text-slate-500">Checking slot availability...</div>
              ) : (
                slots.map((slot) => {
                  const picked = selectedWindowId === slot.id
                  return (
                    <label
                      key={slot.id}
                      className={`flex cursor-pointer items-center justify-between rounded-2xl border p-3 text-xs transition ${
                        slot.isFull
                          ? 'cursor-not-allowed border-white/60 bg-white/35 text-slate-400'
                          : picked
                            ? 'border-[#007AFF]/60 bg-white/90 text-slate-900 shadow-sm'
                            : 'border-white/80 bg-white/60 hover:bg-white/85'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          name="fixedSlot"
                          disabled={slot.isFull || booking || cancelling}
                          checked={picked}
                          onChange={() => setSelectedWindowId(slot.id)}
                          className="accent-[#007AFF]"
                        />
                        <span className="font-medium">{slot.label}</span>
                      </div>
                      <span className="font-semibold">
                        {slot.isFull ? 'Full' : `${slot.remaining}/${slot.capacity} left`}
                      </span>
                    </label>
                  )
                })
              )}
            </div>

            <button
              type="submit"
              disabled={booking || cancelling || !allDocsChecked || loadingSlots}
              className="mt-5 w-full rounded-full bg-[#007AFF] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-600 disabled:opacity-40"
            >
              {booking
                ? 'Generating queue pass...'
                : appointment?.status === 'BOOKED'
                  ? 'Update queue pass slot'
                  : 'Generate queue pass'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}