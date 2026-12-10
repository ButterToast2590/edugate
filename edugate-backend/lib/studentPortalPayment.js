function readSnapshotRecord(snapshot) {
  if (!snapshot?.exists || typeof snapshot.data !== 'function') return null
  const record = snapshot.data()
  return record && typeof record === 'object' && !Array.isArray(record) ? record : null
}

function buildStudentPortalPaymentState({
  assessmentSnapshot,
  paymentSnapshot,
  cashierHandoffSnapshot,
  rafSnapshot,
}) {
  const assessment = readSnapshotRecord(assessmentSnapshot)
  const payment = readSnapshotRecord(paymentSnapshot)
  const cashierHandoff = readSnapshotRecord(cashierHandoffSnapshot)
  const raf = readSnapshotRecord(rafSnapshot)
  const rafReleased = Boolean(
    cashierHandoff?.status === 'PAID' &&
      raf?.status === 'GENERATED' &&
      payment?.status === 'PAID'
  )

  return {
    paymentAssessment: assessment,
    enrollmentStatus: rafReleased ? 'OFFICIALLY_ENROLLED' : null,
    paymentSummary: rafReleased
      ? {
          amountCents: Number(payment.amountCents || 0),
          totalAssessmentCents: Number(payment.totalAssessmentCents || 0),
          cashierSelectedPlan:
            assessment?.cashierSelectedPlan || {
              id: payment.paymentPlanKey || '',
              label: payment.paymentPlanLabel || payment.paymentPlanKey || '',
            },
          paymentPlanLabel:
            payment.paymentPlanLabel ||
            raf.selectedPlan?.label ||
            payment.paymentPlanKey ||
            '',
          paymentMethod: payment.paymentMethod || '',
          receiptNumber: payment.receiptNumber || '',
          paidAt: payment.paidAt || null,
        }
      : null,
    cashierConfirmation: cashierHandoff
      ? cashierHandoff.status === 'READY' && cashierHandoff.paymentPlanKey
        ? {
            status: 'READY',
            code: cashierHandoff.confirmationCode || '',
            paymentPlanKey: cashierHandoff.paymentPlanKey,
          }
        : {
            status:
              cashierHandoff.status === 'READY'
                ? 'PENDING_PAYMENT_PLAN'
                : cashierHandoff.status || 'INACTIVE',
            code: null,
          }
      : null,
  }
}

module.exports = { buildStudentPortalPaymentState }
