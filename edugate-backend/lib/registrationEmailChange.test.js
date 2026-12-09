const test = require('node:test')
const assert = require('node:assert/strict')
const { getRegistrationEmailChangeRestriction } = require('./registrationEmailChange')

const validProfile = {
  uid: 'student-uid',
  role: 'student',
  enrollmentType: 'NEW',
  lifecycleStatus: 'APPLICANT_PENDING_VERIFICATION',
  emailVerified: false,
  enrollmentDeadline: '2026-12-10T15:59:59.999Z',
}
const unverifiedAuthUser = { uid: 'student-uid', emailVerified: false }

test('allows an owner to change email before an unverified registration expires', () => {
  assert.equal(
    getRegistrationEmailChangeRestriction(validProfile, unverifiedAuthUser, Date.parse('2026-12-10T15:59:00Z')),
    null
  )
})

test('blocks email changes for verified, expired, or non-applicant accounts', () => {
  assert.equal(
    getRegistrationEmailChangeRestriction(validProfile, { ...unverifiedAuthUser, emailVerified: true }, Date.parse('2026-12-10T15:00:00Z')).status,
    409
  )
  assert.equal(
    getRegistrationEmailChangeRestriction(validProfile, unverifiedAuthUser, Date.parse('2026-12-10T16:00:00Z')).status,
    410
  )
  assert.equal(
    getRegistrationEmailChangeRestriction(
      validProfile,
      unverifiedAuthUser,
      Date.parse(validProfile.enrollmentDeadline)
    ).status,
    410
  )
  assert.equal(
    getRegistrationEmailChangeRestriction({ ...validProfile, role: 'admin' }, unverifiedAuthUser, Date.parse('2026-12-10T15:00:00Z')).status,
    403
  )
  assert.equal(
    getRegistrationEmailChangeRestriction(validProfile, { ...unverifiedAuthUser, uid: 'another-uid' }, Date.parse('2026-12-10T15:00:00Z')).status,
    403
  )
})
