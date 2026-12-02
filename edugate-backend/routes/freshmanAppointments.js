const express = require('express')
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
  { id: 'FORM_138', label: 'Form 138 / Report Card (Original & Copy)' },
  { id: 'GOOD_MORAL', label: 'Certificate of Good Moral Character' },
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate' },
  { id: 'ID_PHOTOS', label: '2x2 ID Photos (2 pcs)' },
]

function isValidDateYMD(dateStr) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())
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
    const appointment =
      apptSnap.exists && apptSnap.data().status !== 'CANCELLED' ? apptSnap.data() : null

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

// Book or update a fixed slot after all required freshman documents are checked
router.post('/me/appointments', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const { date, windowId, checkedDocIds } = req.body || {}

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

    const checkedSet = new Set(Array.isArray(checkedDocIds) ? checkedDocIds : [])
    const missingDocs = REQUIRED_FRESHMAN_DOCS.filter((d) => !checkedSet.has(d.id))
    if (missingDocs.length > 0) {
      return res.status(400).json({
        error: `Please confirm all required items first: ${missingDocs.map((d) => d.label).join(', ')}`,
      })
    }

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
      if (String(userData.applicantType || '').toUpperCase() !== 'FRESHMAN') {
        throw new Error('NOT_FRESHMAN')
      }

      const prevAppt =
        existingApptSnap.exists && existingApptSnap.data().status === 'BOOKED'
          ? existingApptSnap.data()
          : null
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

      const payload = {
        uid,
        studentName: `${userData.firstName || ''} ${userData.lastName || ''}`.trim() || req.user.email || uid,
        email: userData.email || req.user.email || '',
        date,
        windowId: win.id,
        windowLabel: win.label,
        startAt: buildSlotISO(date, win.startHour),
        endAt: buildSlotISO(date, win.endHour),
        gracePeriodMinutes: 20,
        queueNumber,
        qrPayload: JSON.stringify({
          queueNumber,
          uid,
          date,
          windowId: win.id,
        }),
        checkedDocIds: Array.from(checkedSet),
        status: 'BOOKED',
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
    if (err.message === 'NOT_FRESHMAN') {
      return res.status(400).json({ error: 'Appointment slots are for freshmen only' })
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
      if (!apptSnap.exists || apptSnap.data().status !== 'BOOKED') return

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
        { freshmanQueueNumber: '', freshmanAppointmentDate: '', freshmanAppointmentWindow: '' },
        { merge: true }
      )
    })

    return res.json({ ok: true })
  } catch (err) {
    console.error('DELETE /api/students/me/appointments error:', err)
    return res.status(500).json({ error: 'Could not cancel appointment' })
  }
})

module.exports = router