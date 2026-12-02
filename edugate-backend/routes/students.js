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

const router = express.Router()
const db = getFirestore()

const MAX_GRADES_PER_REQUEST = 15
const MAX_SELF_REPORTED_GRADES = 40

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const AUTH_ERRORS = {
  'auth/email-already-exists': [409, 'That email is already registered. Try logging in instead.'],
  'auth/invalid-email': [400, 'Enter a valid email address'],
  'auth/weak-password': [400, 'Password must be at least 6 characters'],
}

const NAME = /^\p{L}[\p{L}\p{M}' .-]*$/u
const CODE = /^[A-Z0-9-]{2,15}$/
const APPLICANT_TYPE_MAP = {
  FRESHMAN: 'REGULAR',
  TRANSFEREE: 'IRREGULAR',
  SHIFTEE: 'IRREGULAR',
}
const semesterText = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message })
  const mapped = AUTH_ERRORS[err.code]
  if (mapped) return res.status(mapped[0]).json({ error: mapped[1] })
  console.error(err)
  res.status(500).json({ error: fallback })
}

function readName(raw, what) {
  const v = squash(raw)
  if (v.length < 2 || v.length > 50 || !NAME.test(v)) {
    throw new HttpError(
      400,
      what + ' must be 2 to 50 characters and use letters only (spaces, hyphens, apostrophes and periods are fine)'
    )
  }
  return v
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
  const subjectCode = squash(item.subjectCode).toUpperCase()
  if (!CODE.test(subjectCode)) {
    throw new HttpError(400, 'Each grade entry must have a valid subject code')
  }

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
    if (!pg?.subjectCode || pg.status === 'REJECTED') continue
    const g = Number(pg.grade)
    if (!Number.isFinite(g)) continue
    gradeMap.set(pg.subjectCode, {
      grade: g,
      rawGrade: pg.rawGrade ?? null,
      source: pg.source || 'STUDENT_SELF_INPUT',
      verificationStatus: pg.status || 'UNVERIFIED',
    })
  }

  // Official enrollment grades take precedence over unverified self-input
  for (const enr of enrollments) {
    const g = Number(enr.grade)
    if (!Number.isFinite(g) || g < 1.0 || g > 5.0) continue
    const prev = gradeMap.get(enr.subjectCode)
    if (!prev || prev.verificationStatus === 'UNVERIFIED' || g < prev.grade) {
      gradeMap.set(enr.subjectCode, {
        grade: g,
        rawGrade: enr.rawGrade ?? null,
        source: 'ENROLLMENT',
        verificationStatus: enr.facultyCheckStatus === 'APPROVED' ? 'VERIFIED' : 'UNVERIFIED',
      })
    }
  }

  return gradeMap
}

// Public active courses list for /register
router.get('/programs', async (req, res) => {
  try {
    const snap = await db.collection('programs').get()
    const list = snap.docs
      .map((d) => ({ code: d.id, ...d.data() }))
      .filter((p) => (p.status || 'ACTIVE') !== 'INACTIVE')
      .map((p) => ({ code: p.code, name: p.name || p.code, years: p.years || 4 }))
    list.sort((a, b) => a.code.localeCompare(b.code))
    res.json(list)
  } catch (err) {
    sendError(res, err, 'Could not load courses')
  }
})

