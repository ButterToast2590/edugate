import assert from 'node:assert/strict'
import test from 'node:test'
import { findOfferingCourseMapping } from './offerings.js'

const programs = [{ code: 'BSIT' }, { code: 'BS-IT' }, { code: 'BSBA' }]
const placements = [
  { courseCode: 'BSIT', subjectCode: 'IT101', year: 1, semester: 1 },
  { courseCode: 'BSBA', subjectCode: 'IT101', year: 2, semester: 2 },
]

test('a known section prefix selects its course placement for shared subjects', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-101' },
      programs,
      placements
    ),
    { courseCode: 'BSIT', curriculumPlacement: placements[0] }
  )
})

test('a hyphenated course code is matched as the longest exact section prefix', () => {
  const placement = { courseCode: 'BS-IT', subjectCode: 'IT101', year: 3, semester: 1 }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BS-IT-301' },
      programs,
      [...placements, placement]
    ),
    { courseCode: 'BS-IT', curriculumPlacement: placement }
  )
})

test('an unversioned section prefix matches a unique -26- course code', () => {
  const versionedProgram = { code: 'BSIT-26-01' }
  const versionedPlacement = {
    courseCode: 'BSIT-26-01',
    subjectCode: 'IT101',
    year: 1,
    semester: 1,
  }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-101' },
      [versionedProgram, programs[2]],
      [versionedPlacement, placements[1]]
    ),
    { courseCode: 'BSIT-26-01', curriculumPlacement: versionedPlacement }
  )
})

test('an unversioned section does not guess between multiple -26- course codes', () => {
  const versionedPrograms = [{ code: 'BSIT-26-01' }, { code: 'BSIT-26-02' }]
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-101' },
      versionedPrograms,
      []
    ),
    { courseCode: null, curriculumPlacement: null }
  )
})

test('a versioned section matches its full -26- course code before its base code', () => {
  const versionedProgram = { code: 'BSIT-26-01' }
  const versionedPlacement = {
    courseCode: 'BSIT-26-01',
    subjectCode: 'IT101',
    year: 1,
    semester: 1,
  }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-26-01-101' },
      [...programs, versionedProgram],
      [versionedPlacement]
    ),
    { courseCode: 'BSIT-26-01', curriculumPlacement: versionedPlacement }
  )
})

test('a known course remains mapped when its subject has no unique curriculum placement', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT999', section: 'BSIT-101' },
      programs,
      []
    ),
    { courseCode: 'BSIT', curriculumPlacement: null }
  )
})

test('an unrecognized section uses a unique curriculum course', () => {
  const uniquePlacement = { courseCode: 'BSIT', subjectCode: 'IT201', year: 2, semester: 1 }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT201', section: 'IRREG-01' },
      programs,
      [uniquePlacement]
    ),
    { courseCode: 'BSIT', curriculumPlacement: uniquePlacement }
  )
})

test('offerings with ambiguous courses and no matching section stay unmapped', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'IRREG-01' },
      programs,
      placements
    ),
    { courseCode: null, curriculumPlacement: null }
  )
})

test('section prefix takes precedence when its subject is only placed in another course', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT201', section: 'BSBA-201' },
      programs,
      [{ courseCode: 'BSIT', subjectCode: 'IT201', year: 2, semester: 1 }]
    ),
    { courseCode: 'BSBA', curriculumPlacement: null }
  )
})
