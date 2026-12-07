const crypto = require('crypto')
const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { recordAuditLog } = require('../lib/auditLog')
const {
  HttpError,
  sendError,
  readFirstName,
  readLastName,
  readDepartment,
  readMobile,
  readFacultyEmail,
  normalizeStatus,
} = require('edugate-shared')

const router = express.Router()

function readDetails(body) {
  return {
    firstName: readFirstName(body.firstName),
    lastName: readLastName(body.lastName),
    department: readDepartment(body.department, { required: true }),
    contactNumber: readMobile(body.contactNumber, { required: true }),
  }
}

// 12 characters with upper, lower and digits, leaving out look-alikes (0 O 1 l I)
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const DIGITS = '23456789'
function generatePassword() {
  const pick = (set) => set[crypto.randomInt(set.length)]
  const all = UPPER + LOWER + DIGITS
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS)]
  while (chars.length < 12) chars.push(pick(all))
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

// Returns the user's doc only if it belongs to a faculty member
async function findFaculty(uid) {
  const id = String(uid || '')
  if (!id || id.includes('/')) throw new HttpError(404, 'School Personnel account not found')
  const ref = getFirestore().collection('users').doc(id)
  const snap = await ref.get()
  if (!snap.exists || snap.data().role !== 'faculty') {
    throw new HttpError(404, 'School Personnel account not found')
  }
  return { ref, data: snap.data() }
}

router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const db = getFirestore()
    const [facultySnap, assignSnap] = await Promise.all([
      db.collection('users').where('role', '==', 'faculty').get(),
      db.collection('enrollmentAssignments').get(),
    ])
    const counts = new Map()
    assignSnap.docs.forEach((d) => {
      const uid = d.data().uid
      counts.set(uid, (counts.get(uid) || 0) + 1)
    })

    const list = facultySnap.docs.map((d) => {
      const u = d.data()
      return {
        uid: u.uid,
        email: u.email,
        firstName: u.firstName || '',
        lastName: u.lastName || '',
        department: u.department || '',
        contactNumber: u.contactNumber || '',
        status: normalizeStatus(u.status),
        assignmentCount: counts.get(u.uid) || 0,
      }
    })
    list.sort((a, b) => (a.lastName || a.email).localeCompare(b.lastName || b.email))
    res.json(list)
  } catch (err) {
    sendError(res, err)
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  let user
  try {
    const details = readDetails(req.body)
    const email = readFacultyEmail(req.body.email)
    const password = generatePassword()

    user = await getAuth().createUser({
      email,
      password,
      displayName: details.firstName + ' ' + details.lastName,
    })
    await getAuth().setCustomUserClaims(user.uid, { role: 'faculty' })
    await getFirestore().collection('users').doc(user.uid).set({
      uid: user.uid,
      role: 'faculty',
      email,
      ...details,
      status: 'ACTIVE',
      createdAt: new Date(),
    })

    await recordAuditLog(getFirestore(), req.user, {
      action: 'faculty_account.created',
      targetType: 'faculty_account',
      targetId: user.uid,
      summary: 'Created a School Personnel account.',
    })
    res.set('Cache-Control', 'no-store')
    res.status(201).json({ ok: true, uid: user.uid, temporaryPassword: password })
  } catch (err) {
    if (user) {
      try {
        await getAuth().deleteUser(user.uid)
      } catch (cleanupError) {
        console.error('Could not remove incomplete faculty auth account:', cleanupError)
      }
    }
    sendError(res, err)
  }
})

// Edit details, and optionally fix the email
router.patch('/:uid', requireRole('admin'), async (req, res) => {
  try {
    const { ref, data } = await findFaculty(req.params.uid)
    const details = readDetails(req.body)
    const update = { ...details, updatedAt: new Date() }
    const displayName = details.firstName + ' ' + details.lastName

    let emailChanged = false
    if (req.body.email !== undefined) {
      const email = readFacultyEmail(req.body.email)
      if (email !== data.email) {
        emailChanged = true
        update.email = email
      }
    }

    const auth = getAuth()
    await auth.updateUser(req.params.uid, emailChanged ? { email: update.email, displayName } : { displayName })

    try {
      await ref.update(update)
    } catch (err) {
      if (emailChanged) {
        try {
          await auth.updateUser(req.params.uid, { email: data.email })
        } catch (rollbackError) {
          console.error('Could not restore faculty email after profile update failed:', rollbackError)
        }
      }
      throw err
    }

    if (emailChanged) await auth.revokeRefreshTokens(req.params.uid)
    await recordAuditLog(getFirestore(), req.user, {
      action: 'faculty_account.updated',
      targetType: 'faculty_account',
      targetId: req.params.uid,
      summary: 'Updated a School Personnel account.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// Activate or deactivate an account
router.patch('/:uid/status', requireRole('admin'), async (req, res) => {
  try {
    if (typeof req.body.active !== 'boolean') {
      throw new HttpError(400, 'active must be true or false')
    }
    const { ref } = await findFaculty(req.params.uid)
    await getAuth().updateUser(req.params.uid, { disabled: !req.body.active })
    if (!req.body.active) await getAuth().revokeRefreshTokens(req.params.uid)
    await ref.update({ status: req.body.active ? 'ACTIVE' : 'INACTIVE', updatedAt: new Date() })
    await recordAuditLog(getFirestore(), req.user, {
      action: req.body.active ? 'faculty_account.activated' : 'faculty_account.deactivated',
      targetType: 'faculty_account',
      targetId: req.params.uid,
      summary: (req.body.active ? 'Activated' : 'Deactivated') + ' a School Personnel account.',
    })
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err)
  }
})

// New temporary password, shown once. The old one stops working and they are signed out.
router.post('/:uid/reset-password', requireRole('admin'), async (req, res) => {
  try {
    const { data } = await findFaculty(req.params.uid)
    if (normalizeStatus(data.status) !== 'ACTIVE') {
      throw new HttpError(400, 'Activate the account before resetting its password')
    }
    const password = generatePassword()
    await getAuth().updateUser(req.params.uid, { password })
    await getAuth().revokeRefreshTokens(req.params.uid)

    await recordAuditLog(getFirestore(), req.user, {
      action: 'faculty_account.password_reset',
      targetType: 'faculty_account',
      targetId: req.params.uid,
      summary: 'Reset a School Personnel account password.',
    })
    res.set('Cache-Control', 'no-store')
    res.json({ ok: true, temporaryPassword: password })
  } catch (err) {
    sendError(res, err)
  }
})

module.exports = router