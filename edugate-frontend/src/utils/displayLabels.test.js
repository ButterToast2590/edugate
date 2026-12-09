import test from 'node:test'
import assert from 'node:assert/strict'
import { formatAuditSummary, formatStatusLabel } from './displayLabels.js'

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
