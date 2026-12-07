const assert = require('assert')
const shared = require('./index')

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function throwsMessage(fn, message, field) {
  try {
    fn()
    assert.fail('expected a failure')
  } catch (err) {
    assert.ok(err instanceof shared.HttpError)
    assert.strictEqual(err.status, 400)
    assert.strictEqual(err.message, message)
    if (field) assert.strictEqual(err.field, field)
  }
}

assert.strictEqual(shared.cleanCode('bs it!'), 'BSIT')
assert.strictEqual(shared.normalizeStatus('active'), 'ACTIVE')
assert.strictEqual(shared.normalizeStatus('  iNaCtIvE  '), 'INACTIVE')
assert.strictEqual(shared.normalizeStatus('closed', 'OPEN'), 'CLOSED')
assert.strictEqual(shared.normalizeStatus('open', 'OPEN'), 'OPEN')
assert.strictEqual(shared.normalizeStatus('', 'OPEN'), 'OPEN')
assert.strictEqual(shared.normalizeStatus(null), 'ACTIVE')
assert.strictEqual(shared.normalizeCourseKey(' BSCpE-26-01 '), 'BSCPE-26-01')
assert.strictEqual(
  shared.normalizeOfferingBatchCode({ batchCode: '', section: '', sectionCode: ' bsit-101 ' }),
  'BSIT-101'
)
assert.strictEqual(
  shared.normalizeOfferingBatchCode({
    batchCode: '',
    section: 'OLD-SECTION',
    sectionCode: ' bsit-101 ',
  }),
  'BSIT-101'
)
assert.strictEqual(
  shared.normalizeOfferingBatchCode({ batchCode: ' bsit-102 ', section: 'BSIT-101' }),
  'BSIT-102'
)
assert.strictEqual(shared.normalizeCourseFamilyKey('BSCpE-26-01'), 'BSCPE')
assert.strictEqual(shared.courseCodesMatch('BSCpE-22-01', 'BSCPE-26-01'), true)
assert.strictEqual(shared.readCourseCode('bs-it'), 'BS-IT')
assert.strictEqual(shared.readCourseCode('BAPSYCH-26-01'), 'BAPSYCH-26-01')
throwsMessage(() => shared.readCourseCode('B'), shared.MESSAGES.courseCode, 'code')
throwsMessage(() => shared.readCourseCode('bs it!'), shared.MESSAGES.courseCode, 'code')
throwsMessage(() => shared.readSubjectCode('I'), shared.MESSAGES.subjectCode, 'code')
assert.strictEqual(shared.readSection('a1'), 'A1')

const oldMixedCaseCurriculum = {
  id: 'BSCpE-22-01',
  courseCode: 'BSCpE-22-01',
  items: [{ subjectCode: 'CPE101', year: 1, semester: 1 }],
}
const mixedCaseProgram = { id: 'BSCpE-26-01', code: 'BSCpE-26-01' }
assert.strictEqual(
  shared.findCourseRecordByCode([mixedCaseProgram], 'BSCPE-26-01'),
  mixedCaseProgram
)
assert.strictEqual(
  shared.findCurriculumByCourseCode([oldMixedCaseCurriculum], 'BSCpE-26-01'),
  oldMixedCaseCurriculum
)
assert.strictEqual(
  shared.findCurriculumByCourseCode(
    [oldMixedCaseCurriculum, { id: 'BSCpE-26-01', courseCode: 'BSCpE-26-01' }],
    'BSCpE-24-01'
  ),
  null
)

const curriculumPlacements = [
  { courseCode: 'BSCpE-22-01', subjectCode: 'GE101', year: 1, semester: 1 },
  { courseCode: 'BSBA-26-01', subjectCode: 'GE101', year: 2, semester: 2 },
]
const subjectGroups = shared.filterAndGroupSubjects(
  [{ code: 'GE101', title: 'General Education', status: 'active' }],
  [{ code: 'BSCpE-26-01', name: 'Computer Engineering' }],
  curriculumPlacements,
  { selectedCourseCode: 'BSCpE-26-01', statusFilter: 'ACTIVE' }
)
assert.strictEqual(subjectGroups.filteredSubjects.length, 1)
assert.strictEqual(subjectGroups.groupedCourses[0].courseCode, 'BSCpE-26-01')
assert.strictEqual(subjectGroups.groupedCourses[0].yearGroups[0].semesterGroups[0].subjects[0].code, 'GE101')

