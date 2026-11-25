const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

const isTime = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s))

// Is enrollment open right now for this period?
function isEnrollmentOpen(p, now = new Date()) {
  if (!p.isCurrent) return false
  if (p.override === 'open') return true
  if (p.override === 'closed') return false
  return now >= new Date(p.enrollmentStart) && now <= new Date(p.enrollmentEnd)
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  const snap = await getFirestore().collection('academicPeriods').get()
  const periods = snap.docs.map((d) => {
    const p = d.data()
    return { ...p, override: p.override || null, enrollmentOpen: isEnrollmentOpen(p) }
  })
  periods.sort((a, b) => b.academicYear.localeCompare(a.academicYear) || b.semester - a.semester)
  res.json(periods)
})

router.post('/', requireRole('admin'), async (req, res) => {
  const db = getFirestore()
  const { semester, enrollmentStart, enrollmentEnd } = req.body
  const academicYear = String(req.body.academicYear || '').trim()

  const match = academicYear.match(/^(\d{4})-(\d{4})$/)
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    return res.status(400).json({ error: 'Academic year must look like 2026-2027' })
  }
  if (![1, 2, 3].includes(semester)) {
    return res.status(400).json({ error: 'Semester must be 1, 2 or 3 (summer)' })
  }
  if (!isTime(enrollmentStart) || !isTime(enrollmentEnd)) {
    return res.status(400).json({ error: 'Enrollment opening and closing date and time are required' })
  }
  if (Date.parse(enrollmentEnd) <= Date.parse(enrollmentStart)) {
    return res.status(400).json({ error: 'Closing time must be after the opening time' })
  }

  const id = academicYear + '-S' + semester
  const ref = db.collection('academicPeriods').doc(id)
  if ((await ref.get()).exists) {
    return res.status(409).json({ error: id + ' already exists' })
  }

  await ref.set({
    id,
    academicYear,
    semester,
    enrollmentStart: new Date(enrollmentStart).toISOString(),
    enrollmentEnd: new Date(enrollmentEnd).toISOString(),
    isCurrent: false,
    override: null,
  })
  res.status(201).json({ ok: true })
})

// Make one period the current one (and unset the old one)
router.patch('/:id/current', requireRole('admin'), async (req, res) => {
  const db = getFirestore()
  const ref = db.collection('academicPeriods').doc(req.params.id)
  if (!(await ref.get()).exists) {
    return res.status(404).json({ error: 'Academic period not found' })
  }

  const currentOnes = await db.collection('academicPeriods').where('isCurrent', '==', true).get()
  const batch = db.batch()
  currentOnes.docs.forEach((d) => {
    if (d.id !== ref.id) batch.update(d.ref, { isCurrent: false, override: null })
  })
  batch.update(ref, { isCurrent: true, override: null })
  await batch.commit()
  res.json({ ok: true })
})

// Manual override: 'open', 'closed', or null (follow the schedule)
router.patch('/:id/override', requireRole('admin'), async (req, res) => {
  const ref = getFirestore().collection('academicPeriods').doc(req.params.id)
  const snap = await ref.get()
  if (!snap.exists) {
    return res.status(404).json({ error: 'Academic period not found' })
  }
  const { mode } = req.body
  if (!['open', 'closed', null].includes(mode)) {
    return res.status(400).json({ error: 'mode must be open, closed or null' })
  }
  if (mode !== null && !snap.data().isCurrent) {
    return res.status(400).json({ error: 'Set this period as current first' })
  }
  await ref.update({ override: mode })
  res.json({ ok: true })
})

module.exports = router
module.exports.isEnrollmentOpen = isEnrollmentOpen