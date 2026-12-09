const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { HttpError, sendError } = require('edugate-shared')
const { requireRole } = require('../middleware/auth')
const { recordAuditLog } = require('../lib/auditLog')
const { CASHIER_HANDOFF_COLLECTION } = require('../lib/cashierHandoff')
const {
  CASHIER_PAYMENT_OPTIONS,
  findCashierPaymentOption,
} = require('../lib/paymentAssessment')

const router = express.Router()
const db = getFirestore()
const PAYMENT_METHODS = new Set(['CASH', 'BANK_TRANSFER', 'EWALLET', 'CHECK'])

function readConfirmationCode(value) {
  const code = String(value || '').trim().toUpperCase()
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(code)) {
    throw new HttpError(400, 'Enter a valid 12-character Cashier confirmation code.', 'code')
  }
  return code
}

function readReceiptNumber(value) {
  const receiptNumber = String(value || '').trim()
  if (
    !receiptNumber ||
    receiptNumber.length > 100 ||
    /[\u0000-\u001f\u007f]/.test(receiptNumber)
  ) {
    throw new HttpError(400, 'Enter a valid receipt or payment reference.', 'receiptNumber')
  }
  return receiptNumber
}

function readPaymentMethod(value) {
  const paymentMethod = String(value || '').trim().toUpperCase()
  if (!PAYMENT_METHODS.has(paymentMethod)) {
    throw new HttpError(400, 'Choose a valid payment method.', 'paymentMethod')
  }
  return paymentMethod
}

function cashierHandoffQuery(code) {
  return db
    .collection(CASHIER_HANDOFF_COLLECTION)
    .where('confirmationCode', '==', code)
    .limit(2)
}

function readStudentSummary(student) {
  return {
    enrollmentNumber: student.enrollmentNumber || '',
    name: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' '),
    programCode: student.programCode || '',
    programName: student.programName || student.programCode || '',
    yearLevel: Number(student.yearLevel || 1),
    studentType: student.studentType || '',
  }
}

router.get('/lookup', requireRole('cashier'), async (req, res) => {
  try {
    const code = readConfirmationCode(req.query.code)
    const handoffSnapshot = await cashierHandoffQuery(code).get()
    if (handoffSnapshot.empty) throw new HttpError(404, 'Cashier confirmation code not found')
    if (handoffSnapshot.size !== 1) {
      throw new HttpError(409, 'This Cashier code is duplicated. Contact an administrator.')
    }

    const handoffDocument = handoffSnapshot.docs[0]
    const handoff = handoffDocument.data()
    const studentUid = handoff.studentUid
    const periodKey = handoff.periodKey
    const [studentSnapshot, assessmentSnapshot, paymentSnapshot, rafSnapshot] = await Promise.all([
      db.collection('users').doc(studentUid).get(),
      db.collection('studentAssessments').doc(`${studentUid}__${periodKey}`).get(),
      db.collection('studentPayments').doc(`${studentUid}__${periodKey}`).get(),
      db.collection('rafRecords').doc(`${studentUid}__${periodKey}`).get(),
    ])
    if (!studentSnapshot.exists || !assessmentSnapshot.exists) {
      throw new HttpError(409, 'The student payment assessment is unavailable. Contact an administrator.')
    }
    if (handoff.status !== 'READY' && handoff.status !== 'PAID') {
      throw new HttpError(409, 'This enrollment is not ready for Cashier payment')
    }
    if (handoff.status === 'PAID' && (!paymentSnapshot.exists || !rafSnapshot.exists)) {
      throw new HttpError(409, 'The completed payment record is incomplete. Contact an administrator.')
    }
    if (handoff.status === 'READY' && rafSnapshot.exists) {
      throw new HttpError(409, 'An RAF record already exists while this handoff is unpaid. Contact an administrator.')
    }

    res.json({
      status: handoff.status,
      confirmationCode: code,
      student: readStudentSummary(studentSnapshot.data()),
      periodKey,
      assessment: {
        ...assessmentSnapshot.data(),
        paymentMethod:
          handoff.paymentMethod ||
          assessmentSnapshot.data().paymentMethod ||
          (paymentSnapshot.exists ? paymentSnapshot.data().paymentMethod : '') ||
          'CASH',
      },
      cashierPaymentOptions: CASHIER_PAYMENT_OPTIONS.map(
        (option) => findCashierPaymentOption(assessmentSnapshot.data(), option.id)
      ),
      payment: paymentSnapshot.exists ? paymentSnapshot.data() : null,
      raf: rafSnapshot.exists ? rafSnapshot.data() : null,
    })
  } catch (error) {
    sendError(res, error)
  }
})

