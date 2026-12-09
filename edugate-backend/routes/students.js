const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore, FieldValue } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { toPHDate } = require('../lib/dates')
const {
  STUDENT_GRADE_OPTIONS,
  isValidStudentGrade,
  percentageToGradePoint,
  parseStrictNumber,
} = require('../lib/gradeScale')
const { isEnrollmentOpen } = require('./academicPeriods')
const freshmanAppointmentsRouter = require('./freshmanAppointments')
const { getRegistrationEmailChangeRestriction } = require('../lib/registrationEmailChange')
const { studentNameKey } = require('../lib/studentName')
const {
  findCourseDocumentByCode,
  findCurriculumDocumentByCode,
  subjectRecordMap,
  canonicalSubjectCode,
  readSubjectUnits,
} = require('../lib/courseRecordLookup')
const {
  calculateAssessment,
  findPaymentOption,
  loadPaymentPlanPercentages,
  paymentPlanPercentagesFromAssessment,
} = require('../lib/paymentAssessment')
const {
  MAX_STUDENT_LOAD_UNITS,
  checklistEntryState,
  hasPendingPriorGradeReviews,
  isCurriculumItemThroughTerm,
  isPriorCurriculumItem,
  priorCurriculumItems,
  requiredBatchCurriculumItems,
  isStudentChecklistMutationAllowed,
  isPriorChecklistComplete,
  studentTypeFromVerifiedCredits,
  isSubjectActiveForEnrollment,
} = require('../lib/studentFlow')
const { createOfferingInstructorNameResolver } = require('../lib/offeringInstructor')
const {
  CASHIER_HANDOFF_COLLECTION,
  cashierHandoffDocumentId,
  synchronizeCashierHandoff,
} = require('../lib/cashierHandoff')
const {
  HTTP,
  HttpError,
  sendError,
  studentAuthErrors,
  readFirstName,
  readMiddleName,
  readLastName,
  readStudentEmail,
  readPassword,
  readCourseCode,
  readSubjectCode,
  readMobile,
  squash,
  normalizeStatus,
  normalizeCourseKey,
  normalizeOfferingBatchCode,
  findStudentScheduleConflict,
} = require('edugate-shared')

const router = express.Router()
const db = getFirestore()

const MAX_GRADES_PER_REQUEST = 15
const MAX_SELF_REPORTED_GRADES = 40
const VERIFICATION_EMAIL_COOLDOWN_MS = 60 * 1000
const VERIFICATION_EMAIL_WINDOW_MS = 60 * 60 * 1000
const MAX_VERIFICATION_EMAILS_PER_WINDOW = 5
const FORGOT_PASSWORD_WINDOW_MS = 15 * 60 * 1000
const FORGOT_PASSWORD_MAX_ATTEMPTS = 3
const forgotPasswordAttemptsByEmail = new Map()
const forgotPasswordAttemptsByIp = new Map()
const FIREBASE_WEB_API_KEY =
  process.env.FIREBASE_WEB_API_KEY || 'AIzaSyCLzoL3jmCDrmoMtkFpt9-j5YRSHE4PAsI'

function pruneForgotPasswordAttempts(attempts, nowMs) {
  for (const [key, timestamps] of attempts.entries()) {
    const recent = timestamps.filter((timestamp) => nowMs - timestamp < FORGOT_PASSWORD_WINDOW_MS)
    if (recent.length === 0) attempts.delete(key)
    else attempts.set(key, recent)
  }
}

function forgotPasswordRateLimit(email, ip) {
  const nowMs = Date.now()
  pruneForgotPasswordAttempts(forgotPasswordAttemptsByEmail, nowMs)
  pruneForgotPasswordAttempts(forgotPasswordAttemptsByIp, nowMs)

  const emailAttempts = forgotPasswordAttemptsByEmail.get(email) || []
  const ipAttempts = forgotPasswordAttemptsByIp.get(ip) || []
  if (emailAttempts.length >= FORGOT_PASSWORD_MAX_ATTEMPTS ||
      ipAttempts.length >= FORGOT_PASSWORD_MAX_ATTEMPTS) {
    const latest = Math.max(
      emailAttempts.at(-1) || 0,
      ipAttempts.at(-1) || 0
    )
    return Math.max(1, Math.ceil((FORGOT_PASSWORD_WINDOW_MS - (nowMs - latest)) / 1000))
  }
  emailAttempts.push(nowMs)
  ipAttempts.push(nowMs)
  forgotPasswordAttemptsByEmail.set(email, emailAttempts)
  forgotPasswordAttemptsByIp.set(ip, ipAttempts)
  return 0
}

const ADMIT_TYPE_MAP = {
  NEW_ENROLLEE: 'FRESHMAN',
  TRANSFEREE: 'TRANSFEREE',
  SHIFTEE: 'SHIFTEE',
}
const semesterText = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
async function hasActiveNameReservation(ref, auth) {
  const reservation = await ref.get()
  if (!reservation.exists) return false

  const current = reservation.data()
  const uids = [...new Set(
    Array.isArray(current.uids) ? current.uids : current.uid ? [current.uid] : []
  )]
  if (uids.length === 0) return true

  const active = await Promise.all(
    uids.map(async (uid) => {
      const [profile, authUser] = await Promise.all([
        db.collection('users').doc(uid).get(),
        auth.getUser(uid).then(() => true).catch((err) => {
          if (err.code === 'auth/user-not-found') return false
          throw err
        }),
      ])
      return profile.exists || authUser
    })
  )
  if (active.some(Boolean)) return true

  return db.runTransaction(async (tx) => {
    const latest = await tx.get(ref)
    if (!latest.exists) return false
    const latestData = latest.data()
    const latestUids = Array.isArray(latestData.uids)
      ? latestData.uids
      : latestData.uid
        ? [latestData.uid]
        : []
    if (
      latestData.uid !== current.uid ||
      latestUids.length !== uids.length ||
      latestUids.some((uid) => !uids.includes(uid))
    ) {
      return true
    }
    tx.delete(ref)
    return false
  })
}

function periodLabelOf(doc) {
  const d = doc.data()
  if (d.label) return d.label
  const yr = d.academicYear || ''
  const semLabel = semesterText[Number(d.semester)] || d.semester || ''
  return [yr, semLabel].filter(Boolean).join(', ') || doc.id
}

function endOfDayPHIso(now = new Date()) {
  const phDateStr = toPHDate(now)
  return new Date(`${phDateStr}T23:59:59.999+08:00`).toISOString()
}

async function nextSequence(counterDocId) {
  const counterRef = db.collection('counters').doc(counterDocId)
  return db.runTransaction(async (t) => {
    const snap = await t.get(counterRef)
    const next = (snap.exists ? Number(snap.data().last || 0) : 0) + 1
    t.set(counterRef, { last: next, updatedAt: new Date() }, { merge: true })
    return next
  })
}

function normalizePriorGradeInput(item = {}) {
  const subjectCode = readSubjectCode(item.subjectCode, { field: 'subjectCode' })

  const hasRaw =
    item.rawGrade !== undefined && item.rawGrade !== null && String(item.rawGrade).trim() !== ''
  const hasPoint =
    item.gradePoint !== undefined && item.gradePoint !== null && String(item.gradePoint).trim() !== ''

  let rawGrade = null
  let convertedGrade = null

  if (hasRaw) {
    const rawStr = String(item.rawGrade).trim()
    if (rawStr.includes(',')) {
      throw new HttpError(400, `Enter only one raw grade value for ${subjectCode}`)
    }
    const pct = parseStrictNumber(rawStr)
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new HttpError(
        400,
        `Raw grade for ${subjectCode} must be between 0 and 100 (no negative numbers or values above 100)`
      )
    }
    rawGrade = Math.round(pct * 100) / 100
    convertedGrade = percentageToGradePoint(rawGrade)
  }

  if (hasPoint) {
    const gp = parseStrictNumber(item.gradePoint)
    if (!isValidStudentGrade(gp)) {
      throw new HttpError(
        400,
        `Grade point for ${subjectCode} must be one of: ${STUDENT_GRADE_OPTIONS.map((n) => n.toFixed(2)).join(', ')}`
      )
    }
    if (convertedGrade !== null && gp !== convertedGrade) {
      throw new HttpError(
        400,
        `Grade point ${gp.toFixed(2)} does not match converted raw grade ${rawGrade} (${convertedGrade.toFixed(2)}) for ${subjectCode}`
      )
    }
    convertedGrade = gp
  }

  if (convertedGrade === null || !isValidStudentGrade(convertedGrade)) {
    throw new HttpError(
      400,
      `Provide a valid raw grade (0–100) or grade point (${STUDENT_GRADE_OPTIONS.map((n) => n.toFixed(2)).join(', ')}) for ${subjectCode}`
    )
  }

  return {
    subjectCode,
    rawGrade,
    grade: convertedGrade,
    passed: convertedGrade >= 1.0 && convertedGrade <= 3.0,
  }
}

function buildEffectiveGrades(enrollments, priorGradeDocs) {
  const gradeMap = new Map()

  for (const doc of priorGradeDocs) {
    const pg = doc.data()
    if (!pg?.subjectCode || pg.status !== 'VERIFIED') continue
    const g = Number(pg.grade)
    if (!Number.isFinite(g)) continue
    gradeMap.set(normalizeCourseKey(pg.subjectCode), {
      grade: g,
      rawGrade: pg.rawGrade ?? null,
      source: pg.source || 'STUDENT_SELF_INPUT',
      verificationStatus: 'VERIFIED',
    })
  }

  // School Personnel-approved enrollment grades are the only enrollment grades that count.
  for (const enr of enrollments) {
    if (enr.facultyCheckStatus !== 'APPROVED') continue
    const g = Number(enr.grade)
    if (!Number.isFinite(g) || g < 1.0 || g > 5.0) continue
    const prev = gradeMap.get(enr.subjectCode)
    if (!prev || g < prev.grade) {
      gradeMap.set(enr.subjectCode, {
        grade: g,
        rawGrade: enr.rawGrade ?? null,
        source: 'ENROLLMENT',
        verificationStatus: 'VERIFIED',
      })
    }
  }

  return gradeMap
}

