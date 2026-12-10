const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { HttpError, sendError } = require('edugate-shared')
const { isEnrollmentOpen } = require('./academicPeriods')
const {
  assertAppointmentCanBeCancelled,
  assertAppointmentCanBeChanged,
  reserveAppointmentSlot,
} = require('../lib/appointmentBooking')
const {
  countActiveAppointmentsForSlot,
  getConfiguredSlotCapacity,
  getCampusDate,
  getCampusOfficeStatus,
  getDateClosureReason,
  getEnrollmentPeriodDateError,
  getRemainingSlotCount,
  getSlotClosureReason,
  getTodayInCampusTimezone,
  hasAppointmentWindowEnded,
  isValidAppointmentDate,
} = require('../lib/appointmentSchedule')

const router = express.Router()
const db = getFirestore()
const OPERATING_START_HOUR = 7
const OPERATING_END_HOUR = 19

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

function slotDocId(dateStr, windowId) {
  return `${dateStr}__${windowId}`
}

function buildSlotISO(dateStr, hour) {
  const hh = String(hour).padStart(2, '0')
  return `${dateStr}T${hh}:00:00+08:00`
}

function assertOperatingWindow(window) {
  if (
    window.startHour < OPERATING_START_HOUR ||
    window.endHour > OPERATING_END_HOUR ||
    window.endHour <= window.startHour
  ) {
    throw new HttpError(400, 'Appointment slots must be between 7:00 AM and 7:00 PM.')
  }
}

// Load fixed time windows, slot counts, and any active appointment for the student
router.get('/me/appointment-slots', requireRole('student'), async (req, res) => {
  try {
    FIXED_TIME_WINDOWS.forEach(assertOperatingWindow)
    const uid = req.user.uid
    const requestedDate = req.query.date === undefined ? getTodayInCampusTimezone() : String(req.query.date).trim()
    if (!isValidAppointmentDate(requestedDate)) {
      throw new HttpError(400, 'Choose a valid appointment date.', 'date')
    }
    const dateStr = requestedDate
    const today = getTodayInCampusTimezone()
    if (dateStr < today) {
      throw new HttpError(400, 'This visit date is in the past. Choose today or a future date.', 'date')
    }

    const [userSnap, slotSnaps, closureSnap, dayAppointmentsSnap, apptSnap, currentPeriodsSnap] =
      await Promise.all([
        db.collection('users').doc(uid).get(),
        Promise.all(
          FIXED_TIME_WINDOWS.map((window) =>
            db.collection('appointmentSlots').doc(slotDocId(dateStr, window.id)).get()
          )
        ),
        db.collection('appointmentClosures').doc(dateStr).get(),
        db.collection('freshmanAppointments').where('date', '==', dateStr).get(),
        db.collection('freshmanAppointments').doc(uid).get(),
        db.collection('academicPeriods').where('isCurrent', '==', true).limit(1).get(),
      ])
    if (!userSnap.exists || !isNewApplicant(userSnap.data())) {
      throw new HttpError(403, 'Document appointments are available to new applicants only')
    }

    const closureReason = getDateClosureReason(closureSnap.exists ? closureSnap.data() : null)
    const currentPeriod = currentPeriodsSnap.docs[0]?.data()
    const enrollmentOpen = currentPeriod ? isEnrollmentOpen(currentPeriod) : false
    const enrollmentStartDate = currentPeriod ? getCampusDate(currentPeriod.enrollmentStart) : ''
    const maximumDate = currentPeriod ? getCampusDate(currentPeriod.enrollmentEnd) : ''
    const hasValidEnrollmentDateRange =
      isValidAppointmentDate(enrollmentStartDate) &&
      isValidAppointmentDate(maximumDate) &&
      enrollmentStartDate <= maximumDate
    if (
      enrollmentOpen &&
      !hasValidEnrollmentDateRange
    ) {
      throw new HttpError(503, 'The active enrollment date range could not be verified. Appointment scheduling is unavailable.')
    }
    const periodDateError =
      hasValidEnrollmentDateRange
        ? getEnrollmentPeriodDateError(dateStr, enrollmentStartDate, maximumDate)
        : ''
    if (periodDateError) {
      throw new HttpError(
        400,
        periodDateError,
        'date'
      )
    }
    const minimumDate =
      enrollmentStartDate && enrollmentStartDate > today ? enrollmentStartDate : today
    const enrollmentClosedReason = currentPeriodsSnap.empty
      ? 'No active academic period is configured. Appointment scheduling is unavailable.'
      : 'Enrollment is closed. Appointment scheduling is unavailable until enrollment opens.'
    const dayAppointments = dayAppointmentsSnap.docs.map((appointmentSnapshot) => appointmentSnapshot.data())
    const campusOfficeStatus = getCampusOfficeStatus()
    const todayShiftsEnded =
      dateStr === today &&
      FIXED_TIME_WINDOWS.every((window) =>
        hasAppointmentWindowEnded(dateStr, window.endHour)
      )

    const slots = FIXED_TIME_WINDOWS.map((w, idx) => {
      const snap = slotSnaps[idx]
      const slotConfiguration = snap.exists ? snap.data() : null
      const bookedCount = countActiveAppointmentsForSlot(dayAppointments, dateStr, w.id)
      const capacity = getConfiguredSlotCapacity(slotConfiguration, w.capacity)
      const isFull = bookedCount >= capacity
      const slotClosureReason = getSlotClosureReason(slotConfiguration)
      const windowEnded = hasAppointmentWindowEnded(dateStr, w.endHour)
      const unavailableReason = !enrollmentOpen
        ? enrollmentClosedReason
        : closureReason ||
          slotClosureReason ||
          (windowEnded
            ? `The ${w.id.startsWith('AM') ? 'morning' : 'afternoon'} appointment window has ended for today. Choose the next available open day.`
            : '') ||
          (isFull ? 'No remaining capacity in this time window.' : '')
      return {
        id: w.id,
        label: w.label,
        date: dateStr,
        startHour: w.startHour,
        endHour: w.endHour,
        startAt: buildSlotISO(dateStr, w.startHour),
        endAt: buildSlotISO(dateStr, w.endHour),
        capacity,
        bookedCount,
        remaining: getRemainingSlotCount(capacity, bookedCount),
        isFull,
        isOpen: !slotClosureReason,
        isAvailable:
          enrollmentOpen && !closureReason && !slotClosureReason && !windowEnded && !isFull,
        unavailableReason,
      }
    })

    const appointment = apptSnap.exists && apptSnap.data().status !== 'CANCELLED' ? apptSnap.data() : null

    return res.json({
      date: dateStr,
      enrollmentStartDate,
      minimumDate,
      maximumDate,
      enrollmentOpen,
      enrollmentClosedReason: enrollmentOpen ? '' : enrollmentClosedReason,
      campusOfficeStatus,
      todayShiftsEnded,
      dateAvailability: {
        isAvailable: !closureReason,
        unavailableReason: closureReason,
      },
      holidayNote:
        'Fixed appointment windows are 8:00 AM – 12:00 PM and 1:00 PM – 5:00 PM (PHT). Configured holidays and campus closures are unavailable.',
      gracePeriodMinutes: 20,
      requiredDocs: REQUIRED_FRESHMAN_DOCS,
      slots,
      appointment,
    })
  } catch (err) {
    return sendError(res, err)
  }
})

