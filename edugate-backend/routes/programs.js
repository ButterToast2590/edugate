const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { recordAuditLog } = require('../lib/auditLog')
const {
  HttpError,
  sendError,
  readCourseCode,
  readCourseName,
  readYears,
  normalizeStatus,
  normalizeCourseKey,
} = require('edugate-shared')
const { findCourseDocumentByCode } = require('../lib/courseRecordLookup')

const router = express.Router()

async function nameTaken(db, name, exceptCode) {
  const snap = await db.collection('programs').where('nameKey', '==', name.toLowerCase()).get()
  const exceptKey = normalizeCourseKey(exceptCode)
  return snap.docs.some((document) => {
    const data = document.data()
    return ![document.id, data.code].some((code) => normalizeCourseKey(code) === exceptKey)
  })
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const snap = await getFirestore().collection('programs').get()
    const list = snap.docs.map((d) => {
      const p = d.data()
      return {
        code: normalizeCourseKey(p.code || d.id),
        name: p.name,
        years: p.years,
        status: normalizeStatus(p.status),
      }
    })
    list.sort((a, b) => a.code.localeCompare(b.code))
    res.json(list)
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  try {
    const code = readCourseCode(req.body.code)
    const name = readCourseName(req.body.name)
    const years = readYears(req.body.years)
    const db = getFirestore()
    const existingPrograms = await db.collection('programs').get()
    if (findCourseDocumentByCode(existingPrograms, code)) {
      throw new HttpError(409, code + ' already exists', 'code')
    }
    if (await nameTaken(db, name, code)) {
      throw new HttpError(409, 'Another course already uses that name', 'name')
    }

    const now = new Date()
    try {
      await db.collection('programs').doc(code).create({
        code,
        name,
        nameKey: name.toLowerCase(),
        years,
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      })
    } catch (err) {
      if (err.code === 6) throw new HttpError(409, code + ' already exists', 'code')
      throw err
    }
    await recordAuditLog(db, req.user, {
      action: 'course.created',
      targetType: 'course',
      targetId: code,
      summary: 'Created course ' + code + '.',
    })
    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = readCourseCode(req.params.code, { field: 'code', status: 404 })
    const name = readCourseName(req.body.name)
    const years = readYears(req.body.years)
    const db = getFirestore()
    if (await nameTaken(db, name, code)) {
      throw new HttpError(409, 'Another course already uses that name', 'name')
    }

    await db.runTransaction(async (t) => {
      const [programsSnapshot, curriculaSnapshot] = await Promise.all([
        t.get(db.collection('programs')),
        t.get(db.collection('curricula')),
      ])
      const programDocument = findCourseDocumentByCode(programsSnapshot, code)
      if (!programDocument) throw new HttpError(404, 'Course not found')
      const curriculumDocument = findCourseDocumentByCode(curriculaSnapshot, code)

      const items = curriculumDocument ? curriculumDocument.data().items || [] : []
      const highest = items.reduce((max, x) => Math.max(max, Number(x.year) || 0), 0)
      if (years < highest) {
        throw new HttpError(
          400,
          `Cannot reduce ${code} to ${years} ${years === 1 ? 'year' : 'years'}: its curriculum already has subjects in year ${highest}. Move or remove them first.`,
          'years'
        )
      }

      t.update(programDocument.ref, { name, nameKey: name.toLowerCase(), years, updatedAt: new Date() })
    })

    await recordAuditLog(db, req.user, {
      action: 'course.updated',
      targetType: 'course',
      targetId: code,
      summary: 'Updated course ' + code + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:code/status', requireRole('admin'), async (req, res) => {
  try {
    const code = readCourseCode(req.params.code, { field: 'code', status: 404 })
    if (typeof req.body.active !== 'boolean') {
      throw new HttpError(400, 'active must be true or false')
    }

    const db = getFirestore()
    const programsSnapshot = await db.collection('programs').get()
    const programDocument = findCourseDocumentByCode(programsSnapshot, code)
    if (!programDocument) throw new HttpError(404, 'Course not found')
    await programDocument.ref.update({
      status: req.body.active ? 'ACTIVE' : 'INACTIVE',
      updatedAt: new Date(),
    })
    await recordAuditLog(db, req.user, {
      action: req.body.active ? 'course.activated' : 'course.deactivated',
      targetType: 'course',
      targetId: code,
      summary: (req.body.active ? 'Activated' : 'Deactivated') + ' course ' + code + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Permanently delete a course that nothing uses (for fixing a mistake in a new entry)
router.delete('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = readCourseCode(req.params.code, { field: 'code', status: 404 })
    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const [programsSnapshot, curriculaSnapshot, feeSchedulesSnap] = await Promise.all([
        t.get(db.collection('programs')),
        t.get(db.collection('curricula')),
        t.get(db.collection('tuitionFeeSchedules').where('programCode', '==', code).limit(1)),
      ])
      const programDocument = findCourseDocumentByCode(programsSnapshot, code)
      if (!programDocument) throw new HttpError(404, 'Course not found')
      const curriculumDocument = findCourseDocumentByCode(curriculaSnapshot, code)

      const count = curriculumDocument ? (curriculumDocument.data().items || []).length : 0
      if (count > 0) {
        throw new HttpError(
          400,
          `Cannot delete ${code}: its curriculum has ${count} ${count === 1 ? 'subject' : 'subjects'}. Remove them first, or deactivate the course instead.`
        )
      }
      if (!feeSchedulesSnap.empty) {
        throw new HttpError(
          409,
          'Cannot delete ' + code + ': a tuition fee schedule is configured for this course. Remove the schedule first.'
        )
      }

      t.delete(programDocument.ref)
      if (curriculumDocument) t.delete(curriculumDocument.ref)
    })

    await recordAuditLog(db, req.user, {
      action: 'course.deleted',
      targetType: 'course',
      targetId: code,
      summary: 'Deleted course ' + code + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router
