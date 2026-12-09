const test = require('node:test')
const assert = require('node:assert/strict')
const { reserveAppointmentSlot } = require('./appointmentBooking')

function createMemoryStore(initialAppointments = [], initialSlots = []) {
  const appointments = new Map(initialAppointments.map((item) => [item.uid, { ...item }]))
  const slots = new Map(initialSlots.map(([id, value]) => [id, { ...value }]))
  let version = 0
  let commitQueue = Promise.resolve()

  return {
    async runTransaction(operation) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const startingVersion = version
        const pendingWrites = []
        const transaction = {
          async get(reference) {
            if (reference.kind === 'slot') {
              const value = slots.get(reference.id)
              return { exists: Boolean(value), data: () => (value ? { ...value } : undefined) }
            }
            if (reference.kind === 'appointments-for-date') {
              const documents = [...appointments.values()]
                .filter((appointment) => appointment.date === reference.date)
                .map((appointment) => ({ data: () => ({ ...appointment }) }))
              return { docs: documents }
            }
            throw new Error('Unsupported test reference')
          },
          set(reference, value, options = {}) {
            pendingWrites.push({ reference, value: { ...value }, merge: options.merge === true })
          },
        }

        const result = await operation(transaction)
        const commit = commitQueue.then(() => {
          if (version !== startingVersion) return false
          for (const write of pendingWrites) {
            const target = write.reference.kind === 'slot' ? slots : appointments
            const previous = target.get(write.reference.id) || {}
            target.set(
              write.reference.id,
              write.merge ? { ...previous, ...write.value } : write.value
            )
          }
          version += 1
          return true
        })
        commitQueue = commit.then(() => undefined)
        if (await commit) return result
      }

      throw new Error('Transaction retry limit exceeded')
    },
    getAppointmentCount() {
      return appointments.size
    },
    getSlot(id) {
      return slots.get(id)
    },
  }
}

const DATE = '2026-12-10'
const WINDOW_ID = 'AM_08_12'
const SLOT_ID = `${DATE}__${WINDOW_ID}`

function createBookingReferences(studentUid) {
  return {
    targetSlotRef: { kind: 'slot', id: SLOT_ID },
    appointmentsForDateQuery: { kind: 'appointments-for-date', date: DATE },
    appointmentRef: { kind: 'appointment', id: studentUid },
  }
}

async function reserveForStudent(transaction, studentUid, existingAppointment = null) {
  const references = createBookingReferences(studentUid)
  const reservation = await reserveAppointmentSlot(transaction, {
    ...references,
    date: DATE,
    windowId: WINDOW_ID,
    label: 'Morning',
    defaultCapacity: 1,
    existingAppointment,
    now: new Date('2026-12-09T12:00:00.000Z'),
  })
  transaction.set(references.appointmentRef, {
    uid: studentUid,
    date: DATE,
    windowId: WINDOW_ID,
    status: 'PENDING',
  })
  return reservation
}

test('rejects a slot that is already at full capacity', async () => {
  const store = createMemoryStore([
    { uid: 'student-a', date: DATE, windowId: WINDOW_ID, status: 'PENDING' },
  ])

  await assert.rejects(
    store.runTransaction((transaction) => reserveForStudent(transaction, 'student-b')),
    (error) => error.status === 409 && /full capacity/i.test(error.message)
  )
})

test('blocks a duplicate booking by the same student for the active slot', async () => {
  const activeAppointment = {
    uid: 'student-a',
    date: DATE,
    windowId: WINDOW_ID,
    status: 'PENDING',
  }
  const store = createMemoryStore([activeAppointment])

  await assert.rejects(
    store.runTransaction((transaction) =>
      reserveForStudent(transaction, 'student-a', activeAppointment)
    ),
    (error) =>
      error.status === 409 &&
      /already have an active appointment/i.test(error.message)
  )
})

test('concurrent bookings for the last slot allow one winner and return a conflict to the other', async () => {
  const store = createMemoryStore()
  const bookingAttempts = await Promise.allSettled([
    store.runTransaction((transaction) => reserveForStudent(transaction, 'student-a')),
    store.runTransaction((transaction) => reserveForStudent(transaction, 'student-b')),
  ])

  assert.equal(bookingAttempts.filter((attempt) => attempt.status === 'fulfilled').length, 1)
  const successfulAttempt = bookingAttempts.find((attempt) => attempt.status === 'fulfilled')
  const rejectedAttempt = bookingAttempts.find((attempt) => attempt.status === 'rejected')
  assert.equal(successfulAttempt.value.remaining, 0)
  assert.equal(rejectedAttempt.reason.status, 409)
  assert.match(rejectedAttempt.reason.message, /full capacity/i)
  assert.equal(store.getAppointmentCount(), 1)
  assert.equal(store.getSlot(SLOT_ID).bookedCount, 1)
})
