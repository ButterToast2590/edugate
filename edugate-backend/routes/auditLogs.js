const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { HttpError, sendError } = require('edugate-shared')
const { requireRole } = require('../middleware/auth')
const { AUDIT_LOG_COLLECTION } = require('../lib/auditLog')

const router = express.Router()
const DEFAULT_PAGE_SIZE = 10
const MAX_PAGE_SIZE = 10
const AUDIT_ROLES = ['admin', 'faculty', 'cashier']
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,150}$/

function timestampToISOString(value) {
  if (!value || typeof value.toDate !== 'function') return null
  return value.toDate().toISOString()
}

function safeText(value) {
  return typeof value === 'string' ? value : ''
}

router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const rawLimit = req.query.limit
    const pageSize = rawLimit === undefined ? DEFAULT_PAGE_SIZE : Number(rawLimit)
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw new HttpError(400, 'Audit Log page size must be between 1 and ' + MAX_PAGE_SIZE + '.')
    }

    const rawRole = req.query.role === undefined ? 'all' : req.query.role
    if (typeof rawRole !== 'string' || !['all', ...AUDIT_ROLES].includes(rawRole)) {
      throw new HttpError(400, 'Choose All, Admin, School Personnel, or Cashier for the Audit Log role filter.')
    }

    const rawCursor = req.query.cursor
    if (rawCursor !== undefined && (typeof rawCursor !== 'string' || !CURSOR_PATTERN.test(rawCursor))) {
      throw new HttpError(400, 'The Audit Log page cursor is invalid.')
    }

    const logs = getFirestore().collection(AUDIT_LOG_COLLECTION)
    const availableRoleChecks = AUDIT_ROLES.map((role) =>
      logs.where('actorRole', '==', role).limit(1).get()
    )
    let query = logs.orderBy('createdAt', 'desc')
    if (rawRole !== 'all') {
      query = query.where('actorRole', '==', rawRole)
    }

    if (rawCursor) {
      const cursorSnapshot = await logs.doc(rawCursor).get()
      if (!cursorSnapshot.exists) {
        throw new HttpError(400, 'The Audit Log page cursor has expired. Refresh the list and try again.')
      }
      if (rawRole !== 'all' && cursorSnapshot.data().actorRole !== rawRole) {
        throw new HttpError(400, 'The Audit Log page cursor does not match the selected role.')
      }
      query = query.startAfter(cursorSnapshot)
    }

    const [pageSnapshot, ...availableRoleSnapshots] = await Promise.all([
      query.limit(pageSize + 1).get(),
      ...availableRoleChecks,
    ])
    const pageDocuments = pageSnapshot.docs.slice(0, pageSize)
    const items = pageDocuments.map((document) => {
      const data = document.data()
      return {
        id: document.id,
        actorUid: safeText(data.actorUid),
        actorEmail: safeText(data.actorEmail),
        actorRole: safeText(data.actorRole),
        action: safeText(data.action),
        targetType: safeText(data.targetType),
        targetId: safeText(data.targetId),
        summary: safeText(data.summary),
        createdAt: timestampToISOString(data.createdAt),
      }
    })

    res.json({
      items,
      nextCursor: pageSnapshot.docs.length > pageSize ? pageDocuments[pageDocuments.length - 1].id : null,
      availableRoles: AUDIT_ROLES.filter((role, index) => !availableRoleSnapshots[index].empty),
    })
  } catch (error) {
    sendError(res, error)
  }
})

module.exports = router
