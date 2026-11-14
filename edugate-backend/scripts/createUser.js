const { initializeApp, cert } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const serviceAccount = require('../serviceAccountKey.json')

initializeApp({ credential: cert(serviceAccount) })

const [email, password, role] = process.argv.slice(2)
const allowed = ['admin', 'faculty', 'cashier', 'student']

if (!email || !password || !allowed.includes(role)) {
  console.log('Usage: node scripts/createUser.js <email> <password> <admin|faculty|cashier|student>')
  process.exit(1)
}

async function main() {
  const user = await getAuth().createUser({ email, password })
  await getAuth().setCustomUserClaims(user.uid, { role })
  await getFirestore().collection('users').doc(user.uid).set({
    uid: user.uid,
    role,
    email,
    status: 'ACTIVE',
    createdAt: new Date(),
  })
  console.log(`Created ${role}: ${email} (${user.uid})`)
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Failed:', err.message)
    process.exit(1)
  })