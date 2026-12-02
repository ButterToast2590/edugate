const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()
const db = getFirestore()

const FIXED_TIME_WINDOWS = [
  { id: 'AM_08_12', label: 'Morning (8:00 AM – 12:00 PM)', startHour: 8, endHour: 12 },
  { id: 'PM_01_05', label: 'Afternoon (1:00 PM – 5:00 PM)', startHour: 13, endHour: 17 },
]

const REQUIRED_FRESHMAN_DOCS = [
  { id: 'FORM_138', label: 'Form 138 / Report Card (Original & Copy)' },
  { id: 'GOOD_MORAL', label: 'Certificate of Good Moral Character' },
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate' },
  { id: 'ID_PHOTOS', label: '2x2 ID Photos (2 pcs)' },
]

const VALID_DOC_IDS = new Set(REQUIRED_FRESHMAN_DOCS.map((d) => d.id))
const VALID_DECISIONS = new Set(['VERIFIED', 'PARTIAL_HOLD', 'REJECTED'])

function getManilaTodayYMD(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

function isValidDateYMD(str) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(str || '').trim())
}

function parseLookupInput(rawInput) {
  const text = String(rawInput || '').trim()
  if (!text) return { qrData: null, code: '' }

  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object') {
      return {
        qrData: {
          queueNumber: parsed.queueNumber ? String(parsed.queueNumber).trim() : '',
          enrollmentNumber: parsed.enrollmentNumber ? String(parsed.enrollmentNumber).trim() : '',
          uid: parsed.uid ? String(parsed.uid).trim() : '',
          date: parsed.date ? String(parsed.date).trim() : '',
          windowId: parsed.windowId ? String(parsed.windowId).trim() : '',
        },
        code: '',
      }
    }
  } catch {
    // Plain code (enrollment number, queue number, or UID)
  }

  return { qrData: null, code: text }
}

function computeShiftStatus(appt, now = new Date()) {
  if (!appt) return 'NO_APPOINTMENT'
  if (appt.status === 'CANCELLED') return 'CANCELLED'

  const todayPH = getManilaTodayYMD(now)
  if (appt.date && appt.date !== todayPH) {
    return appt.date > todayPH ? 'WRONG_DATE_FUTURE' : 'WRONG_DATE_PAST'
  }

  const startMs = appt.startAt ? Date.parse(appt.startAt) : NaN
  const endMs = appt.endAt ? Date.parse(appt.endAt) : NaN
  const nowMs = now.getTime()

  if (Number.isFinite(startMs) && nowMs < startMs) return 'UPCOMING'
  if (Number.isFinite(endMs) && nowMs > endMs) return 'SHIFT_ENDED'
  return 'ACTIVE_SHIFT'
}

function buildSlotISO(dateStr, hour) {
  const hh = String(hour).padStart(2, '0')
  return `${dateStr}T${hh}:00:00+08:00`
}