const offeringGroups = shared.filterAndGroupOfferings(
  [{ subjectCode: 'GE101', section: 'BSCPE-101', status: 'open' }],
  [{ code: 'BSCpE-26-01', name: 'Computer Engineering' }, { code: 'BSBA-26-01' }],
  curriculumPlacements,
  { selectedCourseCode: 'BSCpE-26-01' }
)
assert.strictEqual(offeringGroups.unmappedOfferings.length, 0)
assert.strictEqual(offeringGroups.groupedCourses[0].courseCode, 'BSCpE-26-01')
assert.strictEqual(
  offeringGroups.groupedCourses[0].yearGroups[0].semesterGroups[0].offerings[0].section,
  'BSCPE-101'
)

const structuredScheduleSlots = shared.readScheduleSlots([
  { day: 'Mon', startTime: '08:00', endTime: '09:30', room: 'COM-101' },
  { day: 'Saturday', startTime: '10:00', endTime: '11:00', room: 'COM-101' },
])
const operatingWindowBoundarySlots = shared.readScheduleSlots([
  { day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'COM-101' },
  { day: 'Monday', startTime: '18:00', endTime: '19:00', room: 'COM-101' },
])
assert.strictEqual(operatingWindowBoundarySlots.length, 2)
assert.deepStrictEqual(structuredScheduleSlots[0], {
  day: 'Monday',
  startTime: '08:00',
  endTime: '09:30',
  room: 'COM-101',
})
assert.strictEqual(
  shared.formatScheduleSummary(structuredScheduleSlots),
  'Mon 08:00-09:30; Sat 10:00-11:00'
)
assert.strictEqual(shared.formatRoomSummary(structuredScheduleSlots), 'COM-101')
throwsMessage(
  () => shared.readScheduleSlots([], { required: true }),
  shared.MESSAGES.scheduleRequired,
  'scheduleSlots'
)
throwsMessage(
  () => shared.readScheduleSlots([{ day: 'Monday', startTime: '08:00', endTime: '09:30' }]),
  shared.MESSAGES.scheduleRoomRequired,
  'scheduleSlots'
)
assert.strictEqual(shared.readRequiredInstructor('Ana Santos'), 'Ana Santos')
throwsMessage(
  () => shared.readRequiredInstructor('  '),
  shared.MESSAGES.instructorRequired,
  'instructor'
)
throwsMessage(
  () =>
    shared.readScheduleSlots([
      { day: 'Monday', startTime: '08:00', endTime: '09:30', room: 'COM-101' },
      { day: 'Monday', startTime: '09:00', endTime: '10:00', room: 'COM-101' },
    ]),
  shared.MESSAGES.scheduleOverlap,
  'scheduleSlots'
)
for (const slot of [
  { day: 'Monday', startTime: '06:59', endTime: '08:00', room: 'COM-101' },
  { day: 'Monday', startTime: '18:30', endTime: '19:01', room: 'COM-101' },
  { day: 'Monday', startTime: '08:00', endTime: '08:59', room: 'COM-101' },
]) {
  throwsMessage(
    () => shared.readScheduleSlots([slot]),
    shared.MESSAGES.scheduleTime,
    'scheduleSlots'
  )
}

