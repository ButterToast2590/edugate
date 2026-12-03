const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()
const db = getFirestore()

// Two 4-hour blocks daily; raise capacity if more staff audit freshman docs
const FIXED_TIME_WINDOWS = [
  { id: 'AM_08_12', label: 'Morning (8:00 AM – 12:00 PM)', startHour: 8, endHour: 12, capacity: 25 },
  { id: 'PM_01_05', label: 'Afternoon (1:00 PM – 5:00 PM)', startHour: 13, endHour: 17, capacity: 25 },
]

const REQUIRED_FRESHMAN_DOCS = [
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate', category: 'CORE', required: true },
  { id: 'CHEST_XRAY_MEDICAL', label: 'Chest X-Ray / Medical Certificate', category: 'CORE', required: true },
  { id: 'FORM_137', label: 'Form 137 / Official Transcript', category: 'FOLLOW_UP', required: false },
]
const CORE_DOC_IDS = REQUIRED_FRESHMAN_DOCS.filter((doc) => doc.category === 'CORE').map((doc) => doc.id)

function isNewApplicant(userData) {
  return (
    String(userData.enrollmentType || '').toUpperCase() === 'NEW' ||
    String(userData.lifecycleStatus || '').startsWith('APPLICANT_')
  )
}

function isValidDateYMD(dateStr) {
  const value = String(dateStr || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function getManilaTodayYMD() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function slotDocId(dateStr, windowId) {
  return `${dateStr}__${windowId}`
}

function buildSlotISO(dateStr, hour) {
  const hh = String(hour).padStart(2, '0')
  return `${dateStr}T${hh}:00:00+08:00`
}

// Load fixed time windows, slot counts, and any active appointment for the student
router.get('/me/appointment-slots', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const dateStr = isValidDateYMD(req.query.date) ? String(req.query.date).trim() : getManilaTodayYMD()
    const userSnap = await db.collection('users').doc(uid).get()
    if (!userSnap.exists || !isNewApplicant(userSnap.data())) {
      return res.status(403).json({ error: 'Document appointments are available to new applicants only' })
    }

    const slotSnaps = await Promise.all(
      FIXED_TIME_WINDOWS.map((w) => db.collection('appointmentSlots').doc(slotDocId(dateStr, w.id)).get())
    )

    const slots = FIXED_TIME_WINDOWS.map((w, idx) => {
      const snap = slotSnaps[idx]
      const bookedCount = snap.exists ? Number(snap.data().bookedCount || 0) : 0
      const cap = snap.exists && snap.data().capacity ? Number(snap.data().capacity) : w.capacity
      return {
        id: w.id,
        label: w.label,
        date: dateStr,
        startHour: w.startHour,
        endHour: w.endHour,
        startAt: buildSlotISO(dateStr, w.startHour),
        endAt: buildSlotISO(dateStr, w.endHour),
        capacity: cap,
        bookedCount,
        remaining: Math.max(0, cap - bookedCount),
        isFull: bookedCount >= cap,
      }
    })

    const apptSnap = await db.collection('freshmanAppointments').doc(uid).get()
    const appointment = apptSnap.exists && apptSnap.data().status !== 'CANCELLED' ? apptSnap.data() : null

    return res.json({
      date: dateStr,
      holidayNote:
        'Fixed schedule is 8:00 AM – 12:00 PM and 1:00 PM – 5:00 PM (PHT). Schedules and priority lane hours may differ on holidays or campus closures.',
      gracePeriodMinutes: 20,
      requiredDocs: REQUIRED_FRESHMAN_DOCS,
      slots,
      appointment,
    })
  } catch (err) {
    console.error('GET /api/students/me/appointment-slots error:', err)
    return res.status(500).json({ error: 'Could not load appointment slots' })
  }
})