// Request or update a fixed document-submission appointment after confirming core requirements
router.post('/me/appointments', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const authUser = await getAuth().getUser(uid)
    if (!authUser.emailVerified) {
      throw new HttpError(403, 'Verify your email address before requesting an appointment')
    }
    const {
      date: requestedDate,
      windowId,
      checkedDocIds,
      toFollowDocIds,
    } = req.body || {}
    const date = typeof requestedDate === 'string' ? requestedDate.trim() : ''

    if (!isValidAppointmentDate(date)) {
      throw new HttpError(400, 'Please choose a valid appointment date', 'date')
    }
    if (date < getTodayInCampusTimezone()) {
      throw new HttpError(400, 'This visit date is in the past. Choose today or a future date.', 'date')
    }

    const win = FIXED_TIME_WINDOWS.find((w) => w.id === windowId)
    if (!win) {
      throw new HttpError(400, 'Invalid time slot selected', 'windowId')
    }
    assertOperatingWindow(win)

    const checkedSet = new Set(
      Array.isArray(checkedDocIds)
        ? checkedDocIds.map(String).filter((id) => CORE_DOC_IDS.includes(id))
        : []
    )
    const missingDocs = REQUIRED_FRESHMAN_DOCS.filter(
      (doc) => doc.category === 'CORE' && !checkedSet.has(doc.id)
    )
    if (missingDocs.length > 0) {
      throw new HttpError(
        400,
        `Confirm that you will bring each core requirement: ${missingDocs.map((d) => d.label).join(', ')}`,
        'checkedDocIds'
      )
    }
    const toFollowSet = new Set(
      Array.isArray(toFollowDocIds)
        ? toFollowDocIds.map(String).filter((id) => REQUIRED_FRESHMAN_DOCS.some((doc) => doc.id === id && doc.category === 'FOLLOW_UP'))
        : []
    )

    const userRef = db.collection('users').doc(uid)
    const apptRef = db.collection('freshmanAppointments').doc(uid)
    const targetSlotRef = db.collection('appointmentSlots').doc(slotDocId(date, win.id))
    const closureRef = db.collection('appointmentClosures').doc(date)
    const currentPeriodsQuery = db.collection('academicPeriods').where('isCurrent', '==', true).limit(1)
    const dayAppointmentsQuery = db.collection('freshmanAppointments').where('date', '==', date)

    const savedAppointment = await db.runTransaction(async (tx) => {
      assertOperatingWindow(win)
      if (date < getTodayInCampusTimezone()) {
        throw new HttpError(400, 'This visit date is in the past. Choose today or a future date.', 'date')
      }
      const [
        userSnap,
        existingApptSnap,
        closureSnap,
        currentPeriodsSnap,
      ] = await Promise.all([
        tx.get(userRef),
        tx.get(apptRef),
        tx.get(closureRef),
        tx.get(currentPeriodsQuery),
      ])

      if (!userSnap.exists) {
        throw new HttpError(404, 'Student profile not found')
      }
      const currentPeriod = currentPeriodsSnap.docs[0]?.data()
      if (!currentPeriod || !isEnrollmentOpen(currentPeriod)) {
        throw new HttpError(
          409,
          currentPeriodsSnap.empty
            ? 'No active academic period is configured. Appointment scheduling is unavailable.'
            : 'Enrollment is closed. Appointment scheduling is unavailable until enrollment opens.'
        )
      }
      const enrollmentStartDate = getCampusDate(currentPeriod.enrollmentStart)
      const maximumDate = getCampusDate(currentPeriod.enrollmentEnd)
      if (
        !isValidAppointmentDate(enrollmentStartDate) ||
        !isValidAppointmentDate(maximumDate) ||
        enrollmentStartDate > maximumDate
      ) {
        throw new HttpError(503, 'The active enrollment date range could not be verified. Appointment scheduling is unavailable.')
      }
      const periodDateError = getEnrollmentPeriodDateError(
        date,
        enrollmentStartDate,
        maximumDate
      )
      if (periodDateError) {
        throw new HttpError(
          400,
          periodDateError,
          'date'
        )
      }
      if (hasAppointmentWindowEnded(date, win.endHour)) {
        throw new HttpError(
          409,
          `The ${win.id.startsWith('AM') ? 'morning' : 'afternoon'} appointment window has ended for today. Choose the next available open day.`,
          'windowId'
        )
      }
      const closureReason = getDateClosureReason(closureSnap.exists ? closureSnap.data() : null)
      if (closureReason) {
        throw new HttpError(409, closureReason, 'date')
      }

      const userData = userSnap.data()
      if (!isNewApplicant(userData)) {
        throw new HttpError(403, 'Document appointments are available to new applicants only')
      }

      const existingAppointment = existingApptSnap.exists ? existingApptSnap.data() : null
      assertAppointmentCanBeChanged(existingAppointment)
      let previousSlotRef = null
      let previousSlotSnapshot = null
      if (
        existingAppointment &&
        ['BOOKED', 'PENDING'].includes(existingAppointment.status) &&
        existingAppointment.date &&
        existingAppointment.windowId &&
        (existingAppointment.date !== date || existingAppointment.windowId !== win.id)
      ) {
        previousSlotRef = db
          .collection('appointmentSlots')
          .doc(slotDocId(existingAppointment.date, existingAppointment.windowId))
        previousSlotSnapshot = await tx.get(previousSlotRef)
      }
      const prevAppt =
        existingAppointment && ['BOOKED', 'PENDING'].includes(existingAppointment.status)
          ? existingAppointment
          : null

      const now = new Date()
      const { nextBooked } = await reserveAppointmentSlot(tx, {
        targetSlotRef,
        appointmentsForDateQuery: dayAppointmentsQuery,
        date,
        windowId: win.id,
        label: win.label,
        defaultCapacity: win.capacity,
        existingAppointment: prevAppt,
        enrollmentStartDate,
        enrollmentEndDate: maximumDate,
        now,
      })

      if (previousSlotSnapshot?.exists) {
        const previousCount = Math.max(
          0,
          Number(previousSlotSnapshot.data().bookedCount || 0) - 1
        )
        tx.update(previousSlotRef, { bookedCount: previousCount, updatedAt: now })
      }

      const queueNumber =
        `Q-${date.replace(/-/g, '')}-${win.id.startsWith('AM') ? 'AM' : 'PM'}-${String(
          nextBooked
        ).padStart(3, '0')}`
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
        checkedDocIds: Array.from(checkedSet),
        toFollowDocIds: Array.from(toFollowSet),
        documentStatuses,
        documentSubmissionStatus: 'PENDING',
        status: 'PENDING',
        updatedAt: now,
        createdAt: prevAppt?.createdAt || now,
      }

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
    return sendError(res, err)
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
      const appt = apptSnap.exists ? apptSnap.data() : null
      if (!assertAppointmentCanBeCancelled(appt)) return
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
    return sendError(res, err)
  }
})

module.exports = router