const candidateOffering = {
  id: 'candidate',
  periodKey: '2026-2027-S1',
  subjectCode: 'IT101',
  section: 'BSIT-101',
  instructor: 'Ana Santos',
  instructorUid: 'faculty-1',
  scheduleSlots: [
    { day: 'Monday', startTime: '08:00', endTime: '09:30', room: 'COM-101' },
  ],
}
const roomConflict = shared.findScheduleConflict(candidateOffering, [
  {
    id: 'room-conflict',
    periodKey: '2026-2027-S1',
    subjectCode: 'IT102',
    section: 'BSIT-102',
    instructor: 'Ben Cruz',
    instructorUid: 'faculty-2',
    scheduleSlots: [
      { day: 'Monday', startTime: '09:00', endTime: '10:00', room: 'COM-101' },
    ],
  },
])
assert.strictEqual(roomConflict.resourceType, 'room')
assert.strictEqual(roomConflict.conflictingOffering.subjectCode, 'IT102')
assert.strictEqual(
  shared.findScheduleConflict(candidateOffering, [
    {
      id: 'instructor-conflict',
      periodKey: '2026-2027-S1',
      subjectCode: 'IT103',
      section: 'BSIT-103',
      instructor: 'Ana Santos',
      instructorUid: 'faculty-1',
      scheduleSlots: [
        { day: 'Monday', startTime: '08:30', endTime: '09:00', room: 'COM-102' },
      ],
    },
  ]).resourceType,
  'instructor'
)
assert.strictEqual(
  shared.findScheduleConflict(candidateOffering, [
    {
      id: 'section-conflict',
      periodKey: '2026-2027-S1',
      subjectCode: 'IT104',
      section: 'BSIT-101',
      instructor: 'Ben Cruz',
      instructorUid: 'faculty-2',
      scheduleSlots: [
        { day: 'Monday', startTime: '08:30', endTime: '09:00', room: 'COM-102' },
      ],
    },
  ]).resourceType,
  'section'
)
assert.strictEqual(
  shared.findScheduleConflict(candidateOffering, [
    {
      id: 'different-period',
      periodKey: '2026-2027-S2',
      section: 'BSIT-101',
      instructor: 'Ana Santos',
      instructorUid: 'faculty-1',
      scheduleSlots: [
        { day: 'Monday', startTime: '08:30', endTime: '09:00', room: 'COM-101' },
      ],
    },
  ]),
  null
)
const studentScheduleConflict = shared.findStudentScheduleConflict(
  {
    id: 'selected-2',
    subjectCode: 'IT102',
    scheduleSlots: [
      { day: 'Monday', startTime: '09:00', endTime: '10:00', room: 'COM-102' },
    ],
  },
  [candidateOffering]
)
assert.strictEqual(studentScheduleConflict.selectedOffering.subjectCode, 'IT101')
assert.strictEqual(studentScheduleConflict.day, 'Monday')
assert.strictEqual(
  shared.findStudentScheduleConflict(
    {
      id: 'non-conflicting',
      scheduleSlots: [
        { day: 'Tuesday', startTime: '09:00', endTime: '10:00', room: 'COM-102' },
      ],
    },
    [candidateOffering]
  ),
  null
)

assert.strictEqual(shared.readFirstName('  Ana  Maria '), 'Ana Maria')
throwsMessage(
  () => shared.readFirstName('A1'),
  shared.personNameMessage('First name', 2),
  'firstName'
)
assert.strictEqual(shared.readMiddleName('   '), '')
throwsMessage(
  () => shared.readMiddleName('Jo3'),
  shared.personNameMessage('Middle name', 1),
  'middleName'
)

assert.strictEqual(shared.cleanMobile('+63 917-123-4567'), '')
assert.strictEqual(shared.cleanMobile('09 17-123-4567'), '09171234567')
assert.strictEqual(shared.cleanMobile('091712345678'), '09171234567')
assert.strictEqual(shared.cleanMobile('19171234567'), '')
assert.strictEqual(shared.readMobile('09171234567'), '09171234567')
assert.strictEqual(shared.readMobile(''), '')
throwsMessage(() => shared.readMobile('+639171234567'), shared.MESSAGES.mobile, 'contactNumber')
throwsMessage(() => shared.readMobile('0917-123-4567'), shared.MESSAGES.mobile, 'contactNumber')
throwsMessage(() => shared.readMobile('08171234567'), shared.MESSAGES.mobile, 'contactNumber')
throwsMessage(
  () => shared.readMobile('', { required: true }),
  shared.MESSAGES.mobile,
  'contactNumber'
)

