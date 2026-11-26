const { getAuth } = require('firebase-admin/auth')

function requireRole(...roles) {
  return async (req, res, next) => {
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null

    if (!token) return res.status(401).json({ error: 'Not logged in' })

    try {
      const decoded = await getAuth().verifyIdToken(token, true)
      if (!roles.includes(decoded.role)) {
        return res.status(403).json({ error: 'You are not allowed to do this' })
      }
      req.user = decoded
      next()
    } catch {
      res.status(401).json({ error: 'Invalid or expired login' })
    }
  }
}

module.exports = { requireRole }
