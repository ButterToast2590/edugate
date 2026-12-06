const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { recordAuditLog } = require('../lib/auditLog')
const {
  HttpError,
  sendError,
  readSubjectCode,
  readSubjectTitle,
  readUnits,
  normalizeStatus,
  subjectInUseMessage,
  curriculumPrerequisiteOrderMessage,
  invalidCurriculumPlacementMessage,
} = require('edugate-shared')
const {
  REQUIRED_GRADE_OPTIONS,
  DEFAULT_REQUIRED_GRADE,
  isValidRequiredGrade,
} = require('../lib/gradeScale')
const {
  getSubjectReferenceCounts,
  getReferencedSubjectCodes,
  getPrerequisiteDependents,
  havePrerequisitesChanged,
  findCurriculumPrerequisiteViolation,
} = require('../lib/subjectDependencies')

const router = express.Router()

const MAX_PREREQUISITES = 10
const isActive = (s) => normalizeStatus(s.status) !== 'INACTIVE'

function readDetails(body) {
  const title = readSubjectTitle(body.title)
  const units = readUnits(body.units)
  return { title, units }
}

function readPrerequisites(body) {
  const raw = body.prerequisites
  if (!Array.isArray(raw)) throw new HttpError(400, 'Prerequisites must be a list')
  if (raw.length > MAX_PREREQUISITES) {
    throw new HttpError(400, 'A subject can have at most ' + MAX_PREREQUISITES + ' prerequisites')
  }
  const seen = new Set()
  return raw.map((p) => {
    if (!p || typeof p !== 'object') throw new HttpError(400, 'Invalid prerequisite entry')
    const code = readSubjectCode(p.code, { field: 'prerequisites' })
    if (seen.has(code)) throw new HttpError(400, code + ' is listed twice as a prerequisite')
    seen.add(code)
    if (!isValidRequiredGrade(p.minGrade)) {
      throw new HttpError(400, 'The required grade for ' + code + ' is not on the grading scale')
    }
    return { code, minGrade: p.minGrade }
  })
}

// Would giving `code` these prerequisites create a loop (A needs B, B needs A)?
function createsLoop(code, prereqCodes, subjects) {
  const stack = [...prereqCodes]
  const seen = new Set()
  while (stack.length) {
    const current = stack.pop()
    if (current === code) return true
    if (seen.has(current)) continue
    seen.add(current)
    const s = subjects.get(current)
    if (s) for (const p of s.prerequisites || []) stack.push(p.code)
  }
  return false
}

function checkPrerequisites(code, prereqs, subjects, existingCodes) {
  const codes = prereqs.map((p) => p.code)
  if (codes.includes(code)) throw new HttpError(400, 'A subject cannot be its own prerequisite')

  const missing = codes.filter((c) => !subjects.has(c))
  if (missing.length) throw new HttpError(400, 'Unknown subject: ' + missing.join(', '))

  // Prerequisites that are already saved may be inactive; new ones must be active
  const inactive = codes.filter((c) => !isActive(subjects.get(c)) && !existingCodes.has(c))
  if (inactive.length) {
    throw new HttpError(400, 'Inactive subjects cannot be added as prerequisites: ' + inactive.join(', '))
  }

  if (createsLoop(code, codes, subjects)) {
    throw new HttpError(
      400,
      'That would create a loop: one of those subjects already requires ' + code + ' (directly or through other subjects)'
    )
  }
}

async function loadCurriculumRecords(transaction, db) {
  const snapshot = await transaction.get(db.collection('curricula'))
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    courseCode: doc.data().courseCode || doc.id,
  }))
}

async function loadSubjectReferenceRecords(transaction, db) {
  const [curricula, offeringsSnapshot] = await Promise.all([
    loadCurriculumRecords(transaction, db),
    transaction.get(db.collection('offerings')),
  ])
  return {
    curricula,
    offerings: offeringsSnapshot.docs.map((doc) => doc.data()),
  }
}

async function loadAll(t, db) {
  const snap = await t.get(db.collection('subjects'))
  return new Map(snap.docs.map((d) => [d.id, d.data()]))
}

