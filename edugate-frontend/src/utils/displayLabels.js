const STATUS_LABELS = {
  ACTIVE: 'Active',
  APPROVED: 'Approved',
  ASSIGNED: 'Assigned',
  BOOKED: 'Booked',
  CANCELLED: 'Cancelled',
  DROPPED: 'Dropped',
  FAILED: 'Not passed',
  GRADE_REJECTED: 'Grade not accepted',
  GRADE_REPORTED: 'Grade reported',
  GRADE_REVIEW_PENDING: 'Awaiting grade review',
  INACTIVE: 'Inactive',
  NEW_ENROLLEE: 'New enrollee (freshman)',
  NOT_MARKED: 'Not entered',
  NOT_REQUESTED: 'Not requested',
  NOT_TAKEN: 'Not taken',
  OFFICIALLY_ENROLLED: 'Officially enrolled',
  PARTIAL_HOLD: 'Partial documents — on hold',
  PASSED: 'Passed',
  PENDING: 'Pending',
  PENDING_FACULTY_CHECK: 'Awaiting School Personnel review',
  RECEIVED: 'Received',
  REJECTED: 'Rejected',
  REGULAR: 'Regular',
  IRREGULAR: 'Irregular',
  SHIFTEE: 'Shiftee',
  TO_FOLLOW: 'To follow',
  TRANSFEREE: 'Transferee',
  UNVERIFIED: 'Not yet verified',
  VERIFIED: 'Verified',
}

export function formatStatusLabel(value) {
  const status = String(value ?? '').trim()
  if (!status) return 'Status unavailable'
  if (STATUS_LABELS[status.toUpperCase()]) return STATUS_LABELS[status.toUpperCase()]

  return status
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
}

export function formatAuditSummary(summary, targetId) {
  const readableSummary = String(summary ?? '').trim() || 'Change recorded.'
  if (typeof targetId !== 'string' || !targetId) return readableSummary

  const redactedSummary = readableSummary
    .split(targetId)
    .join('')
    .replace(/\s+([.,;])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

  return redactedSummary || 'Change recorded.'
}

function readableInstructorName(value) {
  const name = String(value || '').trim()
  const looksLikeOpaqueIdentifier =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(name) ||
    /^[A-Za-z0-9_-]{20,}$/.test(name)
  return name && !name.includes('@') && !looksLikeOpaqueIdentifier ? name : ''
}

export function formatInstructorName(currentOfferingName, storedEnrollmentName) {
  const currentValue = String(currentOfferingName || '').trim()
  if (currentValue) return readableInstructorName(currentValue)

  return readableInstructorName(storedEnrollmentName)
}