function recordsBySubject(snapshot) {
  return new Map(
    snapshot.docs.map((document) => [
      normalizeCourseKey(document.data().subjectCode),
      document.data(),
    ])
  )
}

function assertStudentChecklistAccess(profile, emailVerified) {
  if (!emailVerified) {
    throw new HttpError(403, 'Verify your email address before completing the curriculum checklist')
  }
  if (
    (String(profile.enrollmentType || '').toUpperCase() === 'NEW' ||
      String(profile.lifecycleStatus || '').startsWith('APPLICANT_')) &&
    profile.documentSubmissionStatus !== 'RECEIVED'
  ) {
    throw new HttpError(403, 'Complete the two core document requirements before using the curriculum checklist')
  }
}

function curriculumItemsOf(snapshot) {
  return snapshot?.exists && Array.isArray(snapshot.data().items) ? snapshot.data().items : []
}

async function curriculumSnapshotForProgram(db, programCode, transaction = null) {
  const code = String(programCode || '').trim()
  if (!code) return null

  const curriculaRef = db.collection('curricula')
  const directRef = curriculaRef.doc(code)
  const directSnapshot = transaction
    ? await transaction.get(directRef)
    : await directRef.get()
  if (directSnapshot.exists && Array.isArray(directSnapshot.data().items)) {
    return directSnapshot
  }

  const curriculaSnapshot = transaction
    ? await transaction.get(curriculaRef)
    : await curriculaRef.get()
  const matchingSnapshot = findCurriculumDocumentByCode(curriculaSnapshot, code)
  return matchingSnapshot || (directSnapshot.exists ? directSnapshot : null)
}

async function subjectMapForCodes(db, transaction, codes) {
  const subjectCodes = [...new Set(codes.map(normalizeCourseKey).filter(Boolean))]
  const snapshots = await Promise.all(
    subjectCodes.map((code) => transaction.get(db.collection('subjects').doc(code)))
  )
  if (snapshots.some((snapshot) => !snapshot.exists)) {
    return subjectRecordMap(await transaction.get(db.collection('subjects')))
  }
  return subjectRecordMap({ docs: snapshots })
}

function readBatchCode(value) {
  const batchCode = String(value ?? '').trim().toUpperCase()
  if (!batchCode) return ''
  if (!/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(batchCode)) {
    throw new HttpError(400, 'Choose a valid batch code.', 'batchCode')
  }
  return batchCode
}

function buildApprovedLoadAssessment(
  student,
  periodKey,
  periodLabel,
  periodEnrollments,
  feeSchedule,
  paymentPlanPercentages
) {
  const pendingRequests = periodEnrollments.filter(
    (enrollment) => !['APPROVED', 'REJECTED', 'DROPPED'].includes(enrollment.status)
  )
  const approvedEnrollments = periodEnrollments.filter(
    (enrollment) => enrollment.status === 'APPROVED'
  )
  if (pendingRequests.length > 0) {
    throw new HttpError(409, 'Wait for School Personnel to finish reviewing your class requests before choosing a payment plan')
  }
  if (approvedEnrollments.length === 0) {
    throw new HttpError(409, 'At least one School Personnel-approved class is required before an assessment can be created')
  }
  if (!feeSchedule) {
    throw new HttpError(404, 'A tuition and fee schedule is not configured for this program and period')
  }

  const units = approvedEnrollments.reduce(
    (total, enrollment) => total + Number(enrollment.units || 0),
    0
  )
  const assessment = calculateAssessment(
    units,
    feeSchedule.tuitionRateCents,
    feeSchedule.fixedFees,
    paymentPlanPercentages
  )
  return {
    ...assessment,
    studentUid: student.uid,
    enrollmentNumber: student.enrollmentNumber || '',
    studentName: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' '),
    programCode: student.programCode || '',
    programName: student.programName || student.programCode || '',
    yearLevel: Number(student.yearLevel || 1),
    periodKey,
    periodLabel,
    approvedEnrollments: approvedEnrollments.map((enrollment) => ({
      id: enrollment.id,
      subjectCode: enrollment.subjectCode,
      subjectTitle: enrollment.subjectTitle || enrollment.subjectCode,
      section: enrollment.section || '',
      schedule: enrollment.schedule || '',
      room: enrollment.room || '',
      instructor: enrollment.instructor || '',
      units: Number(enrollment.units || 0),
    })),
  }
}

// Public active courses list for /register
router.get('/programs', async (req, res) => {
  try {
    const snap = await db.collection('programs').get()
    const list = snap.docs
      .map((d) => ({ ...d.data(), id: d.id }))
      .filter((p) => normalizeStatus(p.status) !== 'INACTIVE')
      .map((p) => {
        const code = normalizeCourseKey(p.code || p.id)
        return { code, name: p.name || code, years: p.years || 4 }
      })
    list.sort((a, b) => a.code.localeCompare(b.code))
    res.json(list)
  } catch (err) {
    sendError(res, err)
  }
})

// Public registration for new enrollees (Freshman, Transferee, Shiftee)
router.post('/forgot-password', async (req, res) => {
  try {
    const email = readStudentEmail(req.body?.email)
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown')
      .trim()
      .toLowerCase()
    const retryAfterSeconds = forgotPasswordRateLimit(email, ip)
    if (retryAfterSeconds > 0) {
      res.set('Retry-After', String(retryAfterSeconds))
      res.set('Cache-Control', 'no-store')
      return res.status(429).json({
        error: `Too many password reset requests. Try again in ${retryAfterSeconds} seconds.`,
        retryAfterSeconds,
        field: 'email',
      })
    }

    try {
      const student = await getAuth().getUserByEmail(email)
      const role = student.customClaims?.role
      if (!student.disabled && role === 'student') {
        try {
          const resetResponse = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                requestType: 'PASSWORD_RESET',
                email,
              }),
            }
          )
          if (!resetResponse.ok) {
            const resetResult = await resetResponse.text()
            console.error('Firebase password reset email request failed:', resetResult)
          }
        } catch (resetError) {
          console.error('Could not request a Firebase password reset email:', resetError)
        }
      }
    } catch (error) {
      if (error.code !== 'auth/user-not-found' && !(error instanceof HttpError)) {
        console.error('Could not verify the student account for password reset:', error)
      }
    }

    res.set('Cache-Control', 'no-store')
    res.json({
      ok: true,
      message: 'If an account exists for this personal email, password reset instructions have been sent.',
    })
  } catch (err) {
    sendError(res, err, { authErrors: studentAuthErrors })
  }
})

router.post('/register/check', async (req, res) => {
  try {
    const firstName = readFirstName(req.body.firstName)
    const middleName = readMiddleName(req.body.middleName)
    const lastName = readLastName(req.body.lastName)
    const email = readStudentEmail(req.body.email)

    const auth = getAuth()
    try {
      await auth.getUserByEmail(email)
      throw new HttpError(409, 'This email is already in use. Please log in or use another email address.', 'email')
    } catch (err) {
      if (err instanceof HttpError) throw err
      if (err.code !== 'auth/user-not-found') throw err
    }

    const nameIndexStatus = await db.collection('systemSettings').doc('studentNameIndex').get()
    if (!nameIndexStatus.exists || nameIndexStatus.data()?.ready !== true) {
      throw new Error('Student name index is not ready for registration checks')
    }

    const nameRef = db.collection('studentNameIndex').doc(studentNameKey(firstName, middleName, lastName))
    if (await hasActiveNameReservation(nameRef, auth)) {
      throw new HttpError(
        409,
        'A student profile with this first, middle, and last name already exists. Check the name or contact admissions.'
      )
    }

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, { authErrors: studentAuthErrors })
  }
})

