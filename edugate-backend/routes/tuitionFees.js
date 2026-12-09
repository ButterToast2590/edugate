const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { HttpError, sendError, readCourseCode, readCurrencyAmount, readFeeName } = require('edugate-shared')
const { requireRole } = require('../middleware/auth')
const { recordAuditLog } = require('../lib/auditLog')
const { findCourseDocumentByCode } = require('../lib/courseRecordLookup')
const {
  DEFAULT_PAYMENT_PLAN_PERCENTAGES,
  PAYMENT_PLAN_SETTINGS_COLLECTION,
  PAYMENT_PLAN_SETTINGS_DOCUMENT,
  normalizePaymentPlanPercentages,
} = require('../lib/paymentAssessment')

const router = express.Router()
const FEE_SCHEDULE_COLLECTION = 'tuitionFeeSchedules'
const PERIOD_ID = /^\d{4}-\d{4}-S[123]$/
const MAX_FIXED_FEES = 30

function readPaymentPlanPercentages(value) {
  try {
    if (!Number.isInteger(value?.LOW) || !Number.isInteger(value?.HIGH)) {
      throw new Error('Both percentages are required')
    }
    return normalizePaymentPlanPercentages(value)
  } catch {
    throw new HttpError(
      400,
      'Enter whole-number percentages from 1 to 99, with Low below High.',
      'paymentPlanPercentages'
    )
  }
}

function feeScheduleId(periodKey, programCode) {
  return periodKey + '__' + programCode
}

function readPeriodKey(value) {
  if (typeof value !== 'string' || !PERIOD_ID.test(value)) {
    throw new HttpError(404, 'Academic period not found')
  }
  return value
}

function readFixedFees(value) {
  if (!Array.isArray(value) || value.length > MAX_FIXED_FEES) {
    throw new HttpError(400, 'Add no more than ' + MAX_FIXED_FEES + ' fixed fee items.', 'fixedFees')
  }

  const feeNames = new Set()
  return value.map((fee) => {
    if (!fee || typeof fee !== 'object' || Array.isArray(fee)) {
      throw new HttpError(400, 'Enter a name and amount for each fixed fee.', 'fixedFees')
    }

    const name = readFeeName(fee.name)
    const nameKey = name.toLocaleLowerCase()
    if (feeNames.has(nameKey)) {
      throw new HttpError(400, 'Fixed fee names must be unique within a schedule.', 'fixedFees')
    }
    feeNames.add(nameKey)

    return {
      name,
      amountCents: readCurrencyAmount(fee.amount, 'fixedFees'),
    }
  })
}

function readStoredFeeSchedule(document) {
  const data = document.data()
  if (
    !Number.isSafeInteger(data.tuitionRateCents) ||
    data.tuitionRateCents < 1 ||
    !Array.isArray(data.fixedFees)
  ) {
    throw new Error('Stored tuition fee schedule has an invalid shape')
  }

  return {
    id: document.id,
    periodKey: String(data.periodKey || ''),
    programCode: String(data.programCode || ''),
    tuitionRateCents: data.tuitionRateCents,
    fixedFees: data.fixedFees.map((fee) => {
      if (
        !fee ||
        typeof fee.name !== 'string' ||
        !Number.isSafeInteger(fee.amountCents) ||
        fee.amountCents < 1
      ) {
        throw new Error('Stored fixed fee item has an invalid shape')
      }
      return { name: fee.name, amountCents: fee.amountCents }
    }),
    updatedAt: data.updatedAt && typeof data.updatedAt.toDate === 'function'
      ? data.updatedAt.toDate().toISOString()
      : null,
  }
}

router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const snapshot = await getFirestore().collection(FEE_SCHEDULE_COLLECTION).get()
    const schedules = snapshot.docs.map(readStoredFeeSchedule)
    schedules.sort(
      (left, right) =>
        left.periodKey.localeCompare(right.periodKey) ||
        left.programCode.localeCompare(right.programCode)
    )
    res.json(schedules)
  } catch (error) {
    sendError(res, error)
  }
})

router.get('/payment-plan-percentages', requireRole('admin'), async (_req, res) => {
  try {
    const snapshot = await getFirestore()
      .collection(PAYMENT_PLAN_SETTINGS_COLLECTION)
      .doc(PAYMENT_PLAN_SETTINGS_DOCUMENT)
      .get()
    const percentages = snapshot.exists
      ? normalizePaymentPlanPercentages(snapshot.data())
      : DEFAULT_PAYMENT_PLAN_PERCENTAGES
    res.json({ ...percentages, FULL: 100 })
  } catch (error) {
    sendError(res, error)
  }
})

