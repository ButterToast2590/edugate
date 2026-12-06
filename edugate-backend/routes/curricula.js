const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { recordAuditLog } = require('../lib/auditLog')
const {
  HttpError,
  sendError,
  readCourseCode,
  readSubjectCode,
  normalizeStatus,
  normalizeCourseKey,
  findCourseRecordByCode,
  findCurriculumByCourseCode,
  groupCurriculumPlacements,
} = require('edugate-shared')

const router = express.Router()

function recordsFromSnapshot(snapshot) {
  return snapshot.docs.map((document) => ({ ...document.data(), id: document.id }))
}

function findCourseContext(programs, curricula, requestedCourseCode) {
  const program = findCourseRecordByCode(programs, requestedCourseCode)
  if (!program) throw new HttpError(404, 'Course not found')
  return {
    program: { ...program, code: program.code || program.id },
    curriculum: findCurriculumByCourseCode(curricula, requestedCourseCode),
  }
}

async function loadCourseContext(db, requestedCourseCode) {
  const [programsSnapshot, curriculaSnapshot] = await Promise.all([
    db.collection('programs').get(),
    db.collection('curricula').get(),
  ])
  return findCourseContext(
    recordsFromSnapshot(programsSnapshot),
    recordsFromSnapshot(curriculaSnapshot),
    requestedCourseCode
  )
}

function courseReferences(db, courseContext) {
  const programDocumentId = courseContext.program.id || courseContext.program.code
  const curriculumDocumentId =
    courseContext.curriculum?.id || programDocumentId
  return {
    programRef: db.collection('programs').doc(programDocumentId),
    curriculumRef: db.collection('curricula').doc(curriculumDocumentId),
    curriculumCourseCode:
      courseContext.curriculum?.courseCode ||
      courseContext.curriculum?.id ||
      courseContext.program.code,
  }
}

function readSlot(body, maxYears) {
  const year = Number(body.year)
  const semester = Number(body.semester)
  if (!Number.isInteger(year) || year < 1 || year > maxYears) {
    throw new HttpError(400, 'Year must be a whole number from 1 to ' + maxYears, 'year')
  }
  if (![1, 2, 3].includes(semester)) {
    throw new HttpError(400, 'Semester must be 1 (1st semester), 2 (2nd semester), or 3 (Summer)', 'semester')
  }
  return { year, semester }
}

const termIndex = (year, semester) => (year - 1) * 3 + semester

const prereqCodesOf = (subjectMap, code) =>
  (subjectMap.get(normalizeCourseKey(code))?.prerequisites || []).map((prerequisite) =>
    normalizeCourseKey(prerequisite.code)
  )

function checkPlacement(subjectCode, year, semester, items, subjectMap) {
  const term = termIndex(year, semester)
  const normalizedSubjectCode = normalizeCourseKey(subjectCode)
  const others = items.filter(
    (item) => normalizeCourseKey(item.subjectCode) !== normalizedSubjectCode
  )
  const slot = new Map(
    others.map((item) => [normalizeCourseKey(item.subjectCode), termIndex(item.year, item.semester)])
  )

  for (const need of prereqCodesOf(subjectMap, subjectCode)) {
    if (!slot.has(need)) {
      throw new HttpError(
        400,
        `${subjectCode} requires ${need}, which is not in this curriculum yet. Add ${need} first, in an earlier term.`
      )
    }
    if (slot.get(need) >= term) {
      throw new HttpError(400, `${subjectCode} requires ${need}, so ${need} must be in an earlier term.`)
    }
  }

  for (const other of others) {
    if (
      prereqCodesOf(subjectMap, other.subjectCode).includes(normalizedSubjectCode) &&
      termIndex(other.year, other.semester) <= term
    ) {
      throw new HttpError(
        400,
        `${other.subjectCode} requires ${subjectCode}, so ${subjectCode} must be in an earlier term.`
      )
    }
  }
}