router.post('/register', async (req, res) => {
  let createdUser
  let nameReserved = false
  let nameReservationRef
  try {
    const firstName = readFirstName(req.body.firstName)
    const middleName = readMiddleName(req.body.middleName)
    const lastName = readLastName(req.body.lastName)
    const email = readStudentEmail(req.body.email)
    const password = readPassword(req.body.password)
    const programCode = readCourseCode(req.body.programCode, { field: 'programCode' })
    const enrollmentType = squash(req.body.enrollmentType).toUpperCase()
    if (enrollmentType !== 'NEW') {
      throw new HttpError(
        400,
        'Existing students should log in with the account provided by the school',
        'enrollmentType'
      )
    }
    const admitType = squash(req.body.admitType).toUpperCase()
    const applicantType = ADMIT_TYPE_MAP[admitType]
    const requestedYearLevel = Number(req.body.yearLevel)
    const yearLevel = applicantType === 'FRESHMAN' ? 1 : requestedYearLevel
    const contactNumber = readMobile(req.body.contactNumber)
    if (!applicantType) {
      throw new HttpError(400, 'Select an admit type: New Enrollee (Freshman), Shiftee, or Transferee', 'admitType')
    }
    const classificationStatus =
      applicantType === 'FRESHMAN' ? 'PENDING_REVIEW' : 'PENDING_CREDENTIALS'
    if (!Number.isInteger(yearLevel) || yearLevel < 1 || yearLevel > 6) {
      throw new HttpError(400, 'Select a valid year level', 'yearLevel')
    }

    const nameIndexStatus = await db.collection('systemSettings').doc('studentNameIndex').get()
    if (!nameIndexStatus.exists || nameIndexStatus.data()?.ready !== true) {
      throw new Error('Student name index is not ready for registration')
    }

    nameReservationRef = db
      .collection('studentNameIndex')
      .doc(studentNameKey(firstName, middleName, lastName))
    if (await hasActiveNameReservation(nameReservationRef, getAuth())) {
      throw new HttpError(
        409,
        'A student profile with this first, middle, and last name already exists. Check the name or contact admissions.'
      )
    }

    const programsSnapshot = await db.collection('programs').get()
    const programDocument = findCourseDocumentByCode(programsSnapshot, programCode)
    if (!programDocument || normalizeStatus(programDocument.data().status) === 'INACTIVE') {
      throw new HttpError(400, 'Selected course is not available for enrollment', 'programCode')
    }
    const programYears = Number(programDocument.data().years || 4)
    if (yearLevel > programYears) {
      throw new HttpError(400, `Year level must be between 1 and ${programYears} for the selected program`, 'yearLevel')
    }

    const auth = getAuth()
    createdUser = await auth.createUser({
      email,
      password,
      displayName: [firstName, middleName, lastName].filter(Boolean).join(' '),
      emailVerified: false,
    })
    await auth.setCustomUserClaims(createdUser.uid, { role: 'student' })

    await db.runTransaction(async (tx) => {
      const existingName = await tx.get(nameReservationRef)
      if (existingName.exists) {
        throw new HttpError(
          409,
          'A student profile with this first, middle, and last name already exists. Check the name or contact admissions.'
        )
      }
      tx.create(nameReservationRef, { uid: createdUser.uid, createdAt: new Date() })
    })
    nameReserved = true

    const year = Number(toPHDate().slice(0, 4))
    const seq = await nextSequence(`enrollments_${year}`)
    const enrollmentNumber = `ENR-${year}-${String(seq).padStart(4, '0')}`
    const enrollmentDeadline = endOfDayPHIso()
    const now = new Date()

    await db.collection('users').doc(createdUser.uid).set({
      uid: createdUser.uid,
      role: 'student',
      enrollmentNumber,
      enrollmentDeadline,
      studentNumber: null,
      email,
      personalEmail: email,
      emailVerified: false,
      lifecycleStatus: 'APPLICANT_PENDING_VERIFICATION',
      enrollmentType,
      admitType,
      firstName,
      middleName,
      lastName,
      programCode,
      programName: programDocument.data().name || programCode,
      applicantType,
      studentType: 'PENDING',
      classificationStatus,
      yearLevel,
      contactNumber,
      verificationEmailWindowStartedAt: now.getTime(),
      verificationEmailLastSentAt: now.getTime(),
      verificationEmailRequestCount: 1,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    })

    res.status(201).json({
      ok: true,
      uid: createdUser.uid,
      enrollmentNumber,
      enrollmentDeadline,
      studentType: 'PENDING',
      classificationStatus,
    })
  } catch (err) {
    if (createdUser && nameReserved && nameReservationRef) {
      try {
        await db.runTransaction(async (tx) => {
          const reservation = await tx.get(nameReservationRef)
          if (reservation.exists && reservation.data().uid === createdUser.uid) {
            tx.delete(nameReservationRef)
          }
        })
      } catch (cleanupError) {
        console.error('Could not release student name reservation:', cleanupError)
      }
    }
    if (createdUser) {
      await getAuth().deleteUser(createdUser.uid).catch((cleanupError) => {
        console.error('Could not remove incomplete student auth account:', cleanupError)
      })
    }
    sendError(res, err, { authErrors: studentAuthErrors })
  }
})

// Sync email verification status from Firebase Auth into Firestore
router.post('/me/verify-email-sync', requireRole('student'), async (req, res) => {
  try {
    const authUser = await getAuth().getUser(req.user.uid)
    const ref = db.collection('users').doc(req.user.uid)
    const snap = await ref.get()
    if (!snap.exists) throw new HttpError(404, 'Student record not found')

    const data = snap.data()
    const verified = Boolean(authUser.emailVerified)
    const verifiedEmail = String(authUser.email || '').trim().toLowerCase()
    const nextLifecycle =
      data.lifecycleStatus === 'CONVERTED_TO_STUDENT'
        ? 'CONVERTED_TO_STUDENT'
        : verified
          ? 'APPLICANT_VERIFIED'
          : 'APPLICANT_PENDING_VERIFICATION'

    const profileUpdate = {
      emailVerified: verified,
      lifecycleStatus: nextLifecycle,
      updatedAt: new Date(),
    }
    if (verified && data.pendingRegistrationEmail) {
      if (String(data.pendingRegistrationEmail).trim().toLowerCase() === verifiedEmail) {
        profileUpdate.email = authUser.email
        profileUpdate.personalEmail = authUser.email
      }
      profileUpdate.pendingRegistrationEmail = ''
    }
    await ref.update(profileUpdate)

    res.json({
      ok: true,
      emailVerified: verified,
      lifecycleStatus: nextLifecycle,
      email: profileUpdate.email || data.email || '',
    })
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/me/registration-email-change', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const email = readStudentEmail(req.body?.email)
    const auth = getAuth()
    const authUser = await auth.getUser(uid)

    if (email === String(authUser.email || '').trim().toLowerCase()) {
      throw new HttpError(400, 'Enter a different email address.')
    }

    try {
      const existingUser = await auth.getUserByEmail(email)
      if (existingUser.uid !== uid) {
        throw new HttpError(409, 'This email address is already associated with an account.', 'email')
      }
    } catch (error) {
      if (error instanceof HttpError) throw error
      if (error.code !== 'auth/user-not-found') throw error
    }

    const userRef = db.collection('users').doc(uid)
    const now = Date.now()
    const result = await db.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(userRef)
      if (!userSnapshot.exists) throw new HttpError(404, 'Student record not found.')
      const profile = userSnapshot.data()
      const restriction = getRegistrationEmailChangeRestriction(profile, authUser, now)
      if (restriction) throw new HttpError(restriction.status, restriction.message)
      if (email === String(profile.email || '').trim().toLowerCase()) {
        throw new HttpError(400, 'Enter a different email address.')
      }

      const windowStartedAt =
        profile.verificationEmailWindowStartedAt === undefined
          ? 0
          : Number(profile.verificationEmailWindowStartedAt)
      const lastSentAt =
        profile.verificationEmailLastSentAt === undefined
          ? 0
          : Number(profile.verificationEmailLastSentAt)
      const currentCount =
        profile.verificationEmailRequestCount === undefined
          ? 0
          : Number(profile.verificationEmailRequestCount)
      if (
        !Number.isSafeInteger(windowStartedAt) ||
        windowStartedAt < 0 ||
        !Number.isSafeInteger(lastSentAt) ||
        lastSentAt < 0 ||
        !Number.isSafeInteger(currentCount) ||
        currentCount < 0
      ) {
        throw new HttpError(503, 'Verification requests could not be validated. Please try again later.')
      }
      const windowExpired = now - windowStartedAt >= VERIFICATION_EMAIL_WINDOW_MS
      const requestCount = windowExpired ? 0 : currentCount

      if (lastSentAt && now - lastSentAt < VERIFICATION_EMAIL_COOLDOWN_MS) {
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil(
            (VERIFICATION_EMAIL_COOLDOWN_MS - (now - lastSentAt)) / 1000
          ),
        }
      }
      if (requestCount >= MAX_VERIFICATION_EMAILS_PER_WINDOW) {
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil(
            (VERIFICATION_EMAIL_WINDOW_MS - (now - windowStartedAt)) / 1000
          ),
        }
      }

      transaction.update(userRef, {
        pendingRegistrationEmail: email,
        verificationEmailWindowStartedAt: windowExpired ? now : windowStartedAt,
        verificationEmailLastSentAt: now,
        verificationEmailRequestCount: requestCount + 1,
        updatedAt: new Date(now),
      })
      return { allowed: true }
    })

    if (!result.allowed) {
      return res.status(HTTP.CONFLICT).json({
        error: 'Please wait before requesting another verification email.',
        retryAfterSeconds: result.retryAfterSeconds,
      })
    }
    return res.json({
      ok: true,
      email,
      cooldownSeconds: VERIFICATION_EMAIL_COOLDOWN_MS / 1000,
    })
  } catch (err) {
    sendError(res, err, { authErrors: studentAuthErrors })
  }
})

router.post('/me/verification-email-request', requireRole('student'), async (req, res) => {
  try {
    const ref = db.collection('users').doc(req.user.uid)
    const now = Date.now()
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) throw new HttpError(404, 'Student record not found')
      if (snap.data().emailVerified) {
        throw new HttpError(409, 'This email address is already verified')
      }

      const data = snap.data()
      const windowStartedAt = Number(data.verificationEmailWindowStartedAt || 0)
      const lastSentAt = Number(data.verificationEmailLastSentAt || 0)
      const currentCount = Number(data.verificationEmailRequestCount || 0)
      const windowExpired = now - windowStartedAt >= VERIFICATION_EMAIL_WINDOW_MS
      const requestCount = windowExpired ? 0 : currentCount

      if (lastSentAt && now - lastSentAt < VERIFICATION_EMAIL_COOLDOWN_MS) {
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil((VERIFICATION_EMAIL_COOLDOWN_MS - (now - lastSentAt)) / 1000),
        }
      }
      if (requestCount >= MAX_VERIFICATION_EMAILS_PER_WINDOW) {
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil((VERIFICATION_EMAIL_WINDOW_MS - (now - windowStartedAt)) / 1000),
        }
      }

      tx.update(ref, {
        verificationEmailWindowStartedAt: windowExpired ? now : windowStartedAt,
        verificationEmailLastSentAt: now,
        verificationEmailRequestCount: requestCount + 1,
      })
      return { allowed: true }
    })

    if (!result.allowed) {
      return res.status(HTTP.CONFLICT).json({
        error: 'Please wait before requesting another verification email.',
        retryAfterSeconds: result.retryAfterSeconds,
      })
    }
    res.json({ ok: true, cooldownSeconds: VERIFICATION_EMAIL_COOLDOWN_MS / 1000 })
  } catch (err) {
    sendError(res, err)
  }
})

