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
  readMobile,
  readFacultyEmail,
  normalizeStatus,
} = require('edugate-shared')

const router = express.Router()

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const DIGITS = '23456789'

function generatePassword() {
  const pick = (characters) => characters[crypto.randomInt(characters.length)]
  const allCharacters = UPPER + LOWER + DIGITS
  const passwordCharacters = [pick(UPPER), pick(LOWER), pick(DIGITS)]
  while (passwordCharacters.length < 12) passwordCharacters.push(pick(allCharacters))
  for (let index = passwordCharacters.length - 1; index > 0; index--) {
    const swapIndex = crypto.randomInt(index + 1)
    ;[passwordCharacters[index], passwordCharacters[swapIndex]] = [
      passwordCharacters[swapIndex],
      passwordCharacters[index],
    ]
  }
  return passwordCharacters.join('')
}

function readCashierDetails(body) {
  return {
    firstName: readFirstName(body.firstName),
    lastName: readLastName(body.lastName),
    contactNumber: readMobile(body.contactNumber),
    email: readFacultyEmail(body.email),
  }
}

function validUid(raw) {
  const uid = String(raw || '')
  if (!uid || uid.includes('/')) throw new HttpError(404, 'Cashier account not found')
  return uid
}

async function findCashier(uid) {
  const ref = getFirestore().collection('users').doc(validUid(uid))
  const snapshot = await ref.get()
  if (!snapshot.exists || snapshot.data().role !== 'cashier') {
    throw new HttpError(404, 'Cashier account not found')
  }
  return { ref, data: snapshot.data() }
}

router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const snapshot = await getFirestore().collection('users').where('role', '==', 'cashier').get()
    const cashiers = snapshot.docs.map((document) => {
      const cashier = document.data()
      return {
        uid: cashier.uid || document.id,
        email: cashier.email || '',
        firstName: cashier.firstName || '',
        lastName: cashier.lastName || '',
        contactNumber: cashier.contactNumber || '',
        status: normalizeStatus(cashier.status),
      }
    })
    cashiers.sort((left, right) =>
      [left.lastName, left.firstName].join(' ').localeCompare([right.lastName, right.firstName].join(' '))
    )
    res.json(cashiers)
  } catch (error) {
    sendError(res, error)
  }
})

router.post('/', requireRole('admin'), async (req, res) => {
  let user
  let profileRef
  try {
    const details = readCashierDetails(req.body || {})
    const password = generatePassword()
    user = await getAuth().createUser({
      email: details.email,
      password,
      displayName: details.firstName + ' ' + details.lastName,
    })
    await getAuth().setCustomUserClaims(user.uid, { role: 'cashier' })

    profileRef = getFirestore().collection('users').doc(user.uid)
    await profileRef.set({
      uid: user.uid,
      role: 'cashier',
      email: details.email,
      firstName: details.firstName,
      lastName: details.lastName,
      contactNumber: details.contactNumber,
      status: 'ACTIVE',
      createdAt: new Date(),
    })
    await recordAuditLog(getFirestore(), req.user, {
      action: 'cashier_account.created',
      targetType: 'cashier_account',
      targetId: user.uid,
      summary: 'Created a Cashier account.',
    })
    res.set('Cache-Control', 'no-store')
    res.status(201).json({ ok: true, uid: user.uid, temporaryPassword: password })
  } catch (error) {
    if (user) {
      if (profileRef) {
        try {
          await profileRef.delete()
        } catch (cleanupError) {
          console.error('Could not remove incomplete Cashier profile:', cleanupError)
        }
      }
      try {
        await getAuth().deleteUser(user.uid)
      } catch (cleanupError) {
        console.error('Could not remove incomplete Cashier auth account:', cleanupError)
      }
    }
    sendError(res, error)
  }
})

router.patch('/:uid/status', requireRole('admin'), async (req, res) => {
  try {
    if (typeof req.body?.active !== 'boolean') {
      throw new HttpError(400, 'active must be true or false')
    }
    const { ref, data } = await findCashier(req.params.uid)
    const currentStatus = normalizeStatus(data.status)
    if ((req.body.active && currentStatus === 'ACTIVE') ||
        (!req.body.active && currentStatus === 'INACTIVE')) {
      res.json({ ok: true, unchanged: true })
      return
    }
    const auth = getAuth()
    await auth.updateUser(req.params.uid, { disabled: !req.body.active })
    if (!req.body.active) await auth.revokeRefreshTokens(req.params.uid)
    await ref.update({
      status: req.body.active ? 'ACTIVE' : 'INACTIVE',
      updatedAt: new Date(),
    })
    await recordAuditLog(getFirestore(), req.user, {
      action: req.body.active ? 'cashier_account.activated' : 'cashier_account.deactivated',
      targetType: 'cashier_account',
      targetId: req.params.uid,
      summary: (req.body.active ? 'Activated' : 'Deactivated') + ' a Cashier account.',
    })
    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

module.exports = router
