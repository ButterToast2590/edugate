const { MESSAGES, MALFORMED_REQUEST_MESSAGES } = require('./messages')

// The common response statuses used by route and validation errors.
const HTTP = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  SERVER_ERROR: 500,
}

const ALLOWED_STATUSES = new Set(Object.values(HTTP))

const malformedMessages = new Set(MALFORMED_REQUEST_MESSAGES)

// Faculty login failures. Student registration passes studentAuthErrors instead,
// because "email already used" is worded differently there.
const facultyAuthErrors = {
  'auth/email-already-exists': { status: HTTP.CONFLICT, error: MESSAGES.emailTakenFaculty },
  'auth/user-not-found': { status: HTTP.NOT_FOUND, error: MESSAGES.accountMissing },
  'auth/invalid-email': { status: HTTP.BAD_REQUEST, error: MESSAGES.emailNotValid },
  'auth/weak-password': { status: HTTP.BAD_REQUEST, error: MESSAGES.password, field: 'password' },
}

const studentAuthErrors = {
  'auth/email-already-exists': {
    status: HTTP.CONFLICT,
    error: MESSAGES.emailTakenStudent,
    field: 'email',
  },
  'auth/invalid-email': { status: HTTP.BAD_REQUEST, error: MESSAGES.studentEmail, field: 'email' },
  'auth/weak-password': { status: HTTP.BAD_REQUEST, error: MESSAGES.password, field: 'password' },
}

class HttpError extends Error {
  constructor(status, message, field) {
    if (!ALLOWED_STATUSES.has(status)) {
      throw new TypeError('Unknown HTTP status ' + status)
    }
    if (typeof message !== 'string' || message.length === 0) {
      throw new TypeError('HttpError needs a message')
    }
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.field = field || undefined
  }
}

function replyBody(error, field) {
  const body = { error }
  if (field) body.field = field
  return body
}

// Turns a thrown error into the JSON shape the pages already read: { error, field? }.
function sendError(res, err, options) {
  const authErrors = (options && options.authErrors) || facultyAuthErrors

  if (err instanceof HttpError) {
    const hide = malformedMessages.has(err.message)
    if (hide) console.error(err)
    const error = hide ? MESSAGES.misunderstood : err.message
    return res.status(err.status).json(replyBody(error, hide ? undefined : err.field))
  }

  if (err && typeof err === 'object' && authErrors[err.code]) {
    const mapped = authErrors[err.code]
    return res.status(mapped.status).json(replyBody(mapped.error, mapped.field))
  }

  console.error(err)
  if (err && err.type === 'entity.parse.failed') {
    return res.status(HTTP.BAD_REQUEST).json({ error: MESSAGES.misunderstood })
  }
  return res.status(HTTP.SERVER_ERROR).json({ error: MESSAGES.misunderstood })
}

module.exports = {
  HTTP,
  HttpError,
  sendError,
  facultyAuthErrors,
  studentAuthErrors,
}
