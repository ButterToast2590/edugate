const FINAL_ENROLLMENT_STATUSES = new Set(['APPROVED', 'REJECTED', 'DROPPED'])

export function getRegularEnrollmentStepState(
  currentEnrollments,
  cashierConfirmation,
  officiallyEnrolled,
  stepOneContinued
) {
  const enrollments = Array.isArray(currentEnrollments) ? currentEnrollments : []
  const statusOf = (enrollment) => String(enrollment?.status || '').toUpperCase()
  const hasSubmittedEnrollment = enrollments.some(
    (enrollment) => statusOf(enrollment) !== 'DROPPED'
  )
  const hasApprovedEnrollment = enrollments.some(
    (enrollment) => statusOf(enrollment) === 'APPROVED'
  )
  const facultyReviewPending =
    String(cashierConfirmation?.status || '').toUpperCase() === 'PENDING_FACULTY_REVIEW' ||
    enrollments.some((enrollment) => !FINAL_ENROLLMENT_STATUSES.has(statusOf(enrollment)))
  const facultyApproved =
    officiallyEnrolled || (hasApprovedEnrollment && !facultyReviewPending)

  return {
    hasSubmittedEnrollment,
    step2Unlocked: Boolean(stepOneContinued || hasSubmittedEnrollment || officiallyEnrolled),
    step3Unlocked: Boolean(hasSubmittedEnrollment || officiallyEnrolled),
    step4Unlocked: Boolean(facultyApproved),
  }
}