// Save self-inputted prior grades (raw percentage -> 1.00-5.00, UNVERIFIED until School Personnel check)
router.post('/me/grades', requireRole('student'), async (req, res) => {
  try {
    if (!isStudentChecklistMutationAllowed('SAVE_GRADE')) {
      throw new HttpError(403, 'Student grade entry is not available')
    }
    const rawList = Array.isArray(req.body.grades) ? req.body.grades : [req.body]
    if (rawList.length === 0) {
      throw new HttpError(400, 'Enter at least one grade before saving')
    }
    if (rawList.length > MAX_GRADES_PER_REQUEST) {
      throw new HttpError(
        400,
        `You can save up to ${MAX_GRADES_PER_REQUEST} subject grades at a time to prevent accidental bulk entries`
      )
    }

    const parsed = rawList.map(normalizePriorGradeInput)
    const uniqueByCode = new Map()
    for (const entry of parsed) {
      uniqueByCode.set(entry.subjectCode, entry)
    }

    const uid = req.user.uid
    const authUser = await getAuth().getUser(uid)
    if (!authUser.emailVerified) {
      throw new HttpError(403, 'Verify your email address before entering grades')
    }
    const now = new Date()
    const saved = await db.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(db.collection('users').doc(uid))
      if (!userSnapshot.exists || userSnapshot.data().role !== 'student') {
        throw new HttpError(404, 'Student profile not found')
      }

      const student = userSnapshot.data()
      assertStudentChecklistAccess(student, true)
      const [periodsSnapshot, curriculumSnapshot, existingSnapshot] = await Promise.all([
        transaction.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
        curriculumSnapshotForProgram(db, student.programCode, transaction),
        transaction.get(db.collection('studentGrades').where('studentUid', '==', uid)),
      ])
      const currentPeriod = periodsSnapshot.docs[0]
      const currentSemester = currentPeriod ? Number(currentPeriod.data().semester) || 0 : 0
      const yearLevel = Number(student.yearLevel || 1)
      const eligibleCodes = new Set(
        priorCurriculumItems(curriculumItemsOf(curriculumSnapshot), yearLevel, currentSemester)
          .map((item) => normalizeCourseKey(item.subjectCode))
      )
      if (eligibleCodes.size === 0) {
        throw new HttpError(409, 'Your program has no prior-term subjects available for checklist updates')
      }

      const existingByCode = recordsBySubject(existingSnapshot)
      let totalAfterSave = existingByCode.size
      for (const code of uniqueByCode.keys()) {
        if (!eligibleCodes.has(normalizeCourseKey(code))) {
          throw new HttpError(400, `${code} is not in your prior-term checklist`, 'subjectCode')
        }
        const previous = existingByCode.get(normalizeCourseKey(code))
        if (previous?.status === 'VERIFIED') {
          throw new HttpError(409, `${code} is already verified by School Personnel and cannot be changed`)
        }
        if (!previous) totalAfterSave += 1
      }
      if (totalAfterSave > MAX_SELF_REPORTED_GRADES) {
        throw new HttpError(
          400,
          `You can keep at most ${MAX_SELF_REPORTED_GRADES} self-reported subject grades on your record`
        )
      }

      const records = []
      for (const entry of uniqueByCode.values()) {
        const previous = existingByCode.get(normalizeCourseKey(entry.subjectCode))
        const record = {
          studentUid: uid,
          subjectCode: entry.subjectCode,
          rawGrade: entry.rawGrade,
          grade: entry.grade,
          passed: entry.passed,
          status: 'UNVERIFIED',
          checklistStatus: 'GRADE_REPORTED',
          source: 'STUDENT_SELF_INPUT',
          createdAt: previous?.createdAt || now,
          updatedAt: now,
        }
        transaction.set(
          db.collection('studentGrades').doc(`${uid}__${entry.subjectCode}`),
          record,
          { merge: true }
        )
        records.push(record)
      }
      return records
    })
    res.json({ ok: true, count: saved.length, grades: saved })
  } catch (err) {
    sendError(res, err)
  }
})

router.put('/me/checklist/:subjectCode', requireRole('student'), async (req, res) => {
  try {
    if (!isStudentChecklistMutationAllowed('MARK_NOT_TAKEN')) {
      throw new HttpError(403, 'Student checklist updates are not available')
    }
    const subjectCode = readSubjectCode(req.params.subjectCode, { field: 'subjectCode' })
    if (String(req.body?.status || '').toUpperCase() !== 'NOT_TAKEN') {
      throw new HttpError(400, 'Choose Not Taken for this checklist item.', 'status')
    }

    const uid = req.user.uid
    const authUser = await getAuth().getUser(uid)
    if (!authUser.emailVerified) {
      throw new HttpError(403, 'Verify your email address before updating the curriculum checklist')
    }
    const now = new Date()

    const result = await db.runTransaction(async (transaction) => {
      const userRef = db.collection('users').doc(uid)
      const userSnapshot = await transaction.get(userRef)
      if (!userSnapshot.exists || userSnapshot.data().role !== 'student') {
        throw new HttpError(404, 'Student profile not found')
      }
      const student = userSnapshot.data()
      assertStudentChecklistAccess(student, true)

      const [periodsSnapshot, curriculumSnapshot, gradeSnapshot] = await Promise.all([
        transaction.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
        curriculumSnapshotForProgram(db, student.programCode, transaction),
        transaction.get(db.collection('studentGrades').doc(`${uid}__${subjectCode}`)),
      ])
      const currentPeriod = periodsSnapshot.docs[0]
      const currentSemester = currentPeriod ? Number(currentPeriod.data().semester) : 0
      const curriculumItem = priorCurriculumItems(
        curriculumItemsOf(curriculumSnapshot),
        Number(student.yearLevel || 1),
        currentSemester
      ).find(
        (item) => normalizeCourseKey(item.subjectCode) === normalizeCourseKey(subjectCode)
      )
      if (!curriculumItem) {
        throw new HttpError(400, `${subjectCode} is not in your prior-term checklist`, 'subjectCode')
      }
      if (gradeSnapshot.exists && gradeSnapshot.data().status === 'VERIFIED') {
        throw new HttpError(409, 'A School Personnel-verified grade cannot be changed to Not Taken')
      }

      const record = {
        studentUid: uid,
        subjectCode: curriculumItem.subjectCode,
        rawGrade: null,
        grade: null,
        passed: false,
        status: 'NOT_TAKEN',
        checklistStatus: 'NOT_TAKEN',
        source: 'STUDENT_SELF_INPUT',
        createdAt: gradeSnapshot.exists ? gradeSnapshot.data().createdAt || now : now,
        updatedAt: now,
      }
      transaction.set(
        db.collection('studentGrades').doc(`${uid}__${curriculumItem.subjectCode}`),
        record,
        { merge: true }
      )
      return record
    })

    res.json({ ok: true, checklistEntry: result })
  } catch (err) {
    sendError(res, err)
  }
})

// Checklist entries are retained so students can fill up and edit prior-term records.
router.delete('/me/grades/:subjectCode', requireRole('student'), async (req, res) => {
  try {
    throw new HttpError(
      403,
      'Student checklist entries cannot be deleted. Update the prior-term checklist instead.'
    )
  } catch (err) {
    sendError(res, err)
  }
})

