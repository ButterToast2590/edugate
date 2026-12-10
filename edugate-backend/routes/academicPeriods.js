const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { HttpError, sendError } = require('edugate-shared')
const { recordAuditLog } = require('../lib/auditLog')

const router = express.Router()

const PERIOD_ID = /^\d{4}-\d{4}-S[123]$/
const MAX_WINDOW_MS = 366 * 24 * 60 * 60 * 1000
const MIN_WINDOW_MS = 24 * 60 * 60 * 1000

const validId = (raw) => {
  const id = String(raw || '')
  return PERIOD_ID.test(id) ? id : null
}

const { currentYear, isYearOver } = require('../lib/dates')

// Is enrollment open right now for this period?
function isEnrollmentOpen(p, now = new Date()) {
  if (!p.isCurrent) return false
  if (p.override === 'open') return true
  if (p.override === 'closed') return false
  return now >= new Date(p.enrollmentStart) && now <= new Date(p.enrollmentEnd)
}

function readWindow(body) {
  const { enrollmentStart, enrollmentEnd } = body
  if (typeof enrollmentStart !== 'string' || typeof enrollmentEnd !== 'string') {
    throw new HttpError(400, 'Enrollment opening and closing date and time are required')
  }
  const start = new Date(enrollmentStart)
  const end = new Date(enrollmentEnd)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new HttpError(400, 'Enrollment opening and closing date and time are required')
  }
  if (end <= start) throw new HttpError(400, 'Closing time must be after the opening time', 'enrollmentEnd')
  if (end - start < MIN_WINDOW_MS) {
    throw new HttpError(400, 'Enrollment window must be at least 24 hours long.', 'enrollmentEnd')
  }
  if (end <= new Date()) throw new HttpError(400, 'The closing time must be in the future', 'enrollmentEnd')
  if (end - start > MAX_WINDOW_MS) {
    throw new HttpError(400, 'Enrollment cannot stay open for more than a year', 'enrollmentEnd')
  }
  return { enrollmentStart: start.toISOString(), enrollmentEnd: end.toISOString() }
}

// The enrollment window must fall in or near its academic year (catches a wrong year)
function checkWindowFitsYear(win, firstYear) {
  const earliest = new Date(firstYear - 1, 0, 1)
  const latest = new Date(firstYear + 2, 0, 1)
  if (new Date(win.enrollmentStart) < earliest || new Date(win.enrollmentEnd) >= latest) {
    throw new HttpError(
      400,
      'For academic year ' + firstYear + '-' + (firstYear + 1) +
        ', the enrollment dates must be between January 1, ' + (firstYear - 1) +
        ' and December 31, ' + (firstYear + 1),
      'enrollmentStart'
    )
  }
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const snap = await getFirestore().collection('academicPeriods').get()
    const periods = snap.docs.map((d) => {
      const p = d.data()
      return { ...p, override: p.override || null, enrollmentOpen: isEnrollmentOpen(p) }
    })
    periods.sort((a, b) => b.academicYear.localeCompare(a.academicYear) || b.semester - a.semester)
    res.json(periods)
  } catch (err) {
    sendError(res, err, { context: 'GET /api/academic-periods' })
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  let id = ''
  try {
    const academicYear = String(req.body.academicYear || '').trim()
    const match = academicYear.match(/^(\d{4})-(\d{4})$/)
    const first = match ? Number(match[1]) : 0
    if (!match || Number(match[2]) !== first + 1) {
      throw new HttpError(400, 'Academic year must look like 2026-2027', 'academicYear')
    }

    // Only the current year's academic year can be created
    const thisYear = currentYear()
    if (first !== thisYear) {
      throw new HttpError(
        400,
        'Academic periods can only be created for the current year: ' + thisYear + '-' + (thisYear + 1),
        'academicYear'
      )
    }

    const { semester } = req.body
    if (![1, 2, 3].includes(semester)) {
      throw new HttpError(400, 'Semester must be 1, 2 or 3 (summer)', 'semester')
    }
    const win = readWindow(req.body)
    checkWindowFitsYear(win, first)

    id = academicYear + '-S' + semester
    await getFirestore().collection('academicPeriods').doc(id).create({
      id,
      academicYear,
      semester,
      ...win,
      isCurrent: false,
      override: null,
      createdAt: new Date(),
    })
    await recordAuditLog(getFirestore(), req.user, {
      action: 'academic_period.created',
      targetType: 'academic_period',
      targetId: id,
      summary: 'Created academic period ' + id + '.',
    })
    res.status(201).json({ ok: true })
  } catch (err) {
    if (err.code === 6) return sendError(res, new HttpError(409, id + ' already exists', 'academicYear'))
    sendError(res, err)
  }
})

