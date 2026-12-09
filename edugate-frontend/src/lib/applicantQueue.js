function normalizedLookupCodes(codes) {
  return new Set(
    (Array.isArray(codes) ? codes : [codes])
      .map((code) => String(code || '').trim().toUpperCase())
      .filter(Boolean)
  )
}

export function isApplicantQueueItemPinned(applicant, pinnedLookupCodes) {
  const pinnedCodes = normalizedLookupCodes(pinnedLookupCodes)
  return [
    applicant.lookupCode,
    applicant.enrollmentNumber,
    applicant.queueNumber,
  ].some((code) => pinnedCodes.has(String(code || '').trim().toUpperCase()))
}

export function filterAndPaginateApplicantQueue(
  applicants,
  { statusFilter = 'ALL', page = 1, pageSize = 10, pinnedLookupCodes = [] } = {}
) {
  const matchingStatus = (applicant) =>
    statusFilter === 'ALL' ||
    (statusFilter === 'DONE'
      ? applicant.queueStatus === 'REVIEW_COMPLETE'
      : applicant.queueStatus !== 'REVIEW_COMPLETE')
  const pinnedCodes = normalizedLookupCodes(pinnedLookupCodes)
  const isPinned = (applicant) =>
    [applicant.lookupCode, applicant.enrollmentNumber, applicant.queueNumber]
      .some((code) => pinnedCodes.has(String(code || '').trim().toUpperCase()))
  const allApplicants = Array.isArray(applicants) ? applicants : []
  const pinnedApplicants = allApplicants.filter(isPinned)
  const filteredApplicants = [...new Set([
    ...pinnedApplicants,
    ...allApplicants.filter(matchingStatus),
  ])].sort((left, right) => Number(isPinned(right)) - Number(isPinned(left)))
  const pageCount = Math.max(1, Math.ceil(filteredApplicants.length / pageSize))
  const currentPage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), pageCount)
  const startIndex = (currentPage - 1) * pageSize

  return {
    applicants: filteredApplicants.slice(startIndex, startIndex + pageSize),
    filteredCount: filteredApplicants.length,
    page: currentPage,
    pageCount,
  }
}
