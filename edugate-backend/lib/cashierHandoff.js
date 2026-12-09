const crypto = require('crypto')

const CASHIER_HANDOFF_COLLECTION = 'cashierHandoffs'
const CASHIER_CODE_CHARACTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const FINAL_ENROLLMENT_STATUSES = new Set(['APPROVED', 'REJECTED', 'DROPPED'])

function cashierHandoffDocumentId(studentUid, periodKey) {
  return studentUid + '__' + periodKey
}

function generateCashierConfirmationCode() {
  const randomBytes = crypto.randomBytes(12)
  return Array.from(randomBytes, (byte) => CASHIER_CODE_CHARACTERS[byte & 31]).join('')
}

function cashierHandoffStatus(enrollments, hasPaymentPlan = false) {
  if (enrollments.some((enrollment) => !FINAL_ENROLLMENT_STATUSES.has(enrollment.status))) {
    return 'PENDING_FACULTY_REVIEW'
  }
  if (enrollments.some((enrollment) => enrollment.status === 'APPROVED')) {
    return hasPaymentPlan ? 'READY' : 'PENDING_PAYMENT_PLAN'
  }
  return 'INACTIVE'
}

async function synchronizeCashierHandoff(transaction, db, options) {
  const {
    studentUid,
    periodKey,
    enrollments,
    updatedEnrollmentId,
    updatedStatus,
    removedEnrollmentId,
    paymentPlanKey,
    paymentMethod,
  } = options
  const currentEnrollments = enrollments
    .filter((enrollment) => enrollment.id !== removedEnrollmentId)
    .map((enrollment) =>
      enrollment.id === updatedEnrollmentId
        ? { ...enrollment, status: updatedStatus }
        : enrollment
    )
  const handoffRef = db
    .collection(CASHIER_HANDOFF_COLLECTION)
    .doc(cashierHandoffDocumentId(studentUid, periodKey))
  const handoffSnapshot = await transaction.get(handoffRef)
  const existingHandoff = handoffSnapshot.exists ? handoffSnapshot.data() : null
  if (existingHandoff?.status === 'PAID') {
    return {
      status: 'PAID',
      code: null,
      paymentPlanKey: existingHandoff.paymentPlanKey || null,
      paymentMethod: existingHandoff.paymentMethod || null,
      becameReady: false,
    }
  }
  const selectedPaymentPlan =
    paymentPlanKey === undefined ? existingHandoff?.paymentPlanKey || null : paymentPlanKey
  const selectedPaymentMethod =
    paymentMethod === undefined ? existingHandoff?.paymentMethod || null : paymentMethod
  const nextStatus = cashierHandoffStatus(currentEnrollments, Boolean(selectedPaymentPlan))

  if (!handoffSnapshot.exists && nextStatus !== 'READY') {
    if (nextStatus !== 'PENDING_PAYMENT_PLAN') {
      return { status: nextStatus, code: null, paymentPlanKey: null, becameReady: false }
    }
  }

  const confirmationCode =
    existingHandoff?.confirmationCode || generateCashierConfirmationCode()
  const becameReady = nextStatus === 'READY' && existingHandoff?.status !== 'READY'

  if (handoffSnapshot.exists) {
    if (
      existingHandoff.status !== nextStatus ||
      !existingHandoff.confirmationCode ||
      existingHandoff.paymentPlanKey !== selectedPaymentPlan ||
      existingHandoff.paymentMethod !== selectedPaymentMethod
    ) {
      transaction.update(handoffRef, {
        status: nextStatus,
        confirmationCode,
        paymentPlanKey: selectedPaymentPlan,
        paymentMethod: selectedPaymentMethod,
        updatedAt: new Date(),
        ...(nextStatus === 'READY' ? { readyAt: new Date() } : {}),
      })
    }
  } else {
    transaction.create(handoffRef, {
      studentUid,
      periodKey,
      status: nextStatus,
      confirmationCode,
      paymentPlanKey: selectedPaymentPlan,
      paymentMethod: selectedPaymentMethod,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...(nextStatus === 'READY' ? { readyAt: new Date() } : {}),
    })
  }

  return {
    status: nextStatus,
    code: nextStatus === 'READY' ? confirmationCode : null,
    paymentPlanKey: selectedPaymentPlan,
    paymentMethod: selectedPaymentMethod,
    becameReady,
  }
}

module.exports = {
  CASHIER_HANDOFF_COLLECTION,
  cashierHandoffDocumentId,
  cashierHandoffStatus,
  generateCashierConfirmationCode,
  synchronizeCashierHandoff,
}
