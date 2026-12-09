const DEFAULT_PAYMENT_PLAN_PERCENTAGES = Object.freeze({ LOW: 30, HIGH: 50 })
const PAYMENT_PLAN_SETTINGS_COLLECTION = 'tuitionFeeSettings'
const PAYMENT_PLAN_SETTINGS_DOCUMENT = 'paymentPlans'
const PAYMENT_PLAN_OPTIONS = Object.freeze([
  { id: 'LOW', label: 'Low down payment' },
  { id: 'HIGH', label: 'High down payment' },
])
const CASHIER_PAYMENT_OPTIONS = Object.freeze([
  ...PAYMENT_PLAN_OPTIONS,
  { id: 'FULL', label: 'Full payment', percentage: 100 },
])

function normalizePaymentPlanPercentages(value = DEFAULT_PAYMENT_PLAN_PERCENTAGES) {
  const low = value?.LOW ?? DEFAULT_PAYMENT_PLAN_PERCENTAGES.LOW
  const high = value?.HIGH ?? DEFAULT_PAYMENT_PLAN_PERCENTAGES.HIGH
  if (
    !Number.isInteger(low) ||
    !Number.isInteger(high) ||
    low < 1 ||
    low > 99 ||
    high < 1 ||
    high > 99 ||
    low >= high
  ) {
    throw new Error('Payment plan percentages must be whole numbers from 1 to 99, with Low below High')
  }
  return { LOW: low, HIGH: high }
}

function paymentPlanPercentagesFromAssessment(assessment, fallback = DEFAULT_PAYMENT_PLAN_PERCENTAGES) {
  const savedPercentages = assessment?.paymentPlanPercentages || (
    Array.isArray(assessment?.paymentOptions)
      ? Object.fromEntries(
          assessment.paymentOptions
            .filter((option) => option?.id === 'LOW' || option?.id === 'HIGH')
            .map((option) => [option.id, option.percentage])
        )
      : null
  )
  try {
    return normalizePaymentPlanPercentages(savedPercentages || fallback)
  } catch {
    return normalizePaymentPlanPercentages(fallback)
  }
}

function getPaymentPlanOptions(paymentPlanPercentages = DEFAULT_PAYMENT_PLAN_PERCENTAGES) {
  const percentages = normalizePaymentPlanPercentages(paymentPlanPercentages)
  return PAYMENT_PLAN_OPTIONS.map((option) => ({
    ...option,
    percentage: percentages[option.id],
  }))
}

async function loadPaymentPlanPercentages(db, transaction = null) {
  const settingsRef = db
    .collection(PAYMENT_PLAN_SETTINGS_COLLECTION)
    .doc(PAYMENT_PLAN_SETTINGS_DOCUMENT)
  const snapshot = transaction
    ? await transaction.get(settingsRef)
    : await settingsRef.get()
  return snapshot.exists
    ? normalizePaymentPlanPercentages(snapshot.data())
    : DEFAULT_PAYMENT_PLAN_PERCENTAGES
}

function calculateAssessment(
  units,
  tuitionRateCents,
  fixedFees,
  paymentPlanPercentages = DEFAULT_PAYMENT_PLAN_PERCENTAGES
) {
  const normalizedPaymentPlanPercentages = normalizePaymentPlanPercentages(paymentPlanPercentages)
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
    paymentPlanPercentages: normalizedPaymentPlanPercentages,
    paymentOptions: getPaymentPlanOptions(normalizedPaymentPlanPercentages).map((option) => {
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
  const savedOption = Array.isArray(assessment.paymentOptions)
    ? assessment.paymentOptions.find((candidate) => candidate.id === normalizedOptionId)
    : null
  const percentage =
    option.id === 'FULL'
      ? 100
      : savedOption?.percentage ??
        assessment.paymentPlanPercentages?.[option.id] ??
        DEFAULT_PAYMENT_PLAN_PERCENTAGES[option.id]
  const amountCents =
    savedOption?.downPaymentCents ??
    Math.round((assessment.totalCents * percentage) / 100)
  if (!Number.isSafeInteger(amountCents) || amountCents < 1) return null
  return {
    ...option,
    percentage,
    downPaymentCents: amountCents,
    remainingCents: assessment.totalCents - amountCents,
  }
}

module.exports = {
  DEFAULT_PAYMENT_PLAN_PERCENTAGES,
  PAYMENT_PLAN_SETTINGS_COLLECTION,
  PAYMENT_PLAN_SETTINGS_DOCUMENT,
  PAYMENT_PLAN_OPTIONS,
  CASHIER_PAYMENT_OPTIONS,
  normalizePaymentPlanPercentages,
  paymentPlanPercentagesFromAssessment,
  getPaymentPlanOptions,
  loadPaymentPlanPercentages,
  calculateAssessment,
  findPaymentOption,
  findCashierPaymentOption,
}
