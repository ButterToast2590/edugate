const assert = require('node:assert/strict')
const test = require('node:test')
const { findCourseDocumentByCode } = require('./courseRecordLookup')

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
