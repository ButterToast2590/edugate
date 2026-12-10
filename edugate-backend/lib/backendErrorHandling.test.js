const assert = require('node:assert/strict')
const test = require('node:test')
const { MESSAGES, sendError } = require('edugate-shared')

function responseCapture() {
  return {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

test('Firestore quota errors are logged with context and return a safe 503', () => {
  const originalConsoleError = console.error
  const logs = []
  console.error = (...values) => logs.push(values)
  try {
    const response = responseCapture()
    const error = new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.')
    error.code = 8
    sendError(response, error, {
      context: 'GET /api/db-check',
      extraFields: { connected: false },
    })

    assert.equal(response.statusCode, 503)
    assert.deepEqual(response.body, {
      connected: false,
      error: MESSAGES.serviceUnavailable,
    })
    assert.equal(logs.length, 1)
    assert.equal(logs[0][0], '[GET /api/db-check]')
    assert.equal(logs[0][1].code, 8)
    assert.equal(logs[0][1].message, error.message)
    assert.equal(logs[0][1].stack, error.stack)
    assert.equal(JSON.stringify(response.body).includes('Quota exceeded'), false)
  } finally {
    console.error = originalConsoleError
  }
})
