import assert from 'node:assert/strict'
import test from 'node:test'
import { findOfferingCurriculumPlacement } from './offerings.js'

const programs = [{ code: 'BSIT' }, { code: 'BS-IT' }, { code: 'BSBA' }]
const placements = [
  { courseCode: 'BSIT', subjectCode: 'IT101', year: 1, semester: 1 },
  { courseCode: 'BSBA', subjectCode: 'IT101', year: 2, semester: 2 },
]

test('a known section prefix selects its course placement for shared subjects', () => {
  assert.deepEqual(
    findOfferingCurriculumPlacement({ subjectCode: 'IT101', section: 'BSIT-101' }, programs, placements),
    placements[0]
  )
})

test('a hyphenated course code is matched as the longest exact section prefix', () => {
  const placement = { courseCode: 'BS-IT', subjectCode: 'IT101', year: 3, semester: 1 }
  assert.deepEqual(
    findOfferingCurriculumPlacement(
      { subjectCode: 'IT101', section: 'BS-IT-301' },
      programs,
      [...placements, placement]
    ),
    placement
  )
})

test('an unrecognized section uses a unique curriculum placement', () => {
  const uniquePlacement = { courseCode: 'BSIT', subjectCode: 'IT201', year: 2, semester: 1 }
  assert.deepEqual(
    findOfferingCurriculumPlacement(
      { subjectCode: 'IT201', section: 'IRREG-01' },
      programs,
      [uniquePlacement]
    ),
    uniquePlacement
  )
})

test('ambiguous and mismatched offerings remain unmapped', () => {
  const uniquePlacement = { courseCode: 'BSIT', subjectCode: 'IT201', year: 2, semester: 1 }
  assert.equal(
    findOfferingCurriculumPlacement({ subjectCode: 'IT101', section: 'IRREG-01' }, programs, placements),
    null
  )
  assert.equal(
    findOfferingCurriculumPlacement(
      { subjectCode: 'IT201', section: 'BSBA-201' },
      programs,
      [uniquePlacement]
    ),
    null
  )
})