router.get('/grade-options', requireRole('admin', 'faculty', 'cashier', 'student'), (req, res) => {
  res.json({ options: REQUIRED_GRADE_OPTIONS, defaultGrade: DEFAULT_REQUIRED_GRADE })
})

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const snap = await getFirestore().collection('subjects').get()
    const list = snap.docs.map((d) => {
      const s = d.data()
      return {
        code: s.code,
        title: s.title,
        units: s.units,
        prerequisites: s.prerequisites || [],
        status: normalizeStatus(s.status),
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
    const code = readSubjectCode(req.body.code)
    const { title, units } = readDetails(req.body)
    const prerequisites = readPrerequisites(req.body)

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      if (subjects.has(code)) throw new HttpError(409, code + ' already exists')
      checkPrerequisites(code, prerequisites, subjects, new Set())
      const now = new Date()
      t.create(db.collection('subjects').doc(code), {
        code,
        title,
        units,
        prerequisites,
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      })
    })
    await recordAuditLog(db, req.user, {
      action: 'subject.created',
      targetType: 'subject',
      targetId: code,
      summary: 'Created subject ' + code + '.',
    })
    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Edit title, units and prerequisites (the code never changes)
router.patch('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = readSubjectCode(req.params.code, { status: 404 })
    const { title, units } = readDetails(req.body)
    const prerequisites = readPrerequisites(req.body)

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      const current = subjects.get(code)
      if (!current) throw new HttpError(404, 'Subject not found')
      const existing = new Set((current.prerequisites || []).map((p) => p.code))
      checkPrerequisites(code, prerequisites, subjects, existing)

      if (havePrerequisitesChanged(current.prerequisites, prerequisites)) {
        const curricula = await loadCurriculumRecords(t, db)
        const violation = findCurriculumPrerequisiteViolation(code, prerequisites, curricula)
        if (violation) {
          if (violation.invalidPlacement) {
            throw new HttpError(
              409,
              invalidCurriculumPlacementMessage(code, violation.courseCode),
              'prerequisites'
            )
          }
          throw new HttpError(
            400,
            curriculumPrerequisiteOrderMessage(code, violation.prerequisiteCode, violation.courseCode),
            'prerequisites'
          )
        }
      }

      t.update(db.collection('subjects').doc(code), {
        title,
        units,
        prerequisites,
        updatedAt: new Date(),
      })
    })
    await recordAuditLog(db, req.user, {
      action: 'subject.updated',
      targetType: 'subject',
      targetId: code,
      summary: 'Updated subject ' + code + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:code/status', requireRole('admin'), async (req, res) => {
  try {
    const code = readSubjectCode(req.params.code, { status: 404 })
    if (typeof req.body.active !== 'boolean') {
      throw new HttpError(400, 'active must be true or false')
    }
    const activate = req.body.active

    const db = getFirestore()
    const changed = await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      const current = subjects.get(code)
      if (!current) throw new HttpError(404, 'Subject not found')
      if (isActive(current) === activate) return false // already in that state

      if (!activate) {
        const { curricula, offerings } = await loadSubjectReferenceRecords(t, db)
        const referenceCounts = getSubjectReferenceCounts(code, curricula, offerings)
        if (referenceCounts.curriculumCount || referenceCounts.offeringCount) {
          throw new HttpError(409, subjectInUseMessage('deactivate', code, referenceCounts))
        }

        const referencedSubjectCodes = getReferencedSubjectCodes(curricula, offerings)
        const dependents = getPrerequisiteDependents(code, subjects, referencedSubjectCodes)
        if (dependents.length) {
          throw new HttpError(
            400,
            'Cannot deactivate ' + code + ': it is a prerequisite of ' + dependents.join(', ') +
              '. Remove it from those subjects first.'
          )
        }
      } else {
        const blocked = (current.prerequisites || [])
          .map((p) => p.code)
          .filter((c) => subjects.has(c) && !isActive(subjects.get(c)))
        if (blocked.length) {
          throw new HttpError(
            400,
            'Cannot activate ' + code + ': its prerequisite ' + blocked.join(', ') +
              ' is inactive. Activate that subject first.'
          )
        }
      }

      t.update(db.collection('subjects').doc(code), {
        status: activate ? 'ACTIVE' : 'INACTIVE',
        updatedAt: new Date(),
      })
      return true
    })
    if (changed) {
      await recordAuditLog(db, req.user, {
        action: activate ? 'subject.activated' : 'subject.deactivated',
        targetType: 'subject',
        targetId: code,
        summary: (activate ? 'Activated' : 'Deactivated') + ' subject ' + code + '.',
      })
    }
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Permanently delete a subject that nothing uses (for fixing a mistake in a new entry)
router.delete('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = readSubjectCode(req.params.code, { status: 404 })

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      if (!subjects.has(code)) throw new HttpError(404, 'Subject not found')

      const { curricula, offerings } = await loadSubjectReferenceRecords(t, db)
      const referenceCounts = getSubjectReferenceCounts(code, curricula, offerings)
      if (referenceCounts.curriculumCount || referenceCounts.offeringCount) {
        throw new HttpError(409, subjectInUseMessage('delete', code, referenceCounts))
      }

      const usedBy = [...subjects.values()]
        .filter((s) => (s.prerequisites || []).some((p) => p.code === code))
        .map((s) => s.code)
      if (usedBy.length) {
        throw new HttpError(
          400,
          'Cannot delete ' + code + ': it is a prerequisite of ' + usedBy.join(', ') +
            '. Remove it from those subjects first.'
        )
      }

      t.delete(db.collection('subjects').doc(code))
    })
    await recordAuditLog(db, req.user, {
      action: 'subject.deleted',
      targetType: 'subject',
      targetId: code,
      summary: 'Deleted subject ' + code + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router