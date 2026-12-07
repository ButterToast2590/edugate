const assert = require('node:assert/strict')
const test = require('node:test')
const {
  findCourseDocumentByCode,
  findCurriculumDocumentByCode,
  subjectRecordMap,
  findSubjectRecordByCode,
  canonicalSubjectCode,
  readSubjectUnits,
} = require('./courseRecordLookup')

function snapshotOf(records) {
  return {
    docs: records.map(({ id, ...data }) => ({
      id,
      data: () => data,
    })),
  }
}

test('finds an existing course document without regard to code capitalization', () => {
  const document = findCourseDocumentByCode(
    snapshotOf([{ id: 'BSCpE-26-01', code: 'BSCpE-26-01', name: 'Computer Engineering' }]),
    'BSCPE-26-01'
  )

  assert.equal(document.id, 'BSCpE-26-01')
})

test('finds a course by its stored code when its document ID differs', () => {
  const document = findCourseDocumentByCode(
    snapshotOf([{ id: 'legacy-program-id', code: 'BSCpE-26-01' }]),
    'BSCPE-26-01'
  )

  assert.equal(document.id, 'legacy-program-id')
})

test('finds a curriculum by its stored course code when its document ID differs', () => {
  const document = findCurriculumDocumentByCode(
    snapshotOf([
      {
        id: 'legacy-curriculum-id',
        courseCode: 'BSIT',
        items: [{ subjectCode: 'IT101', year: 1, semester: 1 }],
      },
    ]),
    'bsit'
  )

  assert.equal(document.id, 'legacy-curriculum-id')
  assert.equal(document.data().items[0].subjectCode, 'IT101')
})

test('indexes subjects by normalized document ID and stored code aliases', () => {
  const subjects = subjectRecordMap(
    snapshotOf([
      {
        id: 'legacy-subject-id',
        code: 'cite1004',
        title: 'Programming Fundamentals',
        units: 3,
      },
      {
        id: 'legacy-ge-subject',
        subjectCode: 'gedc1002',
        title: 'General Education',
        units: 2,
      },
    ])
  )

  assert.equal(subjects.get('LEGACY-SUBJECT-ID').units, 3)
  assert.equal(subjects.get('CITE1004').title, 'Programming Fundamentals')
  assert.equal(canonicalSubjectCode(subjects, 'legacy-subject-id'), 'CITE1004')
  assert.equal(subjects.get('GEDC1002').units, 2)
})

test('finds a subject by its stored code when its document ID differs', () => {
  const subject = findSubjectRecordByCode(
    snapshotOf([
      {
        id: 'legacy-subject-id',
        code: 'cite1004',
        title: 'Programming Fundamentals',
        units: 3,
      },
    ]),
    'CITE1004'
  )

  assert.equal(subject.id, 'legacy-subject-id')
  assert.equal(subject.units, 3)
})

test('reads subject units from legacy and nested catalog fields', () => {
  assert.equal(readSubjectUnits({ credits: '3' }), 3)
  assert.equal(readSubjectUnits({ subject: { creditUnits: 2 } }), 2)
  assert.equal(readSubjectUnits({ lecUnits: 2, labUnits: 1 }), 3)
  assert.equal(readSubjectUnits({ curriculum: { subject: { units: 4 } } }), 4)
  assert.equal(readSubjectUnits({ title: 'No unit field' }), null)
  assert.equal(readSubjectUnits({ units: 0 }), null)
})

test('rejects ambiguous course codes rather than choosing an arbitrary document', () => {
  assert.throws(
    () =>
      findCourseDocumentByCode(
        snapshotOf([
          { id: 'BSCpE-26-01', code: 'BSCpE-26-01' },
          { id: 'BSCPE-26-01', code: 'BSCPE-26-01' },
        ]),
        'BSCPE-26-01'
      ),
    { status: 409 }
  )
})
