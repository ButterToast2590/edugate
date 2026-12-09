const assert = require('node:assert/strict')
const test = require('node:test')
const {
  checklistEntryState,
  hasPendingPriorGradeReviews,
  isCurriculumItemThroughTerm,
  isPriorCurriculumItem,
  isPriorChecklistComplete,
  requiredBatchCurriculumItems,
  studentTypeFromVerifiedCredits,
  isSubjectActiveForEnrollment,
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

test('regular batch requirements include only unpassed, unenrolled current-term placements', () => {
  const currentTermCurriculum = [
    { subjectCode: 'eng101', year: 1, semester: 1 },
    { subjectCode: 'MATH101', year: 1, semester: 1 },
    { subjectCode: 'BIO101', year: 1, semester: 1 },
    { subjectCode: 'HIST101', year: 1, semester: 1 },
    { subjectCode: 'ART101', year: 1, semester: 1 },
    { subjectCode: 'ENG102', year: 1, semester: 2 },
    { subjectCode: 'SCI201', year: 2, semester: 1 },
  ]
  const activeSubjects = new Set(['bio101'])
  const effectiveGrades = new Map([
    ['MATH101', { grade: 2.5 }],
    ['HIST101', { grade: 4.0 }],
  ])

  assert.deepEqual(
    requiredBatchCurriculumItems(
      currentTermCurriculum,
      1,
      1,
      activeSubjects,
      effectiveGrades
    ).map((item) => item.subjectCode),
    ['eng101', 'HIST101', 'ART101']
  )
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

test('inactive subjects are not available for new enrollment', () => {
  assert.equal(isSubjectActiveForEnrollment({ status: 'ACTIVE' }), true)
  assert.equal(isSubjectActiveForEnrollment({ status: 'INACTIVE' }), false)
  assert.equal(isSubjectActiveForEnrollment({ status: 'inactive' }), false)
})
