const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { isYearOver } = require('../lib/dates')
const { recordAuditLog } = require('../lib/auditLog')
const {
  HttpError,
  sendError,
  readSubjectCode,
  readSection,
  readInstructor,
  readRequiredInstructor,
  readSchedule,
  readRoom,
  readMaxSlots,
  normalizeStatus,
  readScheduleSlots,
  formatScheduleSummary,
  formatRoomSummary,
  findScheduleConflict,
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
    const section = readSection(body.section ?? body.batchCode)
    out.periodKey = periodKey
    out.subjectCode = subjectCode
    out.section = section
    out.batchCode = section
  } else if (
    Object.prototype.hasOwnProperty.call(body, 'section') ||
    Object.prototype.hasOwnProperty.call(body, 'batchCode')
  ) {
    const section = readSection(body.section ?? body.batchCode)
    out.section = section
    out.batchCode = section
  }

  if (requireSubjectAndSection || Object.prototype.hasOwnProperty.call(body, 'instructor')) {
    out.instructor = readInstructor(body.instructor)
  }
  if (requireSubjectAndSection || Object.prototype.hasOwnProperty.call(body, 'instructorUid')) {
    out.instructorUid = readInstructorUid(body.instructorUid)
  }
  const maxSlots = readMaxSlots(body.maxSlots)

  const hasScheduleSlots = Object.prototype.hasOwnProperty.call(body, 'scheduleSlots')
  if (requireSubjectAndSection || hasScheduleSlots) {
    out.scheduleSlots = readScheduleSlots(
      hasScheduleSlots ? body.scheduleSlots : [],
      { required: requireSubjectAndSection }
    )
    out.schedule = formatScheduleSummary(out.scheduleSlots)
    out.room = formatRoomSummary(out.scheduleSlots)
  } else {
    if (Object.prototype.hasOwnProperty.call(body, 'schedule')) {
      out.schedule = readSchedule(body.schedule)
    }
    if (Object.prototype.hasOwnProperty.call(body, 'room')) {
      out.room = readRoom(body.room)
    }
  }

  out.maxSlots = maxSlots
  return out
}

function readInstructorUid(value) {
  const instructorUid = String(value ?? '').trim()
  if (instructorUid.length > 128 || instructorUid.includes('/')) {
    throw new HttpError(400, 'Select a valid School Personnel member', 'instructor')
  }
  return instructorUid
}

async function resolveInstructor(t, db, payload) {
  if (!payload.instructorUid) {
    return { instructor: payload.instructor, instructorUid: '' }
  }

  const facultySnapshot = await t.get(db.collection('users').doc(payload.instructorUid))
  if (!facultySnapshot.exists || facultySnapshot.data().role !== 'faculty') {
    throw new HttpError(404, 'Selected School Personnel member not found', 'instructor')
  }
  const faculty = facultySnapshot.data()
  if (normalizeStatus(faculty.status) === 'INACTIVE') {
    throw new HttpError(400, 'Only active School Personnel can be assigned as instructors', 'instructor')
  }

  const facultyName = [faculty.firstName, faculty.lastName].filter(Boolean).join(' ')
  return {
    instructor: readInstructor(facultyName || faculty.email || payload.instructor),
    instructorUid: payload.instructorUid,
  }
}

async function assertRoomsExist(t, db, scheduleSlots) {
  const selectedRoomCodes = [...new Set(scheduleSlots.map((slot) => slot.room))]
  await Promise.all(
    selectedRoomCodes.map(async (roomCode) => {
      const [roomDocument, roomCodeMatches] = await Promise.all([
        t.get(db.collection('rooms').doc(roomCode)),
        t.get(db.collection('rooms').where('room_code', '==', roomCode).limit(1)),
      ])
      const documentRoomCode = roomDocument.exists
        ? String(roomDocument.data().room_code ?? '').trim() || roomDocument.id
        : ''
      const roomExists =
        documentRoomCode === roomCode ||
        roomCodeMatches.docs.some(
          (document) => String(document.data().room_code ?? '').trim() === roomCode
        )
      if (!roomExists) {
        throw new HttpError(400, 'Choose a room from the available room list', 'scheduleSlots')
      }
    })
  )
}

function recordsFromSnapshot(snapshot) {
  return snapshot.docs.map((document) => ({ ...document.data(), id: document.id }))
}

function hasLegacyScheduleDetails(offering) {
  return (
    (!Array.isArray(offering.scheduleSlots) || offering.scheduleSlots.length === 0) &&
    Boolean(String(offering.schedule || '').trim() || String(offering.room || '').trim())
  )
}

function warnAboutLegacyScheduleConflicts(offerings) {
  const legacyCount = offerings.filter(hasLegacyScheduleDetails).length
  if (legacyCount > 0) {
    console.warn(
      `Schedule conflicts could not be fully checked against ${legacyCount} legacy offering(s) without structured schedule slots.`
    )
  }
}

