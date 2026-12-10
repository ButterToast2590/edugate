const { getAuth } = require('firebase-admin/auth')
const { HttpError, sendError } = require('edugate-shared')

const INVALID_TOKEN_CODES = new Set([
  'auth/argument-error',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/invalid-id-token',
])

function requireRole(...roles) {
  return async (req, res, next) => {
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null

    if (!token) return sendError(res, new HttpError(401, 'Not logged in'))

    try {
      const decoded = await getAuth().verifyIdToken(token, true)
      if (!roles.includes(decoded.role)) {
        return sendError(res, new HttpError(403, 'You are not allowed to do this'))
      }
      req.user = decoded
      next()
    } catch (err) {
      if (INVALID_TOKEN_CODES.has(err.code)) {
        console.error('[requireRole token verification]', {
          code: err?.code ?? null,
          message: err?.message || String(err),
          stack: err?.stack || null,
        })
        return sendError(res, new HttpError(401, 'Invalid or expired login'))
      }
      return sendError(res, err, { context: 'requireRole token verification' })
    }
  }
}

module.exports = { requireRole }