router.put('/payment-plan-percentages', requireRole('admin'), async (req, res) => {
  try {
    const percentages = readPaymentPlanPercentages({
      LOW: req.body?.LOW,
      HIGH: req.body?.HIGH,
    })
    const db = getFirestore()
    const settingsRef = db
      .collection(PAYMENT_PLAN_SETTINGS_COLLECTION)
      .doc(PAYMENT_PLAN_SETTINGS_DOCUMENT)
    const now = new Date()
    await db.runTransaction(async (transaction) => {
      transaction.set(
        settingsRef,
        { ...percentages, updatedAt: now, updatedByUid: req.user.uid },
        { merge: true }
      )
    })
    await recordAuditLog(db, req.user, {
      action: 'payment_plan_percentages.updated',
      targetType: 'payment_plan_settings',
      summary: 'Updated the Low and High payment plan percentages.',
    })
    res.json({ ...percentages, FULL: 100 })
  } catch (error) {
    sendError(res, error)
  }
})

router.put('/:periodKey/:programCode', requireRole('admin'), async (req, res) => {
  try {
    const periodKey = readPeriodKey(req.params.periodKey)
    const programCode = readCourseCode(req.params.programCode, {
      field: 'programCode',
      status: 404,
    })
    const tuitionRateCents = readCurrencyAmount(req.body.tuitionRate, 'tuitionRate')
    const fixedFees = readFixedFees(req.body.fixedFees)
    const db = getFirestore()
    const scheduleRef = db.collection(FEE_SCHEDULE_COLLECTION).doc(feeScheduleId(periodKey, programCode))

    const wasCreated = await db.runTransaction(async (transaction) => {
      const [periodSnapshot, programsSnapshot, existingSchedule] = await Promise.all([
        transaction.get(db.collection('academicPeriods').doc(periodKey)),
        transaction.get(db.collection('programs')),
        transaction.get(scheduleRef),
      ])
      const programSnapshot = findCourseDocumentByCode(programsSnapshot, programCode)
      if (!periodSnapshot.exists) throw new HttpError(404, 'Academic period not found')
      if (!programSnapshot) throw new HttpError(404, 'Course not found')

      const now = new Date()
      const schedule = {
        periodKey,
        programCode,
        tuitionRateCents,
        fixedFees,
        updatedAt: now,
      }
      if (existingSchedule.exists) {
        transaction.update(scheduleRef, schedule)
        return false
      }

      transaction.create(scheduleRef, { ...schedule, createdAt: now })
      return true
    })

    await recordAuditLog(db, req.user, {
      action: wasCreated ? 'tuition_fee_schedule.created' : 'tuition_fee_schedule.updated',
      targetType: 'tuition_fee_schedule',
      targetId: feeScheduleId(periodKey, programCode),
      summary: (wasCreated ? 'Created' : 'Updated') +
        ' tuition fee schedule for ' + programCode + ' in ' + periodKey + '.',
    })
    res.json({ ok: true, id: feeScheduleId(periodKey, programCode) })
  } catch (error) {
    sendError(res, error)
  }
})

router.delete('/:periodKey/:programCode', requireRole('admin'), async (req, res) => {
  try {
    const periodKey = readPeriodKey(req.params.periodKey)
    const programCode = readCourseCode(req.params.programCode, {
      field: 'programCode',
      status: 404,
    })
    const db = getFirestore()
    const scheduleRef = db.collection(FEE_SCHEDULE_COLLECTION).doc(feeScheduleId(periodKey, programCode))

    await db.runTransaction(async (transaction) => {
      const scheduleSnapshot = await transaction.get(scheduleRef)
      if (!scheduleSnapshot.exists) throw new HttpError(404, 'Tuition fee schedule not found')
      transaction.delete(scheduleRef)
    })

    await recordAuditLog(db, req.user, {
      action: 'tuition_fee_schedule.deleted',
      targetType: 'tuition_fee_schedule',
      targetId: feeScheduleId(periodKey, programCode),
      summary: 'Deleted tuition fee schedule for ' + programCode + ' in ' + periodKey + '.',
    })
    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

module.exports = router
module.exports.readPaymentPlanPercentages = readPaymentPlanPercentages
