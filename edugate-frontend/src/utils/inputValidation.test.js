
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  containsControlCharacters,
  getCashierConfirmationCodeError,
  getCreditedUnitsError,
  getStudentLookupCodeError,
  isValidPercentageGrade,
} from './inputValidation.js'

test('Cashier confirmation codes require the exact generated format', () => {
  assert.equal(getCashierConfirmationCodeError('ABCDEFGHJKLM'), '')
  assert.equal(getCashierConfirmationCodeError('abcdefghjklm'), '')
  assert.match(getCashierConfirmationCodeError('ABC'), /12-character/)
  assert.match(getCashierConfirmationCodeError('ABCDEFGHIKLM'), /excluding I and O/)
})

test('student lookup accepts printable enrollment and queue codes within the supported length', () => {
  assert.equal(getStudentLookupCodeError('ENR-2026-0001'), '')
  assert.equal(getStudentLookupCodeError('Q-20261202-AM-001'), '')
  assert.match(getStudentLookupCodeError('account_id-123'), /valid enrollment number/)
  assert.match(getStudentLookupCodeError(''), /Enter a student/)
  assert.match(getStudentLookupCodeError('student code'), /valid enrollment number/)
  assert.match(getStudentLookupCodeError('student\u0001code'), /valid enrollment number/)
  assert.match(
    getStudentLookupCodeError('ENR-2026-' + '1'.repeat(121)),
    /128 characters or fewer/
  )
})

test('control-character detection does not reject normal printable text', () => {
  assert.equal(containsControlCharacters('ENR-2026-0001'), false)
  assert.equal(containsControlCharacters('student\u0001code'), true)
})

test('percentage grades require a decimal number in the 0 to 100 range', () => {
  assert.equal(isValidPercentageGrade('0'), true)
  assert.equal(isValidPercentageGrade('.5'), true)
  assert.equal(isValidPercentageGrade('99.95'), true)
  assert.equal(isValidPercentageGrade('100.01'), false)
  assert.equal(isValidPercentageGrade('1e2'), false)
  assert.equal(isValidPercentageGrade('NaN'), false)
})

test('credited units require a finite nonnegative decimal within the safe numeric bound', () => {
  assert.equal(getCreditedUnitsError('0'), '')
  assert.equal(getCreditedUnitsError('12.5'), '')
  assert.equal(getCreditedUnitsError(String(Number.MAX_SAFE_INTEGER)), '')
  assert.match(getCreditedUnitsError('-1'), /number with up to 2 decimal places/)
  assert.match(getCreditedUnitsError('1e3'), /number with up to 2 decimal places/)
  assert.match(getCreditedUnitsError(String(Number.MAX_SAFE_INTEGER + 1)), /between 0 and/)
})
