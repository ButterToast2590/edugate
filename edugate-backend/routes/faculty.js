const express = require('express')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')

const router = express.Router()

const clean = (v) => String(v || '').trim()
const emailOk = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

// Returns the user doc only if it belongs to a faculty member
async function findFaculty(uid) {
  const ref = getFirestore().collection('users').doc(uid)
  const snap = await ref.get()
  if (!snap.exists || snap.data().role !== 'faculty') return null
  return ref
}

router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const snap = await getFirestore().collection('users').where('role', '==', 'faculty').get()
    const list = snap.docs.map((d) => {
      const u = d.data()
      return {
        uid: u.uid,
        email: u.email,
        firstName: u.firstName || '',
        lastName: u.lastName || '',
        department: u.department || '',
        contactNumber: u.contactNumber || '',
        status: u.status || 'ACTIVE',
      }
    })
    list.sort((a, b) => (a.lastName || a.email).localeCompare(b.lastName || b.email))
    res.json(list)
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not load faculty' })
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  const firstName = clean(req.body.firstName)
  const lastName = clean(req.body.lastName)
  const email = clean(req.body.email).toLowerCase()
  const password = String(req.body.password || '')
  const department = clean(req.body.department)
  const contactNumber = clean(req.body.contactNumber)

  if (!firstName || !lastName) {
    return res.status(400).json({ error: 'First name and last name are required' })
  }
  if (!emailOk(email)) {
    return res.status(400).json({ error: 'Enter a valid email address' })
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Temporary password must be at least 8 characters' })
  }

  let user
  try {
    user = await getAuth().createUser({
      email,
      password,
      displayName: firstName + ' ' + lastName,
    })
    await getAuth().setCustomUserClaims(user.uid, { role: 'faculty' })
    await getFirestore().collection('users').doc(user.uid).set({
      uid: user.uid,
      role: 'faculty',
      email,
      firstName,
      lastName,
      department,
      contactNumber,
      status: 'ACTIVE',
      createdAt: new Date(),
    })
    res.status(201).json({ ok: true, uid: user.uid })
  } catch (err) {
    if (user) await getAuth().deleteUser(user.uid).catch(() => {})
    if (err.code === 'auth/email-already-exists') {
      return res.status(409).json({ error: email + ' is already used by another account' })
    }
    console.error(err)
    res.status(500).json({ error: 'Could not create the faculty account' })
  }
})

router.patch('/:uid', requireRole('admin'), async (req, res) => {
  const firstName = clean(req.body.firstName)
  const lastName = clean(req.body.lastName)
  if (!firstName || !lastName) {
    return res.status(400).json({ error: 'First name and last name are required' })
  }
  try {
    const ref = await findFaculty(req.params.uid)
    if (!ref) return res.status(404).json({ error: 'Faculty member not found' })
    await ref.update({
      firstName,
      lastName,
      department: clean(req.body.department),
      contactNumber: clean(req.body.contactNumber),
    })
    await getAuth().updateUser(req.params.uid, { displayName: firstName + ' ' + lastName })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not update the faculty member' })
  }
})

// Activate or deactivate an account
router.patch('/:uid/status', requireRole('admin'), async (req, res) => {
  if (typeof req.body.active !== 'boolean') {
    return res.status(400).json({ error: 'active must be true or false' })
  }
  try {
    const ref = await findFaculty(req.params.uid)
    if (!ref) return res.status(404).json({ error: 'Faculty member not found' })
    await getAuth().updateUser(req.params.uid, { disabled: !req.body.active })
    if (!req.body.active) await getAuth().revokeRefreshTokens(req.params.uid)
    await ref.update({ status: req.body.active ? 'ACTIVE' : 'INACTIVE' })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not change the account status' })
  }
})

module.exports = router