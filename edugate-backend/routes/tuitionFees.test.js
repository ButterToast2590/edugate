const assert = require('node:assert/strict')
const test = require('node:test')
const { readPaymentPlanPercentages } = require('./tuitionFees')

test('tuition fee settings require both ordered whole-number plan percentages', () => {
  assert.deepEqual(readPaymentPlanPercentages({ LOW: 25, HIGH: 60 }), {
    LOW: 25,
    HIGH: 60,
  })

  for (const invalidPercentages of [
    { LOW: 0, HIGH: 50 },
    { LOW: 25, HIGH: 100 },
    { LOW: 60, HIGH: 60 },
    { LOW: 30.5, HIGH: 60 },
    { LOW: 30 },
  ]) {
    assert.throws(
      () => readPaymentPlanPercentages(invalidPercentages),
      /whole-number percentages/
    )
  }
})