// Public registration for new enrollees (Freshman, Transferee, Shiftee)
router.post('/register', async (req, res) => {
  let createdUser
  try {
    const firstName = readName(req.body.firstName, 'First name')
    const lastName = readName(req.body.lastName, 'Last name')
    const email = String(req.body.email ?? '').trim().toLowerCase()
    const password = String(req.body.password ?? '')
    const programCode = squash(req.body.programCode).toUpperCase()
    const applicantType = squash(req.body.applicantType).toUpperCase()
    const yearLevel = Number(req.body.yearLevel)
    const contactNumber = String(req.body.contactNumber ?? '').replace(/[\s()-]/g, '')

    if (!email || !email.includes('@')) {
      throw new HttpError(400, 'Enter a valid personal email address')
    }
    if (password.length < 6) {
      throw new HttpError(400, 'Password must be at least 6 characters')
    }
    const studentType = APPLICANT_TYPE_MAP[applicantType]
    if (!studentType) {
      throw new HttpError(400, 'Select an applicant type: Freshman, Transferee, or Shiftee')
    }
    if (!CODE.test(programCode)) {
      throw new HttpError(400, 'Select a valid course')
    }
    if (!Number.isInteger(yearLevel) || yearLevel < 1 || yearLevel > 6) {
      throw new HttpError(400, 'Select a valid year level')
    }
    if (contactNumber && !/^(\+63|0)\d{9,10}$/.test(contactNumber)) {
      throw new HttpError(400, 'Enter a valid Philippine contact number, such as 09171234567')
    }

    const progSnap = await db.collection('programs').doc(programCode).get()
    if (!progSnap.exists || (progSnap.data().status || 'ACTIVE') === 'INACTIVE') {
      throw new HttpError(400, 'Selected course is not available for enrollment')
    }

    const auth = getAuth()
    createdUser = await auth.createUser({
      email,
      password,
      displayName: `${firstName} ${lastName}`,
      emailVerified: false,
    })
    await auth.setCustomUserClaims(createdUser.uid, { role: 'student' })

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
      institutionalEmail: null,
      isPersonalEmailActive: true,
      emailVerified: false,
      lifecycleStatus: 'APPLICANT_PENDING_VERIFICATION',
      firstName,
      lastName,
      programCode,
      programName: progSnap.data().name || programCode,
      applicantType,
      studentType,
      yearLevel,
      contactNumber,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    })

    res.status(201).json({
      ok: true,
      uid: createdUser.uid,
      enrollmentNumber,
      enrollmentDeadline,
      studentType,
    })
  } catch (err) {
    if (createdUser) await getAuth().deleteUser(createdUser.uid).catch(() => {})
    sendError(res, err, 'Could not complete registration')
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
    const nextLifecycle =
      data.lifecycleStatus === 'CONVERTED_TO_STUDENT'
        ? 'CONVERTED_TO_STUDENT'
        : verified
          ? 'APPLICANT_VERIFIED'
          : 'APPLICANT_PENDING_VERIFICATION'

    await ref.update({
      emailVerified: verified,
      lifecycleStatus: nextLifecycle,
      updatedAt: new Date(),
    })

    res.json({ ok: true, emailVerified: verified, lifecycleStatus: nextLifecycle })
  } catch (err) {
    sendError(res, err, 'Could not check email verification status')
  }
})

// Save self-inputted prior grades (raw percentage -> 1.00-5.00, UNVERIFIED until faculty check)
router.post('/me/grades', requireRole('student'), async (req, res) => {
  try {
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
    const existingSnap = await db.collection('studentGrades').where('studentUid', '==', uid).get()
    const existingByCode = new Map()
    existingSnap.forEach((doc) => {
      existingByCode.set(doc.data().subjectCode, doc.data())
    })

    let totalAfterSave = existingByCode.size
    for (const code of uniqueByCode.keys()) {
      const prev = existingByCode.get(code)
      if (prev?.status === 'VERIFIED') {
        throw new HttpError(
          409,
          `${code} is already verified by faculty and cannot be changed by a student`
        )
      }
      if (!prev) totalAfterSave += 1
    }

    if (totalAfterSave > MAX_SELF_REPORTED_GRADES) {
      throw new HttpError(
        400,
        `You can keep at most ${MAX_SELF_REPORTED_GRADES} self-reported subject grades on your record`
      )
    }

    const now = new Date()
    const batch = db.batch()
    const saved = []

    for (const entry of uniqueByCode.values()) {
      const prev = existingByCode.get(entry.subjectCode)
      const docRef = db.collection('studentGrades').doc(`${uid}__${entry.subjectCode}`)
      const record = {
        studentUid: uid,
        subjectCode: entry.subjectCode,
        rawGrade: entry.rawGrade,
        grade: entry.grade,
        passed: entry.passed,
        status: 'UNVERIFIED',
        source: 'STUDENT_SELF_INPUT',
        createdAt: prev?.createdAt || now,
        updatedAt: now,
      }
      batch.set(docRef, record, { merge: true })
      saved.push(record)
    }

    await batch.commit()
    res.json({ ok: true, count: saved.length, grades: saved })
  } catch (err) {
    sendError(res, err, 'Could not save prior grade')
  }
})

