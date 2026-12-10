const assert = require('node:assert/strict')
const test = require('node:test')
const { buildStudentPortalPaymentState } = require('./studentPortalPayment')

function snapshot(record) {
  return {
    exists: record !== null,
    data: () => record,
  }
}

test('GET /api/students/me payment state tolerates missing legacy documents and fields', () => {
  const state = buildStudentPortalPaymentState({
    assessmentSnapshot: snapshot(null),
    paymentSnapshot: snapshot(null),
    cashierHandoffSnapshot: snapshot(null),
    rafSnapshot: snapshot(null),
  })

  assert.deepEqual(state, {
    paymentAssessment: null,
    enrollmentStatus: null,
    paymentSummary: null,
    cashierConfirmation: null,
  })

  const partialState = buildStudentPortalPaymentState({
    assessmentSnapshot: snapshot({}),
    paymentSnapshot: snapshot({}),
    cashierHandoffSnapshot: snapshot({ status: 'READY' }),
    rafSnapshot: snapshot({}),
  })
  assert.deepEqual(partialState.paymentAssessment, {})
  assert.equal(partialState.enrollmentStatus, null)
  assert.equal(partialState.paymentSummary, null)
  assert.deepEqual(partialState.cashierConfirmation, {
    status: 'PENDING_PAYMENT_PLAN',
    code: null,
  })
})

test('GET /api/students/me includes active assessment and payment-plan data', () => {
  const assessment = {
    totalCents: 50000,
    paymentOptions: [{ id: 'LOW', percentage: 30 }],
  }
  const state = buildStudentPortalPaymentState({
    assessmentSnapshot: snapshot(assessment),
    paymentSnapshot: snapshot({
      status: 'PAID',
      amountCents: 15000,
      totalAssessmentCents: 50000,
      paymentPlanKey: 'LOW',
      paymentPlanLabel: 'Low down payment',
      paymentMethod: 'CASH',
      receiptNumber: 'R-100',
    }),
    cashierHandoffSnapshot: snapshot({
      status: 'PAID',
      paymentPlanKey: 'LOW',
    }),
    rafSnapshot: snapshot({
      status: 'GENERATED',
      selectedPlan: { label: 'Low down payment' },
    }),
  })

  assert.equal(state.paymentAssessment, assessment)
  assert.equal(state.enrollmentStatus, 'OFFICIALLY_ENROLLED')
  assert.deepEqual(state.paymentSummary, {
    amountCents: 15000,
    totalAssessmentCents: 50000,
    cashierSelectedPlan: {
      id: 'LOW',
      label: 'Low down payment',
    },
    paymentPlanLabel: 'Low down payment',
    paymentMethod: 'CASH',
    receiptNumber: 'R-100',
    paidAt: null,
  })
})