// Load student profile, current period, prior grades, curriculum, and offerings
router.get('/me', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const now = new Date()

    const [userSnap, periodsSnap, subjectsSnap, enrollmentsSnap, priorGradesSnap, authUser] =
      await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('academicPeriods').where('isCurrent', '==', true).get(),
        db.collection('subjects').get(),
        db.collection('enrollments').where('studentUid', '==', uid).get(),
        db.collection('studentGrades').where('studentUid', '==', uid).get(),
        getAuth().getUser(uid),
      ])

    if (!userSnap.exists || userSnap.data().role !== 'student') {
      throw new HttpError(404, 'Student profile not found')
    }
    const rawProfile = userSnap.data()
    const emailVerified = Boolean(authUser.emailVerified)
    const verificationWindowStartedAt = Number(rawProfile.verificationEmailWindowStartedAt || 0)
    const verificationLastSentAt = Number(rawProfile.verificationEmailLastSentAt || 0)
    const verificationRequestCount = Number(rawProfile.verificationEmailRequestCount || 0)
    let verificationResendAfterMs = Math.max(
      0,
      verificationLastSentAt + VERIFICATION_EMAIL_COOLDOWN_MS - now.getTime()
    )
    if (verificationRequestCount >= MAX_VERIFICATION_EMAILS_PER_WINDOW) {
      verificationResendAfterMs = Math.max(
        verificationResendAfterMs,
        verificationWindowStartedAt + VERIFICATION_EMAIL_WINDOW_MS - now.getTime()
      )
    }

    const currentDoc = periodsSnap.docs[0] || null
    const currentPeriodData = currentDoc ? currentDoc.data() : null
    const enrollmentOpen = currentPeriodData ? isEnrollmentOpen(currentPeriodData, now) : false

    const currentPeriod = currentDoc
      ? {
          id: currentDoc.id,
          periodKey: currentDoc.id,
          label: periodLabelOf(currentDoc),
          academicYear: currentPeriodData.academicYear || '',
          semester: Number(currentPeriodData.semester) || 0,
          enrollmentOpen,
          enrollmentStart: currentPeriodData.enrollmentStart || null,
          enrollmentEnd: currentPeriodData.enrollmentEnd || null,
        }
      : null

    const subjectMap = subjectRecordMap(subjectsSnap)

    const [
      currSnap,
      offSnap,
      cashierHandoffSnap,
      assessmentSnap,
      paymentSnap,
      rafSnap,
      facultySnap,
    ] = await Promise.all([
      rawProfile.programCode
        ? curriculumSnapshotForProgram(db, rawProfile.programCode)
        : Promise.resolve(null),
      currentPeriod
        ? db.collection('offerings').where('periodKey', '==', currentPeriod.periodKey).get()
        : Promise.resolve({ docs: [] }),
      currentPeriod
        ? db
            .collection(CASHIER_HANDOFF_COLLECTION)
            .doc(cashierHandoffDocumentId(uid, currentPeriod.periodKey))
            .get()
        : Promise.resolve(null),
      currentPeriod
        ? db.collection('studentAssessments').doc(`${uid}__${currentPeriod.periodKey}`).get()
        : Promise.resolve(null),
      currentPeriod
        ? db.collection('studentPayments').doc(`${uid}__${currentPeriod.periodKey}`).get()
        : Promise.resolve(null),
      currentPeriod
        ? db.collection('rafRecords').doc(`${uid}__${currentPeriod.periodKey}`).get()
        : Promise.resolve(null),
      currentPeriod
        ? db.collection('users').where('role', '==', 'faculty').get()
        : Promise.resolve({ docs: [] }),
    ])
    const resolveInstructorName = createOfferingInstructorNameResolver(
      facultySnap.docs.map((document) => ({ id: document.id, ...document.data() }))
    )
    const rafReleased =
      cashierHandoffSnap?.exists &&
      cashierHandoffSnap.data().status === 'PAID' &&
      rafSnap?.exists &&
      rafSnap.data().status === 'GENERATED' &&
      paymentSnap?.exists &&
      paymentSnap.data().status === 'PAID'
    const rawCurrItems = curriculumItemsOf(currSnap).map((item) => ({
      ...item,
      subjectCode: canonicalSubjectCode(subjectMap, item.subjectCode),
    }))

    const allEnrollments = enrollmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    const effectiveGrades = buildEffectiveGrades(allEnrollments, priorGradesSnap.docs)
    const checklistRecords = recordsBySubject(priorGradesSnap)
    const yearLevel = Number(rawProfile.yearLevel || 1)
    const currentSemester = currentPeriod?.semester || 0
    const historicalChecklistComplete = isPriorChecklistComplete(
      rawCurrItems,
      checklistRecords,
      yearLevel,
      currentSemester
    )
    const historicalGradeReviewPending = hasPendingPriorGradeReviews(
      rawCurrItems,
      checklistRecords,
      yearLevel,
      currentSemester
    )

    const currentEnrollments = currentPeriod
      ? allEnrollments.filter((e) => e.periodKey === currentPeriod.periodKey)
      : []
    const activeSubjectCodes = new Set(
      currentEnrollments
        .filter((e) => !['DROPPED', 'REJECTED'].includes(e.status))
        .map((e) => canonicalSubjectCode(subjectMap, e.subjectCode))
    )

    const curriculumThroughCurrentTerm = rawCurrItems
      .filter((item) => isCurriculumItemThroughTerm(item, yearLevel, currentSemester))
      .map((item) => {
        const subjectCode = normalizeCourseKey(item.subjectCode)
        const subject = subjectMap.get(subjectCode)
        const subjectUnits = readSubjectUnits(subject)
        const record = checklistRecords.get(subjectCode)
        const verifiedGrade = effectiveGrades.get(subjectCode)
        const isPassed =
          verifiedGrade !== undefined && verifiedGrade.grade >= 1.0 && verifiedGrade.grade <= 3.0
        const isCurrent = activeSubjectCodes.has(subjectCode)
        const status = isPassed
          ? 'PASSED'
          : record?.status === 'NOT_TAKEN'
            ? 'NOT_TAKEN'
            : record?.status === 'UNVERIFIED'
              ? 'GRADE_REVIEW_PENDING'
              : record?.status === 'REJECTED'
                ? 'GRADE_REJECTED'
                : verifiedGrade
                  ? 'FAILED'
                  : isCurrent
                    ? 'ENROLLED'
                    : 'NOT_MARKED'
        return {
          subjectCode,
          subjectTitle: subject?.title || subjectCode,
          units: subjectUnits ?? 0,
          unitsAvailable: subjectUnits !== null,
          year: Number(item.year) || 1,
          semester: Number(item.semester) || 1,
          prerequisites: subject?.prerequisites || [],
          status,
          checklistStatus: checklistEntryState(record),
          grade: verifiedGrade?.grade ?? (record?.status === 'UNVERIFIED' ? record.grade : null),
          rawGrade: record?.rawGrade ?? verifiedGrade?.rawGrade ?? null,
          gradeSource: record?.source || verifiedGrade?.source || null,
          verificationStatus: record?.status || verifiedGrade?.verificationStatus || null,
          gradeEntryAllowed: true,
        }
      })
      .sort(
        (a, b) =>
          a.year - b.year ||
          a.semester - b.semester ||
          a.subjectCode.localeCompare(b.subjectCode)
      )
    const curriculum = curriculumThroughCurrentTerm.filter((item) =>
      isPriorCurriculumItem(item, yearLevel, currentSemester)
    )

    const curriculumPlacements = new Map(
      rawCurrItems.map((item) => [normalizeCourseKey(item.subjectCode), item])
    )
    const eligiblePlacements = new Set(
      curriculumThroughCurrentTerm
        .filter((item) => item.semester === currentSemester)
        .filter((item) =>
          String(rawProfile.studentType || '').toUpperCase() === 'IRREGULAR'
            ? item.year <= yearLevel
            : item.year === yearLevel
        )
        .map((item) => item.subjectCode)
    )
    const batchCurriculum = requiredBatchCurriculumItems(
      rawCurrItems,
      yearLevel,
      currentSemester,
      activeSubjectCodes,
      effectiveGrades
    ).map((item) => {
      const subjectCode = normalizeCourseKey(item.subjectCode)
      const subject = subjectMap.get(subjectCode)
      const subjectUnits = readSubjectUnits(subject)
      return {
        subjectCode,
        subjectTitle: subject?.title || subjectCode,
        units: subjectUnits ?? 0,
        unitsAvailable: subjectUnits !== null,
        year: Number(item.year),
        semester: Number(item.semester),
      }
    })
    const hasBatchCurriculumPlacements = Boolean(
      currentPeriod &&
      rawCurrItems.some(
        (item) =>
          Number(item.year) === yearLevel &&
          Number(item.semester) === currentSemester
      )
    )

    const offeringMatchDiagnostics = {
      periodOfferings: offSnap.docs.length,
      missingSubjectCatalogRecord: 0,
      noProgramCurriculumPlacement: 0,
      outsideStudentYearOrSemester: 0,
      missingBatchIdentifier: 0,
      missingUnitValue: 0,
      included: 0,
      samples: [],
    }
    const offerings = offSnap.docs
      .map((d) => {
        const o = d.data()
        const catalogSubject = subjectMap.get(normalizeCourseKey(o.subjectCode))
        if (!catalogSubject) offeringMatchDiagnostics.missingSubjectCatalogRecord += 1
        const subjectCode = canonicalSubjectCode(subjectMap, o.subjectCode)
        const subj = catalogSubject || subjectMap.get(subjectCode)
        const placement = curriculumPlacements.get(subjectCode)
        let excludedReason = ''
        if (!placement) {
          offeringMatchDiagnostics.noProgramCurriculumPlacement += 1
          excludedReason = 'no-program-curriculum-placement'
        } else if (!eligiblePlacements.has(subjectCode)) {
          offeringMatchDiagnostics.outsideStudentYearOrSemester += 1
          excludedReason = 'outside-student-year-or-semester'
        }
        if (excludedReason) {
          if (offeringMatchDiagnostics.samples.length < 10) {
            offeringMatchDiagnostics.samples.push({
              reason: excludedReason,
              subjectCode: o.subjectCode || '',
              canonicalSubjectCode: subjectCode,
              sectionCode: normalizeOfferingBatchCode(o),
              programCode: o.programCode || o.courseCode || o.curriculumCode || null,
              curriculumId: o.curriculumId || null,
              year: o.yearLevel ?? o.year ?? o.curriculumYear ?? null,
              semester: o.semester ?? o.curriculumSemester ?? null,
            })
          }
          return null
        }
        const prereqs = subj?.prerequisites || []
        const missingPrereqs = []

        for (const p of prereqs) {
          const rec = effectiveGrades.get(normalizeCourseKey(p.code))
          const required = Number(p.minGrade ?? 3.0)
          if (!rec || rec.grade < 1.0 || rec.grade > required) {
            missingPrereqs.push(`${p.code} (${required.toFixed(2)} or better)`)
          }
        }

        const selfRec = effectiveGrades.get(subjectCode)
        const alreadyPassed = Boolean(selfRec && selfRec.grade >= 1.0 && selfRec.grade <= 3.0)
        const alreadyEnrolled = activeSubjectCodes.has(subjectCode)
        const isFull = (o.enrolledCount ?? 0) >= (o.maxSlots ?? 40)
        const isClosed = normalizeStatus(o.status, 'OPEN') === 'CLOSED'

        let eligibility = 'ELIGIBLE'
        let blockReason = ''
        if (!enrollmentOpen) {
          eligibility = 'CLOSED'
          blockReason = 'Enrollment is closed'
        } else if (alreadyPassed) {
          eligibility = 'PASSED'
          blockReason = 'Already passed'
        } else if (alreadyEnrolled) {
          eligibility = 'ENROLLED'
          blockReason = 'Already in your current load'
        } else if (!isSubjectActiveForEnrollment(subj)) {
          eligibility = 'CLOSED'
          blockReason = 'Subject inactive'
        } else if (isClosed) {
          eligibility = 'CLOSED'
          blockReason = 'Section closed'
        } else if (isFull) {
          eligibility = 'FULL'
          blockReason = 'No slots left'
        } else if (missingPrereqs.length > 0) {
          eligibility = 'PREREQ'
          blockReason = 'Needs ' + missingPrereqs.join(', ')
        }

        const sectionCode = normalizeOfferingBatchCode(o)
        const units = readSubjectUnits(subj) ?? readSubjectUnits(o)
        offeringMatchDiagnostics.included += 1
        if (!sectionCode) offeringMatchDiagnostics.missingBatchIdentifier += 1
        if (units === null) offeringMatchDiagnostics.missingUnitValue += 1
        return {
          id: d.id,
          periodKey: o.periodKey,
          periodLabel: o.periodLabel || currentPeriod.label,
          subjectCode,
          subjectTitle: subj?.title || subjectCode,
          units: units ?? 0,
          unitsAvailable: units !== null,
          section: sectionCode,
          batchCode: sectionCode,
          sectionCode,
          curriculumYear: Number(placement.year),
          curriculumSemester: Number(placement.semester),
          instructor: resolveInstructorName(o),
          schedule: o.schedule || '',
          room: o.room || '',
          scheduleSlots: Array.isArray(o.scheduleSlots) ? o.scheduleSlots : [],
          maxSlots: o.maxSlots ?? 40,
          enrolledCount: o.enrolledCount ?? 0,
          inCurriculum: true,
          eligibility,
          blockReason,
          usesUnverifiedPrereq: false,
        }
      })
      .filter(Boolean)
      .sort(
        (a, b) =>
          a.subjectCode.localeCompare(b.subjectCode) || a.section.localeCompare(b.section)
      )

    if (
      offSnap.docs.length > 0 &&
      (
        offerings.length === 0 ||
        offeringMatchDiagnostics.missingBatchIdentifier > 0 ||
        offeringMatchDiagnostics.missingUnitValue > 0
      )
    ) {
      console.warn('[students/me] Current-period offerings did not fully match student curriculum', {
        periodKey: currentPeriod?.periodKey || null,
        programCode: rawProfile.programCode || '',
        studentType: rawProfile.studentType || '',
        yearLevel,
        semester: currentSemester,
        ...offeringMatchDiagnostics,
      })
    }

    const priorGrades = priorGradesSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => String(a.subjectCode || '').localeCompare(String(b.subjectCode || '')))

    res.set('Cache-Control', 'no-store')
    res.json({
      profile: {
        uid: rawProfile.uid,
        enrollmentNumber: rawProfile.enrollmentNumber || '',
        enrollmentDeadline: rawProfile.enrollmentDeadline || null,
        studentNumber: rawProfile.studentNumber || null,
        firstName: rawProfile.firstName || '',
        middleName: rawProfile.middleName || '',
        lastName: rawProfile.lastName || '',
        email: rawProfile.email || '',
        pendingEmailChange: rawProfile.pendingRegistrationEmail || '',
        verificationResendAfterSeconds: Math.ceil(verificationResendAfterMs / 1000),
        personalEmail: rawProfile.personalEmail || rawProfile.email || '',
        emailVerified,
        lifecycleStatus:
          rawProfile.lifecycleStatus === 'CONVERTED_TO_STUDENT'
            ? 'CONVERTED_TO_STUDENT'
            : emailVerified
              ? 'APPLICANT_VERIFIED'
              : 'APPLICANT_PENDING_VERIFICATION',
        programCode: rawProfile.programCode || '',
        programName: rawProfile.programName || '',
        enrollmentType: rawProfile.enrollmentType || '',
        isNewApplicant:
          String(rawProfile.enrollmentType || '').toUpperCase() === 'NEW' ||
          (String(rawProfile.lifecycleStatus || '').startsWith('APPLICANT_') &&
            ['FRESHMAN', 'TRANSFEREE', 'SHIFTEE'].includes(String(rawProfile.applicantType || '').toUpperCase())),
        admitType: rawProfile.admitType || '',
        applicantType: rawProfile.applicantType || 'FRESHMAN',
        studentType: rawProfile.studentType || 'REGULAR',
        classificationStatus: rawProfile.classificationStatus || 'ASSIGNED',
        academicCreditedUnits: rawProfile.academicCreditedUnits ?? null,
        academicCredentialsReceived: rawProfile.academicCredentialsReceived === true,
        documentSubmissionStatus: rawProfile.documentSubmissionStatus || 'NOT_REQUESTED',
        documentStatuses: rawProfile.documentStatuses || {},
        curriculumAvailable: Boolean(currSnap?.exists && Array.isArray(currSnap.data().items)),
        followUpDeadlines: rawProfile.followUpDeadlines || {},
        yearLevel: rawProfile.yearLevel || 1,
        contactNumber: rawProfile.contactNumber || '',
        checklistComplete: historicalChecklistComplete,
        checklistGradeReviewPending: historicalGradeReviewPending,
        scheduleMode:
          String(rawProfile.studentType || '').toUpperCase() === 'IRREGULAR'
            ? 'SUBJECT_BASED'
            : 'BATCH',
      },
      currentPeriod,
      priorGrades,
      curriculum,
      batchCurriculum,
      hasBatchCurriculumPlacements,
      currentEnrollments,
      offerings,
      periodOfferingCount: offSnap.docs.length,
      paymentAssessment: assessmentSnap?.exists ? assessmentSnap.data() : null,
      enrollmentStatus: rafReleased ? 'OFFICIALLY_ENROLLED' : null,
      paymentSummary: rafReleased
        ? {
            amountCents: Number(paymentSnap.data().amountCents || 0),
            totalAssessmentCents: Number(paymentSnap.data().totalAssessmentCents || 0),
            cashierSelectedPlan:
              assessmentSnap?.data()?.cashierSelectedPlan || {
                id: paymentSnap.data().paymentPlanKey || '',
                label:
                  paymentSnap.data().paymentPlanLabel ||
                  paymentSnap.data().paymentPlanKey ||
                  '',
              },
            paymentPlanLabel:
              paymentSnap.data().paymentPlanLabel ||
              rafSnap.data().selectedPlan?.label ||
              paymentSnap.data().paymentPlanKey ||
              '',
            paymentMethod: paymentSnap.data().paymentMethod || '',
            receiptNumber: paymentSnap.data().receiptNumber || '',
            paidAt: paymentSnap.data().paidAt || null,
          }
        : null,
      cashierConfirmation: cashierHandoffSnap?.exists
        ? cashierHandoffSnap.data().status === 'READY' &&
          cashierHandoffSnap.data().paymentPlanKey
          ? {
              status: 'READY',
              code: cashierHandoffSnap.data().confirmationCode || '',
              paymentPlanKey: cashierHandoffSnap.data().paymentPlanKey,
            }
          : {
              status:
                cashierHandoffSnap.data().status === 'READY'
                  ? 'PENDING_PAYMENT_PLAN'
                  : cashierHandoffSnap.data().status || 'INACTIVE',
              code: null,
            }
        : null,
    })
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/me/cashier-confirmation', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const cashierConfirmation = await db.runTransaction(async (transaction) => {
      const [userSnapshot, currentPeriodsSnapshot, enrollmentsSnapshot] = await Promise.all([
        transaction.get(db.collection('users').doc(uid)),
        transaction.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
        transaction.get(db.collection('enrollments').where('studentUid', '==', uid)),
      ])
      if (!userSnapshot.exists || userSnapshot.data().role !== 'student') {
        throw new HttpError(404, 'Student profile not found')
      }

      const currentPeriod = currentPeriodsSnapshot.docs[0]
      if (!currentPeriod) return null

      const periodEnrollments = enrollmentsSnapshot.docs
        .map((document) => ({ id: document.id, ...document.data() }))
        .filter((enrollment) => enrollment.periodKey === currentPeriod.id)
      const result = await synchronizeCashierHandoff(transaction, db, {
        studentUid: uid,
        periodKey: currentPeriod.id,
        enrollments: periodEnrollments,
      })

      return result.status === 'READY'
        ? { status: 'READY', code: result.code, paymentPlanKey: result.paymentPlanKey }
        : ['PENDING_FACULTY_REVIEW', 'PENDING_PAYMENT_PLAN', 'PAID'].includes(result.status)
          ? { status: result.status, code: null, paymentPlanKey: result.paymentPlanKey }
          : null
    })

    res.json({ cashierConfirmation })
  } catch (err) {
    sendError(res, err)
  }
})