function buildCurriculumView(program, rawItems, subjectMap) {
  const enriched = (rawItems || [])
    .map((item) => {
      const s = subjectMap.get(normalizeCourseKey(item.subjectCode))
      if (!s) return null
      return {
        subjectCode: s.code || item.subjectCode,
        title: s.title,
        units: s.units,
        prerequisites: s.prerequisites || [],
        status: normalizeStatus(s.status),
        year: item.year,
        semester: item.semester,
      }
    })
    .filter(Boolean)

  enriched.sort(
    (a, b) =>
      a.year - b.year ||
      a.semester - b.semester ||
      a.subjectCode.localeCompare(b.subjectCode)
  )

  const groupedTerms = new Map(
    groupCurriculumPlacements(
      enriched.map((item) => ({ ...item, courseCode: program.code })),
      program.code
    ).map((group) => [`${group.year}-${group.semester}`, group])
  )
  const grouped = []
  for (let y = 1; y <= program.years; y++) {
    for (const sem of [1, 2, 3]) {
      const termGroup = groupedTerms.get(`${y}-${sem}`)
      const subjects = termGroup?.placements || []
      if (subjects.length > 0 || sem !== 3) {
        grouped.push({
          year: y,
          semester: sem,
          totalUnits: termGroup?.totalUnits || 0,
          subjects,
        })
      }
    }
  }

  // Direct checklist template pulled straight from the course curriculum
  const checklistTemplate = enriched.map((x) => ({
    courseCode: program.code,
    subjectCode: x.subjectCode,
    title: x.title,
    units: x.units,
    recommendedYear: x.year,
    recommendedSemester: x.semester,
    prerequisites: x.prerequisites,
    passingGrade: 3.0,
    gradeScale: ['1.00', '1.25', '1.50', '1.75', '2.00', '2.25', '2.50', '2.75', '3.00', '5.00', 'DRP', 'INC', 'E'],
    status: 'NOT_TAKEN',
    gradeEarned: null,
  }))

  const totalCurriculumUnits = enriched.reduce((sum, x) => sum + Number(x.units || 0), 0)

  return {
    courseCode: program.code,
    courseName: program.name,
    years: program.years,
    totalCurriculumUnits,
    items: enriched,
    grouped,
    checklistTemplate,
  }
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const db = getFirestore()
    const [curriculaSnap, programsSnap] = await Promise.all([
      db.collection('curricula').get(),
      db.collection('programs').get(),
    ])
    const programs = recordsFromSnapshot(programsSnap).map((program) => ({
      ...program,
      code: program.code || program.id,
    }))
    const placements = recordsFromSnapshot(curriculaSnap).flatMap((curriculum) => {
      const storedCourseCode = curriculum.courseCode || curriculum.id
      const program = findCourseRecordByCode(programs, storedCourseCode)
      const courseCode = program?.code || storedCourseCode
      return (curriculum.items || []).map((item) => ({
        courseCode,
        courseName: program?.name || courseCode,
        subjectCode: item.subjectCode,
        year: item.year,
        semester: item.semester,
      }))
    })
    res.json(placements)
  } catch (err) {
    sendError(res, err)
  }
})

router.get('/subject-lookup', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const code = readSubjectCode(req.query.code)

    const db = getFirestore()
    const [subjSnap, currSnap, progSnap] = await Promise.all([
      db.collection('subjects').doc(code).get(),
      db.collection('curricula').get(),
      db.collection('programs').get(),
    ])

    if (!subjSnap.exists) throw new HttpError(404, 'Subject ' + code + ' not found')

    const subject = subjSnap.data()
    const programs = recordsFromSnapshot(progSnap).map((program) => ({
      ...program,
      code: program.code || program.id,
    }))
    const placements = []

    recordsFromSnapshot(currSnap).forEach((curriculum) => {
      const storedCourseCode = curriculum.courseCode || curriculum.id
      const program = findCourseRecordByCode(programs, storedCourseCode)
      const courseCode = program?.code || storedCourseCode
      const found = (curriculum.items || []).filter(
        (item) => normalizeCourseKey(item.subjectCode) === normalizeCourseKey(code)
      )
      found.forEach((item) => {
        placements.push({
          courseCode,
          courseName: program?.name || courseCode,
          year: item.year,
          semester: item.semester,
        })
      })
    })

    res.json({
      subject: {
        code: subject.code,
        title: subject.title,
        units: subject.units,
        prerequisites: subject.prerequisites || [],
        status: normalizeStatus(subject.status),
      },
      placements,
    })
  } catch (err) {
    sendError(res, err)
  }
})

