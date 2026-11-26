const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

// Today's date in the Philippines, as YYYY-MM-DD
const todayPH = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })

const nameOf = (u) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || '(unknown)'

// Assigned and unassigned faculty for one academic period
router.get('/', requireRole('admin'), async (req, res) => {
  const periodId = String(req.query.periodId || '')
  if (!periodId) return res.status(400).json({ error: 'periodId is required' })

  try {
    const db = getFirestore()
    const [assignSnap, facultySnap] = await Promise.all([
      db.collection('enrollmentAssignments').where('periodId', '==', periodId).get(),
      db.collection('users').where('role', '==', 'faculty').get(),
    ])

    const faculty = new Map(facultySnap.docs.map((d) => [d.id, d.data()]))
    const today = todayPH()
    const assignedIds = new Set()

    const assigned = assignSnap.docs.map((d) => {
      const a = d.data()
      const u = faculty.get(a.uid) || {}
      assignedIds.add(a.uid)
      return {
        uid: a.uid,
        name: nameOf(u),
        email: u.email || '',
        department: u.department || '',
        startDate: a.startDate,
        endDate: a.endDate,
        active: (u.status || 'ACTIVE') === 'ACTIVE',
        dutyStatus: today < a.startDate ? 'upcoming' : today > a.endDate ? 'ended' : 'on',
      }
    })

    const unassigned = facultySnap.docs
      .map((d) => d.data())
      .filter((u) => (u.status || 'ACTIVE') === 'ACTIVE' && !assignedIds.has(u.uid))
      .map((u) => ({ uid: u.uid, name: nameOf(u), email: u.email, department: u.department || '' }))

    assigned.sort((a, b) => a.name.localeCompare(b.name))
    unassigned.sort((a, b) => a.name.localeCompare(b.name))
    res.json({ assigned, unassigned })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not load enrollment personnel' })
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  const periodId = String(req.body.periodId || '')
  const uid = String(req.body.uid || '')
  const { startDate, endDate } = req.body

  if (!periodId || !uid || periodId.includes('/') || uid.includes('/')) {
    return res.status(400).json({ error: 'Choose an academic period and a faculty member' })
  }
  if (!isDate(startDate) || !isDate(endDate)) {
    return res.status(400).json({ error: 'Start and end dates are required' })
  }
  if (endDate < startDate) {
    return res.status(400).json({ error: 'End date cannot be before the start date' })
  }

  try {
    const db = getFirestore()
    const period = await db.collection('academicPeriods').doc(periodId).get()
    if (!period.exists) return res.status(404).json({ error: 'Academic period not found' })

    const user = await db.collection('users').doc(uid).get()
    if (!user.exists || user.data().role !== 'faculty') {
      return res.status(404).json({ error: 'Faculty member not found' })
    }
    if ((user.data().status || 'ACTIVE') !== 'ACTIVE') {
      return res.status(400).json({ error: 'Inactive faculty cannot be assigned' })
    }

    const ref = db.collection('enrollmentAssignments').doc(periodId + '_' + uid)
    if ((await ref.get()).exists) {
      return res.status(409).json({ error: 'This faculty member is already assigned to this period' })
    }

    await ref.set({ id: ref.id, periodId, uid, startDate, endDate, createdAt: new Date() })
    res.status(201).json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not save the assignment' })
  }
})

// Change the duty dates
router.patch('/:periodId/:uid', requireRole('admin'), async (req, res) => {
  const { startDate, endDate } = req.body
  if (!isDate(startDate) || !isDate(endDate)) {
    return res.status(400).json({ error: 'Start and end dates are required' })
  }
  if (endDate < startDate) {
    return res.status(400).json({ error: 'End date cannot be before the start date' })
  }

  try {
    const ref = getFirestore()
      .collection('enrollmentAssignments')
      .doc(req.params.periodId + '_' + req.params.uid)
    if (!(await ref.get()).exists) return res.status(404).json({ error: 'Assignment not found' })
    await ref.update({ startDate, endDate })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not update the assignment' })
  }
})

// Remove from enrollment duty (the faculty account is not touched)
router.delete('/:periodId/:uid', requireRole('admin'), async (req, res) => {
  try {
    const ref = getFirestore()
      .collection('enrollmentAssignments')
      .doc(req.params.periodId + '_' + req.params.uid)
    if (!(await ref.get()).exists) return res.status(404).json({ error: 'Assignment not found' })
    await ref.delete()
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not remove the assignment' })
  }
})

module.exports = router