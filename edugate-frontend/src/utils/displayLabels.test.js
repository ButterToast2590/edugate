import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatAuditSummary,
  formatInstructorName,
  formatStatusLabel,
} from './displayLabels.js'

test('formats known workflow statuses as clear user-facing labels', () => {
  assert.equal(formatStatusLabel('PENDING_FACULTY_CHECK'), 'Awaiting School Personnel review')
  assert.equal(formatStatusLabel('UNVERIFIED'), 'Not yet verified')
  assert.equal(formatStatusLabel('NEW_ENROLLEE'), 'New enrollee (freshman)')
})

test('formats unknown enum values without exposing underscore-delimited keys', () => {
  assert.equal(formatStatusLabel('WAITING_FOR_DOCUMENTS'), 'Waiting For Documents')
  assert.equal(formatStatusLabel(''), 'Status unavailable')
})

test('removes internal record identifiers from audit summaries', () => {
  assert.equal(
    formatAuditSummary('Updated offering INTERNAL_DOCUMENT_KEY.', 'INTERNAL_DOCUMENT_KEY'),
    'Updated offering.'
  )
  assert.equal(formatAuditSummary('', ''), 'Change recorded.')
})

test('prefers the current instructor name and suppresses stale email snapshots', () => {
  assert.equal(formatInstructorName('Anton Reyes', 'old@example.edu'), 'Anton Reyes')
  assert.equal(formatInstructorName('', 'old@example.edu'), '')
  assert.equal(formatInstructorName('old@example.edu', 'Old Name'), '')
  assert.equal(formatInstructorName('a1b2c3d4e5f6g7h8i9j0k1l2m3n4', ''), '')
  assert.equal(formatInstructorName('', '123e4567-e89b-42d3-a456-426614174000'), '')
  assert.equal(formatInstructorName('', 'Visiting Lecturer'), 'Visiting Lecturer')
})