router.get('/me/payment-assessment', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const [userSnapshot, periodsSnapshot, enrollmentsSnapshot, authUser] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('academicPeriods').where('isCurrent', '==', true).get(),
      db.collection('enrollments').where('studentUid', '==', uid).get(),
      getAuth().getUser(uid),
    ])
    if (!userSnapshot.exists || userSnapshot.data().role !== 'student') {
      throw new HttpError(404, 'Student profile not found')
    }
    if (!authUser.emailVerified) {
      throw new HttpError(403, 'Verify your email address before reviewing a payment assessment')
    }

    const currentPeriod = periodsSnapshot.docs[0]
    if (!currentPeriod) throw new HttpError(409, 'No active academic period is available')
    const student = { ...userSnapshot.data(), uid }
    if (!['REGULAR', 'IRREGULAR'].includes(String(student.studentType || '').toUpperCase())) {
      throw new HttpError(403, 'Complete academic classification before reviewing a payment assessment')
    }
    const periodEnrollments = enrollmentsSnapshot.docs
      .map((document) => ({ id: document.id, ...document.data() }))
      .filter((enrollment) => enrollment.periodKey === currentPeriod.id)
    const [feeScheduleSnapshot, handoffSnapshot, previousAssessmentSnapshot, currentPlanPercentages] = await Promise.all([
      db.collection('tuitionFeeSchedules').doc(`${currentPeriod.id}__${student.programCode}`).get(),
      db
        .collection(CASHIER_HANDOFF_COLLECTION)
        .doc(cashierHandoffDocumentId(uid, currentPeriod.id))
        .get(),
      db.collection('studentAssessments').doc(`${uid}__${currentPeriod.id}`).get(),
      loadPaymentPlanPercentages(db),
    ])
    if (
      handoffSnapshot.exists &&
      handoffSnapshot.data().status === 'PAID'
    ) {
      throw new HttpError(409, 'This enrollment has already been paid and completed')
    }

    const lockedPlanPercentages =
      handoffSnapshot.exists &&
      handoffSnapshot.data().paymentPlanKey &&
      previousAssessmentSnapshot.exists
        ? paymentPlanPercentagesFromAssessment(
            previousAssessmentSnapshot.data(),
            currentPlanPercentages
          )
        : currentPlanPercentages
    const assessment = buildApprovedLoadAssessment(
      student,
      currentPeriod.id,
      periodLabelOf(currentPeriod),
      periodEnrollments,
      feeScheduleSnapshot.exists ? feeScheduleSnapshot.data() : null,
      lockedPlanPercentages
    )
    const selectedPlanKey = handoffSnapshot.exists
      ? handoffSnapshot.data().paymentPlanKey || null
      : null
    res.json({
      assessment: {
        ...assessment,
        paymentMethod: handoffSnapshot.exists
          ? handoffSnapshot.data().paymentMethod || assessment.paymentMethod || 'CASH'
          : assessment.paymentMethod || 'CASH',
        selectedPlan: selectedPlanKey
          ? findPaymentOption(assessment, selectedPlanKey)
          : null,
      },
    })
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/me/payment-plan', requireRole('student'), async (req, res) => {
  try {
    const planId = String(req.body?.planId || '').trim().toUpperCase()
    const paymentMethod = String(req.body?.paymentMethod || '').trim().toUpperCase()
    if (!['LOW', 'HIGH'].includes(planId)) {
      throw new HttpError(400, 'Choose the Low or High down-payment option.', 'planId')
    }
    if (!['CASH', 'BANK_TRANSFER', 'EWALLET', 'CHECK'].includes(paymentMethod)) {
      throw new HttpError(400, 'Choose a valid payment method.', 'paymentMethod')
    }

    const uid = req.user.uid
    const authUser = await getAuth().getUser(uid)
    if (!authUser.emailVerified) {
      throw new HttpError(403, 'Verify your email address before selecting a payment plan')
    }
    const now = new Date()
    const result = await db.runTransaction(async (transaction) => {
      const [userSnapshot, periodsSnapshot, enrollmentsSnapshot] = await Promise.all([
        transaction.get(db.collection('users').doc(uid)),
        transaction.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
        transaction.get(db.collection('enrollments').where('studentUid', '==', uid)),
      ])
      if (!userSnapshot.exists || userSnapshot.data().role !== 'student') {
        throw new HttpError(404, 'Student profile not found')
      }

      const currentPeriod = periodsSnapshot.docs[0]
      if (!currentPeriod) throw new HttpError(409, 'No active academic period is available')
      const student = { ...userSnapshot.data(), uid }
      if (!['REGULAR', 'IRREGULAR'].includes(String(student.studentType || '').toUpperCase())) {
        throw new HttpError(403, 'Complete academic classification before choosing a payment plan')
      }
      const periodEnrollments = enrollmentsSnapshot.docs
        .map((document) => ({ id: document.id, ...document.data() }))
        .filter((enrollment) => enrollment.periodKey === currentPeriod.id)
      const handoffRef = db
        .collection(CASHIER_HANDOFF_COLLECTION)
        .doc(cashierHandoffDocumentId(uid, currentPeriod.id))
      const assessmentRef = db
        .collection('studentAssessments')
        .doc(`${uid}__${currentPeriod.id}`)
      const [feeScheduleSnapshot, handoffSnapshot, previousAssessmentSnapshot] = await Promise.all([
        transaction.get(
          db.collection('tuitionFeeSchedules').doc(`${currentPeriod.id}__${student.programCode}`)
        ),
        transaction.get(handoffRef),
        transaction.get(assessmentRef),
      ])
      const currentPlanPercentages = await loadPaymentPlanPercentages(db, transaction)
      if (handoffSnapshot.exists && handoffSnapshot.data().status === 'PAID') {
        throw new HttpError(409, 'This enrollment has already been paid and completed')
      }

      const assessment = buildApprovedLoadAssessment(
        student,
        currentPeriod.id,
        periodLabelOf(currentPeriod),
        periodEnrollments,
        feeScheduleSnapshot.exists ? feeScheduleSnapshot.data() : null,
        handoffSnapshot.exists &&
          handoffSnapshot.data().paymentPlanKey &&
          previousAssessmentSnapshot.exists
          ? paymentPlanPercentagesFromAssessment(
              previousAssessmentSnapshot.data(),
              currentPlanPercentages
            )
          : currentPlanPercentages
      )
      const selectedPlan = findPaymentOption(assessment, planId)
      if (!selectedPlan) throw new HttpError(400, 'Choose a valid payment plan.')

      const handoff = await synchronizeCashierHandoff(transaction, db, {
        studentUid: uid,
        periodKey: currentPeriod.id,
        enrollments: periodEnrollments,
        paymentPlanKey: selectedPlan.id,
        paymentMethod,
      })
      if (handoff.status !== 'READY') {
        throw new HttpError(409, 'Finish School Personnel review before displaying a Cashier confirmation code')
      }

      transaction.set(
        assessmentRef,
        {
          ...assessment,
          selectedPlan,
          paymentMethod,
          createdAt: previousAssessmentSnapshot.exists
            ? previousAssessmentSnapshot.data().createdAt || now
            : now,
          updatedAt: now,
        },
        { merge: true }
      )

      return {
        assessment: { ...assessment, selectedPlan },
        cashierConfirmation: {
          status: 'READY',
          code: handoff.code,
          paymentPlanKey: selectedPlan.id,
          paymentMethod,
        },
      }
    })
    res.json(result)
  } catch (err) {
    sendError(res, err)
  }
})

