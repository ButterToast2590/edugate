const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

const CODE = /^[A-Z0-9-]{2,12}$/
const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

// Returns an error message, or null when the details are fine
function checkDetails(name, years) {
  if (name.length < 3 || name.length > 100) return 'Course name must be 3 to 100 characters'
  if (!Number.isInteger(years) || years < 1 || years > 6) {
    return 'Years must be a whole number from 1 to 6'
  }
  return null
}

async function nameTaken(db, name, exceptCode) {
  const snap = await db.collection('programs').where('nameKey', '==', name.toLowerCase()).get()
  return snap.docs.some((d) => d.id !== exceptCode)
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const snap = await getFirestore().collection('programs').get()
    const list = snap.docs.map((d) => {
      const p = d.data()
      return { code: p.code, name: p.name, years: p.years, status: p.status || 'ACTIVE' }
    })
    list.sort((a, b) => a.code.localeCompare(b.code))
    res.json(list)
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not load courses' })
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  const code = squash(req.body.code).toUpperCase()
  const name = squash(req.body.name)
  const years = req.body.years

  if (!CODE.test(code)) {
    return res.status(400).json({
      error: 'Course code must be 2 to 12 characters: letters, numbers and dashes only (for example BSIT)',
    })
  }
  const problem = checkDetails(name, years)
  if (problem) return res.status(400).json({ error: problem })

  try {
    const db = getFirestore()
    if (await nameTaken(db, name, code)) {
      return res.status(409).json({ error: 'Another course already uses that name' })
    }
    const now = new Date()
    await db.collection('programs').doc(code).create({
      code,
      name,
      nameKey: name.toLowerCase(),
      years,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    })
    res.status(201).json({ ok: true })
  } catch (err) {
    if (err.code === 6) return res.status(409).json({ error: code + ' already exists' })
    console.error(err)
    res.status(500).json({ error: 'Could not save the course' })
  }
})

router.patch('/:code', requireRole('admin'), async (req, res) => {
  const code = String(req.params.code).toUpperCase()
  const name = squash(req.body.name)
  const years = req.body.years

  if (!CODE.test(code)) return res.status(404).json({ error: 'Course not found' })
  const problem = checkDetails(name, years)
  if (problem) return res.status(400).json({ error: problem })

  try {
    const db = getFirestore()
    const ref = db.collection('programs').doc(code)
    if (!(await ref.get()).exists) return res.status(404).json({ error: 'Course not found' })
    if (await nameTaken(db, name, code)) {
      return res.status(409).json({ error: 'Another course already uses that name' })
    }
    await ref.update({ name, nameKey: name.toLowerCase(), years, updatedAt: new Date() })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not update the course' })
  }
})

router.patch('/:code/status', requireRole('admin'), async (req, res) => {
  const code = String(req.params.code).toUpperCase()
  if (!CODE.test(code)) return res.status(404).json({ error: 'Course not found' })
  if (typeof req.body.active !== 'boolean') {
    return res.status(400).json({ error: 'active must be true or false' })
  }

  try {
    const ref = getFirestore().collection('programs').doc(code)
    if (!(await ref.get()).exists) return res.status(404).json({ error: 'Course not found' })
    await ref.update({ status: req.body.active ? 'ACTIVE' : 'INACTIVE', updatedAt: new Date() })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not change the course status' })
  }
})

// Permanently delete a course that nothing uses (for fixing a mistake in a new entry)
router.delete('/:code', requireRole('admin'), async (req, res) => {
  const code = String(req.params.code).toUpperCase()
  if (!CODE.test(code)) return res.status(404).json({ error: 'Course not found' })

  try {
    const ref = getFirestore().collection('programs').doc(code)
    if (!(await ref.get()).exists) return res.status(404).json({ error: 'Course not found' })
    await ref.delete()
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not delete the course' })
  }
})

module.exports = router