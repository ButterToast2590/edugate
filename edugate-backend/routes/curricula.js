const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const CODE = /^[A-Z0-9-]{2,15}$/
const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')
const validCode = (raw) => {
  const code = squash(raw).toUpperCase()
  return CODE.test(code) ? code : null
}

function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message })
  console.error(err)
  res.status(500).json({ error: fallback })
}

function readSlot(body, maxYears) {
  const year = Number(body.year)
  const semester = Number(body.semester)
  if (!Number.isInteger(year) || year < 1 || year > maxYears) {
    throw new HttpError(400, 'Year must be a whole number from 1 to ' + maxYears)
  }
  if (![1, 2, 3].includes(semester)) {
    throw new HttpError(400, 'Semester must be 1 (1st semester), 2 (2nd semester), or 3 (Summer)')
  }
  return { year, semester }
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
        status: s.status || 'ACTIVE',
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

router.get('/subject-lookup', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const code = validCode(req.query.code)
    if (!code) throw new HttpError(400, 'Enter a valid subject code')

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
        status: subject.status || 'ACTIVE',
      },
      placements,
    })
  } catch (err) {
    sendError(res, err, 'Could not look up subject')
  }
})

router.get('/:courseCode', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const courseCode = validCode(req.params.courseCode)
    if (!courseCode) throw new HttpError(404, 'Course not found')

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
    sendError(res, err, 'Could not load curriculum')
  }
})

router.post('/:courseCode/items', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = validCode(req.params.courseCode)
    if (!courseCode) throw new HttpError(404, 'Course not found')

    const subjectCode = validCode(req.body.subjectCode)
    if (!subjectCode) throw new HttpError(400, 'Select a valid subject')

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const progRef = db.collection('programs').doc(courseCode)
      const subjRef = db.collection('subjects').doc(subjectCode)
      const currRef = db.collection('curricula').doc(courseCode)

      const [progSnap, subjSnap, currSnap] = await Promise.all([
        t.get(progRef),
        t.get(subjRef),
        t.get(currRef),
      ])

      if (!progSnap.exists) throw new HttpError(404, 'Course not found')
      if (!subjSnap.exists) throw new HttpError(404, 'Subject not found')

      const subj = subjSnap.data()
      if ((subj.status || 'ACTIVE') === 'INACTIVE') {
        throw new HttpError(400, subjectCode + ' is inactive and cannot be added to a curriculum')
      }

      const { year, semester } = readSlot(req.body, progSnap.data().years)
      const currentItems = currSnap.exists ? currSnap.data().items || [] : []

      if (currentItems.some((x) => x.subjectCode === subjectCode)) {
        throw new HttpError(409, subjectCode + ' is already in ' + courseCode + "'s curriculum")
      }

      const nextItems = [...currentItems, { subjectCode, year, semester }]
      t.set(
        currRef,
        {
          courseCode,
          items: nextItems,
          updatedAt: new Date(),
        },
        { merge: true }
      )
    })

    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not add subject to curriculum')
  }
})

router.patch('/:courseCode/items/:subjectCode', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = validCode(req.params.courseCode)
    const subjectCode = validCode(req.params.subjectCode)
    if (!courseCode || !subjectCode) throw new HttpError(404, 'Curriculum entry not found')

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const progRef = db.collection('programs').doc(courseCode)
      const currRef = db.collection('curricula').doc(courseCode)
      const [progSnap, currSnap] = await Promise.all([t.get(progRef), t.get(currRef)])

      if (!progSnap.exists || !currSnap.exists) throw new HttpError(404, 'Curriculum not found')

      const { year, semester } = readSlot(req.body, progSnap.data().years)
      const items = currSnap.data().items || []
      const idx = items.findIndex((x) => x.subjectCode === subjectCode)
      if (idx === -1) throw new HttpError(404, subjectCode + ' is not in this curriculum')

      const nextItems = items.map((item, i) =>
        i === idx ? { ...item, year, semester } : item
      )
      t.update(currRef, { items: nextItems, updatedAt: new Date() })
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not move subject in curriculum')
  }
})

router.delete('/:courseCode/items/:subjectCode', requireRole('admin'), async (req, res) => {
  try {
    const courseCode = validCode(req.params.courseCode)
    const subjectCode = validCode(req.params.subjectCode)
    if (!courseCode || !subjectCode) throw new HttpError(404, 'Curriculum entry not found')

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const currRef = db.collection('curricula').doc(courseCode)
      const currSnap = await t.get(currRef)
      if (!currSnap.exists) throw new HttpError(404, 'Curriculum not found')

      const items = currSnap.data().items || []
      const nextItems = items.filter((x) => x.subjectCode !== subjectCode)
      if (nextItems.length === items.length) {
        throw new HttpError(404, subjectCode + ' is not in this curriculum')
      }

      t.update(currRef, { items: nextItems, updatedAt: new Date() })
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not remove subject from curriculum')
  }
})

module.exports = router