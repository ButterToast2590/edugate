import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeToastMessage } from './toastMessages.js'

test('keeps concise domain messages readable', () => {
  assert.equal(
    normalizeToastMessage('success', '  BAPSYCH-26-01 added to the curriculum.  '),
    'BAPSYCH-26-01 added to the curriculum.'
  )
})

test('replaces raw error stacks and service codes with a friendly message', () => {
  assert.equal(
    normalizeToastMessage('error', 'FirebaseError: request failed\n    at loadData (app.js:4:2)'),
    'Something went wrong. Please try again.'
  )
  assert.equal(
    normalizeToastMessage('error', 'Request failed: auth/invalid-credential'),
    'Something went wrong. Please try again.'
  )
  assert.equal(
    normalizeToastMessage('error', 'permission-denied'),
    'Something went wrong. Please try again.'
  )
})

test('does not expose opaque internal identifiers in error toasts', () => {
  assert.equal(
    normalizeToastMessage('error', 'Could not load record a1b2c3d4e5f6g7h8i9j0.'),
    'Something went wrong. Please try again.'
  )
})

test('replaces empty or non-text messages and caps long text', () => {
  assert.equal(normalizeToastMessage('success', '   '), 'Operation completed.')
  assert.equal(normalizeToastMessage('error', new Error('private details')), 'Something went wrong. Please try again.')
  const longMessage = 'a'.repeat(300)
  assert.equal(normalizeToastMessage('success', longMessage).length, 220)
  assert.ok(normalizeToastMessage('success', longMessage).endsWith('…'))
})
