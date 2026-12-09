const test = require('node:test')
const assert = require('node:assert/strict')
const {
  countActiveAppointmentsForSlot,
  getCampusDate,
  getCampusOfficeStatus,
  getCampusMinutesAfterMidnight,
  getConfiguredSlotCapacity,
  getDateClosureReason,
  getRemainingSlotCount,
  getSlotClosureReason,
  getTodayInCampusTimezone,
  hasAppointmentWindowEnded,
  isValidAppointmentDate,
} = require('./appointmentSchedule')

test('appointment date parsing rejects invalid calendar dates', () => {
  assert.equal(isValidAppointmentDate('2026-12-09'), true)
  assert.equal(isValidAppointmentDate('2026-02-30'), false)
  assert.equal(isValidAppointmentDate('2026-2-03'), false)
})

test('campus day uses the Manila calendar day', () => {
  assert.equal(getTodayInCampusTimezone(new Date('2026-12-09T16:30:00.000Z')), '2026-12-10')
})

test('enrollment end timestamps use their Manila calendar date', () => {
  assert.equal(getCampusDate('2026-12-10T16:30:00.000Z'), '2026-12-11')
})

test('appointment window cutoffs and campus office hours use Manila time', () => {
  assert.equal(getCampusMinutesAfterMidnight(new Date('2026-12-10T03:59:00.000Z')), 11 * 60 + 59)
  assert.equal(
    hasAppointmentWindowEnded('2026-12-10', 12, new Date('2026-12-10T03:59:00.000Z')),
    false
  )
  assert.equal(
    hasAppointmentWindowEnded('2026-12-10', 12, new Date('2026-12-10T04:00:00.000Z')),
    true
  )
  assert.equal(
    hasAppointmentWindowEnded('2026-12-10', 17, new Date('2026-12-10T09:00:00.000Z')),
    true
  )
  assert.equal(getCampusOfficeStatus(new Date('2026-12-09T23:00:00.000Z')).label, 'Open')
  assert.equal(getCampusOfficeStatus(new Date('2026-12-10T11:00:00.000Z')).label, 'Closed')
})

test('configured holiday and campus closure dates have clear reasons', () => {
  assert.match(
    getDateClosureReason({ closureType: 'HOLIDAY' }),
    /campus holiday/
  )
  assert.match(
    getDateClosureReason({ closureType: 'CAMPUS_CLOSURE' }),
    /campus is closed/
  )
  assert.equal(getDateClosureReason({ isClosed: false }), '')
  assert.equal(getDateClosureReason({ reason: 'Local closure' }), 'Local closure')
})

test('closed time windows and capacities are honored, including zero capacity', () => {
  assert.match(getSlotClosureReason({ isOpen: false }), /unavailable/)
  assert.equal(getSlotClosureReason({ isOpen: true }), '')
  assert.equal(getConfiguredSlotCapacity(null, 25), 25)
  assert.equal(getConfiguredSlotCapacity({ capacity: 0 }, 25), 0)
  assert.equal(getConfiguredSlotCapacity({ capacity: '12' }, 25), 12)
  assert.throws(() => getConfiguredSlotCapacity({ capacity: -1 }, 25), /incorrectly configured/)
})

test('capacity counts only active appointments matching the date and window', () => {
  const appointments = [
    { date: '2026-12-10', windowId: 'AM_08_12', status: 'PENDING' },
    { date: '2026-12-10', windowId: 'AM_08_12', status: 'CANCELLED' },
    { date: '2026-12-10', windowId: 'PM_01_05', status: 'BOOKED' },
    { date: '2026-12-11', windowId: 'AM_08_12', status: 'BOOKED' },
  ]
  assert.equal(countActiveAppointmentsForSlot(appointments, '2026-12-10', 'AM_08_12'), 1)
})

test('remaining slot count is capacity minus active bookings, floored at zero', () => {
  assert.equal(getRemainingSlotCount(25, 1), 24)
  assert.equal(getRemainingSlotCount(25, 25), 0)
  assert.equal(getRemainingSlotCount(25, 27), 0)
  assert.equal(getRemainingSlotCount(0, 0), 0)
})
