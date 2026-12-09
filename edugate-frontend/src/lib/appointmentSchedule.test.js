import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getAppointmentDateError,
  getCampusDate,
  getCampusOfficeStatus,
  getTodayInCampusTimezone,
  formatRemainingSlotLabel,
  isAppointmentWindowEnded,
} from './appointmentSchedule.js'

test('campus date uses the Manila calendar day rather than the UTC day', () => {
  assert.equal(getTodayInCampusTimezone(new Date('2026-12-09T16:30:00.000Z')), '2026-12-10')
})

test('appointment dates accept today and future dates but reject past and invalid dates', () => {
  assert.equal(getAppointmentDateError('2026-12-09', '2026-12-09'), '')
  assert.equal(getAppointmentDateError('2026-12-10', '2026-12-09'), '')
  assert.match(getAppointmentDateError('2026-12-08', '2026-12-09'), /in the past/)
  assert.match(getAppointmentDateError('2026-02-30', '2026-02-01'), /valid visit date/)
})

test('appointment dates cannot extend beyond the enrollment end date', () => {
  assert.equal(getAppointmentDateError('2026-12-10', '2026-12-09', '2026-12-10'), '')
  assert.match(
    getAppointmentDateError('2026-12-11', '2026-12-09', '2026-12-10'),
    /enrollment closing date/
  )
})

test('appointment dates must stay within the active enrollment period', () => {
  const enrollmentStartDate = '2026-12-10'
  const maximumDate = '2027-01-31'

  assert.equal(
    getAppointmentDateError('2027-01-10', '2026-12-09', maximumDate, enrollmentStartDate),
    ''
  )
  assert.match(
    getAppointmentDateError('2026-12-09', '2026-12-09', maximumDate, enrollmentStartDate),
    /2026-12-10 and 2027-01-31/
  )
  assert.match(
    getAppointmentDateError('2027-02-01', '2026-12-09', maximumDate, enrollmentStartDate),
    /2026-12-10 and 2027-01-31/
  )
})

test('enrollment end timestamps are capped to the Manila calendar date', () => {
  assert.equal(getCampusDate('2026-12-10T16:30:00.000Z'), '2026-12-11')
})

test('same-day appointment windows close at their Manila local end times', () => {
  assert.equal(
    isAppointmentWindowEnded('2026-12-10', 'AM_08_12', new Date('2026-12-10T03:59:00.000Z')),
    false
  )
  assert.equal(
    isAppointmentWindowEnded('2026-12-10', 'AM_08_12', new Date('2026-12-10T04:00:00.000Z')),
    true
  )
  assert.equal(
    isAppointmentWindowEnded('2026-12-10', 'PM_01_05', new Date('2026-12-10T09:00:00.000Z')),
    true
  )
})

test('6:59 AM Manila time keeps today’s appointment windows available', () => {
  const now = new Date('2026-12-09T22:59:00.000Z')

  assert.equal(getTodayInCampusTimezone(now), '2026-12-10')
  assert.equal(getCampusOfficeStatus(now).label, 'Closed')
  assert.equal(isAppointmentWindowEnded('2026-12-10', 'AM_08_12', now), false)
  assert.equal(isAppointmentWindowEnded('2026-12-10', 'PM_01_05', now), false)
})

test('6:59 PM Manila time closes today’s shifts but keeps future shifts available', () => {
  const now = new Date('2026-12-10T10:59:00.000Z')

  assert.equal(getTodayInCampusTimezone(now), '2026-12-10')
  assert.equal(getCampusOfficeStatus(now).label, 'Open')
  assert.equal(isAppointmentWindowEnded('2026-12-10', 'AM_08_12', now), true)
  assert.equal(isAppointmentWindowEnded('2026-12-10', 'PM_01_05', now), true)
  assert.equal(isAppointmentWindowEnded('2026-12-11', 'AM_08_12', now), false)
  assert.equal(isAppointmentWindowEnded('2026-12-11', 'PM_01_05', now), false)
  assert.equal(
    getCampusOfficeStatus(new Date('2026-12-10T11:00:00.000Z')).label,
    'Closed'
  )
})

test('campus office status follows Manila office hours', () => {
  assert.equal(getCampusOfficeStatus(new Date('2026-12-09T22:59:00.000Z')).label, 'Closed')
  assert.equal(getCampusOfficeStatus(new Date('2026-12-09T23:00:00.000Z')).label, 'Open')
  assert.equal(getCampusOfficeStatus(new Date('2026-12-10T11:00:00.000Z')).label, 'Closed')
})

test('remaining slot labels show a single deducting count and clearly show full slots', () => {
  assert.equal(formatRemainingSlotLabel(25), '25 remaining')
  assert.equal(formatRemainingSlotLabel(24), '24 remaining')
  assert.equal(formatRemainingSlotLabel(23), '23 remaining')
  assert.equal(formatRemainingSlotLabel(0), 'Full')
  assert.equal(formatRemainingSlotLabel(-1), 'Availability unavailable')
})