router.get('/:courseCode', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const courseCode = readCourseCode(req.params.courseCode, { status: 404 })

    const db = getFirestore()
    const [programsSnapshot, curriculaSnapshot, subjSnap] = await Promise.all([
      db.collection('programs').get(),
      db.collection('curricula').get(),
      db.collection('subjects').get(),
    ])

    const courseContext = findCourseContext(
      recordsFromSnapshot(programsSnapshot).map((program) => ({
        ...program,
        code: program.code || program.id,
      })),
      recordsFromSnapshot(curriculaSnapshot),
      courseCode
    )
    const items = courseContext.curriculum?.items || []
    const subjectMap = new Map(
      subjSnap.docs.map((document) => [normalizeCourseKey(document.id), document.data()])
    )

    res.json(buildCurriculumView(courseContext.program, items, subjectMap))
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/:courseCode/items', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = readCourseCode(req.params.courseCode, { status: 404 })
    const subjectCode = readSubjectCode(req.body.subjectCode, { field: 'subjectCode' })

    const db = getFirestore()
    const courseContext = await loadCourseContext(db, courseCode)
    const { programRef, curriculumRef, curriculumCourseCode } = courseReferences(
      db,
      courseContext
    )
    await db.runTransaction(async (t) => {
      const [progSnap, currSnap, subjectsSnap] = await Promise.all([
        t.get(programRef),
        t.get(curriculumRef),
        t.get(db.collection('subjects')),
      ])

      if (!progSnap.exists) throw new HttpError(404, 'Course not found')
      if (normalizeStatus(progSnap.data().status) === 'INACTIVE') {
        throw new HttpError(400, courseCode + ' is inactive, so subjects cannot be added to its curriculum')
      }

      const subjectMap = new Map(
        subjectsSnap.docs.map((document) => [normalizeCourseKey(document.id), document.data()])
      )
      const subj = subjectMap.get(normalizeCourseKey(subjectCode))
      if (!subj) throw new HttpError(404, 'Subject not found')
      if (normalizeStatus(subj.status) === 'INACTIVE') {
        throw new HttpError(400, subjectCode + ' is inactive and cannot be added to a curriculum')
      }

      const { year, semester } = readSlot(req.body, progSnap.data().years)
      const currentItems = currSnap.exists ? currSnap.data().items || [] : []

      if (currentItems.some(
        (item) => normalizeCourseKey(item.subjectCode) === normalizeCourseKey(subjectCode)
      )) {
        throw new HttpError(409, subjectCode + ' is already in ' + courseCode + "'s curriculum")
      }
      checkPlacement(subjectCode, year, semester, currentItems, subjectMap)

      t.set(
        curriculumRef,
        {
          courseCode: curriculumCourseCode,
          items: [...currentItems, { subjectCode, year, semester }],
          updatedAt: new Date(),
        },
        { merge: true }
      )
    })

    await recordAuditLog(db, req.user, {
      action: 'curriculum.subject_added',
      targetType: 'curriculum',
      targetId: courseCode,
      summary: 'Added subject ' + subjectCode + ' to ' + courseCode + ' curriculum.',
    })
    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:courseCode/items/:subjectCode', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = readCourseCode(req.params.courseCode, { status: 404 })
    const subjectCode = readSubjectCode(req.params.subjectCode, { status: 404, field: 'subjectCode' })

    const db = getFirestore()
    const courseContext = await loadCourseContext(db, courseCode)
    const { programRef, curriculumRef } = courseReferences(db, courseContext)
    await db.runTransaction(async (t) => {
      const [progSnap, currSnap, subjectsSnap] = await Promise.all([
        t.get(programRef),
        t.get(curriculumRef),
        t.get(db.collection('subjects')),
      ])

      if (!progSnap.exists || !currSnap.exists) throw new HttpError(404, 'Curriculum not found')

      const { year, semester } = readSlot(req.body, progSnap.data().years)
      const items = currSnap.data().items || []
      const idx = items.findIndex(
        (item) => normalizeCourseKey(item.subjectCode) === normalizeCourseKey(subjectCode)
      )
      if (idx === -1) throw new HttpError(404, subjectCode + ' is not in this curriculum')

      const subjectMap = new Map(
        subjectsSnap.docs.map((document) => [normalizeCourseKey(document.id), document.data()])
      )
      checkPlacement(subjectCode, year, semester, items, subjectMap)

      const nextItems = items.map((item, i) => (i === idx ? { ...item, year, semester } : item))
      t.update(curriculumRef, { items: nextItems, updatedAt: new Date() })
    })

    await recordAuditLog(db, req.user, {
      action: 'curriculum.subject_placement_updated',
      targetType: 'curriculum',
      targetId: courseCode,
      summary: 'Updated the placement of subject ' + subjectCode + ' in ' + courseCode + ' curriculum.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.delete('/:courseCode/items/:subjectCode', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = readCourseCode(req.params.courseCode, { status: 404 })
    const subjectCode = readSubjectCode(req.params.subjectCode, { status: 404, field: 'subjectCode' })

    const db = getFirestore()
    const courseContext = await loadCourseContext(db, courseCode)
    const { curriculumRef } = courseReferences(db, courseContext)
    await db.runTransaction(async (t) => {
      const [currSnap, subjectsSnap] = await Promise.all([
        t.get(curriculumRef),
        t.get(db.collection('subjects')),
      ])
      if (!currSnap.exists) throw new HttpError(404, 'Curriculum not found')

      const items = currSnap.data().items || []
      const nextItems = items.filter(
        (item) => normalizeCourseKey(item.subjectCode) !== normalizeCourseKey(subjectCode)
      )
      if (nextItems.length === items.length) {
        throw new HttpError(404, subjectCode + ' is not in this curriculum')
      }

      const subjectMap = new Map(
        subjectsSnap.docs.map((document) => [normalizeCourseKey(document.id), document.data()])
      )
      const dependents = nextItems
        .filter((x) => prereqCodesOf(subjectMap, x.subjectCode).includes(subjectCode))
        .map((x) => x.subjectCode)
      if (dependents.length) {
        throw new HttpError(
          400,
          `Cannot remove ${subjectCode}: ${dependents.join(', ')} in this curriculum ${
            dependents.length === 1 ? 'requires it' : 'require it'
          }. Remove ${dependents.length === 1 ? 'that subject' : 'those subjects'} first.`
        )
      }

      t.update(curriculumRef, { items: nextItems, updatedAt: new Date() })
    })

    await recordAuditLog(db, req.user, {
      action: 'curriculum.subject_removed',
      targetType: 'curriculum',
      targetId: courseCode,
      summary: 'Removed subject ' + subjectCode + ' from ' + courseCode + ' curriculum.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router