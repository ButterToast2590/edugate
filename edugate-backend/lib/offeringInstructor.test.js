const test = require('node:test')
const assert = require('node:assert/strict')
const { createOfferingInstructorNameResolver } = require('./offeringInstructor')

test('resolves assigned instructors from their current personnel profile', () => {
  const resolveName = createOfferingInstructorNameResolver([
    {
      id: 'faculty-1',
      uid: 'faculty-1',
      role: 'faculty',
      email: 'anton@example.edu',
      firstName: 'Anton',
      lastName: 'Reyes',
    },
  ])

  assert.equal(
    resolveName({ instructorUid: 'faculty-1', instructor: 'Old Name' }),
    'Anton Reyes'
  )
})

test('resolves legacy email assignments to names and suppresses unresolved emails', () => {
  const resolveName = createOfferingInstructorNameResolver([
    {
      id: 'faculty-1',
      role: 'faculty',
      email: 'anton@example.edu',
      firstName: 'Anton',
      lastName: 'Reyes',
    },
  ])

  assert.equal(resolveName({ instructor: 'anton@example.edu' }), 'Anton Reyes')
  assert.equal(resolveName({ instructor: 'former@example.edu' }), '')
})

test('preserves manually entered instructor names without exposing personnel records', () => {
  const resolveName = createOfferingInstructorNameResolver([])

  assert.equal(resolveName({ instructor: 'Visiting Lecturer' }), 'Visiting Lecturer')
  assert.equal(resolveName({ instructorUid: 'missing-user', instructor: 'Stale Name' }), '')
  assert.equal(resolveName({ instructor: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4' }), '')
})