router.post('/payments', requireRole('cashier'), async (req, res) => {
  try {
    const code = readConfirmationCode(req.body?.code)
    const receiptNumber = readReceiptNumber(req.body?.receiptNumber)
    const paymentMethod = readPaymentMethod(req.body?.paymentMethod)
    const planId = String(req.body?.planId || '').trim().toUpperCase()
    const receivedAmountCents = req.body?.amountCents
    if (!planId) throw new HttpError(400, 'Choose a payment plan.', 'planId')
    if (!Number.isSafeInteger(receivedAmountCents) || receivedAmountCents < 1) {
      throw new HttpError(400, 'Enter the amount received in whole cents.', 'amountCents')
    }
    const result = await db.runTransaction(async (transaction) => {
      const handoffQuerySnapshot = await transaction.get(cashierHandoffQuery(code))
      if (handoffQuerySnapshot.empty) {
        return { errorStatus: 404, error: 'Cashier confirmation code not found' }
      }
      if (handoffQuerySnapshot.size !== 1) {
        return { errorStatus: 409, error: 'This Cashier code is duplicated. Contact an administrator.' }
      }

      const handoffDocument = handoffQuerySnapshot.docs[0]
      const handoff = handoffDocument.data()
      const studentUid = handoff.studentUid
      const periodKey = handoff.periodKey
      const paymentRef = db.collection('studentPayments').doc(`${studentUid}__${periodKey}`)
      const rafRef = db.collection('rafRecords').doc(`${studentUid}__${periodKey}`)
      const assessmentRef = db.collection('studentAssessments').doc(`${studentUid}__${periodKey}`)
      const [studentSnapshot, assessmentSnapshot, paymentSnapshot, rafSnapshot] = await Promise.all([
        transaction.get(db.collection('users').doc(studentUid)),
        transaction.get(assessmentRef),
        transaction.get(paymentRef),
        transaction.get(rafRef),
      ])
      if (!studentSnapshot.exists || !assessmentSnapshot.exists) {
        return {
          errorStatus: 409,
          error: 'The student payment assessment is unavailable. Contact an administrator.',
        }
      }

      if (handoff.status === 'PAID') {
        if (!paymentSnapshot.exists || !rafSnapshot.exists) {
          return {
            errorStatus: 409,
            error: 'The completed payment record is incomplete. Contact an administrator.',
          }
        }
        return {
          status: 'PAID',
          alreadyPaid: true,
          payment: paymentSnapshot.exists ? paymentSnapshot.data() : null,
          raf: rafSnapshot.exists ? rafSnapshot.data() : null,
          student: readStudentSummary(studentSnapshot.data()),
        }
      }
      if (handoff.status !== 'READY') {
        return { errorStatus: 409, error: 'This enrollment is not ready for Cashier payment' }
      }
      if (rafSnapshot.exists) {
        return {
          errorStatus: 409,
          error: 'An RAF record already exists while this handoff is unpaid. Contact an administrator.',
        }
      }

      const assessment = assessmentSnapshot.data()
      const selectedPlan = findCashierPaymentOption(assessment, planId)
      if (!selectedPlan) {
        return {
          errorStatus: 400,
          error: 'Choose a valid Cashier payment plan.',
          field: 'planId',
        }
      }
      const expectedPlanKey =
        handoff.paymentPlanKey || assessment.selectedPlan?.id || assessment.paymentPlanKey
      if (!expectedPlanKey || planId !== String(expectedPlanKey).trim().toUpperCase()) {
        return {
          errorStatus: 409,
          error: 'The selected payment plan does not match the student’s saved plan.',
          field: 'planId',
        }
      }
      const expectedPaymentMethod =
        handoff.paymentMethod ||
        assessment.paymentMethod ||
        (paymentSnapshot.exists ? paymentSnapshot.data().paymentMethod : '')
      if (expectedPaymentMethod && paymentMethod !== String(expectedPaymentMethod).trim().toUpperCase()) {
        return {
          errorStatus: 409,
          error: 'The payment method does not match the student’s saved method.',
          field: 'paymentMethod',
        }
      }
      if (receivedAmountCents !== selectedPlan.downPaymentCents) {
        return {
          errorStatus: 400,
          error: 'Enter the exact amount due for the selected payment plan.',
          field: 'amountCents',
        }
      }
      if (paymentSnapshot.exists) {
        return {
          errorStatus: 409,
          error: 'A payment record already exists while the Cashier handoff is not marked paid.',
        }
      }

      const now = new Date()
      const payment = {
        id: paymentRef.id,
        studentUid,
        periodKey,
        confirmationCode: code,
        paymentPlanKey: selectedPlan.id,
        paymentPlanLabel: selectedPlan.label,
        amountCents: receivedAmountCents,
        totalAssessmentCents: assessment.totalCents,
        paymentMethod,
        receiptNumber,
        status: 'PAID',
        processedByUid: req.user.uid,
        processedByEmail: req.user.email || '',
        cashierName: req.user.name || req.user.displayName || req.user.email || 'Cashier',
        paidAt: now,
        createdAt: now,
      }
      const raf = {
        id: rafRef.id,
        studentUid,
        periodKey,
        enrollmentNumber: studentSnapshot.data().enrollmentNumber || '',
        studentName: [studentSnapshot.data().firstName, studentSnapshot.data().middleName, studentSnapshot.data().lastName]
          .filter(Boolean)
          .join(' '),
        programCode: studentSnapshot.data().programCode || '',
        programName: studentSnapshot.data().programName || studentSnapshot.data().programCode || '',
        yearLevel: Number(studentSnapshot.data().yearLevel || 1),
        studentType: studentSnapshot.data().studentType || '',
        approvedEnrollments: assessment.approvedEnrollments || [],
        units: Number(assessment.units || 0),
        totalCents: Number(assessment.totalCents || 0),
        selectedPlan,
        paymentId: paymentRef.id,
        paymentMethod,
        receiptNumber,
        paidAt: now,
        processedByUid: req.user.uid,
        cashierName: payment.cashierName,
        status: 'GENERATED',
        generatedAt: now,
      }

      transaction.create(paymentRef, payment)
      transaction.set(rafRef, raf)
      transaction.update(handoffDocument.ref, {
        status: 'PAID',
        paymentId: paymentRef.id,
        paidAt: now,
        processedByUid: req.user.uid,
        processedByEmail: req.user.email || '',
        updatedAt: now,
      })
      transaction.set(
        assessmentRef,
        {
          cashierSelectedPlan: selectedPlan,
          paymentStatus: 'PAID',
          paymentId: paymentRef.id,
          paidAt: now,
        },
        { merge: true }
      )

      return {
        status: 'PAID',
        payment,
        raf,
        student: readStudentSummary(studentSnapshot.data()),
      }
    })

    if (result.error) throw new HttpError(result.errorStatus, result.error, result.field)
    if (!result.alreadyPaid) {
      await recordAuditLog(db, req.user, {
        action: 'cashier.payment.processed',
        targetType: 'student_payment',
        summary: `Processed a ${result.payment.paymentMethod} payment and released the official RAF.`,
      })
    }
    res.json(result)
  } catch (error) {
    sendError(res, error)
  }
})

module.exports = router
