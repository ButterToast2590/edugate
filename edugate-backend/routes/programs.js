const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const {
  HttpError,
  sendError,
  readCourseCode,
  readCourseName,
  readYears,
  normalizeStatus,
} = require('edugate-shared')

const router = express.Router()

async function nameTaken(db, name, exceptCode) {
  const snap = await db.collection('programs').where('nameKey', '==', name.toLowerCase()).get()
  return snap.docs.some((d) => d.id !== exceptCode)
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const snap = await getFirestore().collection('programs').get()
    const list = snap.docs.map((d) => {
      const p = d.data()
      return { code: p.code, name: p.name, years: p.years, status: normalizeStatus(p.status) }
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
    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase()
    if (!/^[A-Z0-9-]{2,12}$/.test(code)) throw new HttpError(404, 'Course not found')
    const name = readCourseName(req.body.name)
    const years = readYears(req.body.years)
    const db = getFirestore()
    if (await nameTaken(db, name, code)) {
      throw new HttpError(409, 'Another course already uses that name', 'name')
    }

    await db.runTransaction(async (t) => {
      const ref = db.collection('programs').doc(code)
      const [snap, currSnap] = await Promise.all([t.get(ref), t.get(db.collection('curricula').doc(code))])
      if (!snap.exists) throw new HttpError(404, 'Course not found')

      const items = currSnap.exists ? currSnap.data().items || [] : []
      const highest = items.reduce((max, x) => Math.max(max, Number(x.year) || 0), 0)
      if (years < highest) {
        throw new HttpError(
          400,
          `Cannot reduce ${code} to ${years} ${years === 1 ? 'year' : 'years'}: its curriculum already has subjects in year ${highest}. Move or remove them first.`,
          'years'
        )
      }

      t.update(ref, { name, nameKey: name.toLowerCase(), years, updatedAt: new Date() })
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:code/status', requireRole('admin'), async (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase()
    if (!/^[A-Z0-9-]{2,12}$/.test(code)) throw new HttpError(404, 'Course not found')
    if (typeof req.body.active !== 'boolean') {
      throw new HttpError(400, 'active must be true or false')
    }

    const ref = getFirestore().collection('programs').doc(code)
    if (!(await ref.get()).exists) throw new HttpError(404, 'Course not found')
    await ref.update({ status: req.body.active ? 'ACTIVE' : 'INACTIVE', updatedAt: new Date() })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Permanently delete a course that nothing uses (for fixing a mistake in a new entry)
router.delete('/:code', requireRole('admin'), async (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase()
    if (!/^[A-Z0-9-]{2,12}$/.test(code)) throw new HttpError(404, 'Course not found')
    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const ref = db.collection('programs').doc(code)
      const [snap, currSnap] = await Promise.all([t.get(ref), t.get(db.collection('curricula').doc(code))])
      if (!snap.exists) throw new HttpError(404, 'Course not found')

      const count = currSnap.exists ? (currSnap.data().items || []).length : 0
      if (count > 0) {
        throw new HttpError(
          400,
          `Cannot delete ${code}: its curriculum has ${count} ${count === 1 ? 'subject' : 'subjects'}. Remove them first, or deactivate the course instead.`
        )
      }

      t.delete(ref)
      if (currSnap.exists) t.delete(currSnap.ref)
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router
