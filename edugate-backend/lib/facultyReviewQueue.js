const QUEUE_STATUS_PRIORITY = {
  PENDING_CLASS_REVIEW: 0,
  PENDING_DOCUMENT_REVIEW: 1,
  PENDING_CLASSIFICATION: 2,
  APPOINTMENT_BOOKED: 3,
  APPOINTMENT_CANCELLED: 4,
  REVIEW_COMPLETE: 5,
}

function isNewApplicant(student) {
  return (
    String(student.enrollmentType || '').toUpperCase() === 'NEW' ||
    String(student.lifecycleStatus || '').startsWith('APPLICANT_')
  )
}

function timestampInMilliseconds(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  const parsedValue = Date.parse(value)
  return Number.isFinite(parsedValue) ? parsedValue : 0
}

function applicantDisplayName(student, appointment, uid) {
  const profileName = [student.firstName, student.middleName, student.lastName]
    .filter(Boolean)
    .join(' ')
    .trim()
  if (profileName && profileName !== uid) return profileName

  const appointmentName = String(appointment?.studentName || '').trim()
  return appointmentName && appointmentName !== uid ? appointmentName : 'Name unavailable'
}

function queueStatusFor({ appointment, pendingClassRequestCount, student }) {
  if (pendingClassRequestCount > 0) return 'PENDING_CLASS_REVIEW'
  if (appointment?.status === 'CANCELLED') return 'APPOINTMENT_CANCELLED'

  const applicant = isNewApplicant(student)
  if (applicant && student.documentSubmissionStatus !== 'RECEIVED') {
    return 'PENDING_DOCUMENT_REVIEW'
  }
  if (applicant && student.classificationStatus !== 'ASSIGNED') {
    return 'PENDING_CLASSIFICATION'
  }
  if (appointment && ['BOOKED', 'PENDING'].includes(appointment.status)) {
    return 'APPOINTMENT_BOOKED'
  }
  return 'REVIEW_COMPLETE'
}

function buildFacultyReviewQueue({ appointments, pendingEnrollmentCounts, students }) {
  const appointmentByStudentUid = new Map(
    appointments.map(({ uid, data }) => [uid, data])
  )
  const studentByUid = new Map(students.map(({ uid, data }) => [uid, data]))
  const studentUids = new Set([
    ...appointmentByStudentUid.keys(),
    ...pendingEnrollmentCounts.keys(),
    ...studentByUid.keys(),
  ])

  return [...studentUids]
    .flatMap((uid) => {
      const student = studentByUid.get(uid)
      if (!student || student.role !== 'student') return []

      const appointment = appointmentByStudentUid.get(uid) || null
      const enrollmentNumber = String(student.enrollmentNumber || '').trim()
      const queueNumber = String(
        appointment?.queueNumber || student.freshmanQueueNumber || ''
      ).trim()
      const pendingClassRequestCount = pendingEnrollmentCounts.get(uid) || 0
      const hasReviewContext =
        Boolean(appointment) ||
        pendingClassRequestCount > 0 ||
        isNewApplicant(student) ||
        Boolean(enrollmentNumber || queueNumber)
      if (!hasReviewContext) return []

      const lookupCode = enrollmentNumber || queueNumber
      if (!lookupCode) return []

      const queueStatus = queueStatusFor({
        appointment,
        pendingClassRequestCount,
        student,
      })

      return [{
        lookupCode,
        enrollmentNumber,
        queueNumber,
        studentName: applicantDisplayName(student, appointment, uid),
        programCode: String(student.programCode || '').trim(),
        programName: String(student.programName || student.programCode || '').trim(),
        applicantType: String(student.admitType || student.applicantType || '').trim(),
        studentType: String(student.studentType || '').trim(),
        classificationStatus: String(student.classificationStatus || '').trim(),
        yearLevel: Number(student.yearLevel) || 1,
        queueStatus,
        pendingClassRequestCount,
        documentSubmissionStatus: String(student.documentSubmissionStatus || 'NOT_REQUESTED'),
        appointmentDate: String(appointment?.date || student.freshmanAppointmentDate || ''),
        appointmentWindow: String(
          appointment?.windowLabel || student.freshmanAppointmentWindow || ''
        ),
        requirementsDeadline: student.enrollmentDeadline || null,
        updatedAt: timestampInMilliseconds(
          appointment?.updatedAt || student.updatedAt || student.createdAt
        ),
      }]
    })
    .sort((left, right) => {
      const statusOrder =
        QUEUE_STATUS_PRIORITY[left.queueStatus] - QUEUE_STATUS_PRIORITY[right.queueStatus]
      return statusOrder || right.updatedAt - left.updatedAt
    })
    .map(({ updatedAt, ...queueItem }) => queueItem)
}

module.exports = { buildFacultyReviewQueue }