assert.strictEqual(shared.readFacultyEmail('J.Dela-Cruz@apso.edu.ph'), 'j.dela-cruz@apso.edu.ph')
throwsMessage(() => shared.readFacultyEmail('jane@gmail.com'), shared.MESSAGES.facultyEmailDomain, 'email')
throwsMessage(() => shared.readFacultyEmail('ab@apso.edu.ph'), shared.MESSAGES.facultyEmailLocal, 'email')
assert.strictEqual(shared.readStudentEmail('Student@Example.com'), 'student@example.com')
throwsMessage(() => shared.readStudentEmail('not-an-email'), shared.MESSAGES.studentEmail, 'email')

assert.strictEqual(shared.readCourseName('  Information Technology '), 'Information Technology')
throwsMessage(() => shared.readCourseName('IT'), shared.MESSAGES.courseName, 'name')
assert.strictEqual(shared.readYears(4), 4)
throwsMessage(() => shared.readYears('4'), shared.MESSAGES.years, 'years')
throwsMessage(() => shared.readYears(9), shared.MESSAGES.years, 'years')
assert.strictEqual(shared.readUnits(2.5), 2.5)
throwsMessage(() => shared.readUnits(2.3), shared.MESSAGES.units, 'units')
assert.strictEqual(shared.readMaxSlots(40), 40)
throwsMessage(() => shared.readMaxSlots(0), shared.MESSAGES.maxSlots, 'maxSlots')
assert.strictEqual(shared.readCurrencyAmount('1250.5', 'tuitionRate'), 125050)
assert.strictEqual(shared.readCurrencyAmount(0.01, 'feeAmount'), 1)
throwsMessage(() => shared.readCurrencyAmount('0', 'tuitionRate'), shared.MESSAGES.currencyAmount, 'tuitionRate')
throwsMessage(() => shared.readCurrencyAmount('1.999', 'feeAmount'), shared.MESSAGES.currencyAmount, 'feeAmount')
throwsMessage(() => shared.readCurrencyAmount('1e3', 'feeAmount'), shared.MESSAGES.currencyAmount, 'feeAmount')
assert.strictEqual(shared.readFeeName(' Technology fee '), 'Technology fee')
throwsMessage(() => shared.readFeeName('  '), shared.MESSAGES.feeName, 'name')
assert.strictEqual(shared.readDepartment(''), '')
throwsMessage(
  () => shared.readDepartment('', { required: true }),
  'Choose a department',
  'department'
)
throwsMessage(() => shared.readPassword('short'), shared.MESSAGES.password, 'password')
throwsMessage(() => shared.readNotes('x'.repeat(401), 'review'), shared.MESSAGES.reviewNotes, 'reviewNotes')

const hidden = fakeRes()
shared.sendError(hidden, new shared.HttpError(400, 'active must be true or false'))
assert.strictEqual(hidden.statusCode, 400)
assert.deepStrictEqual(hidden.body, { error: shared.MESSAGES.misunderstood })

const shown = fakeRes()
shared.sendError(shown, new shared.HttpError(409, 'BSIT already exists'))
assert.strictEqual(shown.statusCode, 409)
assert.deepStrictEqual(shown.body, { error: 'BSIT already exists' })

const withField = fakeRes()
shared.sendError(
  withField,
  new shared.HttpError(400, shared.MESSAGES.mobile, 'contactNumber'),
)
assert.deepStrictEqual(withField.body, { error: shared.MESSAGES.mobile, field: 'contactNumber' })

const authHit = fakeRes()
shared.sendError(authHit, { code: 'auth/email-already-exists' })
assert.strictEqual(authHit.statusCode, 409)
assert.deepStrictEqual(authHit.body, { error: shared.MESSAGES.emailTakenFaculty })

const studentAuth = fakeRes()
shared.sendError(
  studentAuth,
  { code: 'auth/email-already-exists' },
  { authErrors: shared.studentAuthErrors }
)
assert.deepStrictEqual(studentAuth.body, {
  error: shared.MESSAGES.emailTakenStudent,
  field: 'email',
})

const boom = fakeRes()
shared.sendError(boom, new Error('database blew up'))
assert.strictEqual(boom.statusCode, 500)
assert.deepStrictEqual(boom.body, { error: shared.MESSAGES.misunderstood })

assert.throws(() => new shared.HttpError(418, 'nope'), TypeError)

console.log('edugate-shared self-check passed')
