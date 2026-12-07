const assert = require('node:assert/strict')
const test = require('node:test')
const { createAuditLogEntry, recordAuditLog } = require('./auditLog')

test('audit entries retain only allowlisted metadata', () => {
  const entry = createAuditLogEntry(
    { uid: 'staff-uid', email: 'staff@apso.edu.ph', role: 'FACULTY' },
    {
      action: 'class_request.reviewed',
      targetType: 'class_request_review',
      summary: 'Reviewed a class request.',
      targetId: undefined,
      studentUid: 'student-uid',
      notes: 'Private review note',
      password: 'temporary-password',
    },
    new Date('2026-01-02T03:04:05.000Z')
  )

  assert.deepEqual(Object.keys(entry).sort(), [
    'action',
    'actorEmail',
    'actorRole',
    'actorUid',
    'createdAt',
    'summary',
    'targetType',
  ])
  assert.equal(entry.actorRole, 'faculty')
  assert.equal(entry.summary, 'Reviewed a class request.')
})

test('audit entries reject unsupported actor roles', () => {
  assert.throws(
    () => createAuditLogEntry(
      { uid: 'student-uid', role: 'student' },
      { action: 'changed', targetType: 'record', summary: 'Changed a record.' },
      new Date()
    ),
    /actor role is not supported/
  )
})

test('cashier payment events can be recorded in the Admin Audit Log', () => {
  const entry = createAuditLogEntry(
    { uid: 'cashier-uid', email: 'cashier@apso.edu.ph', role: 'CASHIER' },
    {
      action: 'cashier.payment.processed',
      targetType: 'student_payment',
      summary: 'Processed the student down payment and generated the RAF.',
    },
    new Date()
  )

  assert.equal(entry.actorRole, 'cashier')
  assert.equal(entry.action, 'cashier.payment.processed')
})

test('audit write failures are logged without rejecting the staff action', async () => {
  const loggedErrors = []
  const originalConsoleError = console.error
  console.error = (...values) => loggedErrors.push(values)

  try {
    await recordAuditLog(
      { collection: () => ({ add: () => Promise.reject(new Error('Firestore unavailable')) }) },
      { uid: 'staff-uid', role: 'admin' },
      { action: 'course.created', targetType: 'course', summary: 'Created a course.' }
    )
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    console.error = originalConsoleError
  }

  assert.equal(loggedErrors.length, 1)
  assert.match(loggedErrors[0][0], /Could not write Admin Audit Log event/)
})