// Request or update a fixed document-submission appointment after confirming core requirements
router.post('/me/appointments', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const authUser = await getAuth().getUser(uid)
    if (!authUser.emailVerified) {
      return res.status(403).json({ error: 'Verify your email address before requesting an appointment' })
    }
    const { date, windowId, checkedDocIds, toFollowDocIds } = req.body || {}

    if (!isValidDateYMD(date)) {
      return res.status(400).json({ error: 'Please choose a valid appointment date' })
    }
    if (date < getManilaTodayYMD()) {
      return res.status(400).json({ error: 'Cannot book a past date' })
    }

    const win = FIXED_TIME_WINDOWS.find((w) => w.id === windowId)
    if (!win) {
      return res.status(400).json({ error: 'Invalid time slot selected' })
    }

    const checkedSet = new Set(
      Array.isArray(checkedDocIds)
        ? checkedDocIds.map(String).filter((id) => CORE_DOC_IDS.includes(id))
        : []
    )
    const missingDocs = REQUIRED_FRESHMAN_DOCS.filter(
      (doc) => doc.category === 'CORE' && !checkedSet.has(doc.id)
    )
    if (missingDocs.length > 0) {
      return res.status(400).json({
        error: `Confirm that you will bring each core requirement: ${missingDocs.map((d) => d.label).join(', ')}`,
      })
    }
    const toFollowSet = new Set(
      Array.isArray(toFollowDocIds)
        ? toFollowDocIds.map(String).filter((id) => REQUIRED_FRESHMAN_DOCS.some((doc) => doc.id === id && doc.category === 'FOLLOW_UP'))
        : []
    )

    const userRef = db.collection('users').doc(uid)
    const apptRef = db.collection('freshmanAppointments').doc(uid)
    const targetSlotRef = db.collection('appointmentSlots').doc(slotDocId(date, win.id))

    const savedAppointment = await db.runTransaction(async (tx) => {
      const [userSnap, existingApptSnap, targetSlotSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(apptRef),
        tx.get(targetSlotRef),
      ])

      if (!userSnap.exists) {
        throw new Error('USER_NOT_FOUND')
      }
      const userData = userSnap.data()
      if (!isNewApplicant(userData)) {
        throw new Error('NOT_NEW_APPLICANT')
      }

      const prevAppt =
        existingApptSnap.exists && ['BOOKED', 'PENDING'].includes(existingApptSnap.data().status)
          ? existingApptSnap.data()
          : null
      if (
        existingApptSnap.exists &&
        !['BOOKED', 'PENDING', 'CANCELLED'].includes(existingApptSnap.data().status)
      ) {
        throw new Error('APPOINTMENT_LOCKED')
      }
      if (existingApptSnap.exists && existingApptSnap.data().phase2Audit) {
        throw new Error('APPOINTMENT_LOCKED')
      }
      const sameSlotAsBefore =
        prevAppt && prevAppt.date === date && prevAppt.windowId === win.id

      if (prevAppt && !sameSlotAsBefore && prevAppt.date && prevAppt.windowId) {
        const prevSlotRef = db.collection('appointmentSlots').doc(slotDocId(prevAppt.date, prevAppt.windowId))
        const prevSlotSnap = await tx.get(prevSlotRef)
        if (prevSlotSnap.exists) {
          const prevCount = Math.max(0, Number(prevSlotSnap.data().bookedCount || 0) - 1)
          tx.update(prevSlotRef, { bookedCount: prevCount, updatedAt: new Date() })
        }
      }

      const currentBooked = targetSlotSnap.exists ? Number(targetSlotSnap.data().bookedCount || 0) : 0
      const cap =
        targetSlotSnap.exists && targetSlotSnap.data().capacity
          ? Number(targetSlotSnap.data().capacity)
          : win.capacity

      if (!sameSlotAsBefore && currentBooked >= cap) {
        throw new Error('SLOT_FULL')
      }

      const nextBooked = sameSlotAsBefore ? Math.max(1, currentBooked) : currentBooked + 1
      const queueNumber =
        sameSlotAsBefore && prevAppt.queueNumber
          ? prevAppt.queueNumber
          : `Q-${date.replace(/-/g, '')}-${win.id.startsWith('AM') ? 'AM' : 'PM'}-${String(
              nextBooked
            ).padStart(3, '0')}`
      const now = new Date()
      const documentStatuses = Object.fromEntries(
        REQUIRED_FRESHMAN_DOCS.map((doc) => [
          doc.id,
          toFollowSet.has(doc.id) ? 'TO_FOLLOW' : 'PENDING',
        ])
      )

      const payload = {
        uid,
        studentName:
          [userData.firstName, userData.middleName, userData.lastName].filter(Boolean).join(' ') ||
          req.user.email ||
          uid,
        email: userData.email || req.user.email || '',
        date,
        windowId: win.id,
        windowLabel: win.label,
        startAt: buildSlotISO(date, win.startHour),
        endAt: buildSlotISO(date, win.endHour),
        gracePeriodMinutes: 20,
        queueNumber,
        purpose: 'DOCUMENT_SUBMISSION',
        qrPayload: JSON.stringify({
          queueNumber,
          uid,
          date,
          windowId: win.id,
        }),
        checkedDocIds: Array.from(checkedSet),
        toFollowDocIds: Array.from(toFollowSet),
        documentStatuses,
        documentSubmissionStatus: 'PENDING',
        status: 'PENDING',
        updatedAt: now,
        createdAt: prevAppt?.createdAt || now,
      }

      tx.set(
        targetSlotRef,
        {
          date,
          windowId: win.id,
          label: win.label,
          capacity: cap,
          bookedCount: nextBooked,
          updatedAt: now,
        },
        { merge: true }
      )
      tx.set(apptRef, payload, { merge: true })
      tx.set(
        userRef,
        {
          freshmanRequirementsConfirmed: true,
          documentSubmissionStatus: 'PENDING',
          documentStatuses,
          freshmanQueueNumber: queueNumber,
          freshmanAppointmentDate: date,
          freshmanAppointmentWindow: win.label,
          updatedAt: now,
        },
        { merge: true }
      )

      return payload
    })

    return res.status(201).json({ ok: true, appointment: savedAppointment })
  } catch (err) {
    if (err.message === 'USER_NOT_FOUND') return res.status(404).json({ error: 'Student profile not found' })
    if (err.message === 'NOT_NEW_APPLICANT') {
      return res.status(403).json({ error: 'Document appointments are available to new applicants only' })
    }
    if (err.message === 'APPOINTMENT_LOCKED') {
      return res.status(409).json({ error: 'This appointment is locked because staff have already reviewed the submitted documents' })
    }
    if (err.message === 'SLOT_FULL') {
      return res.status(409).json({ error: 'That time slot just reached full capacity. Pick another slot.' })
    }
    console.error('POST /api/students/me/appointments error:', err)
    return res.status(500).json({ error: 'Could not book appointment slot' })
  }
})

