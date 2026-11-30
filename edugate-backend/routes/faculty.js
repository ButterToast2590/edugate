const crypto = require('crypto')
const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const AUTH_ERRORS = {
  'auth/email-already-exists': [409, 'That email is already used by another account'],
  'auth/user-not-found': [404, 'This account no longer exists in Firebase Authentication'],
  'auth/invalid-email': [400, 'That email address is not valid'],
}

function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message })
  const mapped = AUTH_ERRORS[err.code]
  if (mapped) return res.status(mapped[0]).json({ error: mapped[1] })
  console.error(err)
  res.status(500).json({ error: fallback })
}

// Faculty accounts use the school's email domain. Must match EMAIL_DOMAIN in FacultyManagement.jsx
const EMAIL_DOMAIN = 'apso.edu.ph'
const LOCAL_PART = /^[a-z0-9]+([._-][a-z0-9]+)*$/
const NAME = /^\p{L}[\p{L}\p{M}' .-]*$/u

const squash = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

function readName(raw, what) {
  const v = squash(raw)
  if (v.length < 2 || v.length > 50 || !NAME.test(v)) {
    throw new HttpError(
      400,
      what + ' must be 2 to 50 characters and use letters only (spaces, hyphens, apostrophes and periods are fine)'
    )
  }
  return v
}

function readEmail(raw) {
  const email = String(raw ?? '').trim().toLowerCase()
  const parts = email.split('@')
  if (parts.length !== 2 || parts[1] !== EMAIL_DOMAIN || !parts[0]) {
    throw new HttpError(400, 'Faculty email must end with @' + EMAIL_DOMAIN)
  }
  const local = parts[0]
  if (local.length < 3 || local.length > 40 || !LOCAL_PART.test(local)) {
    throw new HttpError(
      400,
      'The part before @ must be 3 to 40 characters: letters, numbers, and single dots, dashes or underscores between them'
    )
  }
  return email
}

function readDetails(body) {
  const department = squash(body.department)
  if (department.length > 80) throw new HttpError(400, 'Department must be 80 characters or fewer')

  const contact = String(body.contactNumber ?? '').replace(/[\s()-]/g, '')
  if (contact && !/^(\+63|0)\d{9,10}$/.test(contact)) {
    throw new HttpError(400, 'Enter a valid Philippine contact number, such as 09171234567')
  }
  return {
    firstName: readName(body.firstName, 'First name'),
    lastName: readName(body.lastName, 'Last name'),
    department,
    contactNumber: contact,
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
  if (!id || id.includes('/')) throw new HttpError(404, 'Faculty member not found')
  const ref = getFirestore().collection('users').doc(id)
  const snap = await ref.get()
  if (!snap.exists || snap.data().role !== 'faculty') {
    throw new HttpError(404, 'Faculty member not found')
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
        status: u.status || 'ACTIVE',
        assignmentCount: counts.get(u.uid) || 0,
      }
    })
    list.sort((a, b) => (a.lastName || a.email).localeCompare(b.lastName || b.email))
    res.json(list)
  } catch (err) {
    sendError(res, err, 'Could not load faculty')
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  let user
  try {
    const details = readDetails(req.body)
    const email = readEmail(req.body.email)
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

    res.set('Cache-Control', 'no-store')
    res.status(201).json({ ok: true, uid: user.uid, temporaryPassword: password })
  } catch (err) {
    if (user) await getAuth().deleteUser(user.uid).catch(() => {})
    sendError(res, err, 'Could not create the faculty account')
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
      const email = readEmail(req.body.email)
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
      if (emailChanged) await auth.updateUser(req.params.uid, { email: data.email }).catch(() => {})
      throw err
    }

    if (emailChanged) await auth.revokeRefreshTokens(req.params.uid)
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not update the faculty member')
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
    res.json({ ok: true })
  } catch (err) {
    sendError(res, err, 'Could not change the account status')
  }
})

// New temporary password, shown once. The old one stops working and they are signed out.
router.post('/:uid/reset-password', requireRole('admin'), async (req, res) => {
  try {
    const { data } = await findFaculty(req.params.uid)
    if ((data.status || 'ACTIVE') !== 'ACTIVE') {
      throw new HttpError(400, 'Activate the account before resetting its password')
    }
    const password = generatePassword()
    await getAuth().updateUser(req.params.uid, { password })
    await getAuth().revokeRefreshTokens(req.params.uid)

    res.set('Cache-Control', 'no-store')
    res.json({ ok: true, temporaryPassword: password })
  } catch (err) {
    sendError(res, err, 'Could not reset the password')
  }
})

module.exports = router