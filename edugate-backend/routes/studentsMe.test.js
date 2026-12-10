const assert = require('node:assert/strict')
const test = require('node:test')

function documentSnapshot(id, record) {
  return {
    id,
    exists: record !== undefined,
    data: () => record,
  }
}

function createFirestore(records) {
  return {
    collection(collectionName) {
      return {
        doc(documentId) {
          return {
            async get() {
              return documentSnapshot(
                documentId,
                records[collectionName]?.[documentId]
              )
            },
          }
        },
        where(field, operator, value) {
          return {
            async get() {
              const collectionRecords = records[collectionName] || {}
              const docs = Object.entries(collectionRecords)
                .filter(([, record]) => record?.[field] === value)
                .map(([id, record]) => documentSnapshot(id, record))
              return { docs, empty: docs.length === 0 }
            },
          }
        },
        async get() {
          const docs = Object.entries(records[collectionName] || {})
            .map(([id, record]) => documentSnapshot(id, record))
          return { docs }
        },
      }
    },
  }
}

function loadGetMeHandler(records) {
  const firestoreModulePath = require.resolve('firebase-admin/firestore')
  const authModulePath = require.resolve('firebase-admin/auth')
  const studentsModulePath = require.resolve('./students')
  const priorFirestoreModule = require.cache[firestoreModulePath]
  const priorAuthModule = require.cache[authModulePath]
  delete require.cache[studentsModulePath]

  require.cache[firestoreModulePath] = {
    id: firestoreModulePath,
    filename: firestoreModulePath,
    loaded: true,
    exports: {
      getFirestore: () => createFirestore(records),
      FieldValue: { delete: () => undefined },
    },
  }
  require.cache[authModulePath] = {
    id: authModulePath,
    filename: authModulePath,
    loaded: true,
    exports: { getAuth: () => ({ getUser: async () => ({ emailVerified: false }) }) },
  }

  try {
    const router = require('./students')
    const routeLayer = router.stack.find(
      (layer) => layer.route?.path === '/me' && layer.route.methods.get
    )
    assert.ok(routeLayer, 'GET /me route should be registered')
    return routeLayer.route.stack[1].handle
  } finally {
    delete require.cache[studentsModulePath]
    if (priorFirestoreModule) require.cache[firestoreModulePath] = priorFirestoreModule
    else delete require.cache[firestoreModulePath]
    if (priorAuthModule) require.cache[authModulePath] = priorAuthModule
    else delete require.cache[authModulePath]
  }
}

async function requestStudentMe(records) {
  const handler = loadGetMeHandler(records)
  const response = {
    statusCode: 200,
    headers: {},
    set(name, value) {
      this.headers[name] = value
      return this
    },
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
  await handler({ user: { uid: 'student-1' } }, response)
  return response
}

test('GET /api/students/me returns 200 for a newly registered minimal student', async () => {
  const response = await requestStudentMe({
    users: { 'student-1': { uid: 'student-1', role: 'student' } },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.paymentAssessment, null)
  assert.equal(response.body.paymentSummary, null)
  assert.equal(response.body.cashierConfirmation, null)
  assert.deepEqual(response.body.currentEnrollments, [])
})

test('GET /api/students/me returns active assessment and tolerates legacy payment records', async () => {
  const periodKey = '2026-2027-S1'
  const response = await requestStudentMe({
    users: {
      'student-1': { uid: 'student-1', role: 'student' },
    },
    academicPeriods: {
      [periodKey]: {
        isCurrent: true,
        override: 'open',
      },
    },
    enrollments: {
      'legacy-enrollment': {
        studentUid: 'student-1',
        periodKey,
      },
    },
    studentAssessments: {
      [`student-1__${periodKey}`]: {
        totalCents: 50000,
        paymentOptions: [{ id: 'LOW', percentage: 30 }],
        cashierSelectedPlan: { id: 'LOW', label: 'Low down payment' },
      },
    },
    cashierHandoffs: {
      [`student-1__${periodKey}`]: {
        status: 'READY',
        paymentPlanKey: 'LOW',
        confirmationCode: 'ABCD2345EFGH',
      },
    },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.paymentAssessment.totalCents, 50000)
  assert.deepEqual(response.body.cashierConfirmation, {
    status: 'READY',
    code: 'ABCD2345EFGH',
    paymentPlanKey: 'LOW',
  })
  assert.equal(response.body.paymentSummary, null)
  assert.equal(response.body.currentEnrollments.length, 1)
  assert.equal(response.body.currentEnrollments[0].units, undefined)
})
