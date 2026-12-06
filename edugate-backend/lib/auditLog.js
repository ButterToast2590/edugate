const { FieldValue } = require('firebase-admin/firestore')

const AUDIT_LOG_COLLECTION = 'adminAuditLogs'
const ALLOWED_ACTOR_ROLES = new Set(['admin', 'faculty', 'cashier'])

function readAuditText(value, fieldName, maximumLength) {
  if (typeof value !== 'string') {
    throw new TypeError('Audit log ' + fieldName + ' must be a string')
  }

  const text = value.trim()
  if (!text || text.length > maximumLength) {
    throw new TypeError('Audit log ' + fieldName + ' is invalid')
  }
  return text
}

function createAuditLogEntry(actor, event, createdAt = FieldValue.serverTimestamp()) {
  const actorUid = readAuditText(actor?.uid, 'actor UID', 128)
  const actorRole = readAuditText(actor?.role, 'actor role', 20).toLowerCase()
  if (!ALLOWED_ACTOR_ROLES.has(actorRole)) {
    throw new TypeError('Audit log actor role is not supported')
  }

  const entry = {
    actorUid,
    actorEmail: typeof actor.email === 'string' ? actor.email.trim().slice(0, 254) : '',
    actorRole,
    action: readAuditText(event.action, 'action', 80),
    targetType: readAuditText(event.targetType, 'target type', 80),
    summary: readAuditText(event.summary, 'summary', 250),
    createdAt,
  }

  if (event.targetId !== undefined && event.targetId !== null) {
    entry.targetId = readAuditText(String(event.targetId), 'target ID', 150)
  }

  return entry
}

async function recordAuditLog(db, actor, event) {
  try {
    const entry = createAuditLogEntry(actor, event)
    db.collection(AUDIT_LOG_COLLECTION).add(entry).catch((error) => {
      console.error('Could not write Admin Audit Log event:', error)
    })
  } catch (error) {
    console.error('Could not write Admin Audit Log event:', error)
  }
}

module.exports = {
  AUDIT_LOG_COLLECTION,
  createAuditLogEntry,
  recordAuditLog,
}
