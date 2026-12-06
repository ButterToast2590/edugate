const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { isYearOver } = require('../lib/dates')
const {
  HttpError,
  sendError,
  readSubjectCode,
  readSection,
  readInstructor,
  readSchedule,
  readRoom,
  readMaxSlots,
  normalizeStatus,
} = require('edugate-shared')

const router = express.Router()

const PERIOD_ID = /^\d{4}-\d{4}-S[123]$/
const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')
const validId = (raw) => {
  const id = squash(raw)
  if (!id || id.includes('/')) throw new HttpError(404, 'Offering not found')
  return id
}

// Reads a period inside a transaction. Returns null when it does not exist.
async function readPeriod(t, db, periodKey) {
  if (!PERIOD_ID.test(String(periodKey))) return null
  const snap = await t.get(db.collection('academicPeriods').doc(periodKey))
  return snap.exists ? snap.data() : null
}

// Offerings stay editable until the period's academic year is over
function assertEditable(period) {
  if (period && isYearOver(Number(period.academicYear.slice(0, 4)))) {
    throw new HttpError(
      400,
      'The academic year ' + period.academicYear + ' is over, so its offerings are locked as a record.'
    )
  }
}

const labelOf = (p) => p.academicYear + ', ' + (semesterName[p.semester] || 'semester ' + p.semester)

function readOfferingPayload(body, { requireSubjectAndSection = true } = {}) {
  const out = {}

  if (requireSubjectAndSection) {
    const periodKey = squash(body.periodKey)
    if (!PERIOD_ID.test(periodKey)) {
      throw new HttpError(400, 'Select a valid academic period')
    }
    const subjectCode = readSubjectCode(body.subjectCode)
    const section = readSection(body.section)
    out.periodKey = periodKey
    out.subjectCode = subjectCode
    out.section = section
  }

  const instructor = readInstructor(body.instructor)
  const schedule = readSchedule(body.schedule)
  const room = readRoom(body.room)
  const maxSlots = readMaxSlots(body.maxSlots)

  out.instructor = instructor
  out.schedule = schedule
  out.room = room
  out.maxSlots = maxSlots
  return out
}

function docIdFor(periodKey, subjectCode, section) {
  return `${periodKey}__${subjectCode}__${section}`.replace(/[^A-Za-z0-9_-]/g, '_')
}

router.get('/', requireRole('admin', 'faculty', 'cashier', 'student'), async (req, res) => {
  try {
    const db = getFirestore()
    const periodKey = squash(req.query.periodKey)

    const [offSnap, subjSnap] = await Promise.all([
      periodKey
        ? db.collection('offerings').where('periodKey', '==', periodKey).get()
        : db.collection('offerings').get(),
      db.collection('subjects').get(),
    ])

    const subjectMap = new Map(subjSnap.docs.map((d) => [d.id, d.data()]))
    const list = offSnap.docs.map((d) => {
      const o = d.data()
      const s = subjectMap.get(o.subjectCode)
      return {
        id: d.id,
        periodKey: o.periodKey,
        periodLabel: o.periodLabel || o.periodKey,
        subjectCode: o.subjectCode,
        subjectTitle: s?.title || o.subjectCode,
        units: s?.units ?? 0,
        section: o.section,
        instructor: o.instructor || '',
        schedule: o.schedule || '',
        room: o.room || '',
        scheduleSlots: Array.isArray(o.scheduleSlots) ? o.scheduleSlots : [],
        maxSlots: o.maxSlots ?? 40,
        enrolledCount: o.enrolledCount ?? 0,
        status: normalizeStatus(o.status, 'OPEN'),
      }
    })

    list.sort(
      (a, b) =>
        a.subjectCode.localeCompare(b.subjectCode) || a.section.localeCompare(b.section)
    )
    res.json(list)
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  try {
    const payload = readOfferingPayload(req.body, { requireSubjectAndSection: true })
    const db = getFirestore()
    const docId = docIdFor(payload.periodKey, payload.subjectCode, payload.section)

    await db.runTransaction(async (t) => {
      const subjRef = db.collection('subjects').doc(payload.subjectCode)
      const offRef = db.collection('offerings').doc(docId)

      const [period, subjSnap, offSnap] = await Promise.all([
        readPeriod(t, db, payload.periodKey),
        t.get(subjRef),
        t.get(offRef),
      ])

      if (!period) throw new HttpError(404, 'Academic period not found')
      assertEditable(period)
      if (!subjSnap.exists) {
        throw new HttpError(404, 'Subject ' + payload.subjectCode + ' not found')
      }
      if (normalizeStatus(subjSnap.data().status) === 'INACTIVE') {
        throw new HttpError(400, payload.subjectCode + ' is inactive and cannot be offered')
      }
      if (offSnap.exists) {
        throw new HttpError(
          409,
          `${payload.subjectCode} section ${payload.section} already exists for this academic period`
        )
      }

      const now = new Date()
      t.create(offRef, {
        ...payload,
        periodLabel: labelOf(period),
        enrolledCount: 0,
        status: 'OPEN',
        createdAt: now,
        updatedAt: now,
      })
    })

    res.status(201).json({ ok: true, id: docId })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:id', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)
    const payload = readOfferingPayload(req.body, { requireSubjectAndSection: false })

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const ref = db.collection('offerings').doc(id)
      const snap = await t.get(ref)
      if (!snap.exists) throw new HttpError(404, 'Offering not found')

      const current = snap.data()
      assertEditable(await readPeriod(t, db, current.periodKey))

      const enrolled = current.enrolledCount ?? 0
      if (payload.maxSlots < enrolled) {
        throw new HttpError(
          400,
          `Max slots cannot be lower than currently enrolled students (${enrolled})`
        )
      }

      t.update(ref, { ...payload, updatedAt: new Date() })
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.patch('/:id/status', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)
    if (typeof req.body.open !== 'boolean') {
      throw new HttpError(400, 'open must be true or false')
    }

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const ref = db.collection('offerings').doc(id)
      const snap = await t.get(ref)
      if (!snap.exists) throw new HttpError(404, 'Offering not found')
      assertEditable(await readPeriod(t, db, snap.data().periodKey))

      t.update(ref, { status: req.body.open ? 'OPEN' : 'CLOSED', updatedAt: new Date() })
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

router.delete('/:id', requireRole('admin'), async (req, res) => {
  try {
    const id = validId(req.params.id)

    const db = getFirestore()
    await db.runTransaction(async (t) => {
      const ref = db.collection('offerings').doc(id)
      const snap = await t.get(ref)
      if (!snap.exists) throw new HttpError(404, 'Offering not found')
      assertEditable(await readPeriod(t, db, snap.data().periodKey))

      const enrolled = snap.data().enrolledCount ?? 0
      if (enrolled > 0) {
        throw new HttpError(
          400,
          'Cannot delete an offering that already has enrolled students. Close it instead.'
        )
      }

      t.delete(ref)
    })

    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router