// Cancel an active freshman appointment and free up its slot once
router.delete('/me/appointments', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const apptRef = db.collection('freshmanAppointments').doc(uid)
    const userRef = db.collection('users').doc(uid)

    await db.runTransaction(async (tx) => {
      const apptSnap = await tx.get(apptRef)
      if (!apptSnap.exists || apptSnap.data().status === 'CANCELLED') return
      if (
        apptSnap.data().phase2Audit ||
        !['BOOKED', 'PENDING'].includes(apptSnap.data().status)
      ) {
        throw new Error('APPOINTMENT_LOCKED')
      }

      const appt = apptSnap.data()
      if (appt.date && appt.windowId) {
        const slotRef = db.collection('appointmentSlots').doc(slotDocId(appt.date, appt.windowId))
        const slotSnap = await tx.get(slotRef)
        if (slotSnap.exists) {
          const nextCount = Math.max(0, Number(slotSnap.data().bookedCount || 0) - 1)
          tx.update(slotRef, { bookedCount: nextCount, updatedAt: new Date() })
        }
      }

      tx.update(apptRef, { status: 'CANCELLED', cancelledAt: new Date() })
      tx.set(
        userRef,
        {
          freshmanQueueNumber: '',
          freshmanAppointmentDate: '',
          freshmanAppointmentWindow: '',
          documentSubmissionStatus: 'NOT_REQUESTED',
        },
        { merge: true }
      )
    })

    return res.json({ ok: true })
  } catch (err) {
    if (err.message === 'APPOINTMENT_LOCKED') {
      return res.status(409).json({ error: 'This appointment is locked because staff have already reviewed the submitted documents' })
    }
    console.error('DELETE /api/students/me/appointments error:', err)
    return res.status(500).json({ error: 'Could not cancel appointment' })
  }
})

module.exports = router