// GET /api/faculty-appointments/freshman-appointments/lookup?q=...
router.get('/freshman-appointments/lookup', requireRole('faculty', 'admin'), async (req, res) => {
  try {
    const rawQuery = String(req.query.q || '').trim()
    if (!rawQuery) {
      return res.status(400).json({
        error: 'Enter a student enrollment code, queue code, UID, or paste a QR payload.',
      })
    }

    const { qrData, code } = parseLookupInput(rawQuery)
    const normalizedCode = (qrData?.enrollmentNumber || qrData?.queueNumber || code || '').trim()
    const upperCode = normalizedCode.toUpperCase()

    let userDoc = null
    let apptDoc = null

    const candidateUid = qrData?.uid || (!normalizedCode.includes(' ') ? normalizedCode : '')
    if (candidateUid) {
      const [uSnap, aSnap] = await Promise.all([
        db.collection('users').doc(candidateUid).get(),
        db.collection('freshmanAppointments').doc(candidateUid).get(),
      ])
      if (uSnap.exists) userDoc = uSnap
      if (aSnap.exists) apptDoc = aSnap
    }

    if (!userDoc && normalizedCode) {
      const byEnrollment = await db
        .collection('users')
        .where('enrollmentNumber', '==', upperCode)
        .limit(1)
        .get()
      if (!byEnrollment.empty) {
        userDoc = byEnrollment.docs[0]
      }
    }

    if (!apptDoc && normalizedCode) {
      const byQueue = await db
        .collection('freshmanAppointments')
        .where('queueNumber', '==', upperCode)
        .limit(1)
        .get()
      if (!byQueue.empty) {
        apptDoc = byQueue.docs[0]
      }
    }

    if (!userDoc && apptDoc) {
      const uidFromAppt = apptDoc.data()?.uid || apptDoc.id
      const uSnap = await db.collection('users').doc(uidFromAppt).get()
      if (uSnap.exists) userDoc = uSnap
    }

    if (!apptDoc && userDoc) {
      const aSnap = await db.collection('freshmanAppointments').doc(userDoc.id).get()
      if (aSnap.exists) apptDoc = aSnap
    }

    if (!userDoc && !apptDoc) {
      return res.status(404).json({
        error: 'No student record found for that code. Check the enrollment or queue code and try again.',
      })
    }

    const userData = userDoc && userDoc.exists ? userDoc.data() : {}
    const appt = apptDoc && apptDoc.exists ? { id: apptDoc.id, ...apptDoc.data() } : null
    const targetUid = appt?.uid || userDoc?.id || apptDoc?.id

    const qrMismatch = Boolean(
      qrData &&
        appt &&
        ((qrData.queueNumber && appt.queueNumber && qrData.queueNumber !== appt.queueNumber) ||
          (qrData.date && appt.date && qrData.date !== appt.date) ||
          (qrData.windowId && appt.windowId && qrData.windowId !== appt.windowId))
    )

    const win = appt ? FIXED_TIME_WINDOWS.find((w) => w.id === appt.windowId) : null
    const startAt = appt?.startAt || (appt?.date && win ? buildSlotISO(appt.date, win.startHour) : null)
    const endAt = appt?.endAt || (appt?.date && win ? buildSlotISO(appt.date, win.endHour) : null)

    const studentName =
      [userData.firstName, userData.lastName].filter(Boolean).join(' ') ||
      appt?.studentName ||
      userData.email ||
      targetUid

    return res.json({
      requiredDocs: REQUIRED_FRESHMAN_DOCS,
      shiftStatus: computeShiftStatus(appt ? { ...appt, startAt, endAt } : null),
      qrMismatch,
      appointment: {
        uid: targetUid,
        queueNumber: appt?.queueNumber || userData.freshmanQueueNumber || '',
        enrollmentNumber: userData.enrollmentNumber || '',
        studentName,
        email: userData.email || appt?.email || '',
        personalEmail: userData.personalEmail || userData.email || '',
        programCode: userData.programCode || '',
        programName: userData.programName || '',
        applicantType: userData.applicantType || 'FRESHMAN',
        studentType: userData.studentType || 'REGULAR',
        yearLevel: userData.yearLevel || 1,
        contactNumber: userData.contactNumber || '',
        date: appt?.date || userData.freshmanAppointmentDate || '',
        windowId: appt?.windowId || '',
        windowLabel: appt?.windowLabel || win?.label || userData.freshmanAppointmentWindow || '',
        startAt,
        endAt,
        gracePeriodMinutes: Number(appt?.gracePeriodMinutes ?? 20),
        status: appt?.status || (userData.enrollmentNumber ? 'REGISTERED' : 'BOOKED'),
        checkedDocIds: Array.isArray(appt?.checkedDocIds) ? appt.checkedDocIds : [],
        enrollmentDeadline: userData.enrollmentDeadline || null,
        phase2Audit: appt?.phase2Audit || null,
      },
    })
  } catch (err) {
    console.error('GET /api/faculty-appointments/freshman-appointments/lookup error:', err)
    return res.status(500).json({ error: 'Could not look up student record.' })
  }
})

