import test from 'node:test'
import assert from 'node:assert/strict'
import { filterAndPaginateApplicantQueue } from './applicantQueue.js'

function createApplicant(index, queueStatus = 'PENDING_CLASS_REVIEW') {
  return {
    lookupCode: `ENR-${String(index).padStart(4, '0')}`,
    enrollmentNumber: `ENR-${String(index).padStart(4, '0')}`,
    queueNumber: `Q-${String(index).padStart(4, '0')}`,
    queueStatus,
  }
}

test('a searched enrollment, queue, or handoff-resolved code pins its applicant first', () => {
  const applicants = [
    createApplicant(1),
    createApplicant(2),
    createApplicant(3),
  ]

  const result = filterAndPaginateApplicantQueue(applicants, {
    pinnedLookupCodes: ['q-0003'],
  })

  assert.equal(result.applicants[0].lookupCode, 'ENR-0003')
  assert.deepEqual(result.applicants.slice(1), applicants.slice(0, 2))
})

test('a pinned lookup remains visible at the top even when it does not match the active filter', () => {
  const applicants = [
    createApplicant(1, 'REVIEW_COMPLETE'),
    createApplicant(2, 'PENDING_CLASS_REVIEW'),
  ]

  const result = filterAndPaginateApplicantQueue(applicants, {
    statusFilter: 'PENDING',
    pinnedLookupCodes: ['ENR-0001'],
  })

  assert.deepEqual(
    result.applicants.map((applicant) => applicant.lookupCode),
    ['ENR-0001', 'ENR-0002']
  )
})

test('All, Pending, and Done filters include the expected queue statuses', () => {
  const applicants = [
    createApplicant(1, 'PENDING_CLASS_REVIEW'),
    createApplicant(2, 'APPOINTMENT_CANCELLED'),
    createApplicant(3, 'REVIEW_COMPLETE'),
  ]

  assert.equal(filterAndPaginateApplicantQueue(applicants).filteredCount, 3)
  assert.deepEqual(
    filterAndPaginateApplicantQueue(applicants, { statusFilter: 'PENDING' })
      .applicants.map((applicant) => applicant.lookupCode),
    ['ENR-0001', 'ENR-0002']
  )
  assert.deepEqual(
    filterAndPaginateApplicantQueue(applicants, { statusFilter: 'DONE' })
      .applicants.map((applicant) => applicant.lookupCode),
    ['ENR-0003']
  )
})

test('applicant queue pagination shows ten items and clamps to the available pages', () => {
  const applicants = Array.from({ length: 23 }, (_, index) => createApplicant(index + 1))

  const firstPage = filterAndPaginateApplicantQueue(applicants)
  assert.equal(firstPage.applicants.length, 10)
  assert.equal(firstPage.page, 1)
  assert.equal(firstPage.pageCount, 3)

  const lastPage = filterAndPaginateApplicantQueue(applicants, { page: 3 })
  assert.equal(lastPage.applicants.length, 3)
  assert.equal(lastPage.page, 3)

  const clampedPage = filterAndPaginateApplicantQueue(applicants, { page: 8 })
  assert.equal(clampedPage.page, 3)
})
