import test from 'node:test'
import assert from 'node:assert/strict'
import { getRegularEnrollmentStepState } from './studentProgress.js'

test('continuing from the checklist unlocks class enrollment only', () => {
  assert.deepEqual(
    getRegularEnrollmentStepState([], null, false, true),
    {
      hasSubmittedEnrollment: false,
      step2Unlocked: true,
      step3Unlocked: false,
      step4Unlocked: false,
    }
  )
})

test('a submitted request unlocks enrollment review but not payment while pending', () => {
  assert.deepEqual(
    getRegularEnrollmentStepState(
      [{ status: 'PENDING_FACULTY_CHECK' }],
      { status: 'PENDING_FACULTY_REVIEW' },
      false,
      false
    ),
    {
      hasSubmittedEnrollment: true,
      step2Unlocked: true,
      step3Unlocked: true,
      step4Unlocked: false,
    }
  )
})

test('rejected submissions remain visible without unlocking payment', () => {
  assert.deepEqual(
    getRegularEnrollmentStepState([{ status: 'REJECTED' }], null, false, false),
    {
      hasSubmittedEnrollment: true,
      step2Unlocked: true,
      step3Unlocked: true,
      step4Unlocked: false,
    }
  )
})

test('faculty approval unlocks payment and official enrollment unlocks every step', () => {
  assert.equal(
    getRegularEnrollmentStepState([{ status: 'APPROVED' }], null, false, false).step4Unlocked,
    true
  )
  assert.deepEqual(
    getRegularEnrollmentStepState([], null, true, false),
    {
      hasSubmittedEnrollment: false,
      step2Unlocked: true,
      step3Unlocked: true,
      step4Unlocked: true,
    }
  )
})
