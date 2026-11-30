const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore, FieldValue } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { toPHDate } = require('../lib/dates')
const { isEnrollmentOpen } = require('./academicPeriods')

const router = express.Router()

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

// End of the current day in Philippine time (Asia/Manila, UTC+08:00)
function endOfDayPHIso(now = new Date()) {
  const phDateStr = toPHDate(now)
  return new Date(`${phDateStr}T23:59:59.999+08:00`).toISOString()
}

async function nextSequence(db, counterDocId) {
  const counterRef = db.collection('counters').doc(counterDocId)
  return db.runTransaction(async (t) => {
    const snap = await t.get(counterRef)
    const next = (snap.exists ? Number(snap.data().last || 0) : 0) + 1
    t.set(counterRef, { last: next, updatedAt: new Date() }, { merge: true })
    return next
  })
}

// Public active courses list for /register
router.get('/programs', async (req, res) => {
  try {
    const db = getFirestore()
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

    const db = getFirestore()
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
    const seq = await nextSequence(db, `enrollments_${year}`)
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
    const db = getFirestore()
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

// Load student profile, current period (isCurrent === true), enrollment window status, and offerings
router.get('/me', requireRole('student'), async (req, res) => {
  try {
    const db = getFirestore()
    const uid = req.user.uid
    const now = new Date()

    const [userSnap, periodsSnap, subjectsSnap, enrollmentsSnap, authUser] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('academicPeriods').where('isCurrent', '==', true).get(),
      db.collection('subjects').get(),
      db.collection('enrollments').where('studentUid', '==', uid).get(),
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
    const passedGrades = new Map()
    for (const enr of allEnrollments) {
      const g = Number(enr.grade)
      if (Number.isFinite(g) && g >= 1.0 && g <= 3.0) {
        const prev = passedGrades.get(enr.subjectCode)
        if (prev === undefined || g < prev) passedGrades.set(enr.subjectCode, g)
      }
    }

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
        const passedGrade = passedGrades.get(item.subjectCode)
        const isCurrent = activeSubjectCodes.has(item.subjectCode)
        return {
          subjectCode: item.subjectCode,
          subjectTitle: subj?.title || item.subjectCode,
          units: subj?.units ?? 0,
          year: Number(item.year) || 1,
          semester: Number(item.semester) || 1,
          prerequisites: subj?.prerequisites || [],
          status: passedGrade !== undefined ? 'PASSED' : isCurrent ? 'ENROLLED' : 'PENDING',
          grade: passedGrade !== undefined ? passedGrade : null,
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

        for (const p of prereqs) {
          const earned = passedGrades.get(p.code)
          const required = Number(p.minGrade ?? 3.0)
          if (earned === undefined || earned > required) {
            missingPrereqs.push(`${p.code} (${required.toFixed(2)} or better)`)
          }
        }

        const alreadyPassed = passedGrades.has(o.subjectCode)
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
        }
      })
      .sort(
        (a, b) =>
          a.subjectCode.localeCompare(b.subjectCode) || a.section.localeCompare(b.section)
      )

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

    const db = getFirestore()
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

      const [subjectSnaps, existingEnrSnap] = await Promise.all([
        Promise.all(subjectCodes.map((code) => t.get(db.collection('subjects').doc(code)))),
        t.get(db.collection('enrollments').where('studentUid', '==', uid)),
      ])

      const subjectMap = new Map()
      subjectSnaps.forEach((snap, i) => {
        if (!snap.exists) throw new HttpError(404, `Subject ${subjectCodes[i]} not found`)
        subjectMap.set(subjectCodes[i], snap.data())
      })

      const passedGrades = new Map()
      const activeInPeriod = new Set()
      for (const d of existingEnrSnap.docs) {
        const enr = d.data()
        const g = Number(enr.grade)
        if (Number.isFinite(g) && g >= 1.0 && g <= 3.0) {
          const prev = passedGrades.get(enr.subjectCode)
          if (prev === undefined || g < prev) passedGrades.set(enr.subjectCode, g)
        }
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
        if (passedGrades.has(o.subjectCode)) {
          throw new HttpError(400, `You have already passed ${o.subjectCode}`)
        }
        if (activeInPeriod.has(o.subjectCode)) {
          throw new HttpError(400, `You are already enrolled in ${o.subjectCode} for this period`)
        }

        for (const p of subj.prerequisites || []) {
          const earned = passedGrades.get(p.code)
          const required = Number(p.minGrade ?? 3.0)
          if (earned === undefined || earned > required) {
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

    const db = getFirestore()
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

module.exports = router