// Fix the enrollment dates (the year and semester never change)
router.patch('/:id', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)
    if (!id) throw new HttpError(404, 'Academic period not found')

    const ref = getFirestore().collection('academicPeriods').doc(id)
    const snap = await ref.get()
    if (!snap.exists) throw new HttpError(404, 'Academic period not found')

    const { academicYear } = snap.data()
    const firstYear = Number(academicYear.slice(0, 4))
    if (isYearOver(firstYear)) {
      throw new HttpError(
        400,
        'The academic year ' + academicYear + ' is over, so its enrollment dates are locked as a record.'
      )
    }

    const win = readWindow(req.body)
    checkWindowFitsYear(win, firstYear)

    await ref.update({ ...win, updatedAt: new Date() })
    await recordAuditLog(getFirestore(), req.user, {
      action: 'academic_period.dates_updated',
      targetType: 'academic_period',
      targetId: id,
      summary: 'Updated enrollment dates for academic period ' + id + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Make one period the current one (and unset the old one), all in one step
router.patch('/:id/current', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)
    if (!id) throw new HttpError(404, 'Academic period not found')

    const db = getFirestore()
    const changed = await db.runTransaction(async (t) => {
      const ref = db.collection('academicPeriods').doc(id)
      const target = await t.get(ref)
      if (!target.exists) throw new HttpError(404, 'Academic period not found')
      const currents = await t.get(db.collection('academicPeriods').where('isCurrent', '==', true))

      if (target.data().isCurrent && currents.docs.every((d) => d.id === id)) return false

      currents.docs.forEach((d) => {
        if (d.id !== id) t.update(d.ref, { isCurrent: false, override: null })
      })
      t.update(ref, { isCurrent: true, override: null })
      return true
    })
    if (changed) {
      await recordAuditLog(db, req.user, {
        action: 'academic_period.set_current',
        targetType: 'academic_period',
        targetId: id,
        summary: 'Set academic period ' + id + ' as current.',
      })
    }
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Manual override: 'open', 'closed', or null (follow the schedule)
router.patch('/:id/override', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)
    if (!id) throw new HttpError(404, 'Academic period not found')
    const { mode } = req.body
    if (!['open', 'closed', null].includes(mode)) {
      throw new HttpError(400, 'mode must be open, closed or null')
    }

    const ref = getFirestore().collection('academicPeriods').doc(id)
    const snap = await ref.get()
    if (!snap.exists) throw new HttpError(404, 'Academic period not found')
    if (mode !== null && !snap.data().isCurrent) {
      throw new HttpError(400, 'Set this period as current first')
    }
    await ref.update({ override: mode })
    await recordAuditLog(getFirestore(), req.user, {
      action: 'academic_period.enrollment_override_updated',
      targetType: 'academic_period',
      targetId: id,
      summary: 'Updated the enrollment override for academic period ' + id + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Delete a period that nothing uses (for fixing a mistake)
router.delete('/:id', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)
    if (!id) throw new HttpError(404, 'Academic period not found')

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const ref = db.collection('academicPeriods').doc(id)
      const snap = await t.get(ref)
      if (!snap.exists) throw new HttpError(404, 'Academic period not found')
      if (snap.data().isCurrent) {
        throw new HttpError(400, 'Cannot delete the current period. Set another period as current first.')
      }
      const [usedAssignments, existingOfferings, existingFeeSchedules] = await Promise.all([
        t.get(db.collection('enrollmentAssignments').where('periodId', '==', id).limit(1)),
        t.get(db.collection('offerings').where('periodKey', '==', id).limit(1)),
        t.get(db.collection('tuitionFeeSchedules').where('periodKey', '==', id).limit(1)),
      ])
      if (!usedAssignments.empty) {
        throw new HttpError(
          400,
          'Cannot delete ' + id + ': enrollment personnel are assigned to it. Remove them first.'
        )
      }
      if (!existingOfferings.empty) {
        throw new HttpError(
          409,
          'Cannot delete ' + id + ': offerings are still assigned to this period. Remove them first.'
        )
      }
      if (!existingFeeSchedules.empty) {
        throw new HttpError(
          409,
          'Cannot delete ' + id + ': a tuition fee schedule is configured for this period. Remove the schedule first.'
        )
      }
      t.delete(ref)
    })
    await recordAuditLog(db, req.user, {
      action: 'academic_period.deleted',
      targetType: 'academic_period',
      targetId: id,
      summary: 'Deleted academic period ' + id + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router
module.exports.isEnrollmentOpen = isEnrollmentOpen