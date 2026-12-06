const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const {
  HttpError,
  sendError,
  readCourseCode,
  readSubjectCode,
  normalizeStatus,
} = require('edugate-shared')

const router = express.Router()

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
  (subjectMap.get(code)?.prerequisites || []).map((p) => p.code)

function checkPlacement(subjectCode, year, semester, items, subjectMap) {
  const term = termIndex(year, semester)
  const others = items.filter((x) => x.subjectCode !== subjectCode)
  const slot = new Map(others.map((x) => [x.subjectCode, termIndex(x.year, x.semester)]))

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
      prereqCodesOf(subjectMap, other.subjectCode).includes(subjectCode) &&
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
      const s = subjectMap.get(item.subjectCode)
      if (!s) return null
      return {
        subjectCode: s.code,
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

  const grouped = []
  for (let y = 1; y <= program.years; y++) {
    for (const sem of [1, 2, 3]) {
      const subjects = enriched.filter((x) => x.year === y && x.semester === sem)
      if (subjects.length > 0 || sem !== 3) {
        const totalUnits = subjects.reduce((sum, x) => sum + Number(x.units || 0), 0)
        grouped.push({
          year: y,
          semester: sem,
          totalUnits,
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
    const programs = new Map(programsSnap.docs.map((doc) => [doc.id, doc.data()]))
    const placements = curriculaSnap.docs.flatMap((doc) => {
      const curriculum = doc.data()
      const courseCode = curriculum.courseCode || doc.id
      const program = programs.get(courseCode)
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
    const progMap = new Map(progSnap.docs.map((d) => [d.id, d.data()]))
    const placements = []

    currSnap.docs.forEach((doc) => {
      const c = doc.data()
      const found = (c.items || []).filter((item) => item.subjectCode === code)
      found.forEach((item) => {
        const prog = progMap.get(c.courseCode)
        placements.push({
          courseCode: c.courseCode,
          courseName: prog?.name || c.courseCode,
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
    const [progSnap, currSnap, subjSnap] = await Promise.all([
      db.collection('programs').doc(courseCode).get(),
      db.collection('curricula').doc(courseCode).get(),
      db.collection('subjects').get(),
    ])

    if (!progSnap.exists) throw new HttpError(404, 'Course not found')

    const program = progSnap.data()
    const items = currSnap.exists ? currSnap.data().items || [] : []
    const subjectMap = new Map(subjSnap.docs.map((d) => [d.id, d.data()]))

    res.json(buildCurriculumView(program, items, subjectMap))
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/:courseCode/items', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = readCourseCode(req.params.courseCode, { status: 404 })
    const subjectCode = readSubjectCode(req.body.subjectCode, { field: 'subjectCode' })

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const progRef = db.collection('programs').doc(courseCode)
      const currRef = db.collection('curricula').doc(courseCode)

      const [progSnap, currSnap, subjectsSnap] = await Promise.all([
        t.get(progRef),
        t.get(currRef),
        t.get(db.collection('subjects')),
      ])

      if (!progSnap.exists) throw new HttpError(404, 'Course not found')
      if (normalizeStatus(progSnap.data().status) === 'INACTIVE') {
        throw new HttpError(400, courseCode + ' is inactive, so subjects cannot be added to its curriculum')
      }

      const subjectMap = new Map(subjectsSnap.docs.map((d) => [d.id, d.data()]))
      const subj = subjectMap.get(subjectCode)
      if (!subj) throw new HttpError(404, 'Subject not found')
      if (normalizeStatus(subj.status) === 'INACTIVE') {
        throw new HttpError(400, subjectCode + ' is inactive and cannot be added to a curriculum')
      }

      const { year, semester } = readSlot(req.body, progSnap.data().years)
      const currentItems = currSnap.exists ? currSnap.data().items || [] : []

      if (currentItems.some((x) => x.subjectCode === subjectCode)) {
        throw new HttpError(409, subjectCode + ' is already in ' + courseCode + "'s curriculum")
      }
      checkPlacement(subjectCode, year, semester, currentItems, subjectMap)

      t.set(
        currRef,
        {
          courseCode,
          items: [...currentItems, { subjectCode, year, semester }],
          updatedAt: new Date(),
        },
        { merge: true }
      )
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
    await db.runTransaction(async (t) => {
      const progRef = db.collection('programs').doc(courseCode)
      const currRef = db.collection('curricula').doc(courseCode)
      const [progSnap, currSnap, subjectsSnap] = await Promise.all([
        t.get(progRef),
        t.get(currRef),
        t.get(db.collection('subjects')),
      ])

      if (!progSnap.exists || !currSnap.exists) throw new HttpError(404, 'Curriculum not found')

      const { year, semester } = readSlot(req.body, progSnap.data().years)
      const items = currSnap.data().items || []
      const idx = items.findIndex((x) => x.subjectCode === subjectCode)
      if (idx === -1) throw new HttpError(404, subjectCode + ' is not in this curriculum')

      const subjectMap = new Map(subjectsSnap.docs.map((d) => [d.id, d.data()]))
      checkPlacement(subjectCode, year, semester, items, subjectMap)

      const nextItems = items.map((item, i) => (i === idx ? { ...item, year, semester } : item))
      t.update(currRef, { items: nextItems, updatedAt: new Date() })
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
    await db.runTransaction(async (t) => {
      const currRef = db.collection('curricula').doc(courseCode)
      const [currSnap, subjectsSnap] = await Promise.all([
        t.get(currRef),
        t.get(db.collection('subjects')),
      ])
      if (!currSnap.exists) throw new HttpError(404, 'Curriculum not found')

      const items = currSnap.data().items || []
      const nextItems = items.filter((x) => x.subjectCode !== subjectCode)
      if (nextItems.length === items.length) {
        throw new HttpError(404, subjectCode + ' is not in this curriculum')
      }

      const subjectMap = new Map(subjectsSnap.docs.map((d) => [d.id, d.data()]))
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

      t.update(currRef, { items: nextItems, updatedAt: new Date() })
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router