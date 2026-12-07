const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { toPHDate, todayPH, isYearOver } = require('../lib/dates')
const { HttpError, sendError, normalizeStatus } = require('edugate-shared')
const { recordAuditLog } = require('../lib/auditLog')

const router = express.Router()

const PERIOD_ID = /^\d{4}-\d{4}-S[123]$/
const MAX_DUTY_DAYS = 366
const MAX_BATCH = 50

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000
const nameOf = (u) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || '(unknown)'

function validPeriodId(raw) {
  const id = String(raw || '')
  if (!PERIOD_ID.test(id)) throw new HttpError(404, 'Academic period not found')
  return id
}

function validUid(raw) {
  const uid = String(raw || '')
  if (!uid || uid.includes('/')) throw new HttpError(404, 'School Personnel account not found')
  return uid
}

const isLocked = (period) => isYearOver(Number(period.academicYear.slice(0, 4)))

function assertEditable(period) {
  if (isLocked(period)) {
    throw new HttpError(
      400,
      'The academic year ' + period.academicYear + ' is over, so its enrollment personnel are locked as a record.'
    )
  }
}

// Checks the duty dates against today and against the period's enrollment window
function readDuty(body, period) {
  const { startDate, endDate } = body
  if (!isDate(startDate) || !isDate(endDate)) {
    throw new HttpError(400, 'Start and end dates are required', 'startDate')
  }
  if (endDate < startDate) throw new HttpError(400, 'End date cannot be before the start date', 'endDate')
  if (endDate < todayPH()) throw new HttpError(400, 'The end date must be today or later', 'endDate')
  if (daysBetween(startDate, endDate) > MAX_DUTY_DAYS) {
    throw new HttpError(400, 'Duty cannot last more than a year', 'endDate')
  }

  const enrollFrom = toPHDate(period.enrollmentStart)
  const enrollTo = toPHDate(period.enrollmentEnd)
  if (startDate > enrollTo || endDate < enrollFrom) {
    throw new HttpError(
      400,
      'The duty dates must overlap the enrollment window (' + enrollFrom + ' to ' + enrollTo + ')',
      'startDate'
    )
  }
  return { startDate, endDate }
}

function readUids(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, 'Select at least one professor')
  }
  if (raw.length > MAX_BATCH) {
    throw new HttpError(400, 'You can assign at most ' + MAX_BATCH + ' professors at once')
  }
  return [...new Set(raw.map(validUid))]
}

// Assigned and unassigned faculty for one academic period
router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const periodId = validPeriodId(req.query.periodId)
    const db = getFirestore()

    const periodSnap = await db.collection('academicPeriods').doc(periodId).get()
    if (!periodSnap.exists) throw new HttpError(404, 'Academic period not found')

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
        active: normalizeStatus(u.status) === 'ACTIVE',
        dutyStatus: today < a.startDate ? 'upcoming' : today > a.endDate ? 'ended' : 'on',
      }
    })

    const unassigned = facultySnap.docs
      .map((d) => d.data())
      .filter((u) => normalizeStatus(u.status) === 'ACTIVE' && !assignedIds.has(u.uid))
      .map((u) => ({ uid: u.uid, name: nameOf(u), email: u.email, department: u.department || '' }))

    assigned.sort((a, b) => a.name.localeCompare(b.name))
    unassigned.sort((a, b) => a.name.localeCompare(b.name))
    res.json({ assigned, unassigned, locked: isLocked(periodSnap.data()) })
  } catch (err) {
    sendError(res, err)
  }
})

// Assign one or more professors in a single all-or-nothing step
router.post('/', requireRole('admin'), async (req, res) => {
  try {
    const periodId = validPeriodId(req.body.periodId)
    const uids = readUids(req.body.uids)

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const periodSnap = await t.get(db.collection('academicPeriods').doc(periodId))
      if (!periodSnap.exists) throw new HttpError(404, 'Academic period not found')
      const period = periodSnap.data()
      assertEditable(period)
      const duty = readDuty(req.body, period)

      const refs = uids.map((uid) => db.collection('enrollmentAssignments').doc(periodId + '_' + uid))
      const [userSnaps, assignSnaps] = await Promise.all([
        Promise.all(uids.map((uid) => t.get(db.collection('users').doc(uid)))),
        Promise.all(refs.map((ref) => t.get(ref))),
      ])

      userSnaps.forEach((snap, i) => {
        if (!snap.exists || snap.data().role !== 'faculty') {
          throw new HttpError(404, 'One of the selected School Personnel accounts was not found')
        }
        const u = snap.data()
        if (normalizeStatus(u.status) !== 'ACTIVE') {
          throw new HttpError(400, nameOf(u) + ' is inactive and cannot be assigned')
        }
        if (assignSnaps[i].exists) {
          throw new HttpError(409, nameOf(u) + ' is already assigned to this period')
        }
      })

      refs.forEach((ref, i) => {
        t.create(ref, { id: ref.id, periodId, uid: uids[i], ...duty, createdAt: new Date() })
      })
    })
    await recordAuditLog(db, req.user, {
      action: 'enrollment_assignment.created',
      targetType: 'enrollment_assignment',
      targetId: periodId,
      summary: 'Assigned ' + uids.length + ' School Personnel account' + (uids.length === 1 ? '' : 's') +
        ' to enrollment duty for ' + periodId + '.',
    })
    res.status(201).json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Change the duty dates
router.patch('/:periodId/:uid', requireRole('admin'), async (req, res) => {
  try {
    const periodId = validPeriodId(req.params.periodId)
    const uid = validUid(req.params.uid)

    const db = getFirestore()
    const periodSnap = await db.collection('academicPeriods').doc(periodId).get()
    if (!periodSnap.exists) throw new HttpError(404, 'Academic period not found')
    assertEditable(periodSnap.data())
    const duty = readDuty(req.body, periodSnap.data())

    const ref = db.collection('enrollmentAssignments').doc(periodId + '_' + uid)
    if (!(await ref.get()).exists) throw new HttpError(404, 'Assignment not found')
    await ref.update({ ...duty, updatedAt: new Date() })
    await recordAuditLog(db, req.user, {
      action: 'enrollment_assignment.updated',
      targetType: 'enrollment_assignment',
      targetId: periodId + '_' + uid,
      summary: 'Updated an enrollment personnel assignment for ' + periodId + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Remove from enrollment duty (the faculty account is not touched)
router.delete('/:periodId/:uid', requireRole('admin'), async (req, res) => {
  try {
    const periodId = validPeriodId(req.params.periodId)
    const uid = validUid(req.params.uid)

    const db = getFirestore()
    const periodSnap = await db.collection('academicPeriods').doc(periodId).get()
    if (periodSnap.exists) assertEditable(periodSnap.data())

    const ref = db.collection('enrollmentAssignments').doc(periodId + '_' + uid)
    if (!(await ref.get()).exists) throw new HttpError(404, 'Assignment not found')
    await ref.delete()
    await recordAuditLog(db, req.user, {
      action: 'enrollment_assignment.deleted',
      targetType: 'enrollment_assignment',
      targetId: periodId + '_' + uid,
      summary: 'Removed an enrollment personnel assignment for ' + periodId + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router