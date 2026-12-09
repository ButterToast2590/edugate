const test = require('node:test')
const assert = require('node:assert/strict')
const {
  hasEnrollmentSnapshotChanges,
  assertEnrollmentSnapshotUnchanged,
} = require('./offeringSnapshot')

const existingOffering = {
  section: 'A',
  schedule: 'Mon 08:00–09:00',
  room: 'ComLab1',
  scheduleSlots: [{ day: 'Monday', startTime: '08:00', endTime: '09:00', room: 'ComLab1' }],
}

test('allows section and schedule changes when no enrollment history exists', () => {
  const updatedOffering = {
    ...existingOffering,
    section: 'B',
    room: 'Room201',
    scheduleSlots: [{ day: 'Tuesday', startTime: '09:00', endTime: '10:00', room: 'Room201' }],
  }

  assert.equal(hasEnrollmentSnapshotChanges(existingOffering, updatedOffering), true)
  assert.doesNotThrow(() =>
    assertEnrollmentSnapshotUnchanged(existingOffering, updatedOffering, false)
  )
})

test('rejects section changes after enrollment records exist', () => {
  assert.throws(
    () =>
      assertEnrollmentSnapshotUnchanged(
        existingOffering,
        { ...existingOffering, section: 'B' },
        true
      ),
    { status: 409, field: 'section' }
  )
})

test('rejects meeting-time and room changes after enrollment records exist', () => {
  assert.throws(
    () =>
      assertEnrollmentSnapshotUnchanged(
        existingOffering,
        {
          ...existingOffering,
          room: 'Room201',
          scheduleSlots: [
            { day: 'Tuesday', startTime: '09:00', endTime: '10:00', room: 'Room201' },
          ],
        },
        true
      ),
    { status: 409, field: 'scheduleSlots' }
  )
})
