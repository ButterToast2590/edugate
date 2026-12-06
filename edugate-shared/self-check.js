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
assert.strictEqual(shared.readCourseCode('bs-it'), 'BS-IT')
throwsMessage(() => shared.readCourseCode('B'), shared.MESSAGES.courseCode, 'code')
throwsMessage(() => shared.readCourseCode('bs it!'), shared.MESSAGES.courseCode, 'code')
throwsMessage(() => shared.readSubjectCode('I'), shared.MESSAGES.subjectCode, 'code')
assert.strictEqual(shared.readSection('a1'), 'A1')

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
assert.strictEqual(shared.readDepartment(''), '')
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