// Submit selected offerings for final School Personnel check (enforces current period + isEnrollmentOpen)
router.post('/me/enroll', requireRole('student'), async (req, res) => {
  try {
    const uid = req.user.uid
    const authUser = await getAuth().getUser(uid)
    if (!authUser.emailVerified) {
      throw new HttpError(403, 'Verify your email address before enrolling in classes')
    }

    const batchCode = readBatchCode(req.body.batchCode)
    const offeringIds = Array.isArray(req.body.offeringIds)
      ? [...new Set(req.body.offeringIds.map((id) => squash(id)).filter(Boolean))]
      : []

    if ((!batchCode && offeringIds.length === 0) || (batchCode && offeringIds.length > 0)) {
      throw new HttpError(400, 'Choose one batch or select subject offerings, not both')
    }
    if (offeringIds.length > 15) {
      throw new HttpError(400, 'You can enroll in at most 15 subjects at once')
    }

    const now = new Date()

    const enrolledCount = await db.runTransaction(async (t) => {
      const [userSnap, currentPeriodsSnap] = await Promise.all([
        t.get(db.collection('users').doc(uid)),
        t.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
      ])

      if (!userSnap.exists || userSnap.data().role !== 'student') {
        throw new HttpError(404, 'Student profile not found')
      }
      const student = userSnap.data()
      if (student.studentType !== 'REGULAR' && student.studentType !== 'IRREGULAR') {
        throw new HttpError(403, 'Your academic classification is pending School Personnel review')
      }
      if (student.studentType === 'REGULAR' && !batchCode) {
        throw new HttpError(400, 'Regular students must choose a batch schedule')
      }
      if (student.studentType === 'IRREGULAR' && batchCode) {
        throw new HttpError(400, 'Subject-based students must select individual offerings')
      }
      if (
        (String(student.enrollmentType || '').toUpperCase() === 'NEW' ||
          String(student.lifecycleStatus || '').startsWith('APPLICANT_')) &&
        student.documentSubmissionStatus !== 'RECEIVED'
      ) {
        throw new HttpError(403, 'Complete the core document submission review before enrolling in classes')
      }

      const currentDoc = currentPeriodsSnap.docs[0] || null
      if (!currentDoc || !isEnrollmentOpen(currentDoc.data(), now)) {
        throw new HttpError(400, 'Enrollment is currently closed for the active academic period')
      }
      const currentPeriodId = currentDoc.id
      const currentPeriodLabel = periodLabelOf(currentDoc)
      const currentSemester = Number(currentDoc.data().semester)
      const yearLevel = Number(student.yearLevel || 1)
      const cashierHandoffRef = db
        .collection(CASHIER_HANDOFF_COLLECTION)
        .doc(cashierHandoffDocumentId(uid, currentPeriodId))
      const assessmentRef = db
        .collection('studentAssessments')
        .doc(`${uid}__${currentPeriodId}`)
      const [
        curriculumSnapshot,
        periodOfferingsSnapshot,
        cashierHandoffSnapshot,
        existingEnrollmentsSnapshot,
        priorGradesSnapshot,
        assessmentSnapshot,
      ] = await Promise.all([
        curriculumSnapshotForProgram(db, student.programCode, t),
        t.get(db.collection('offerings').where('periodKey', '==', currentPeriodId)),
        t.get(cashierHandoffRef),
        t.get(db.collection('enrollments').where('studentUid', '==', uid)),
        t.get(db.collection('studentGrades').where('studentUid', '==', uid)),
        t.get(assessmentRef),
      ])
      if (cashierHandoffSnapshot.exists && cashierHandoffSnapshot.data().status === 'PAID') {
        throw new HttpError(409, 'Enrollment is complete and cannot be changed after payment and RAF release')
      }

      const periodOfferings = periodOfferingsSnapshot.docs.map((document) => ({
        id: document.id,
        ref: document.ref,
        data: document.data(),
      }))
      const offeringsById = new Map(periodOfferings.map((offering) => [offering.id, offering]))
      const subjectLookupOfferings = batchCode
        ? periodOfferings.filter(
            (offering) => normalizeOfferingBatchCode(offering.data) === batchCode
          )
        : offeringIds
            .map((id) => offeringsById.get(id))
            .filter(Boolean)
      const rawCurriculumItems = curriculumItemsOf(curriculumSnapshot)
      const subjectMap = await subjectMapForCodes(db, t, [
        ...rawCurriculumItems.map((item) => item.subjectCode),
        ...subjectLookupOfferings.map((offering) => offering.data.subjectCode),
      ])
      const curriculumItems = rawCurriculumItems.map((item) => ({
        ...item,
        subjectCode: canonicalSubjectCode(subjectMap, item.subjectCode),
      }))
      if (curriculumItems.length === 0) {
        throw new HttpError(409, 'The curriculum checklist is unavailable until your program curriculum is set')
      }
      const checklistRecords = recordsBySubject(priorGradesSnapshot)
      if (!isPriorChecklistComplete(curriculumItems, checklistRecords, yearLevel, currentSemester)) {
        throw new HttpError(409, 'Complete the prior-term checklist before selecting classes')
      }

      const allEnrollments = existingEnrollmentsSnapshot.docs.map((document) => ({
        id: document.id,
        ...document.data(),
      }))
      const effectiveGrades = buildEffectiveGrades(allEnrollments, priorGradesSnapshot.docs)
      const activeEnrollments = allEnrollments.filter(
        (enrollment) =>
          enrollment.periodKey === currentPeriodId &&
          !['DROPPED', 'REJECTED'].includes(enrollment.status)
      )
      const activeSubjectCodes = new Set(
        activeEnrollments.map((enrollment) => canonicalSubjectCode(subjectMap, enrollment.subjectCode))
      )
      const termPlacements = curriculumItems.filter(
        (item) =>
          Number(item.semester) === currentSemester &&
          (student.studentType === 'IRREGULAR'
            ? Number(item.year) <= yearLevel
            : Number(item.year) === yearLevel)
      )
      const termPlacementByCode = new Map(
        termPlacements.map((item) => [normalizeCourseKey(item.subjectCode), item])
      )
      if (batchCode) {
        const existingBatchCodes = new Set(
          activeEnrollments
            .map((enrollment) => {
              const activeOffering = offeringsById.get(enrollment.offeringId)
              return normalizeOfferingBatchCode(activeOffering?.data) || normalizeOfferingBatchCode(enrollment)
            })
            .filter(Boolean)
        )
        if (existingBatchCodes.size > 1 || (existingBatchCodes.size === 1 && !existingBatchCodes.has(batchCode))) {
          throw new HttpError(409, 'Choose the same batch as your existing active enrollment')
        }
      }
      const offerings = batchCode
        ? (() => {
            if (student.studentType !== 'REGULAR') {
              throw new HttpError(400, 'Subject-based students must select individual offerings')
            }
            const requiredSubjectCodes = requiredBatchCurriculumItems(
              curriculumItems,
              yearLevel,
              currentSemester,
              activeSubjectCodes,
              effectiveGrades
            ).map((item) => canonicalSubjectCode(subjectMap, item.subjectCode))
            const batchOfferings = periodOfferings.filter(
              (offering) =>
                normalizeOfferingBatchCode(offering.data) === batchCode &&
                termPlacementByCode.has(
                  canonicalSubjectCode(subjectMap, offering.data.subjectCode)
                )
            )
            const bySubject = new Map()
            for (const offering of batchOfferings) {
              const subjectCode = canonicalSubjectCode(subjectMap, offering.data.subjectCode)
              if (bySubject.has(subjectCode)) {
                throw new HttpError(409, `Batch ${batchCode} has more than one offering for ${subjectCode}`)
              }
              bySubject.set(subjectCode, offering)
            }
            const missingSubjectCodes = requiredSubjectCodes.filter((code) => !bySubject.has(code))
            if (missingSubjectCodes.length > 0) {
              throw new HttpError(
                409,
                `Batch ${batchCode} is missing required offerings: ${missingSubjectCodes.join(', ')}`
              )
            }
            return requiredSubjectCodes.map((code) => bySubject.get(code))
          })()
        : offeringIds.map((id) => {
            const offering = offeringsById.get(id)
            if (!offering) throw new HttpError(404, 'One of the selected offerings is no longer available')
            return offering
          })

      if (offerings.length === 0) {
        throw new HttpError(400, 'There are no required offerings to submit for this term')
      }
      if (offerings.length > 15) {
        throw new HttpError(400, 'You can enroll in at most 15 subjects at once')
      }

      const subjectCodes = [...new Set(
        offerings.map((offering) => canonicalSubjectCode(subjectMap, offering.data.subjectCode))
      )]
      if (subjectCodes.length !== offerings.length) {
        throw new HttpError(400, 'You cannot pick two sections of the same subject')
      }

      let totalUnits = activeEnrollments.reduce(
        (total, enrollment) => total + Number(enrollment.units || 0),
        0
      )
      for (const off of offerings) {
        const o = off.data
        const subjectCode = canonicalSubjectCode(subjectMap, o.subjectCode)
        const subj = subjectMap.get(normalizeCourseKey(subjectCode))
        if (!subj) throw new HttpError(404, `Subject ${subjectCode} not found`)
        if (!isSubjectActiveForEnrollment(subj)) {
          throw new HttpError(400, `${subjectCode} is inactive and cannot be enrolled in`)
        }
        const subjectUnits = readSubjectUnits(subj) ?? readSubjectUnits(o)
        if (subjectUnits === null || subjectUnits <= 0) {
          throw new HttpError(409, `A valid unit value is unavailable for ${subjectCode}`)
        }
        const placement = termPlacementByCode.get(subjectCode)

        if (o.periodKey !== currentPeriodId) {
          throw new HttpError(400, `${subjectCode} (${o.section}) does not belong to the current academic period`)
        }
        if (!placement) {
          throw new HttpError(400, `${subjectCode} is not available in your year and active semester`)
        }
        if (normalizeStatus(o.status, 'OPEN') === 'CLOSED') {
          throw new HttpError(400, `${subjectCode} (${o.section}) is closed`)
        }
        if ((o.enrolledCount ?? 0) >= (o.maxSlots ?? 40)) {
          throw new HttpError(400, `${subjectCode} (${o.section}) has no slots left`)
        }

        const selfRec = effectiveGrades.get(subjectCode)
        if (selfRec && selfRec.grade >= 1.0 && selfRec.grade <= 3.0) {
          throw new HttpError(400, `You have already passed ${subjectCode}`)
        }
        if (activeSubjectCodes.has(subjectCode)) {
          throw new HttpError(400, `You are already enrolled in ${subjectCode} for this period`)
        }

        for (const prerequisite of subj.prerequisites || []) {
          const rec = effectiveGrades.get(normalizeCourseKey(prerequisite.code))
          const required = Number(prerequisite.minGrade ?? 3.0)
          if (!rec || rec.grade < 1.0 || rec.grade > required) {
            throw new HttpError(
              400,
              `${subjectCode} requires ${prerequisite.code} with a School Personnel-verified grade of ${required.toFixed(2)} or better`
            )
          }
        }

        totalUnits += subjectUnits
        if (!Number.isFinite(totalUnits) || totalUnits > MAX_STUDENT_LOAD_UNITS) {
          throw new HttpError(400, `Your active load cannot exceed ${MAX_STUDENT_LOAD_UNITS} units`)
        }

        const alreadySelected = []
        for (const activeEnrollment of activeEnrollments) {
          const activeOffering = offeringsById.get(activeEnrollment.offeringId)
          if (activeOffering) alreadySelected.push({ id: activeOffering.id, ...activeOffering.data })
        }
        const conflict = findStudentScheduleConflict(
          { id: off.id, ...o },
          [
            ...alreadySelected,
            ...offerings
            .filter((selectedOffering) => selectedOffering.id !== off.id)
              .map((selectedOffering) => ({ id: selectedOffering.id, ...selectedOffering.data })),
          ]
        )
        if (conflict) {
          throw new HttpError(
            409,
            `${subjectCode} conflicts with ${normalizeCourseKey(conflict.selectedOffering.subjectCode)} on ${conflict.day}`
          )
        }
      }

      for (const off of offerings) {
        const o = off.data
        const subjectCode = canonicalSubjectCode(subjectMap, o.subjectCode)
        const subj = subjectMap.get(normalizeCourseKey(subjectCode))
        const placement = termPlacementByCode.get(subjectCode)
        const enrId = `${uid}__${off.id}`
        const enrRef = db.collection('enrollments').doc(enrId)
        const sectionCode = normalizeOfferingBatchCode(o)
        t.set(enrRef, {
          studentUid: uid,
          enrollmentNumber: student.enrollmentNumber || '',
          studentNumber: student.studentNumber || null,
          studentName: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' '),
          programCode: student.programCode || '',
          studentType: student.studentType || 'REGULAR',
          periodKey: currentPeriodId,
          periodLabel: currentPeriodLabel,
          offeringId: off.id,
          subjectCode,
          subjectTitle: subj.title || subjectCode,
          units: readSubjectUnits(subj) ?? readSubjectUnits(o) ?? 0,
          section: sectionCode,
          batchCode: sectionCode,
          sectionCode,
          curriculumYear: Number(placement.year),
          curriculumSemester: Number(placement.semester),
          instructor: o.instructor || '',
          schedule: o.schedule || '',
          room: o.room || '',
          status: 'PENDING_FACULTY_CHECK',
          facultyCheckStatus: 'PENDING',
          grade: null,
          createdAt: now,
          updatedAt: now,
        })

        t.update(off.ref, {
          enrolledCount: FieldValue.increment(1),
          updatedAt: now,
        })
      }

      if (cashierHandoffSnapshot.exists) {
        t.update(cashierHandoffRef, {
          status: 'PENDING_FACULTY_REVIEW',
          paymentPlanKey: FieldValue.delete(),
          updatedAt: now,
        })
      }
      if (assessmentSnapshot.exists) {
        t.set(
          assessmentRef,
          {
            selectedPlan: null,
            paymentStatus: 'PENDING_FACULTY_REVIEW',
            updatedAt: now,
          },
          { merge: true }
        )
      }
      return offerings.length
    })

    res.status(201).json({ ok: true, count: enrolledCount })
  } catch (err) {
    sendError(res, err)
  }
})

