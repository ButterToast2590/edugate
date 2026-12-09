const assert = require('node:assert/strict')
const test = require('node:test')
const {
  cashierHandoffStatus,
  generateCashierConfirmationCode,
  synchronizeCashierHandoff,
} = require('./cashierHandoff')

test('a cashier code requires final class review, an approved request, and a selected payment plan', () => {
  assert.equal(cashierHandoffStatus([]), 'INACTIVE')
  assert.equal(
    cashierHandoffStatus([{ status: 'APPROVED' }, { status: 'REJECTED' }]),
    'PENDING_PAYMENT_PLAN'
  )
  assert.equal(
    cashierHandoffStatus([{ status: 'APPROVED' }, { status: 'REJECTED' }], true),
    'READY'
  )
  assert.equal(
    cashierHandoffStatus([{ status: 'APPROVED' }, { status: 'PENDING_FACULTY_CHECK' }]),
    'PENDING_FACULTY_REVIEW'
  )
  assert.equal(cashierHandoffStatus([{ status: 'REJECTED' }]), 'INACTIVE')
})

test('cashier confirmation codes are 12 opaque uppercase alphanumeric characters', () => {
  const code = generateCashierConfirmationCode()
  assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/)
})

test('a ready cashier code pauses and reactivates without changing its value', async () => {
  const documents = new Map()
  const db = {
    collection: (collectionName) => ({
      doc: (documentId) => ({ collectionName, documentId }),
    }),
  }
  const transaction = {
    async get(reference) {
      const document = documents.get(reference.collectionName + '/' + reference.documentId)
      return {
        exists: Boolean(document),
        data: () => document,
      }
    },
    create(reference, value) {
      documents.set(reference.collectionName + '/' + reference.documentId, value)
    },
    update(reference, value) {
      const key = reference.collectionName + '/' + reference.documentId
      documents.set(key, { ...documents.get(key), ...value })
    },
  }
  const enrollment = { id: 'class-1', periodKey: '2026-2027-S1', status: 'APPROVED' }
  const options = {
    studentUid: 'student-1',
    periodKey: '2026-2027-S1',
    enrollments: [enrollment],
  }

  const awaitingPlan = await synchronizeCashierHandoff(transaction, db, options)
  assert.equal(awaitingPlan.status, 'PENDING_PAYMENT_PLAN')
  assert.equal(awaitingPlan.code, null)

  const ready = await synchronizeCashierHandoff(transaction, db, {
    ...options,
    paymentPlanKey: 'LOW',
  })
  const readyCode = ready.code
  assert.equal(ready.status, 'READY')
  assert.equal(ready.becameReady, true)

  const paused = await synchronizeCashierHandoff(transaction, db, {
    ...options,
    enrollments: [
      enrollment,
      { id: 'class-2', periodKey: '2026-2027-S1', status: 'PENDING_FACULTY_CHECK' },
    ],
  })
  assert.equal(paused.status, 'PENDING_FACULTY_REVIEW')
  assert.equal(paused.code, null)

  const reactivated = await synchronizeCashierHandoff(transaction, db, options)
  assert.equal(reactivated.status, 'READY')
  assert.equal(reactivated.code, readyCode)
  assert.equal(reactivated.becameReady, true)

  const changedPlan = await synchronizeCashierHandoff(transaction, db, {
    ...options,
    paymentPlanKey: 'HIGH',
  })
  assert.equal(changedPlan.status, 'READY')
  assert.equal(changedPlan.code, readyCode)
  assert.equal(changedPlan.paymentPlanKey, 'HIGH')
})

test('payment method stays synchronized with a ready cashier handoff', async () => {
  const documents = new Map()
  const db = {
    collection: (collectionName) => ({
      doc: (documentId) => ({ collectionName, documentId }),
    }),
  }
  const transaction = {
    async get(reference) {
      const document = documents.get(reference.collectionName + '/' + reference.documentId)
      return { exists: Boolean(document), data: () => document }
    },
    create(reference, value) {
      documents.set(reference.collectionName + '/' + reference.documentId, value)
    },
    update(reference, value) {
      const key = reference.collectionName + '/' + reference.documentId
      documents.set(key, { ...documents.get(key), ...value })
    },
  }
  const options = {
    studentUid: 'student-method',
    periodKey: '2026-2027-S1',
    enrollments: [{ id: 'class-1', status: 'APPROVED' }],
    paymentPlanKey: 'LOW',
  }

  const firstSelection = await synchronizeCashierHandoff(transaction, db, {
    ...options,
    paymentMethod: 'EWALLET',
  })
  assert.equal(firstSelection.status, 'READY')
  assert.equal(firstSelection.paymentMethod, 'EWALLET')

  const changedMethod = await synchronizeCashierHandoff(transaction, db, {
    ...options,
    paymentMethod: 'BANK_TRANSFER',
  })
  assert.equal(changedMethod.paymentMethod, 'BANK_TRANSFER')
  assert.equal(changedMethod.code, firstSelection.code)
})
