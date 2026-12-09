function getRegistrationEmailChangeRestriction(profile, authUser, nowMs = Date.now()) {
  if (
    !profile ||
    profile.role !== 'student' ||
    !authUser?.uid ||
    profile.uid !== authUser.uid ||
    String(profile.enrollmentType || '').toUpperCase() !== 'NEW' ||
    profile.lifecycleStatus !== 'APPLICANT_PENDING_VERIFICATION'
  ) {
    return {
      status: 403,
      message: 'Email changes are available only for an unverified new applicant registration.',
    }
  }

  if (profile.emailVerified || authUser?.emailVerified) {
    return {
      status: 409,
      message: 'This email address is already verified.',
    }
  }

  const deadlineValue = profile.enrollmentDeadline
  const deadlineMs =
    deadlineValue && typeof deadlineValue.toDate === 'function'
      ? deadlineValue.toDate().getTime()
      : Date.parse(deadlineValue)
  if (!Number.isFinite(deadlineMs) || nowMs >= deadlineMs) {
    return {
      status: 410,
      message: 'This registration has expired. Start a new application to continue.',
    }
  }

  return null
}

module.exports = { getRegistrationEmailChangeRestriction }