function scheduleConflictMessage(conflict) {
  const conflictingOffering = conflict.conflictingOffering
  const resourceLabel =
    conflict.resourceType === 'room'
      ? 'Room ' + conflict.resourceLabel
      : conflict.resourceType === 'instructor'
        ? 'Instructor ' + conflict.resourceLabel
        : 'Section ' + conflict.resourceLabel
  return (
    'Schedule conflict: ' +
    resourceLabel +
    ' overlaps ' +
    (conflictingOffering.subjectCode || 'another offering') +
    ' (' +
    conflictingOffering.section +
    ') on ' +
    conflict.day +
    ' from ' +
    conflict.startTime +
    ' to ' +
    conflict.endTime +
    '.'
  )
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
        section: o.section || o.batchCode || o.sectionCode || '',
        batchCode: o.batchCode || o.section || o.sectionCode || '',
        instructor: o.instructor || '',
        instructorUid: o.instructorUid || '',
        schedule: o.schedule || '',
        room: o.room || '',
        scheduleSlots: Array.isArray(o.scheduleSlots) ? o.scheduleSlots : [],
        legacyScheduleNeedsReview: hasLegacyScheduleDetails(o),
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
      const periodOfferingsQuery = db
        .collection('offerings')
        .where('periodKey', '==', payload.periodKey)

      const [period, subjSnap, offSnap, selectedInstructor, existingOfferings] = await Promise.all([
        readPeriod(t, db, payload.periodKey),
        t.get(subjRef),
        t.get(offRef),
        resolveInstructor(t, db, payload),
        t.get(periodOfferingsQuery),
      ])
      await assertRoomsExist(t, db, payload.scheduleSlots)
      readRequiredInstructor(selectedInstructor.instructor)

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

      const existingOfferingRecords = recordsFromSnapshot(existingOfferings)
      warnAboutLegacyScheduleConflicts(existingOfferingRecords)
      const conflict = findScheduleConflict(
        {
          ...payload,
          ...selectedInstructor,
          id: docId,
          periodKey: payload.periodKey,
        },
        existingOfferingRecords
      )
      if (conflict) throw new HttpError(409, scheduleConflictMessage(conflict))

      const now = new Date()
      t.create(offRef, {
        ...payload,
        ...selectedInstructor,
        periodLabel: labelOf(period),
        enrolledCount: 0,
        status: 'OPEN',
        createdAt: now,
        updatedAt: now,
      })
    })

    await recordAuditLog(db, req.user, {
      action: 'offering.created',
      targetType: 'offering',
      targetId: docId,
      summary: 'Created offering for ' + payload.subjectCode + ' section ' + payload.section + '.',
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
      const scheduleSlots = readScheduleSlots(
        payload.scheduleSlots !== undefined
          ? payload.scheduleSlots
          : current.scheduleSlots || [],
        { required: true }
      )
      const instructorPayload = {
        instructor: payload.instructor ?? current.instructor ?? '',
        instructorUid:
          payload.instructorUid !== undefined
            ? payload.instructorUid
            : payload.instructor !== undefined
              ? ''
              : current.instructorUid ?? '',
      }
      const [period, selectedInstructor] = await Promise.all([
        readPeriod(t, db, current.periodKey),
        resolveInstructor(t, db, instructorPayload),
      ])
      readRequiredInstructor(selectedInstructor.instructor)
      assertEditable(period)

      const enrolled = current.enrolledCount ?? 0
      if (payload.maxSlots < enrolled) {
        throw new HttpError(
          400,
          `Max slots cannot be lower than currently enrolled students (${enrolled})`
        )
      }

      await assertRoomsExist(t, db, scheduleSlots)
      if (payload.section !== undefined && payload.section !== current.section) {
        const periodOfferings = await t.get(
          db.collection('offerings').where('periodKey', '==', current.periodKey)
        )
        const duplicateSection = periodOfferings.docs.some((document) => {
          if (document.id === id) return false
          const offering = document.data()
          return offering.subjectCode === current.subjectCode &&
            (offering.section || offering.batchCode) === payload.section
        })
        if (duplicateSection) {
          throw new HttpError(
            409,
            `${current.subjectCode} section ${payload.section} already exists for this academic period`,
            'section'
          )
        }
      }
      if (
        payload.scheduleSlots !== undefined ||
        payload.instructor !== undefined ||
        payload.instructorUid !== undefined
      ) {
        const periodOfferings = await t.get(
          db.collection('offerings').where('periodKey', '==', current.periodKey)
        )
        const existingOfferings = recordsFromSnapshot(periodOfferings)
        warnAboutLegacyScheduleConflicts(existingOfferings)
        const conflict = findScheduleConflict(
          {
            ...current,
            ...payload,
            ...selectedInstructor,
            scheduleSlots,
            id,
            periodKey: current.periodKey,
          },
          existingOfferings
        )
        if (conflict) throw new HttpError(409, scheduleConflictMessage(conflict))
      }

      const update = {
        maxSlots: payload.maxSlots,
        ...selectedInstructor,
        updatedAt: new Date(),
      }
      if (payload.section !== undefined) {
        update.section = payload.section
        update.batchCode = payload.section
      }
      if (payload.scheduleSlots !== undefined) {
        update.scheduleSlots = payload.scheduleSlots
        update.schedule = payload.schedule
        update.room = payload.room
      } else {
        if (payload.schedule !== undefined) update.schedule = payload.schedule
        if (payload.room !== undefined) update.room = payload.room
      }
      t.update(ref, update)
    })

    await recordAuditLog(db, req.user, {
      action: 'offering.updated',
      targetType: 'offering',
      targetId: id,
      summary: 'Updated offering ' + id + '.',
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

    await recordAuditLog(db, req.user, {
      action: req.body.open ? 'offering.opened' : 'offering.closed',
      targetType: 'offering',
      targetId: id,
      summary: (req.body.open ? 'Opened' : 'Closed') + ' offering ' + id + '.',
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

    await recordAuditLog(db, req.user, {
      action: 'offering.deleted',
      targetType: 'offering',
      targetId: id,
      summary: 'Deleted offering ' + id + '.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router