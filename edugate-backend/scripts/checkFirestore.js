const { initializeApp, cert } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const serviceAccount = require('../serviceAccountKey.json')

initializeApp({ credential: cert(serviceAccount) })

// Gives up after 15 seconds, so a stuck step shows up as a message instead of waiting forever
function timed(name, work) {
  const started = Date.now()
  const limit = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('no answer after 15 seconds')), 15000)
  )
  return Promise.race([work(), limit])
    .then(() => console.log('OK      ' + name + ' (' + (Date.now() - started) + ' ms)'))
    .catch((err) => console.log('FAILED  ' + name + ': ' + err.message))
}

async function main() {
  console.log('Node ' + process.version + ', project ' + serviceAccount.project_id)
  for (let i = 1; i <= 3; i++) {
    await timed('Authentication, try ' + i, () => getAuth().listUsers(1))
  }
  for (let i = 1; i <= 3; i++) {
    await timed('Firestore read, try ' + i, () => getFirestore().collection('users').limit(1).get())
  }
}

main().then(() => process.exit(0))