const express = require('express')
const { FieldValue, getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()
const db = getFirestore()

const FIXED_TIME_WINDOWS = [
  { id: 'AM_08_12', label: 'Morning (8:00 AM – 12:00 PM)', startHour: 8, endHour: 12 },
  { id: 'PM_01_05', label: 'Afternoon (1:00 PM – 5:00 PM)', startHour: 13, endHour: 17 },
]

const REQUIRED_FRESHMAN_DOCS = [
  { id: 'PSA_BIRTH', label: 'PSA Birth Certificate', category: 'CORE', required: true },
  { id: 'CHEST_XRAY_MEDICAL', label: 'Chest X-Ray / Medical Certificate', category: 'CORE', required: true },
  { id: 'FORM_137', label: 'Form 137 / Official Transcript', category: 'FOLLOW_UP', required: false },
]

const VALID_DOC_IDS = new Set(REQUIRED_FRESHMAN_DOCS.map((d) => d.id))
const CORE_DOC_IDS = REQUIRED_FRESHMAN_DOCS.filter((doc) => doc.category === 'CORE').map((doc) => doc.id)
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
  const value = String(str || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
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
      [userData.firstName, userData.middleName, userData.lastName].filter(Boolean).join(' ') ||
      appt?.studentName ||
      userData.email ||
      targetUid
    const enrollmentSnap = targetUid
      ? await db.collection('enrollments').where('studentUid', '==', targetUid).get()
      : { docs: [] }
    const enrollments = enrollmentSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((enrollment) => enrollment.status !== 'DROPPED')
      .sort((a, b) => String(a.subjectCode || '').localeCompare(String(b.subjectCode || '')))

    return res.json({
      requiredDocs: REQUIRED_FRESHMAN_DOCS,
      enrollments,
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
        enrollmentType: userData.enrollmentType || '',
        admitType: userData.admitType || '',
        applicantType: userData.applicantType || 'FRESHMAN',
        studentType: userData.studentType || 'REGULAR',
        classificationStatus: userData.classificationStatus || 'ASSIGNED',
        academicCredentialsReceived: userData.academicCredentialsReceived === true,
        academicCreditedUnits: userData.academicCreditedUnits ?? null,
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
        toFollowDocIds: Array.isArray(appt?.toFollowDocIds) ? appt.toFollowDocIds : [],
        documentStatuses: appt?.documentStatuses || userData.documentStatuses || {},
        documentSubmissionStatus:
          appt?.documentSubmissionStatus || userData.documentSubmissionStatus || 'NOT_REQUESTED',
        followUpDeadlines: userData.followUpDeadlines || {},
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

    const rawDocs = Array.isArray(req.body?.receivedDocIds)
      ? req.body.receivedDocIds
      : Array.isArray(req.body?.verifiedDocIds)
        ? req.body.verifiedDocIds
        : []
    const receivedDocIds = [
      ...new Set(rawDocs.map((id) => String(id).trim()).filter((id) => VALID_DOC_IDS.has(id))),
    ]
    const rawToFollow = Array.isArray(req.body?.toFollowDocIds) ? req.body.toFollowDocIds : []
    const toFollowDocIds = [
      ...new Set(
        rawToFollow
          .map((id) => String(id).trim())
          .filter((id) => VALID_DOC_IDS.has(id) && !receivedDocIds.includes(id))
      ),
    ]
    if (
      req.body?.followUpDeadline !== undefined &&
      String(req.body.followUpDeadline).trim() !== '' &&
      !toFollowDocIds.includes('FORM_137') &&
      !receivedDocIds.includes('FORM_137')
    ) {
      return res.status(400).json({ error: 'Mark Form 137 as To Follow before setting its follow-up deadline.' })
    }
    const missingDocIds = CORE_DOC_IDS.filter((id) => !receivedDocIds.includes(id))

    if (decision === 'VERIFIED' && missingDocIds.length > 0) {
      return res.status(400).json({
        error: 'Both core physical requirements must be marked Received to mark the review as VERIFIED.',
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

    let followUpDeadlineIso = null
    if (req.body?.followUpDeadline !== undefined && String(req.body.followUpDeadline).trim() !== '') {
      const deadlineDate = String(req.body.followUpDeadline).trim()
      if (!isValidDateYMD(deadlineDate)) {
        return res.status(400).json({ error: 'Enter a valid Form 137 follow-up deadline date (YYYY-MM-DD).' })
      }
      if (deadlineDate < todayPH) {
        return res.status(400).json({ error: 'Form 137 follow-up deadline cannot be earlier than today (PHT).' })
      }
      followUpDeadlineIso = new Date(`${deadlineDate}T23:59:59.999+08:00`).toISOString()
    }

    const apptRef = db.collection('freshmanAppointments').doc(uid)
    const userRef = db.collection('users').doc(uid)

    const result = await db.runTransaction(async (tx) => {
      const [apptSnap, userSnap] = await Promise.all([tx.get(apptRef), tx.get(userRef)])
      if (!userSnap.exists) {
        return { errorStatus: 404, error: 'Student registration record not found.' }
      }

      const appt = apptSnap.exists ? apptSnap.data() : null
      const student = userSnap.exists ? userSnap.data() : null
      if (appt?.status === 'CANCELLED') {
        return { errorStatus: 400, error: 'Cannot audit a cancelled appointment.' }
      }
      if (!appt || !['PENDING', 'BOOKED', 'RECEIVED'].includes(appt.status)) {
        return { errorStatus: 409, error: 'A pending document-submission appointment is required before recording receipt.' }
      }

      const now = new Date()
      const savedReceivedIds = REQUIRED_FRESHMAN_DOCS
        .filter((doc) => appt.documentStatuses?.[doc.id] === 'RECEIVED')
        .map((doc) => doc.id)
      const effectiveReceivedDocIds = [...new Set([...savedReceivedIds, ...receivedDocIds])]
      const effectiveToFollowDocIds = toFollowDocIds.filter((id) => !effectiveReceivedDocIds.includes(id))
      const effectiveMissingDocIds = CORE_DOC_IDS.filter((id) => !effectiveReceivedDocIds.includes(id))
      const documentStatuses = Object.fromEntries(
        REQUIRED_FRESHMAN_DOCS.map((doc) => [
          doc.id,
          effectiveReceivedDocIds.includes(doc.id)
            ? 'RECEIVED'
            : effectiveToFollowDocIds.includes(doc.id)
              ? 'TO_FOLLOW'
              : 'PENDING',
        ])
      )
      const documentSubmissionStatus = effectiveMissingDocIds.length === 0 ? 'RECEIVED' : 'PENDING'
      const nextApptStatus = documentSubmissionStatus
      const nextFollowUpDeadlines = { ...(student?.followUpDeadlines || {}) }
      if (documentStatuses.FORM_137 === 'RECEIVED') nextFollowUpDeadlines.FORM_137 = null
      else if (followUpDeadlineIso) nextFollowUpDeadlines.FORM_137 = followUpDeadlineIso

      const phase2Audit = {
        decision,
        verifiedDocIds: effectiveReceivedDocIds,
        receivedDocIds: effectiveReceivedDocIds,
        toFollowDocIds: effectiveToFollowDocIds,
        missingDocIds: effectiveMissingDocIds,
        notes,
        auditedByUid: req.user.uid,
        auditedByEmail: req.user.email || '',
        auditedAt: now.toISOString(),
        adjustedDeadline: nextDeadlineIso,
        followUpDeadline: followUpDeadlineIso || nextFollowUpDeadlines.FORM_137 || null,
      }

      tx.set(
        apptRef,
        {
          status: nextApptStatus,
          documentSubmissionStatus,
          documentStatuses,
          receivedDocIds: effectiveReceivedDocIds,
          toFollowDocIds: effectiveToFollowDocIds,
          phase2Audit,
          updatedAt: now,
        },
        { merge: true }
      )

      const userUpdate = {
        freshmanPhase2Status: decision,
        freshmanVerifiedDocIds: effectiveReceivedDocIds,
        freshmanMissingDocIds: effectiveMissingDocIds,
        freshmanPhase2Notes: notes,
        freshmanPhase2AuditedAt: now.toISOString(),
        documentSubmissionStatus,
        documentStatuses,
        followUpDeadlines: nextFollowUpDeadlines,
        academicCredentialsReceived:
          ['TRANSFEREE', 'SHIFTEE'].includes(String(student?.applicantType || '').toUpperCase()) &&
          documentSubmissionStatus === 'RECEIVED' &&
          documentStatuses.FORM_137 === 'RECEIVED',
        updatedAt: now,
      }
      if (student?.applicantType === 'FRESHMAN' && decision === 'VERIFIED') {
        userUpdate.studentType = 'REGULAR'
        userUpdate.classificationStatus = 'ASSIGNED'
        userUpdate.classificationReason = 'NEW_ENROLLEE_APPROVED'
        userUpdate.classificationReviewedAt = now.toISOString()
        userUpdate.classificationReviewedByUid = req.user.uid
        userUpdate.classificationReviewedByEmail = req.user.email || ''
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
        studentType: userUpdate.studentType || student?.studentType || 'PENDING',
        classificationStatus:
          userUpdate.classificationStatus || student?.classificationStatus || 'PENDING_REVIEW',
        phase2Audit,
        documentSubmissionStatus,
        documentStatuses,
        followUpDeadlines: nextFollowUpDeadlines,
        academicCredentialsReceived: userUpdate.academicCredentialsReceived,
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

router.post(
  '/students/:uid/enrollments/:enrollmentId/review',
  requireRole('faculty', 'admin'),
  async (req, res) => {
    try {
      const uid = String(req.params.uid || '').trim()
      const enrollmentId = String(req.params.enrollmentId || '').trim()
      const decision = String(req.body?.decision || '').trim().toUpperCase()
      const notes = String(req.body?.notes || '').trim().replace(/\s+/g, ' ')
      if (!uid || !enrollmentId) return res.status(400).json({ error: 'Student and enrollment IDs are required.' })
      if (!['APPROVED', 'REJECTED'].includes(decision)) {
        return res.status(400).json({ error: 'Choose APPROVED or REJECTED for this class request.' })
      }
      if (notes.length > 400) return res.status(400).json({ error: 'Review notes must be 400 characters or fewer.' })

      const result = await db.runTransaction(async (tx) => {
        const userRef = db.collection('users').doc(uid)
        const enrollmentRef = db.collection('enrollments').doc(enrollmentId)
        const [userSnap, enrollmentSnap] = await Promise.all([tx.get(userRef), tx.get(enrollmentRef)])
        if (!userSnap.exists || userSnap.data().role !== 'student') {
          return { errorStatus: 404, error: 'Student record not found.' }
        }
        if (!enrollmentSnap.exists || enrollmentSnap.data().studentUid !== uid) {
          return { errorStatus: 404, error: 'Class request not found for this student.' }
        }

        const student = userSnap.data()
        const enrollment = enrollmentSnap.data()
        if (enrollment.status !== 'PENDING_FACULTY_CHECK') {
          return { errorStatus: 409, error: 'This class request has already been reviewed.' }
        }
        if (
          decision === 'APPROVED' &&
          (String(student.enrollmentType || '').toUpperCase() === 'NEW' ||
            String(student.lifecycleStatus || '').startsWith('APPLICANT_')) &&
          (student.documentSubmissionStatus !== 'RECEIVED' ||
            student.classificationStatus !== 'ASSIGNED' ||
            !['REGULAR', 'IRREGULAR'].includes(String(student.studentType || '').toUpperCase()))
        ) {
          return { errorStatus: 409, error: 'Complete document review and academic classification before approving a class load.' }
        }

        const now = new Date()
        const nextStatus = decision === 'APPROVED' ? 'APPROVED' : 'REJECTED'
        const offeringRef = db.collection('offerings').doc(enrollment.offeringId)
        const offeringSnap = decision === 'REJECTED' ? await tx.get(offeringRef) : null
        if (decision === 'REJECTED') {
          tx.update(enrollmentRef, {
            status: nextStatus,
            facultyCheckStatus: nextStatus,
            facultyReviewNotes: notes,
            facultyReviewedByUid: req.user.uid,
            facultyReviewedByEmail: req.user.email || '',
            facultyReviewedAt: now,
            updatedAt: now,
          })
          if (offeringSnap.exists && Number(offeringSnap.data().enrolledCount || 0) > 0) {
            tx.update(offeringRef, { enrolledCount: FieldValue.increment(-1), updatedAt: now })
          }
        } else {
          tx.update(enrollmentRef, {
            status: nextStatus,
            facultyCheckStatus: nextStatus,
            facultyReviewNotes: notes,
            facultyReviewedByUid: req.user.uid,
            facultyReviewedByEmail: req.user.email || '',
            facultyReviewedAt: now,
            updatedAt: now,
          })
        }
        return { ok: true, enrollmentId, status: nextStatus }
      })

      if (result.error) return res.status(result.errorStatus).json({ error: result.error })
      return res.json(result)
    } catch (err) {
      console.error('POST /api/faculty-appointments/students/:uid/enrollments/:enrollmentId/review error:', err)
      return res.status(500).json({ error: 'Could not review class request.' })
    }
  }
)

router.post('/students/:uid/classification', requireRole('faculty', 'admin'), async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim()
    const rawCreditedUnits = req.body?.creditedUnits
    const creditedUnits =
      rawCreditedUnits === undefined || rawCreditedUnits === null || String(rawCreditedUnits).trim() === ''
        ? NaN
        : Number(rawCreditedUnits)

    if (!uid) return res.status(400).json({ error: 'Student UID is required.' })
    if (!Number.isFinite(creditedUnits) || creditedUnits < 0) {
      return res.status(400).json({ error: 'Enter a valid credited-unit total of zero or more.' })
    }

    const userRef = db.collection('users').doc(uid)
    const result = await db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userRef)
      if (!userSnap.exists || userSnap.data().role !== 'student') {
        return { errorStatus: 404, error: 'Student record not found.' }
      }

      const student = userSnap.data()
      if (!['TRANSFEREE', 'SHIFTEE'].includes(String(student.applicantType || '').toUpperCase())) {
        return { errorStatus: 400, error: 'Credited-unit evaluation is for shiftee and transferee applicants.' }
      }
      const appointmentSnap = await tx.get(db.collection('freshmanAppointments').doc(uid))
      const appointment = appointmentSnap.exists ? appointmentSnap.data() : null
      if (
        student.academicCredentialsReceived !== true ||
        student.documentSubmissionStatus !== 'RECEIVED' ||
        appointment?.documentStatuses?.FORM_137 !== 'RECEIVED'
      ) {
        return { errorStatus: 409, error: 'Record the student credentials as received before evaluating credited units.' }
      }

      const studentType = creditedUnits > 0 ? 'IRREGULAR' : 'REGULAR'
      const now = new Date()
      tx.set(
        userRef,
        {
          studentType,
          classificationStatus: 'ASSIGNED',
          academicCreditedUnits: creditedUnits,
          classificationReason: creditedUnits > 0 ? 'CREDITED_UNITS' : 'NO_CREDITED_UNITS',
          classificationReviewedAt: now.toISOString(),
          classificationReviewedByUid: req.user.uid,
          classificationReviewedByEmail: req.user.email || '',
          updatedAt: now,
        },
        { merge: true }
      )

      return { ok: true, studentType, classificationStatus: 'ASSIGNED', creditedUnits }
    })

    if (result.error) return res.status(result.errorStatus).json({ error: result.error })
    return res.json(result)
  } catch (err) {
    console.error('POST /api/faculty-appointments/students/:uid/classification error:', err)
    return res.status(500).json({ error: 'Could not save academic classification.' })
  }
})

module.exports = router