// POST /api/faculty-appointments/freshman-appointments/:uid/audit
router.post('/freshman-appointments/:uid/audit', requireRole('faculty', 'admin'), async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim()
    if (!uid) {
      return res.status(400).json({ error: 'Student UID is required.' })
    }

    const decision = String(req.body?.decision || '').trim().toUpperCase()
    if (!VALID_DECISIONS.has(decision)) {
      return res.status(400).json({
        error: 'Choose a valid audit decision: VERIFIED, PARTIAL_HOLD, or REJECTED.',
      })
    }

    const rawDocs = Array.isArray(req.body?.verifiedDocIds) ? req.body.verifiedDocIds : []
    const verifiedDocIds = [
      ...new Set(rawDocs.map((id) => String(id).trim()).filter((id) => VALID_DOC_IDS.has(id))),
    ]
    const missingDocIds = REQUIRED_FRESHMAN_DOCS.map((d) => d.id).filter(
      (id) => !verifiedDocIds.includes(id)
    )

    if (decision === 'VERIFIED' && missingDocIds.length > 0) {
      return res.status(400).json({
        error: 'All 4 required physical documents must be checked to mark as fully VERIFIED.',
      })
    }

    const notes = String(req.body?.notes || '').trim().replace(/\s+/g, ' ')
    if (notes.length > 400) {
      return res.status(400).json({ error: 'Audit notes must be 400 characters or fewer.' })
    }

    const todayPH = getManilaTodayYMD()
    let nextDeadlineIso = null
    if (req.body?.newDeadline !== undefined && String(req.body.newDeadline).trim() !== '') {
      const deadlineDate = String(req.body.newDeadline).trim()
      if (!isValidDateYMD(deadlineDate)) {
        return res.status(400).json({ error: 'Enter a valid adjusted deadline date (YYYY-MM-DD).' })
      }
      if (deadlineDate < todayPH) {
        return res.status(400).json({
          error: 'Adjusted deadline cannot be earlier than today (PHT).',
        })
      }
      nextDeadlineIso = new Date(`${deadlineDate}T23:59:59.999+08:00`).toISOString()
    }

    const apptRef = db.collection('freshmanAppointments').doc(uid)
    const userRef = db.collection('users').doc(uid)

    const result = await db.runTransaction(async (tx) => {
      const [apptSnap, userSnap] = await Promise.all([tx.get(apptRef), tx.get(userRef)])
      if (!apptSnap.exists && !userSnap.exists) {
        return { errorStatus: 404, error: 'Student registration record not found.' }
      }

      const appt = apptSnap.exists ? apptSnap.data() : null
      if (appt?.status === 'CANCELLED') {
        return { errorStatus: 400, error: 'Cannot audit a cancelled appointment.' }
      }

      const now = new Date()
      const nextApptStatus =
        decision === 'VERIFIED'
          ? 'CHECKED_IN'
          : decision === 'REJECTED'
            ? 'DOCS_INCOMPLETE'
            : 'PARTIAL_DOCS'

      const phase2Audit = {
        decision,
        verifiedDocIds,
        missingDocIds,
        notes,
        auditedByUid: req.user.uid,
        auditedByEmail: req.user.email || '',
        auditedAt: now.toISOString(),
        adjustedDeadline: nextDeadlineIso,
      }

      if (apptSnap.exists) {
        tx.set(
          apptRef,
          {
            status: nextApptStatus,
            phase2Audit,
            updatedAt: now,
          },
          { merge: true }
        )
      }

      const userUpdate = {
        freshmanPhase2Status: decision,
        freshmanVerifiedDocIds: verifiedDocIds,
        freshmanMissingDocIds: missingDocIds,
        freshmanPhase2Notes: notes,
        freshmanPhase2AuditedAt: now.toISOString(),
        updatedAt: now,
      }
      if (nextDeadlineIso) {
        userUpdate.enrollmentDeadline = nextDeadlineIso
      }

      if (userSnap.exists) {
        tx.set(userRef, userUpdate, { merge: true })
      }

      return {
        ok: true,
        status: nextApptStatus,
        phase2Audit,
        enrollmentDeadline: nextDeadlineIso || userSnap.data()?.enrollmentDeadline || null,
      }
    })

    if (result.error) {
      return res.status(result.errorStatus).json({ error: result.error })
    }

    return res.json(result)
  } catch (err) {
    console.error('POST /api/faculty-appointments/freshman-appointments/:uid/audit error:', err)
    return res.status(500).json({ error: 'Could not save Phase 2 document audit.' })
  }
})

module.exports = router