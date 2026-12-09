import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getAssignedProgramCode,
  resolveRegistrationProgramDefault,
} from './registrationProgram.js'

const programs = [
  { code: 'BAPSYCH-26-01', name: 'Bachelor of Arts in Psychology' },
  { code: 'BSIT-26-01', name: 'Bachelor of Science in Information Technology' },
]

test('assigned program resolves from the profile or a unique active enrollment record', () => {
  assert.equal(
    getAssignedProgramCode({
      programCode: 'BSIT-26-01',
      currentEnrollments: [{ programCode: 'BAPSYCH-26-01', status: 'ACTIVE' }],
    }),
    'BSIT-26-01'
  )
  assert.equal(
    getAssignedProgramCode({
      currentEnrollments: [
        { programCode: 'BSIT-26-01', status: 'PENDING_FACULTY_CHECK' },
        { programCode: 'BAPSYCH-26-01', status: 'DROPPED' },
      ],
    }),
    'BSIT-26-01'
  )
  assert.equal(
    getAssignedProgramCode({
      currentEnrollments: [
        { programCode: 'BSIT-26-01', status: 'ACTIVE' },
        { programCode: 'BAPSYCH-26-01', status: 'ACTIVE' },
      ],
    }),
    ''
  )
})

test('assigned student program takes precedence over a saved draft selection', () => {
  assert.deepEqual(
    resolveRegistrationProgramDefault(programs, {
      assignedProgramCode: 'BSIT-26-01',
      draftProgramCode: 'BAPSYCH-26-01',
      studentProfileStatus: 'available',
    }),
    { programCode: 'BSIT-26-01', notice: '' }
  )
})

test('does not silently select the first program when an assigned program is unavailable', () => {
  const result = resolveRegistrationProgramDefault(programs, {
    assignedProgramCode: 'INACTIVE-PROGRAM',
    draftProgramCode: 'BAPSYCH-26-01',
    studentProfileStatus: 'available',
  })

  assert.equal(result.programCode, '')
  assert.match(result.notice, /assigned program is not currently available/)
})

test('keeps new applicants on their saved program or existing first-program default', () => {
  assert.equal(
    resolveRegistrationProgramDefault(programs, {
      draftProgramCode: 'BSIT-26-01',
    }).programCode,
    'BSIT-26-01'
  )
  assert.equal(
    resolveRegistrationProgramDefault(programs, {}).programCode,
    'BAPSYCH-26-01'
  )
})
