const assert = require('node:assert/strict')
const test = require('node:test')
const {
  checklistEntryState,
  hasPendingPriorGradeReviews,
  isCurriculumItemThroughTerm,
  isPriorCurriculumItem,
  isPriorChecklistComplete,
  studentTypeFromVerifiedCredits,
} = require('./studentFlow')

const curriculum = [
  { subjectCode: 'ENG101', year: 1, semester: 1 },
  { subjectCode: 'MATH101', year: 1, semester: 2 },
  { subjectCode: 'SCI101', year: 2, semester: 1 },
]

test('curriculum access stops at the current year and semester', () => {
  assert.equal(isCurriculumItemThroughTerm(curriculum[0], 1, 1), true)
  assert.equal(isCurriculumItemThroughTerm(curriculum[1], 1, 1), false)
  assert.equal(isCurriculumItemThroughTerm(curriculum[2], 1, 3), false)
  assert.equal(isCurriculumItemThroughTerm(curriculum[2], 2, 1), true)
})

test('prior checklist excludes the current term and later terms', () => {
  assert.equal(isPriorCurriculumItem(curriculum[0], 1, 1), false)
  assert.equal(isPriorCurriculumItem(curriculum[1], 1, 1), false)
  assert.equal(isPriorCurriculumItem(curriculum[0], 1, 2), true)
  assert.equal(isPriorCurriculumItem(curriculum[2], 1, 3), false)
})

test('the prior checklist requires an explicit not-taken or grade report state', () => {
  const records = new Map([
    ['ENG101', { status: 'VERIFIED', grade: 2.5 }],
    ['MATH101', { status: 'NOT_TAKEN' }],
  ])
  assert.equal(isPriorChecklistComplete(curriculum, records, 2, 1), true)
  assert.equal(hasPendingPriorGradeReviews(curriculum, records, 2, 1), false)

  records.set('MATH101', { status: 'UNVERIFIED', grade: 2.75 })
  assert.equal(isPriorChecklistComplete(curriculum, records, 2, 1), true)
  assert.equal(hasPendingPriorGradeReviews(curriculum, records, 2, 1), true)
  assert.equal(checklistEntryState(records.get('MATH101')), 'GRADE_REPORTED')
})

test('verified credits determine the regular or irregular path', () => {
  assert.equal(studentTypeFromVerifiedCredits(0), 'REGULAR')
  assert.equal(studentTypeFromVerifiedCredits(0.01), 'IRREGULAR')
})
