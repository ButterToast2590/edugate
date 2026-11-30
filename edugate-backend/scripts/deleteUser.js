const { initializeApp, cert } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const serviceAccount = require('../serviceAccountKey.json')

initializeApp({ credential: cert(serviceAccount) })

const [rawEmail, flag] = process.argv.slice(2)
if (!rawEmail) {
  console.log('Usage: node scripts/deleteUser.js <email> [--confirm]')
  process.exit(1)
}
const email = rawEmail.trim().toLowerCase()

async function main() {
  const db = getFirestore()
  const auth = getAuth()

  let user = null
  try {
    user = await auth.getUserByEmail(email)
  } catch (err) {
    if (err.code !== 'auth/user-not-found') throw err
  }

  // Find the record by uid, or by email if the login is already gone
  let records = []
  if (user) {
    const snap = await db.collection('users').doc(user.uid).get()
    if (snap.exists) records = [snap]
  } else {
    records = (await db.collection('users').where('email', '==', email).get()).docs
  }

  if (!user && records.length === 0) {
    console.log('Nothing found for ' + email)
    return
  }

  const roles = [user?.customClaims?.role, ...records.map((r) => r.data().role)]
  if (roles.includes('admin')) {
    console.log('Refusing to delete an admin account.')
    process.exit(1)
  }

  const uids = new Set([user?.uid, ...records.map((r) => r.id)].filter(Boolean))
  const assignments = []
  for (const uid of uids) {
    const snap = await db.collection('enrollmentAssignments').where('uid', '==', uid).get()
    assignments.push(...snap.docs)
  }

  console.log('Found for ' + email + ':')
  console.log('  login in Authentication: ' + (user ? 'yes' : 'no'))
  console.log('  user records: ' + records.length)
  console.log('  enrollment assignments: ' + assignments.length)

  if (flag !== '--confirm') {
    console.log('Dry run, nothing deleted. Run again with --confirm to delete.')
    return
  }

  const batch = db.batch()
  assignments.forEach((d) => batch.delete(d.ref))
  records.forEach((r) => batch.delete(r.ref))
  await batch.commit()
  if (user) await auth.deleteUser(user.uid)
  console.log('Deleted.')
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Failed:', err.message)
    process.exit(1)
  })