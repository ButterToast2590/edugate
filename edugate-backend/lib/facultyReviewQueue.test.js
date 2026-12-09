const test = require('node:test')
const assert = require('node:assert/strict')
const { buildFacultyReviewQueue } = require('./facultyReviewQueue')

test('builds safe queue summaries and prioritizes pending class reviews', () => {
  const queueItems = buildFacultyReviewQueue({
    appointments: [
      {
        uid: 'internal-profile-id',
        data: {
          queueNumber: 'Q-20261209-AM-001',
          studentName: 'Avery Applicant',
          status: 'PENDING',
          updatedAt: '2026-12-09T08:00:00.000Z',
        },
      },
    ],
    pendingEnrollmentCounts: new Map([['internal-profile-id', 2]]),
    students: [
      {
        uid: 'internal-profile-id',
        data: {
          role: 'student',
          enrollmentNumber: 'ENR-2026-0001',
          firstName: 'Avery',
          lastName: 'Applicant',
          programCode: 'BSIT',
          programName: 'Bachelor of Science in Information Technology',
          yearLevel: 2,
          studentType: 'REGULAR',
          classificationStatus: 'ASSIGNED',
        },
      },
    ],
  })

  assert.equal(queueItems.length, 1)
  assert.equal(queueItems[0].lookupCode, 'ENR-2026-0001')
  assert.equal(queueItems[0].studentName, 'Avery Applicant')
  assert.equal(queueItems[0].queueStatus, 'PENDING_CLASS_REVIEW')
  assert.equal(queueItems[0].pendingClassRequestCount, 2)
  assert.equal(Object.values(queueItems[0]).includes('internal-profile-id'), false)
})

test('omits records without a human-readable lookup code or student role', () => {
  const queueItems = buildFacultyReviewQueue({
    appointments: [],
    pendingEnrollmentCounts: new Map([
      ['student-without-code', 1],
      ['staff-account', 1],
    ]),
    students: [
      { uid: 'student-without-code', data: { role: 'student' } },
      {
        uid: 'staff-account',
        data: { role: 'faculty', enrollmentNumber: 'ENR-2026-0002' },
      },
    ],
  })

  assert.deepEqual(queueItems, [])
})

test('includes earlier-date student applicants alongside current appointments', () => {
  const queueItems = buildFacultyReviewQueue({
    appointments: [
      {
        uid: 'current-applicant',
        data: {
          queueNumber: 'Q-20261210-AM-001',
          status: 'BOOKED',
          date: '2026-12-10',
          updatedAt: '2026-12-10T00:00:00.000Z',
        },
      },
    ],
    pendingEnrollmentCounts: new Map(),
    students: [
      {
        uid: 'older-applicant',
        data: {
          role: 'student',
          enrollmentNumber: 'ENR-2026-0018',
          enrollmentType: 'NEW',
          firstName: 'Earlier',
          lastName: 'Applicant',
          freshmanAppointmentDate: '2026-12-04',
          updatedAt: '2026-12-04T00:00:00.000Z',
        },
      },
      {
        uid: 'current-applicant',
        data: {
          role: 'student',
          enrollmentNumber: 'ENR-2026-0019',
          enrollmentType: 'NEW',
          documentSubmissionStatus: 'RECEIVED',
          classificationStatus: 'ASSIGNED',
        },
      },
    ],
  })

  assert.equal(queueItems.length, 2)
  assert.equal(queueItems[0].lookupCode, 'ENR-2026-0018')
  assert.equal(queueItems[0].appointmentDate, '2026-12-04')
  assert.equal(queueItems[1].lookupCode, 'ENR-2026-0019')
  assert.equal(queueItems[1].appointmentDate, '2026-12-10')
})
