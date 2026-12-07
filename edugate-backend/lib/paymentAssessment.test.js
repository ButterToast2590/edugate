const assert = require('node:assert/strict')
const test = require('node:test')
const {
  calculateAssessment,
  findCashierPaymentOption,
  findPaymentOption,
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
