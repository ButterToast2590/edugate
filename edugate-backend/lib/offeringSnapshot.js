const { HttpError, normalizeOfferingBatchCode } = require('edugate-shared')

function hasEnrollmentSnapshotChanges(currentOffering, nextOffering) {
  const currentSection = normalizeOfferingBatchCode(currentOffering)
  const nextSection = normalizeOfferingBatchCode(nextOffering)
  const currentScheduleSlots = JSON.stringify(currentOffering.scheduleSlots || [])
  const nextScheduleSlots = JSON.stringify(nextOffering.scheduleSlots || [])
  const hasStructuredSchedule =
    (currentOffering.scheduleSlots || []).length > 0 ||
    (nextOffering.scheduleSlots || []).length > 0

  return (
    currentSection !== nextSection ||
    (hasStructuredSchedule
      ? currentScheduleSlots !== nextScheduleSlots
      : String(currentOffering.schedule || '') !== String(nextOffering.schedule || '') ||
        String(currentOffering.room || '') !== String(nextOffering.room || ''))
  )
}

function assertEnrollmentSnapshotUnchanged(currentOffering, nextOffering, hasEnrollmentHistory) {
  if (!hasEnrollmentHistory) return

  if (
    normalizeOfferingBatchCode(currentOffering) !==
    normalizeOfferingBatchCode(nextOffering)
  ) {
    throw new HttpError(
      409,
      'The section or batch code cannot be changed after enrollment records exist.',
      'section'
    )
  }

  if (
    hasEnrollmentSnapshotChanges(
      { ...currentOffering, section: normalizeOfferingBatchCode(currentOffering) },
      { ...nextOffering, section: normalizeOfferingBatchCode(currentOffering) }
    )
  ) {
    throw new HttpError(
      409,
      'Meeting times and rooms cannot be changed after enrollment records exist.',
      'scheduleSlots'
    )
  }
}

module.exports = {
  hasEnrollmentSnapshotChanges,
  assertEnrollmentSnapshotUnchanged,
}