// Drop a subject while still awaiting final School Personnel check
router.post('/me/drop', requireRole('student'), async (req, res) => {
  try {
    const enrollmentId = squash(req.body.enrollmentId)
    if (!enrollmentId) throw new HttpError(400, 'Select an enrolled subject to drop')

    const uid = req.user.uid

    await db.runTransaction(async (t) => {
      const enrRef = db.collection('enrollments').doc(enrollmentId)
      const enrSnap = await t.get(enrRef)
      if (!enrSnap.exists || enrSnap.data().studentUid !== uid) {
        throw new HttpError(404, 'Enrollment record not found')
      }

      const enr = enrSnap.data()
      if (enr.status !== 'PENDING_FACULTY_CHECK') {
        throw new HttpError(
          400,
          'Only subjects awaiting final School Personnel check can be dropped online.'
        )
      }

      const offRef = db.collection('offerings').doc(enr.offeringId)
      const [offSnap, studentEnrollmentsSnapshot] = await Promise.all([
        t.get(offRef),
        t.get(db.collection('enrollments').where('studentUid', '==', uid)),
      ])
      const now = new Date()
      await synchronizeCashierHandoff(t, db, {
        studentUid: uid,
        periodKey: enr.periodKey,
        enrollments: studentEnrollmentsSnapshot.docs.map((document) => ({
          id: document.id,
          ...document.data(),
        })),
        removedEnrollmentId: enrollmentId,
      })

      t.delete(enrRef)
      if (offSnap.exists && (offSnap.data().enrolledCount ?? 0) > 0) {
        t.update(offRef, {
          enrolledCount: FieldValue.increment(-1),
          updatedAt: now,
        })
      }
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.use('/', freshmanAppointmentsRouter)

module.exports = router