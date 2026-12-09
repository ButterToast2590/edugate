const express = require('express')
const { FieldValue, getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { HttpError, sendError, readNotes } = require('edugate-shared')
const { recordAuditLog } = require('../lib/auditLog')
const {
  CASHIER_HANDOFF_COLLECTION,
  cashierHandoffDocumentId,
  synchronizeCashierHandoff,
} = require('../lib/cashierHandoff')
const {
  calculateAssessment,
  findPaymentOption,
  loadPaymentPlanPercentages,
  paymentPlanPercentagesFromAssessment,
} = require('../lib/paymentAssessment')
const { isValidStudentGrade } = require('../lib/gradeScale')
const { buildFacultyReviewQueue } = require('../lib/facultyReviewQueue')
const {
  hasPendingPriorGradeReviews,
  isPriorCurriculumItem,
  isPriorChecklistComplete,
  studentTypeFromVerifiedCredits,
} = require('../lib/studentFlow')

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

function mapGradesBySubject(snapshot) {
  return new Map(
    snapshot.docs.map((document) => [
      String(document.data().subjectCode || '').toUpperCase(),
      document.data(),
    ])
  )
}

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

router.get('/review-queue', requireRole('faculty', 'admin'), async (_req, res) => {
  try {
    const [appointmentsSnapshot, pendingEnrollmentsSnapshot] = await Promise.all([
      db.collection('freshmanAppointments').get(),
      db.collection('enrollments')
        .where('status', '==', 'PENDING_FACULTY_CHECK')
        .get(),
    ])
    const appointments = appointmentsSnapshot.docs.map((document) => {
      const data = document.data()
      return { uid: String(data.uid || document.id), data }
    })
    const pendingEnrollmentCounts = new Map()
    for (const enrollmentDocument of pendingEnrollmentsSnapshot.docs) {
      const studentUid = String(enrollmentDocument.data().studentUid || '').trim()
      if (studentUid) {
        pendingEnrollmentCounts.set(
          studentUid,
          (pendingEnrollmentCounts.get(studentUid) || 0) + 1
        )
      }
    }

    const studentUids = [...new Set([
      ...appointments.map(({ uid }) => uid),
      ...pendingEnrollmentCounts.keys(),
    ])]
    const studentSnapshots = await Promise.all(
      studentUids.map((uid) => db.collection('users').doc(uid).get())
    )
    const students = studentSnapshots
      .filter((snapshot) => snapshot.exists)
      .map((snapshot) => ({ uid: snapshot.id, data: snapshot.data() }))

    return res.json({
      applicants: buildFacultyReviewQueue({
        appointments,
        pendingEnrollmentCounts,
        students,
      }),
    })
  } catch (err) {
    return sendError(res, err)
  }
})

// GET /api/faculty-appointments/freshman-appointments/lookup?q=...
router.get('/freshman-appointments/lookup', requireRole('faculty', 'admin'), async (req, res) => {
  try {
    const rawQuery = String(req.query.q || '').trim()
    if (!rawQuery) {
      throw new HttpError(
        400,
        'Enter an enrollment number, appointment queue code, cashier handoff code, or UID.',
        'q'
      )
    }

    const normalizedCode = rawQuery
    const upperCode = normalizedCode.toUpperCase()

    let userDoc = null
    let apptDoc = null

    const candidateUid = !normalizedCode.includes(' ') ? normalizedCode : ''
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

    if (!userDoc && !apptDoc && normalizedCode) {
      const handoffMatches = await db
        .collection(CASHIER_HANDOFF_COLLECTION)
        .where('confirmationCode', '==', upperCode)
        .limit(2)
        .get()
      if (handoffMatches.size > 1) {
        throw new HttpError(
          409,
          'That cashier handoff code matches multiple student records. Contact an administrator.'
        )
      }
      if (!handoffMatches.empty) {
        const handoff = handoffMatches.docs[0].data()
        const handoffStudentUid = String(handoff.studentUid || '').trim()
        if (handoffStudentUid) {
          const [handoffUser, handoffAppointment] = await Promise.all([
            db.collection('users').doc(handoffStudentUid).get(),
            db.collection('freshmanAppointments').doc(handoffStudentUid).get(),
          ])
          if (handoffUser.exists) userDoc = handoffUser
          if (handoffAppointment.exists) apptDoc = handoffAppointment
        }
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
      throw new HttpError(
        404,
        'No student record found for that code. Check the enrollment, queue, or cashier handoff code and try again.'
      )
    }

    const userData = userDoc && userDoc.exists ? userDoc.data() : {}
    const appt = apptDoc && apptDoc.exists ? { id: apptDoc.id, ...apptDoc.data() } : null
    const targetUid = appt?.uid || userDoc?.id || apptDoc?.id

    const win = appt ? FIXED_TIME_WINDOWS.find((w) => w.id === appt.windowId) : null
    const startAt = appt?.startAt || (appt?.date && win ? buildSlotISO(appt.date, win.startHour) : null)
    const endAt = appt?.endAt || (appt?.date && win ? buildSlotISO(appt.date, win.endHour) : null)

    const studentName =
      [userData.firstName, userData.middleName, userData.lastName].filter(Boolean).join(' ') ||
      appt?.studentName ||
      userData.email ||
      targetUid
    const [enrollmentSnap, gradeSnap, curriculumSnap, periodsSnap] = targetUid
      ? await Promise.all([
          db.collection('enrollments').where('studentUid', '==', targetUid).get(),
          db.collection('studentGrades').where('studentUid', '==', targetUid).get(),
          userData.programCode
            ? db.collection('curricula').doc(userData.programCode).get()
            : Promise.resolve(null),
          db.collection('academicPeriods').where('isCurrent', '==', true).get(),
        ])
      : [{ docs: [] }, { docs: [] }, null, { docs: [] }]
    const enrollments = enrollmentSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((enrollment) => enrollment.status !== 'DROPPED')
      .sort((a, b) => String(a.subjectCode || '').localeCompare(String(b.subjectCode || '')))
    const curriculumItems =
      curriculumSnap?.exists && Array.isArray(curriculumSnap.data().items)
        ? curriculumSnap.data().items
        : []
    const academicPeriod = periodsSnap.docs[0]
    let feeScheduleSnap = null
    let handoffSnap = null
    let assessmentSnap = null
    if (academicPeriod && targetUid && userData.programCode) {
      ;[feeScheduleSnap, handoffSnap, assessmentSnap] = await Promise.all([
        db.collection('tuitionFeeSchedules')
          .doc(`${academicPeriod.id}__${userData.programCode}`)
          .get(),
        db.collection(CASHIER_HANDOFF_COLLECTION)
          .doc(cashierHandoffDocumentId(targetUid, academicPeriod.id))
          .get(),
        db.collection('studentAssessments')
          .doc(`${targetUid}__${academicPeriod.id}`)
          .get(),
      ])
    }
    const currentPaymentPlanPercentages = await loadPaymentPlanPercentages(db)
    const currentSemester = academicPeriod ? Number(academicPeriod.data().semester) : 0
    const yearLevel = Number(userData.yearLevel || 1)
    const priorCurriculumItems = curriculumItems.filter((item) => {
      return isPriorCurriculumItem(item, yearLevel, currentSemester)
    })
    const gradeCodes = [...new Set(
      gradeSnap.docs.map((document) => String(document.data().subjectCode || '').toUpperCase())
    )]
    const subjectCodes = [...new Set([
      ...gradeCodes,
      ...priorCurriculumItems.map((item) => String(item.subjectCode || '').toUpperCase()),
    ])]
    const subjectSnapshots = await Promise.all(
      subjectCodes.map((subjectCode) => db.collection('subjects').doc(subjectCode).get())
    )
    const subjectByCode = new Map(
      subjectSnapshots
        .filter((snapshot) => snapshot.exists)
        .map((snapshot) => [snapshot.id.toUpperCase(), snapshot.data()])
    )
    const gradeRecordsBySubject = mapGradesBySubject(gradeSnap)
    const checklistGrades = priorCurriculumItems
      .map((placement) => {
        const subjectCode = String(placement.subjectCode || '').toUpperCase()
        const grade = gradeRecordsBySubject.get(subjectCode)
        const subject = subjectByCode.get(subjectCode)
        return {
          subjectCode,
          subjectTitle: subject?.title || subjectCode,
          units: Number(subject?.units || 0),
          year: Number(placement.year || 1),
          semester: Number(placement.semester || 1),
          rawGrade: grade?.rawGrade ?? null,
          grade: grade?.grade ?? null,
          status: grade?.status || 'UNMARKED',
          source: grade?.source || null,
          reviewNotes: grade?.reviewNotes || '',
        }
      })
      .sort((left, right) => left.year - right.year || left.semester - right.semester)
    const checklistComplete = isPriorChecklistComplete(
      curriculumItems,
      gradeRecordsBySubject,
      yearLevel,
      currentSemester
    )
    const checklistGradeReviewPending = hasPendingPriorGradeReviews(
      curriculumItems,
      gradeRecordsBySubject,
      yearLevel,
      currentSemester
    )
    const verifiedCreditedUnits = checklistGrades.reduce((total, grade) =>
      grade.status === 'VERIFIED' &&
        isValidStudentGrade(Number(grade.grade)) &&
        Number(grade.grade) <= 3
        ? total + grade.units
        : total,
    0)
    let paymentAssessment = null
    if (academicPeriod && feeScheduleSnap?.exists) {
      const savedPaymentPlanPercentages =
        handoffSnap?.exists &&
        handoffSnap.data().paymentPlanKey &&
        assessmentSnap.exists
          ? paymentPlanPercentagesFromAssessment(
              assessmentSnap.data(),
              currentPaymentPlanPercentages
            )
          : currentPaymentPlanPercentages
      const approvedEnrollments = enrollments.filter(
        (enrollment) =>
          enrollment.periodKey === academicPeriod.id &&
          String(enrollment.status || '').toUpperCase() === 'APPROVED'
      )
      if (approvedEnrollments.length > 0) {
        const feeSchedule = feeScheduleSnap.data()
        const approvedUnits = approvedEnrollments.reduce(
          (total, enrollment) => total + Number(enrollment.units || 0),
          0
        )
        const calculatedAssessment = calculateAssessment(
          approvedUnits,
          feeSchedule.tuitionRateCents,
          feeSchedule.fixedFees,
          savedPaymentPlanPercentages
        )
        const selectedPlanKey =
          handoffSnap?.exists
            ? handoffSnap.data().paymentPlanKey || assessmentSnap?.data()?.selectedPlan?.id || null
            : assessmentSnap?.data()?.selectedPlan?.id || null
        paymentAssessment = {
          ...calculatedAssessment,
          periodKey: academicPeriod.id,
          periodLabel: [
            academicPeriod.data().academicYear,
            academicPeriod.data().semester === 1
              ? '1st semester'
              : academicPeriod.data().semester === 2
                ? '2nd semester'
                : 'Summer',
          ].filter(Boolean).join(', ') || academicPeriod.id,
          selectedPlan: selectedPlanKey
            ? findPaymentOption(calculatedAssessment, selectedPlanKey)
            : null,
          paymentMethod:
            handoffSnap?.exists
              ? handoffSnap.data().paymentMethod || assessmentSnap?.data()?.paymentMethod || 'CASH'
              : assessmentSnap?.data()?.paymentMethod || 'CASH',
          approvedEnrollments: approvedEnrollments.map((enrollment) => ({
            id: enrollment.id,
            subjectCode: enrollment.subjectCode,
            subjectTitle: enrollment.subjectTitle,
            units: Number(enrollment.units || 0),
            section: enrollment.section || '',
            schedule: enrollment.schedule || '',
            room: enrollment.room || '',
          })),
          confirmationCode:
            handoffSnap?.exists ? handoffSnap.data().confirmationCode || '' : '',
        }
      }
    }
    const isNewApplicant =
      String(userData.enrollmentType || '').toUpperCase() === 'NEW' ||
      String(userData.lifecycleStatus || '').startsWith('APPLICANT_')

    return res.json({
      requiredDocs: REQUIRED_FRESHMAN_DOCS,
      enrollments,
      checklistGrades,
      checklistComplete,
      checklistGradeReviewPending,
      currentSemester,
      verifiedCreditedUnits,
      paymentAssessment,
      shiftStatus: computeShiftStatus(appt ? { ...appt, startAt, endAt } : null),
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
        isNewApplicant,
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
    return sendError(res, err)
  }
})

// POST /api/faculty-appointments/freshman-appointments/:uid/audit
router.post('/freshman-appointments/:uid/audit', requireRole('faculty', 'admin'), async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim()
    if (!uid) {
      throw new HttpError(400, 'Student UID is required.')
    }

    const decision = String(req.body?.decision || '').trim().toUpperCase()
    if (!VALID_DECISIONS.has(decision)) {
      throw new HttpError(400, 'Choose a valid audit decision: VERIFIED, PARTIAL_HOLD, or REJECTED.', 'decision')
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
      throw new HttpError(
        400,
        'Mark Form 137 as To Follow before setting its follow-up deadline.',
        'followUpDeadline'
      )
    }
    const missingDocIds = CORE_DOC_IDS.filter((id) => !receivedDocIds.includes(id))

    if (decision === 'VERIFIED' && missingDocIds.length > 0) {
      throw new HttpError(
        400,
        'Both core physical requirements must be marked Received to mark the review as VERIFIED.',
        'receivedDocIds'
      )
    }

    const notes = readNotes(req.body?.notes, 'audit')

    const todayPH = getManilaTodayYMD()
    let nextDeadlineIso = null
    if (req.body?.newDeadline !== undefined && String(req.body.newDeadline).trim() !== '') {
      const deadlineDate = String(req.body.newDeadline).trim()
      if (!isValidDateYMD(deadlineDate)) {
        throw new HttpError(400, 'Enter a valid adjusted deadline date (YYYY-MM-DD).', 'newDeadline')
      }
      if (deadlineDate < todayPH) {
        throw new HttpError(400, 'Adjusted deadline cannot be earlier than today (PHT).', 'newDeadline')
      }
      nextDeadlineIso = new Date(`${deadlineDate}T23:59:59.999+08:00`).toISOString()
    }

    let followUpDeadlineIso = null
    if (req.body?.followUpDeadline !== undefined && String(req.body.followUpDeadline).trim() !== '') {
      const deadlineDate = String(req.body.followUpDeadline).trim()
      if (!isValidDateYMD(deadlineDate)) {
        throw new HttpError(
          400,
          'Enter a valid Form 137 follow-up deadline date (YYYY-MM-DD).',
          'followUpDeadline'
        )
      }
      if (deadlineDate < todayPH) {
        throw new HttpError(
          400,
          'Form 137 follow-up deadline cannot be earlier than today (PHT).',
          'followUpDeadline'
        )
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
      throw new HttpError(result.errorStatus, result.error)
    }

    await recordAuditLog(db, req.user, {
      action: 'freshman_document_review.completed',
      targetType: 'document_review',
      summary: 'Completed a freshman document review.',
    })
    return res.json(result)
  } catch (err) {
    return sendError(res, err)
  }
})

router.post(
  '/students/:uid/payment-plan',
  requireRole('faculty', 'admin'),
  async (req, res) => {
    try {
      const uid = String(req.params.uid || '').trim()
      const planId = String(req.body?.planId || '').trim().toUpperCase()
      if (!uid) throw new HttpError(400, 'Student UID is required.')
      if (!['LOW', 'HIGH'].includes(planId)) {
        throw new HttpError(400, 'Choose a Low or High payment plan.', 'planId')
      }

      const result = await db.runTransaction(async (tx) => {
        const [userSnap, periodsSnap, enrollmentsSnap, feeSchedulesSnap] = await Promise.all([
          tx.get(db.collection('users').doc(uid)),
          tx.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
          tx.get(db.collection('enrollments').where('studentUid', '==', uid)),
          tx.get(db.collection('tuitionFeeSchedules')),
        ])
        if (!userSnap.exists || userSnap.data().role !== 'student') {
          return { errorStatus: 404, error: 'Student record not found.' }
        }
        const period = periodsSnap.docs[0]
        if (!period) return { errorStatus: 409, error: 'No active academic period is available.' }
        const student = userSnap.data()
        const handoffRef = db.collection(CASHIER_HANDOFF_COLLECTION)
          .doc(cashierHandoffDocumentId(uid, period.id))
        const assessmentRef = db.collection('studentAssessments').doc(`${uid}__${period.id}`)
        const [handoffSnapshot, previousAssessmentSnapshot, currentPlanPercentages] = await Promise.all([
          tx.get(handoffRef),
          tx.get(assessmentRef),
          loadPaymentPlanPercentages(db, tx),
        ])
        if (String(student.lifecycleStatus || '').startsWith('APPLICANT_') &&
            (student.documentSubmissionStatus !== 'RECEIVED' ||
              student.classificationStatus !== 'ASSIGNED')) {
          return { errorStatus: 409, error: 'Complete document review and academic classification before assigning a payment plan.' }
        }

        const periodEnrollments = enrollmentsSnap.docs
          .map((document) => ({ id: document.id, ...document.data() }))
          .filter((enrollment) => enrollment.periodKey === period.id)
        if (periodEnrollments.some((enrollment) =>
          !['APPROVED', 'REJECTED', 'DROPPED'].includes(String(enrollment.status || '').toUpperCase())
        )) {
          return { errorStatus: 409, error: 'Finish reviewing every class request before assigning a payment plan.' }
        }
        const approvedEnrollments = periodEnrollments.filter(
          (enrollment) => String(enrollment.status || '').toUpperCase() === 'APPROVED'
        )
        if (approvedEnrollments.length === 0) {
          return { errorStatus: 409, error: 'At least one approved class is required before assigning a payment plan.' }
        }

        const feeSchedule = feeSchedulesSnap.docs
          .map((document) => document.data())
          .find((schedule) =>
            schedule.periodKey === period.id &&
            schedule.programCode === student.programCode
          )
        if (!feeSchedule) {
          return { errorStatus: 404, error: 'A tuition and fee schedule is not configured for this student’s program.' }
        }

        const approvedUnits = approvedEnrollments.reduce(
          (total, enrollment) => total + Number(enrollment.units || 0),
          0
        )
        const paymentPlanPercentages =
          handoffSnapshot.exists &&
          handoffSnapshot.data().paymentPlanKey &&
          previousAssessmentSnapshot.exists
            ? paymentPlanPercentagesFromAssessment(
                previousAssessmentSnapshot.data(),
                currentPlanPercentages
              )
            : currentPlanPercentages
        const assessment = calculateAssessment(
          approvedUnits,
          feeSchedule.tuitionRateCents,
          feeSchedule.fixedFees,
          paymentPlanPercentages
        )
        const selectedPlan = findPaymentOption(assessment, planId)
        if (!selectedPlan) return { errorStatus: 400, error: 'Choose a valid payment plan.', field: 'planId' }

        const handoff = await synchronizeCashierHandoff(tx, db, {
          studentUid: uid,
          periodKey: period.id,
          enrollments: periodEnrollments,
          paymentPlanKey: selectedPlan.id,
        })
        if (handoff.status !== 'READY') {
          return { errorStatus: 409, error: 'The student load is not ready for Cashier handoff.' }
        }

        const now = new Date()
        tx.set(
          assessmentRef,
          {
            ...assessment,
            periodKey: period.id,
            periodLabel: [
              period.data().academicYear,
              period.data().semester === 1
                ? '1st semester'
                : period.data().semester === 2
                  ? '2nd semester'
                  : 'Summer',
            ].filter(Boolean).join(', ') || period.id,
            selectedPlan,
            approvedEnrollments,
            createdAt: previousAssessmentSnapshot.exists
              ? previousAssessmentSnapshot.data().createdAt || now
              : now,
            updatedAt: now,
          },
          { merge: true }
        )

        return {
          ok: true,
          assessment: { ...assessment, selectedPlan },
          cashierConfirmation: {
            status: 'READY',
            code: handoff.code,
            paymentPlanKey: selectedPlan.id,
          },
        }
      })

      if (result.errorStatus) throw new HttpError(result.errorStatus, result.error, result.field)
      await recordAuditLog(db, req.user, {
        action: 'payment_plan.assigned',
        targetType: 'payment_plan',
        summary: `Assigned a ${result.cashierConfirmation.paymentPlanKey} payment plan for a student.`,
      })
      res.json(result)
    } catch (err) {
      sendError(res, err)
    }
  }
)

router.post(
  '/students/:uid/enrollments/:enrollmentId/review',
  requireRole('faculty', 'admin'),
  async (req, res) => {
    try {
      const uid = String(req.params.uid || '').trim()
      const enrollmentId = String(req.params.enrollmentId || '').trim()
      const decision = String(req.body?.decision || '').trim().toUpperCase()
      if (!uid || !enrollmentId) throw new HttpError(400, 'Student and enrollment IDs are required.')
      if (!['APPROVED', 'REJECTED'].includes(decision)) {
        throw new HttpError(400, 'Choose APPROVED or REJECTED for this class request.', 'decision')
      }
      const cleanNotes = readNotes(req.body?.notes, 'review')

      const result = await db.runTransaction(async (tx) => {
        const userRef = db.collection('users').doc(uid)
        const enrollmentRef = db.collection('enrollments').doc(enrollmentId)
        const [userSnap, enrollmentSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(enrollmentRef),
        ])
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
        const studentEnrollmentsSnapshot = await tx.get(
          db.collection('enrollments').where('studentUid', '==', uid)
        )
        const cashierHandoff = await synchronizeCashierHandoff(tx, db, {
          studentUid: uid,
          periodKey: enrollment.periodKey,
          enrollments: studentEnrollmentsSnapshot.docs
            .map((document) => ({ id: document.id, ...document.data() }))
            .filter((studentEnrollment) => studentEnrollment.periodKey === enrollment.periodKey),
          updatedEnrollmentId: enrollmentId,
          updatedStatus: nextStatus,
        })

        if (decision === 'REJECTED') {
          tx.update(enrollmentRef, {
            status: nextStatus,
            facultyCheckStatus: nextStatus,
            facultyReviewNotes: cleanNotes,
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
            facultyReviewNotes: cleanNotes,
            facultyReviewedByUid: req.user.uid,
            facultyReviewedByEmail: req.user.email || '',
            facultyReviewedAt: now,
            updatedAt: now,
          })
        }
        return {
          ok: true,
          enrollmentId,
          status: nextStatus,
          cashierCodeBecameReady: cashierHandoff.becameReady,
        }
      })

      if (result.error) throw new HttpError(result.errorStatus, result.error)
      const { cashierCodeBecameReady, ...response } = result
      await recordAuditLog(db, req.user, {
        action: 'class_request.reviewed',
        targetType: 'class_request_review',
        summary: 'Reviewed a student class request.',
      })
      if (cashierCodeBecameReady) {
        await recordAuditLog(db, req.user, {
          action: 'cashier_handoff.ready',
          targetType: 'cashier_handoff',
          summary: 'Prepared a Cashier confirmation code after School Personnel finalized enrollment.',
        })
      }
      return res.json(response)
    } catch (err) {
      return sendError(res, err)
    }
  }
)

router.post('/students/:uid/classification', requireRole('faculty', 'admin'), async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim()
    const rawCreditedUnits = req.body?.creditedUnits
    const requestedCreditedUnits =
      rawCreditedUnits === undefined || rawCreditedUnits === null || String(rawCreditedUnits).trim() === ''
        ? NaN
        : Number(rawCreditedUnits)

    if (!uid) throw new HttpError(400, 'Student UID is required.')
    if (!Number.isNaN(requestedCreditedUnits) &&
      (!Number.isFinite(requestedCreditedUnits) || requestedCreditedUnits < 0)) {
      throw new HttpError(400, 'Enter a valid credited-unit total of zero or more.', 'creditedUnits')
    }

    const userRef = db.collection('users').doc(uid)
    const result = await db.runTransaction(async (tx) => {
      const [userSnap, appointmentSnap, periodsSnap, gradeSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(db.collection('freshmanAppointments').doc(uid)),
        tx.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
        tx.get(db.collection('studentGrades').where('studentUid', '==', uid)),
      ])
      if (!userSnap.exists || userSnap.data().role !== 'student') {
        return { errorStatus: 404, error: 'Student record not found.' }
      }

      const student = userSnap.data()
      if (!['TRANSFEREE', 'SHIFTEE'].includes(String(student.applicantType || '').toUpperCase())) {
        return { errorStatus: 400, error: 'Credited-unit evaluation is for shiftee and transferee applicants.' }
      }
      const appointment = appointmentSnap.exists ? appointmentSnap.data() : null
      if (
        student.academicCredentialsReceived !== true ||
        student.documentSubmissionStatus !== 'RECEIVED' ||
        appointment?.documentStatuses?.FORM_137 !== 'RECEIVED'
      ) {
        return { errorStatus: 409, error: 'Record the student credentials as received before evaluating credited units.' }
      }

      const isNewApplicant =
        String(student.enrollmentType || '').toUpperCase() === 'NEW' ||
        String(student.lifecycleStatus || '').startsWith('APPLICANT_')
      let creditedUnits = requestedCreditedUnits
      if (isNewApplicant) {
        const programCode = String(student.programCode || '').trim().toUpperCase()
        const studentCurriculumSnapshot = programCode
          ? await tx.get(db.collection('curricula').doc(programCode))
          : null
        const curriculumItems =
          studentCurriculumSnapshot?.exists && Array.isArray(studentCurriculumSnapshot.data().items)
            ? studentCurriculumSnapshot.data().items
            : []
        const currentPeriod = periodsSnap.docs[0]
        if (!studentCurriculumSnapshot?.exists || !currentPeriod) {
          return { errorStatus: 409, error: 'The current curriculum or academic period is unavailable for checklist evaluation.' }
        }
        const gradeRecordsBySubject = mapGradesBySubject(gradeSnap)
        const yearLevel = Number(student.yearLevel || 1)
        const currentSemester = Number(currentPeriod.data().semester)
        if (!isPriorChecklistComplete(curriculumItems, gradeRecordsBySubject, yearLevel, currentSemester)) {
          return { errorStatus: 409, error: 'Complete every prior-term checklist item before assigning an academic path.' }
        }
        if (hasPendingPriorGradeReviews(curriculumItems, gradeRecordsBySubject, yearLevel, currentSemester)) {
          return { errorStatus: 409, error: 'School Personnel must verify or reject each reported prior-term grade before classification.' }
        }

        const curriculumByCode = new Map(
          curriculumItems.map((item) => [String(item.subjectCode || '').toUpperCase(), item])
        )
        const gradeEntries = gradeSnap.docs
          .map((document) => document.data())
          .filter((grade) => {
            const subjectCode = String(grade.subjectCode || '').toUpperCase()
            const placement = curriculumByCode.get(subjectCode)
            return placement && isPriorCurriculumItem(placement, yearLevel, currentSemester)
          })
        const subjectSnapshots = await Promise.all(
          [...new Set(gradeEntries.map((grade) => String(grade.subjectCode || '').toUpperCase()))]
            .map((subjectCode) => tx.get(db.collection('subjects').doc(subjectCode)))
        )
        const subjectUnitsByCode = new Map(
          subjectSnapshots
            .filter((snapshot) => snapshot.exists)
            .map((snapshot) => [snapshot.id.toUpperCase(), Number(snapshot.data().units || 0)])
        )
        creditedUnits = gradeEntries.reduce((total, grade) => {
          const gradeValue = Number(grade.grade)
          return grade.status === 'VERIFIED' &&
            isValidStudentGrade(gradeValue) &&
            gradeValue <= 3
            ? total + (subjectUnitsByCode.get(String(grade.subjectCode || '').toUpperCase()) || 0)
            : total
        }, 0)
        if (
          !Number.isNaN(requestedCreditedUnits) &&
          Math.round(requestedCreditedUnits * 100) !== Math.round(creditedUnits * 100)
        ) {
          return {
            errorStatus: 409,
            error: 'Credited units are calculated from School Personnel-verified checklist grades. Refresh the student record and try again.',
          }
        }
      } else if (!Number.isFinite(creditedUnits)) {
        return { errorStatus: 400, error: 'Enter a credited-unit total of zero or more.', field: 'creditedUnits' }
      }

      const studentType = studentTypeFromVerifiedCredits(creditedUnits)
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

    if (result.error) throw new HttpError(result.errorStatus, result.error, result.field)
    await recordAuditLog(db, req.user, {
      action: 'academic_classification.updated',
      targetType: 'academic_classification',
      summary: 'Updated an academic classification.',
    })
    return res.json(result)
  } catch (err) {
    return sendError(res, err)
  }
})

router.post(
  '/students/:uid/checklist/:subjectCode/review',
  requireRole('faculty', 'admin'),
  async (req, res) => {
    try {
      const uid = String(req.params.uid || '').trim()
      const subjectCode = String(req.params.subjectCode || '').trim().toUpperCase()
      const decision = String(req.body?.decision || '').trim().toUpperCase()
      const reviewNotes = readNotes(req.body?.notes, 'notes')
      if (!uid || !subjectCode) throw new HttpError(400, 'Student and subject are required.')
      if (!['VERIFIED', 'REJECTED'].includes(decision)) {
        throw new HttpError(400, 'Choose whether to verify or reject the reported grade.', 'decision')
      }

      const userRef = db.collection('users').doc(uid)
      const gradeRef = db.collection('studentGrades').doc(`${uid}__${subjectCode}`)
      const result = await db.runTransaction(async (transaction) => {
        const [userSnapshot, gradeSnapshot, periodsSnapshot] = await Promise.all([
          transaction.get(userRef),
          transaction.get(gradeRef),
          transaction.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
        ])
        if (!userSnapshot.exists || userSnapshot.data().role !== 'student') {
          return { errorStatus: 404, error: 'Student record not found.' }
        }
        if (!gradeSnapshot.exists || gradeSnapshot.data().studentUid !== uid) {
          return { errorStatus: 404, error: 'Reported checklist grade not found.' }
        }
        const student = userSnapshot.data()
        if (!['TRANSFEREE', 'SHIFTEE'].includes(String(student.applicantType || '').toUpperCase())) {
          return { errorStatus: 400, error: 'Checklist grade review is for shiftee and transferee applicants.' }
        }
        const currentPeriod = periodsSnapshot.docs[0]
        const curriculumSnapshot = await transaction.get(
          db.collection('curricula').doc(String(student.programCode || '').trim().toUpperCase())
        )
        if (!currentPeriod || !curriculumSnapshot.exists) {
          return { errorStatus: 409, error: 'The current curriculum or academic period is unavailable for checklist review.' }
        }
        const curriculumItems = Array.isArray(curriculumSnapshot.data().items)
          ? curriculumSnapshot.data().items
          : []
        const curriculumItem = curriculumItems.find(
          (item) => String(item.subjectCode || '').toUpperCase() === subjectCode
        )
        const yearLevel = Number(student.yearLevel || 1)
        const currentSemester = Number(currentPeriod.data().semester)
        if (
          !curriculumItem ||
          Number(curriculumItem.year) > yearLevel ||
          (Number(curriculumItem.year) === yearLevel &&
            Number(curriculumItem.semester) >= currentSemester)
        ) {
          return { errorStatus: 400, error: 'Only prior-term checklist grades can be reviewed here.' }
        }
        const existingGrade = gradeSnapshot.data()
        if (!['UNVERIFIED', 'REJECTED'].includes(existingGrade.status)) {
          return { errorStatus: 409, error: 'This checklist item is not awaiting School Personnel grade review.' }
        }
        if (
          decision === 'VERIFIED' &&
          (!isValidStudentGrade(Number(existingGrade.grade)) ||
            existingGrade.rawGrade === null ||
            existingGrade.rawGrade === undefined ||
            !Number.isFinite(Number(existingGrade.rawGrade)))
        ) {
          return { errorStatus: 400, error: 'The reported grade is invalid and cannot be verified.' }
        }

        const now = new Date()
        const updatedGrade = {
          status: decision,
          checklistStatus: decision === 'VERIFIED' ? 'GRADE_VERIFIED' : 'GRADE_REJECTED',
          reviewNotes,
          reviewedAt: now,
          reviewedByUid: req.user.uid,
          reviewedByEmail: req.user.email || '',
          updatedAt: now,
        }
        transaction.set(gradeRef, updatedGrade, { merge: true })
        return { subjectCode, status: decision, reviewNotes }
      })

      if (result.error) throw new HttpError(result.errorStatus, result.error)
      await recordAuditLog(db, req.user, {
        action: 'checklist_grade.reviewed',
        targetType: 'student_checklist_grade',
        summary: `Reviewed a reported checklist grade for ${subjectCode}.`,
      })
      return res.json(result)
    } catch (err) {
      return sendError(res, err)
    }
  }
)

module.exports = router