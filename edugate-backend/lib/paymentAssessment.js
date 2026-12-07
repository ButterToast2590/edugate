const DOWN_PAYMENT_OPTIONS = [
  { id: 'LOW', label: 'Low down payment', percentage: 30 },
  { id: 'HIGH', label: 'High down payment', percentage: 50 },
]
const CASHIER_PAYMENT_OPTIONS = [
  ...DOWN_PAYMENT_OPTIONS,
  { id: 'FULL', label: 'Full payment', percentage: 100 },
]

function calculateAssessment(units, tuitionRateCents, fixedFees) {
  const numericUnits = Number(units)
  if (
    !Number.isSafeInteger(numericUnits) ||
    numericUnits < 0 ||
    !Number.isSafeInteger(tuitionRateCents) ||
    tuitionRateCents < 1 ||
    !Array.isArray(fixedFees)
  ) {
    throw new Error('Cannot calculate an assessment from invalid fee data')
  }

  const tuitionCents = numericUnits * tuitionRateCents
  const normalizedFees = fixedFees.map((fee) => {
    if (
      !fee ||
      typeof fee.name !== 'string' ||
      !Number.isSafeInteger(fee.amountCents) ||
      fee.amountCents < 1
    ) {
      throw new Error('Cannot calculate an assessment from invalid fixed fees')
    }
    return { name: fee.name, amountCents: fee.amountCents }
  })
  const fixedFeesCents = normalizedFees.reduce((total, fee) => total + fee.amountCents, 0)
  const totalCents = tuitionCents + fixedFeesCents
  if (!Number.isSafeInteger(totalCents)) {
    throw new Error('Calculated assessment exceeds the supported currency range')
  }

  return {
    units: numericUnits,
    tuitionRateCents,
    tuitionCents,
    fixedFees: normalizedFees,
    fixedFeesCents,
    totalCents,
    paymentOptions: DOWN_PAYMENT_OPTIONS.map((option) => {
      const downPaymentCents = Math.round((totalCents * option.percentage) / 100)
      return {
        ...option,
        downPaymentCents,
        remainingCents: totalCents - downPaymentCents,
      }
    }),
  }
}

function findPaymentOption(assessment, optionId) {
  const normalizedOptionId = String(optionId || '').trim().toUpperCase()
  return assessment.paymentOptions.find((option) => option.id === normalizedOptionId) || null
}

function findCashierPaymentOption(assessment, optionId) {
  const normalizedOptionId = String(optionId || '').trim().toUpperCase()
  const option = CASHIER_PAYMENT_OPTIONS.find((candidate) => candidate.id === normalizedOptionId)
  if (!option || !Number.isSafeInteger(assessment?.totalCents) || assessment.totalCents < 1) {
    return null
  }
  const amountCents = Math.round((assessment.totalCents * option.percentage) / 100)
  if (!Number.isSafeInteger(amountCents) || amountCents < 1) return null
  return {
    ...option,
    downPaymentCents: amountCents,
    remainingCents: assessment.totalCents - amountCents,
  }
}

module.exports = {
  DOWN_PAYMENT_OPTIONS,
  CASHIER_PAYMENT_OPTIONS,
  calculateAssessment,
  findPaymentOption,
  findCashierPaymentOption,
}