// Remove an UNVERIFIED self-inputted grade
router.delete('/me/grades/:subjectCode', requireRole('student'), async (req, res) => {
  try {
    const subjectCode = squash(req.params.subjectCode).toUpperCase()
    if (!CODE.test(subjectCode)) {
      throw new HttpError(400, 'Invalid subject code')
    }

    const uid = req.user.uid
    const docRef = db.collection('studentGrades').doc(`${uid}__${subjectCode}`)
    const snap = await docRef.get()
    if (!snap.exists || snap.data().studentUid !== uid) {
      throw new HttpError(404, 'Self-reported grade not found')
    }
    if (snap.data().status === 'VERIFIED') {
      throw new HttpError(409, 'Verified grades cannot be removed by a student')
    }

    await docRef.delete()
    res.json({ ok: true, subjectCode })
  } catch (err) {
    sendError(res, err, 'Could not remove prior grade')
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

    const currentDoc = periodsSnap.docs[0] || null
    const currentPeriodData = currentDoc ? currentDoc.data() : null
    const enrollmentOpen = currentPeriodData ? isEnrollmentOpen(currentPeriodData, now) : false

    const currentPeriod = currentDoc
      ? {
          id: currentDoc.id,
          periodKey: currentDoc.id,
          label: periodLabelOf(currentDoc),
          enrollmentOpen,
          enrollmentStart: currentPeriodData.enrollmentStart || null,
          enrollmentEnd: currentPeriodData.enrollmentEnd || null,
        }
      : null

    const subjectMap = new Map(subjectsSnap.docs.map((d) => [d.id, { code: d.id, ...d.data() }]))

    const [currSnap, offSnap] = await Promise.all([
      rawProfile.programCode
        ? db.collection('curricula').doc(rawProfile.programCode).get()
        : Promise.resolve(null),
      currentPeriod
        ? db.collection('offerings').where('periodKey', '==', currentPeriod.periodKey).get()
        : Promise.resolve({ docs: [] }),
    ])

    const allEnrollments = enrollmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    const effectiveGrades = buildEffectiveGrades(allEnrollments, priorGradesSnap.docs)

    const currentEnrollments = currentPeriod
      ? allEnrollments.filter((e) => e.periodKey === currentPeriod.periodKey)
      : []
    const activeSubjectCodes = new Set(
      currentEnrollments.filter((e) => e.status !== 'DROPPED').map((e) => e.subjectCode)
    )

    const rawCurrItems =
      currSnap && currSnap.exists && Array.isArray(currSnap.data().items)
        ? currSnap.data().items
        : []

    const curriculum = rawCurrItems
      .map((item) => {
        const subj = subjectMap.get(item.subjectCode)
        const rec = effectiveGrades.get(item.subjectCode)
        const isPassed = rec !== undefined && rec.grade >= 1.0 && rec.grade <= 3.0
        const isCurrent = activeSubjectCodes.has(item.subjectCode)
        return {
          subjectCode: item.subjectCode,
          subjectTitle: subj?.title || item.subjectCode,
          units: subj?.units ?? 0,
          year: Number(item.year) || 1,
          semester: Number(item.semester) || 1,
          prerequisites: subj?.prerequisites || [],
          status: isPassed ? 'PASSED' : isCurrent ? 'ENROLLED' : 'PENDING',
          grade: rec ? rec.grade : null,
          rawGrade: rec ? rec.rawGrade : null,
          gradeSource: rec ? rec.source : null,
          verificationStatus: rec ? rec.verificationStatus : null,
        }
      })
      .sort(
        (a, b) =>
          a.year - b.year ||
          a.semester - b.semester ||
          a.subjectCode.localeCompare(b.subjectCode)
      )

    const curriculumCodes = new Set(curriculum.map((c) => c.subjectCode))

    const offerings = offSnap.docs
      .map((d) => {
        const o = d.data()
        const subj = subjectMap.get(o.subjectCode)
        const prereqs = subj?.prerequisites || []
        const missingPrereqs = []
        let usesUnverifiedPrereq = false

        for (const p of prereqs) {
          const rec = effectiveGrades.get(p.code)
          const required = Number(p.minGrade ?? 3.0)
          if (!rec || rec.grade < 1.0 || rec.grade > required) {
            missingPrereqs.push(`${p.code} (${required.toFixed(2)} or better)`)
          } else if (rec.verificationStatus === 'UNVERIFIED') {
            usesUnverifiedPrereq = true
          }
        }

        const selfRec = effectiveGrades.get(o.subjectCode)
        const alreadyPassed = Boolean(selfRec && selfRec.grade >= 1.0 && selfRec.grade <= 3.0)
        const alreadyEnrolled = activeSubjectCodes.has(o.subjectCode)
        const isFull = (o.enrolledCount ?? 0) >= (o.maxSlots ?? 40)
        const isClosed = (o.status || 'OPEN') === 'CLOSED'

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

        return {
          id: d.id,
          periodKey: o.periodKey,
          periodLabel: o.periodLabel || currentPeriod.label,
          subjectCode: o.subjectCode,
          subjectTitle: subj?.title || o.subjectCode,
          units: subj?.units ?? 0,
          section: o.section,
          instructor: o.instructor || '',
          schedule: o.schedule || '',
          room: o.room || '',
          maxSlots: o.maxSlots ?? 40,
          enrolledCount: o.enrolledCount ?? 0,
          inCurriculum: curriculumCodes.has(o.subjectCode),
          eligibility,
          blockReason,
          usesUnverifiedPrereq,
        }
      })
      .sort(
        (a, b) =>
          a.subjectCode.localeCompare(b.subjectCode) || a.section.localeCompare(b.section)
      )

    const priorGrades = priorGradesSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => String(a.subjectCode || '').localeCompare(String(b.subjectCode || '')))

    res.json({
      profile: {
        uid: rawProfile.uid,
        enrollmentNumber: rawProfile.enrollmentNumber || '',
        enrollmentDeadline: rawProfile.enrollmentDeadline || null,
        studentNumber: rawProfile.studentNumber || null,
        firstName: rawProfile.firstName || '',
        lastName: rawProfile.lastName || '',
        email: rawProfile.email || '',
        personalEmail: rawProfile.personalEmail || rawProfile.email || '',
        institutionalEmail: rawProfile.institutionalEmail || null,
        isPersonalEmailActive: rawProfile.isPersonalEmailActive !== false,
        emailVerified,
        lifecycleStatus:
          rawProfile.lifecycleStatus === 'CONVERTED_TO_STUDENT'
            ? 'CONVERTED_TO_STUDENT'
            : emailVerified
              ? 'APPLICANT_VERIFIED'
              : 'APPLICANT_PENDING_VERIFICATION',
        programCode: rawProfile.programCode || '',
        programName: rawProfile.programName || '',
        applicantType: rawProfile.applicantType || 'FRESHMAN',
        studentType: rawProfile.studentType || 'REGULAR',
        yearLevel: rawProfile.yearLevel || 1,
        contactNumber: rawProfile.contactNumber || '',
      },
      currentPeriod,
      priorGrades,
      curriculum,
      currentEnrollments,
      offerings,
    })
  } catch (err) {
    sendError(res, err, 'Could not load student portal data')
  }
})

