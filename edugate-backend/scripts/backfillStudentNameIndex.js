const { initializeApp, cert } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const serviceAccount = require('../serviceAccountKey.json')
const { studentNameKey } = require('../lib/studentName')

initializeApp({ credential: cert(serviceAccount) })

async function main() {
  const db = getFirestore()
  const metadataRef = db.collection('systemSettings').doc('studentNameIndex')
  await metadataRef.set({ ready: false, updatedAt: new Date() }, { merge: true })

  const students = await db.collection('users').where('role', '==', 'student').get()
  let indexedCount = 0
  let alreadyIndexedCount = 0
  let skippedCount = 0
  const skippedStudents = []
  const duplicateNameKeys = new Set()

  for (const studentDoc of students.docs) {
    const student = studentDoc.data()
    if (!student.firstName || !student.lastName) {
      skippedCount += 1
      skippedStudents.push(studentDoc.id)
      continue
    }

    const key = studentNameKey(student.firstName, student.middleName, student.lastName)
    const indexRef = db.collection('studentNameIndex').doc(key)
    const result = await db.runTransaction(async (tx) => {
      const existing = await tx.get(indexRef)
      if (!existing.exists) {
        tx.create(indexRef, {
          uid: studentDoc.id,
          uids: [studentDoc.id],
          duplicateUids: [],
          createdAt: new Date(),
        })
        return 'indexed'
      }

      const current = existing.data()
      const indexedUids = Array.isArray(current.uids)
        ? current.uids
        : current.uid
          ? [current.uid]
          : []
      if (indexedUids.includes(studentDoc.id)) {
        return indexedUids.length > 1 ? 'duplicate-indexed' : 'already-indexed'
      }

      const nextUids = [...indexedUids, studentDoc.id]
      tx.set(
        indexRef,
        {
          uid: current.uid || indexedUids[0] || studentDoc.id,
          uids: nextUids,
          duplicateUids: nextUids.slice(1),
          updatedAt: new Date(),
        },
        { merge: true }
      )
      return 'duplicate-indexed'
    })

    if (result === 'indexed') {
      indexedCount += 1
    } else {
      alreadyIndexedCount += 1
      if (result === 'duplicate-indexed') duplicateNameKeys.add(key)
    }
  }

  const ready = skippedCount === 0
  await metadataRef.set({
    ready,
    indexedAt: new Date(),
    indexedCount: indexedCount + alreadyIndexedCount,
    skippedCount,
    duplicateNameGroupCount: duplicateNameKeys.size,
  })

  console.log(
    `Student name index ${ready ? 'ready' : 'NOT READY'}. Added ${indexedCount}; already indexed ${alreadyIndexedCount}; skipped ${skippedCount}; duplicate name groups ${duplicateNameKeys.size}.`
  )
  if (skippedStudents.length) {
    console.warn(
      `${skippedStudents.length} student profile(s) need first and last names before registration can be enabled.`
    )
  }
  if (duplicateNameKeys.size) {
    console.warn(
      'Existing same-name student profiles are all indexed under reserved name keys; review them in Firestore. New registrations with those names will be blocked.'
    )
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Could not backfill student name index:', err)
    process.exit(1)
  })
