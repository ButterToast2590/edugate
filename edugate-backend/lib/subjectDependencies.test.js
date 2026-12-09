const test = require('node:test')
const assert = require('node:assert/strict')
const {
  getSubjectReferenceCounts,
  getReferencedSubjectCodes,
  getPrerequisiteDependents,
  havePrerequisitesChanged,
  findCurriculumPrerequisiteViolation,
} = require('./subjectDependencies')
const {
  subjectInUseMessage,
  curriculumPrerequisiteOrderMessage,
} = require('edugate-shared')

test('counts references in all curricula and offerings', () => {
  const curricula = [
    { courseCode: 'BSIT', items: [{ subjectCode: 'IT101' }] },
    { courseCode: 'BSCS', items: [{ subjectCode: 'IT101' }, { subjectCode: 'CS201' }] },
  ]
  const offerings = [
    { subjectCode: 'IT101', periodKey: '2026-2027-S1', section: 'A' },
    { subjectCode: 'CS201', periodKey: '2026-2027-S2', section: 'B' },
  ]

  assert.deepEqual(getSubjectReferenceCounts('IT101', curricula, offerings), {
    curriculumCount: 2,
    offeringCount: 1,
  })
  assert.deepEqual([...getReferencedSubjectCodes(curricula, offerings)].sort(), ['CS201', 'IT101'])
})

test('protects prerequisites required by active or curriculum/offering-used subjects', () => {
  const subjects = new Map([
    ['IT102', { status: 'ACTIVE', prerequisites: [{ code: 'IT101' }] }],
    ['IT201', { status: 'INACTIVE', prerequisites: [{ code: 'IT101' }] }],
    ['IT301', { status: 'INACTIVE', prerequisites: [{ code: 'IT101' }] }],
  ])
  const referencedSubjectCodes = new Set(['IT201'])

  assert.deepEqual(
    getPrerequisiteDependents('IT101', subjects, referencedSubjectCodes),
    ['IT102', 'IT201']
  )
})

test('keeps a 1Y2S prerequisite available to the 2Y1S curriculum chain when its catalog status is inactive', () => {
  const subjects = new Map([
    ['BIO102', { status: 'INACTIVE', prerequisites: [] }],
    ['BIO201', { status: 'ACTIVE', prerequisites: [{ code: 'BIO102', minGrade: 3 }] }],
  ])
  const curricula = [
    {
      courseCode: 'BSBIO',
      items: [
        { subjectCode: 'BIO102', year: 1, semester: 2 },
        { subjectCode: 'BIO201', year: 2, semester: 1 },
      ],
    },
  ]
  const curriculumAndOfferingReferences = new Set(['BIO102', 'BIO201'])

  assert.deepEqual(
    getPrerequisiteDependents('BIO102', subjects, curriculumAndOfferingReferences),
    ['BIO201']
  )
  assert.equal(
    findCurriculumPrerequisiteViolation(
      'BIO201',
      subjects.get('BIO201').prerequisites,
      curricula
    ),
    null
  )
})

test('detects changed prerequisite lists regardless of ordering', () => {
  const current = [
    { code: 'IT101', minGrade: 3 },
    { code: 'MATH101', minGrade: 2.5 },
  ]
  const sameRules = [
    { code: 'MATH101', minGrade: 2.5 },
    { code: 'IT101', minGrade: 3 },
  ]

  assert.equal(havePrerequisitesChanged(current, sameRules), false)
  assert.equal(havePrerequisitesChanged(current, [{ code: 'IT101', minGrade: 2.75 }]), true)
})

test('accepts prerequisites only when they appear earlier in every curriculum placement', () => {
  const curricula = [
    {
      courseCode: 'BSIT',
      items: [
        { subjectCode: 'IT101', year: 1, semester: 1 },
        { subjectCode: 'IT102', year: 1, semester: 2 },
      ],
    },
    {
      courseCode: 'BSCS',
      items: [
        { subjectCode: 'IT101', year: 1, semester: 1 },
        { subjectCode: 'IT102', year: 2, semester: 1 },
      ],
    },
  ]

  assert.equal(
    findCurriculumPrerequisiteViolation('IT102', [{ code: 'IT101', minGrade: 3 }], curricula),
    null
  )
  assert.deepEqual(
    findCurriculumPrerequisiteViolation(
      'IT102',
      [{ code: 'IT101', minGrade: 3 }, { code: 'MATH101', minGrade: 3 }],
      curricula
    ),
    { courseCode: 'BSIT', prerequisiteCode: 'MATH101', invalidPlacement: false }
  )
})

test('checks every curriculum placement even when the first one is valid', () => {
  const curricula = [
    {
      courseCode: 'BSIT',
      items: [
        { subjectCode: 'IT101', year: 1, semester: 1 },
        { subjectCode: 'IT102', year: 1, semester: 2 },
      ],
    },
    {
      courseCode: 'BSCS',
      items: [
        { subjectCode: 'IT101', year: 1, semester: 2 },
        { subjectCode: 'IT102', year: 1, semester: 2 },
      ],
    },
  ]

  assert.deepEqual(
    findCurriculumPrerequisiteViolation('IT102', [{ code: 'IT101', minGrade: 3 }], curricula),
    { courseCode: 'BSCS', prerequisiteCode: 'IT101', invalidPlacement: false }
  )
})

test('rejects same-term and first-term prerequisites but skips subjects without curriculum placements', () => {
  const curricula = [
    {
      courseCode: 'BSIT',
      items: [
        { subjectCode: 'IT101', year: 1, semester: 1 },
        { subjectCode: 'IT102', year: 1, semester: 1 },
        { subjectCode: 'MATH101', year: 2, semester: 1 },
      ],
    },
  ]

  assert.deepEqual(
    findCurriculumPrerequisiteViolation('IT102', [{ code: 'IT101', minGrade: 3 }], curricula),
    { courseCode: 'BSIT', prerequisiteCode: 'IT101', invalidPlacement: false }
  )
  assert.deepEqual(
    findCurriculumPrerequisiteViolation('IT101', [{ code: 'MATH101', minGrade: 3 }], curricula),
    { courseCode: 'BSIT', prerequisiteCode: 'MATH101', invalidPlacement: false }
  )
  assert.equal(findCurriculumPrerequisiteViolation('IT999', [{ code: 'IT101', minGrade: 3 }], curricula), null)
})

test('formats subject reference and prerequisite placement errors', () => {
  assert.equal(
    subjectInUseMessage('deactivate', 'IT101', { curriculumCount: 1, offeringCount: 2 }),
    'Cannot deactivate IT101: it is still used in 1 curriculum and 2 offerings. Remove those references first.'
  )
  assert.equal(
    curriculumPrerequisiteOrderMessage('IT102', 'IT101', 'BSIT'),
    'Prerequisite IT101 must be in BSIT at an earlier year and semester than IT102.'
  )
})
