const assert = require('node:assert/strict')
const test = require('node:test')
const {
  DEFAULT_PAYMENT_PLAN_PERCENTAGES,
  calculateAssessment,
  findCashierPaymentOption,
  findPaymentOption,
  normalizePaymentPlanPercentages,
  paymentPlanPercentagesFromAssessment,
} = require('./paymentAssessment')

test('assessments use integer cents and configured tuition plus fixed fees', () => {
  const assessment = calculateAssessment(18, 125050, [
    { name: 'Registration fee', amountCents: 50000 },
    { name: 'Laboratory fee', amountCents: 12575 },
  ])

  assert.equal(assessment.tuitionCents, 2250900)
  assert.equal(assessment.fixedFeesCents, 62575)
  assert.equal(assessment.totalCents, 2313475)
  assert.equal(assessment.paymentOptions[0].percentage, 30)
  assert.equal(assessment.paymentOptions[0].downPaymentCents, 694043)
  assert.equal(assessment.paymentOptions[1].percentage, 50)
  assert.equal(assessment.paymentOptions[1].downPaymentCents, 1156738)
  assert.equal(findPaymentOption(assessment, 'low'), assessment.paymentOptions[0])
})

test('assessment rejects invalid units or fee amounts', () => {
  assert.throws(() => calculateAssessment(-1, 1000, []), /invalid fee data/)
  assert.throws(() => calculateAssessment(3, 1000, [{ name: 'Fee', amountCents: 0 }]), /invalid fixed fees/)
})

test('Cashier can settle Low, High, or Full using exact integer cents', () => {
  const assessment = calculateAssessment(1, 10000, [])

  assert.equal(findCashierPaymentOption(assessment, 'LOW').downPaymentCents, 3000)
  assert.equal(findCashierPaymentOption(assessment, 'HIGH').downPaymentCents, 5000)
  assert.equal(findCashierPaymentOption(assessment, 'FULL').downPaymentCents, 10000)
  assert.equal(findCashierPaymentOption(assessment, 'FULL').remainingCents, 0)
  assert.equal(findCashierPaymentOption(assessment, 'UNKNOWN'), null)
})

test('payment plans use default percentages when no custom configuration exists', () => {
  assert.deepEqual(normalizePaymentPlanPercentages(), DEFAULT_PAYMENT_PLAN_PERCENTAGES)
  const assessment = calculateAssessment(1, 10000, [])
  assert.deepEqual(
    assessment.paymentOptions.map(({ id, percentage }) => ({ id, percentage })),
    [
      { id: 'LOW', percentage: 30 },
      { id: 'HIGH', percentage: 50 },
    ]
  )
})

test('custom payment plan percentages calculate exact amounts and remaining balances', () => {
  const assessment = calculateAssessment(1, 10000, [], { LOW: 20, HIGH: 65 })
  assert.equal(assessment.paymentOptions[0].downPaymentCents, 2000)
  assert.equal(assessment.paymentOptions[0].remainingCents, 8000)
  assert.equal(assessment.paymentOptions[1].downPaymentCents, 6500)
  assert.equal(assessment.paymentOptions[1].remainingCents, 3500)
  assert.equal(findCashierPaymentOption(assessment, 'HIGH').percentage, 65)
  assert.equal(findCashierPaymentOption(assessment, 'FULL').downPaymentCents, 10000)
})

test('saved assessment percentages remain locked after the global configuration changes', () => {
  const savedAssessment = calculateAssessment(1, 10000, [], { LOW: 25, HIGH: 60 })
  assert.deepEqual(
    paymentPlanPercentagesFromAssessment(savedAssessment, { LOW: 35, HIGH: 70 }),
    { LOW: 25, HIGH: 60 }
  )
  const refreshedAssessment = calculateAssessment(
    2,
    10000,
    [],
    paymentPlanPercentagesFromAssessment(savedAssessment, { LOW: 35, HIGH: 70 })
  )
  assert.equal(refreshedAssessment.paymentOptions[0].downPaymentCents, 5000)
  assert.equal(findCashierPaymentOption(savedAssessment, 'LOW').downPaymentCents, 2500)
})

test('payment percentage validation requires whole values from 1 to 99 in ascending order', () => {
  for (const invalidPercentages of [
    { LOW: 0, HIGH: 50 },
    { LOW: 20, HIGH: 100 },
    { LOW: 50, HIGH: 50 },
    { LOW: 70, HIGH: 60 },
    { LOW: 20.5, HIGH: 60 },
  ]) {
    assert.throws(() => normalizePaymentPlanPercentages(invalidPercentages), /whole numbers/)
  }
})
