const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { isYearOver } = require('../lib/dates')

const router = express.Router()

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const CODE = /^[A-Z0-9-]{2,15}$/
const SECTION = /^[A-Z0-9-]{1,20}$/
const PERIOD_ID = /^\d{4}-\d{4}-S[123]$/
const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')
const validCode = (raw) => {
  const code = squash(raw).toUpperCase()
  return CODE.test(code) ? code : null
}
const validId = (raw) => {
  const id = squash(raw)
  if (!id || id.includes('/')) throw new HttpError(404, 'Offering not found')
  return id
}

function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message })
  console.error(err)
  res.status(500).json({ error: fallback })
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
    const subjectCode = validCode(body.subjectCode)
    if (!subjectCode) {
      throw new HttpError(400, 'Select a valid subject')
    }
    const section = squash(body.section).toUpperCase()
    if (!SECTION.test(section)) {
      throw new HttpError(400, 'Section must be 1 to 20 characters (letters, numbers, and dashes)')
    }
    out.periodKey = periodKey
    out.subjectCode = subjectCode
    out.section = section
  }

  const instructor = squash(body.instructor)
  const schedule = squash(body.schedule)
  const room = squash(body.room)
  const maxSlots = Number(body.maxSlots)

  if (instructor.length > 100) {
    throw new HttpError(400, 'Instructor name must be 100 characters or fewer')
  }
  if (schedule.length > 120) {
    throw new HttpError(400, 'Schedule must be 120 characters or fewer')
  }
  if (room.length > 60) {
    throw new HttpError(400, 'Room must be 60 characters or fewer')
  }
  if (!Number.isInteger(maxSlots) || maxSlots < 1 || maxSlots > 200) {
    throw new HttpError(400, 'Max slots must be a whole number from 1 to 200')
  }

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
        maxSlots: o.maxSlots ?? 40,
        enrolledCount: o.enrolledCount ?? 0,
        status: o.status || 'OPEN',
      }
    })

    list.sort(
      (a, b) =>
        a.subjectCode.localeCompare(b.subjectCode) || a.section.localeCompare(b.section)
    )
    res.json(list)
  } catch (err) {
    sendError(res, err, 'Could not load subject offerings')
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
      if ((subjSnap.data().status || 'ACTIVE') === 'INACTIVE') {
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
    sendError(res, err, 'Could not save subject offering')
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
    sendError(res, err, 'Could not update subject offering')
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
    sendError(res, err, 'Could not change offering status')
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
    sendError(res, err, 'Could not delete subject offering')
  }
})

module.exports = router