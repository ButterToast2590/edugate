const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

// Anyone logged in can read the catalog
router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  const snap = await getFirestore().collection('courses').orderBy('courseCode').get()
  res.json(snap.docs.map((d) => d.data()))
})

// Only admins can add courses
router.post('/', requireRole('admin'), async (req, res) => {
  const db = getFirestore()
  const { title, units, pricePerUnit, prerequisites, yearLevel, semester } = req.body
  const code = String(req.body.courseCode || '').trim().toUpperCase()
  const program = String(req.body.program || '').trim().toUpperCase()

  if (!/^[A-Z0-9-]+$/.test(code)) {
    return res.status(400).json({ error: 'Course code may only use letters, numbers and dashes' })
  }
  if (!/^[A-Z0-9-]+$/.test(program)) {
    return res.status(400).json({ error: 'Program is required (for example BSIT)' })
  }
  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: 'Title is required' })
  }
  if (!Number.isFinite(units) || units <= 0) {
    return res.status(400).json({ error: 'Units must be a number above 0' })
  }
  if (!Number.isFinite(pricePerUnit) || pricePerUnit < 0) {
    return res.status(400).json({ error: 'Price per unit must be 0 or more' })
  }
  if (![1, 2, 3, 4].includes(yearLevel)) {
    return res.status(400).json({ error: 'Year level must be 1 to 4' })
  }
  if (![1, 2, 3].includes(semester)) {
    return res.status(400).json({ error: 'Semester must be 1, 2 or 3 (summer)' })
  }
  if (!Array.isArray(prerequisites)) {
    return res.status(400).json({ error: 'Prerequisites must be a list' })
  }

  const prereqs = prerequisites.map((p) => String(p).trim().toUpperCase())
  if (prereqs.includes(code)) {
    return res.status(400).json({ error: 'A course cannot be its own prerequisite' })
  }

  const ref = db.collection('courses').doc(code)
  if ((await ref.get()).exists) {
    return res.status(409).json({ error: code + ' already exists' })
  }

  const snaps = await Promise.all(prereqs.map((p) => db.collection('courses').doc(p).get()))
  const missing = prereqs.filter((p, i) => !snaps[i].exists)
  if (missing.length) {
    return res.status(400).json({ error: 'Unknown prerequisite: ' + missing.join(', ') })
  }

  await ref.set({
    courseCode: code,
    title: String(title).trim(),
    units,
    pricePerUnit,
    program,
    yearLevel,
    semester,
    prerequisites: prereqs,
  })
  res.status(201).json({ ok: true })
})

// Only admins can delete, and not if another course needs it
router.delete('/:code', requireRole('admin'), async (req, res) => {
  const db = getFirestore()
  const code = req.params.code.toUpperCase()
  const used = await db
    .collection('courses')
    .where('prerequisites', 'array-contains', code)
    .limit(1)
    .get()
  if (!used.empty) {
    return res.status(400).json({ error: code + ' is a prerequisite of another course' })
  }
  await db.collection('courses').doc(code).delete()
  res.json({ ok: true })
})

module.exports = router