// Submit selected offerings for final faculty check (enforces current period + isEnrollmentOpen)
router.post('/me/enroll', requireRole('student'), async (req, res) => {
  try {
    const offeringIds = Array.isArray(req.body.offeringIds)
      ? [...new Set(req.body.offeringIds.map((id) => squash(id)).filter(Boolean))]
      : []

    if (offeringIds.length === 0) {
      throw new HttpError(400, 'Select at least one subject offering to enroll')
    }
    if (offeringIds.length > 15) {
      throw new HttpError(400, 'You can enroll in at most 15 subjects at once')
    }

    const uid = req.user.uid
    const now = new Date()

    await db.runTransaction(async (t) => {
      const [userSnap, currentPeriodsSnap] = await Promise.all([
        t.get(db.collection('users').doc(uid)),
        t.get(db.collection('academicPeriods').where('isCurrent', '==', true)),
      ])

      if (!userSnap.exists || userSnap.data().role !== 'student') {
        throw new HttpError(404, 'Student profile not found')
      }
      const student = userSnap.data()

      const currentDoc = currentPeriodsSnap.docs[0] || null
      if (!currentDoc || !isEnrollmentOpen(currentDoc.data(), now)) {
        throw new HttpError(400, 'Enrollment is currently closed for the active academic period')
      }
      const currentPeriodId = currentDoc.id
      const currentPeriodLabel = periodLabelOf(currentDoc)

      const offeringRefs = offeringIds.map((id) => db.collection('offerings').doc(id))
      const offeringSnaps = await Promise.all(offeringRefs.map((ref) => t.get(ref)))

      const offerings = offeringSnaps.map((snap, i) => {
        if (!snap.exists) {
          throw new HttpError(404, 'One of the selected offerings no longer exists')
        }
        return { id: offeringIds[i], ref: offeringRefs[i], data: snap.data() }
      })

      const subjectCodes = [...new Set(offerings.map((o) => o.data.subjectCode))]
      if (subjectCodes.length !== offerings.length) {
        throw new HttpError(400, 'You cannot pick two sections of the same subject')
      }

      const [subjectSnaps, existingEnrSnap, priorGradesSnap] = await Promise.all([
        Promise.all(subjectCodes.map((code) => t.get(db.collection('subjects').doc(code)))),
        t.get(db.collection('enrollments').where('studentUid', '==', uid)),
        t.get(db.collection('studentGrades').where('studentUid', '==', uid)),
      ])

      const subjectMap = new Map()
      subjectSnaps.forEach((snap, i) => {
        if (!snap.exists) throw new HttpError(404, `Subject ${subjectCodes[i]} not found`)
        subjectMap.set(subjectCodes[i], snap.data())
      })

      const allEnrollments = existingEnrSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
      const effectiveGrades = buildEffectiveGrades(allEnrollments, priorGradesSnap.docs)

      const activeInPeriod = new Set()
      for (const enr of allEnrollments) {
        if (enr.periodKey === currentPeriodId && enr.status !== 'DROPPED') {
          activeInPeriod.add(enr.subjectCode)
        }
      }

      for (const off of offerings) {
        const o = off.data
        const subj = subjectMap.get(o.subjectCode)

        if (o.periodKey !== currentPeriodId) {
          throw new HttpError(400, `${o.subjectCode} (${o.section}) does not belong to the current academic period`)
        }
        if ((o.status || 'OPEN') === 'CLOSED') {
          throw new HttpError(400, `${o.subjectCode} (${o.section}) is closed`)
        }
        if ((o.enrolledCount ?? 0) >= (o.maxSlots ?? 40)) {
          throw new HttpError(400, `${o.subjectCode} (${o.section}) has no slots left`)
        }

        const selfRec = effectiveGrades.get(o.subjectCode)
        if (selfRec && selfRec.grade >= 1.0 && selfRec.grade <= 3.0) {
          throw new HttpError(400, `You have already passed ${o.subjectCode}`)
        }
        if (activeInPeriod.has(o.subjectCode)) {
          throw new HttpError(400, `You are already enrolled in ${o.subjectCode} for this period`)
        }

        for (const p of subj.prerequisites || []) {
          const rec = effectiveGrades.get(p.code)
          const required = Number(p.minGrade ?? 3.0)
          if (!rec || rec.grade < 1.0 || rec.grade > required) {
            throw new HttpError(
              400,
              `${o.subjectCode} requires ${p.code} with a grade of ${required.toFixed(2)} or better`
            )
          }
        }

        const enrId = `${uid}__${off.id}`
        const enrRef = db.collection('enrollments').doc(enrId)
        t.set(enrRef, {
          studentUid: uid,
          enrollmentNumber: student.enrollmentNumber || '',
          studentNumber: student.studentNumber || null,
          studentName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
          programCode: student.programCode || '',
          studentType: student.studentType || 'REGULAR',
          periodKey: currentPeriodId,
          periodLabel: currentPeriodLabel,
          offeringId: off.id,
          subjectCode: o.subjectCode,
          subjectTitle: subj.title || o.subjectCode,
          units: subj.units ?? 0,
          section: o.section,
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
    })

    res.status(201).json({ ok: true, count: offeringIds.length })
  } catch (err) {
    sendError(res, err, 'Could not submit enrollment for faculty check')
  }
})

// Drop a subject while still awaiting final faculty check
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
          'Only subjects awaiting final faculty check can be dropped online.'
        )
      }

      const offRef = db.collection('offerings').doc(enr.offeringId)
      const offSnap = await t.get(offRef)
      const now = new Date()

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
    sendError(res, err, 'Could not drop subject')
  }
})

router.use('/', freshmanAppointmentsRouter)

module.exports = router