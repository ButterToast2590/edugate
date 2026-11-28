const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const {
  REQUIRED_GRADE_OPTIONS,
  DEFAULT_REQUIRED_GRADE,
  isValidRequiredGrade,
} = require('../lib/gradeScale')

const router = express.Router()

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const CODE = /^[A-Z0-9-]{2,15}$/
const MAX_PREREQUISITES = 10
const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')
const isActive = (s) => s.status !== 'INACTIVE'

function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message })
  console.error(err)
  res.status(500).json({ error: fallback })
}

function readDetails(body) {
  const title = squash(body.title)
  const units = body.units
  if (title.length < 3 || title.length > 120) {
    throw new HttpError(400, 'Title must be 3 to 120 characters')
  }
  if (
    typeof units !== 'number' ||
    !Number.isFinite(units) ||
    units < 0.5 ||
    units > 12 ||
    (units * 2) % 1 !== 0
  ) {
    throw new HttpError(400, 'Units must be between 0.5 and 12, in steps of 0.5')
  }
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
    const code = squash(p.code).toUpperCase()
    if (!CODE.test(code)) throw new HttpError(400, 'Each prerequisite needs a valid subject code')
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

async function loadAll(t, db) {
  const snap = await t.get(db.collection('subjects'))
  return new Map(snap.docs.map((d) => [d.id, d.data()]))
}

const validCode = (raw) => {
  const code = squash(raw).toUpperCase()
  return CODE.test(code) ? code : null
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
        status: s.status || 'ACTIVE',
      }
    })
    list.sort((a, b) => a.code.localeCompare(b.code))
    res.json(list)
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not load subjects' })
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  try {
    const code = validCode(req.body.code)
    if (!code) {
      throw new HttpError(
        400,
        'Subject code must be 2 to 15 characters: letters, numbers and dashes only (for example IT101)'
      )
    }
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
    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not save the subject')
  }
})

// Edit title, units and prerequisites (the code never changes)
router.patch('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = validCode(req.params.code)
    if (!code) throw new HttpError(404, 'Subject not found')
    const { title, units } = readDetails(req.body)
    const prerequisites = readPrerequisites(req.body)

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      const current = subjects.get(code)
      if (!current) throw new HttpError(404, 'Subject not found')
      const existing = new Set((current.prerequisites || []).map((p) => p.code))
      checkPrerequisites(code, prerequisites, subjects, existing)
      t.update(db.collection('subjects').doc(code), {
        title,
        units,
        prerequisites,
        updatedAt: new Date(),
      })
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not update the subject')
  }
})

router.patch('/:code/status', requireRole('admin'), async (req, res) => {
  try {
    const code = validCode(req.params.code)
    if (!code) throw new HttpError(404, 'Subject not found')
    if (typeof req.body.active !== 'boolean') {
      throw new HttpError(400, 'active must be true or false')
    }
    const activate = req.body.active

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      const current = subjects.get(code)
      if (!current) throw new HttpError(404, 'Subject not found')
      if (isActive(current) === activate) return // already in that state

      if (!activate) {
        const dependents = [...subjects.values()]
          .filter((s) => isActive(s) && (s.prerequisites || []).some((p) => p.code === code))
          .map((s) => s.code)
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
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not change the subject status')
  }
})

// Permanently delete a subject that nothing uses (for fixing a mistake in a new entry)
router.delete('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = validCode(req.params.code)
    if (!code) throw new HttpError(404, 'Subject not found')

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const subjects = await loadAll(t, db)
      if (!subjects.has(code)) throw new HttpError(404, 'Subject not found')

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
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not delete the subject')
  }
})

module.exports = router