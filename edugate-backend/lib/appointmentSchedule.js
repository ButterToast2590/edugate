const { HTTP, HttpError } = require('edugate-shared')
const CAMPUS_TIME_ZONE = 'Asia/Manila'
const CAMPUS_OPEN_MINUTES = 7 * 60
const CAMPUS_CLOSE_MINUTES = 19 * 60

function getCampusDateParts(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CAMPUS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
}

function getCampusTimeParts(date) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: CAMPUS_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
}

function isValidAppointmentDate(value) {
  const dateText = String(value ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return false
  const parsedDate = new Date(`${dateText}T00:00:00.000Z`)
  return Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === dateText
}

function getEnrollmentPeriodDateError(visitDate, enrollmentStartDate, enrollmentEndDate) {
  if (visitDate < enrollmentStartDate || visitDate > enrollmentEndDate) {
    return `Choose a visit date between ${enrollmentStartDate} and ${enrollmentEndDate}, within the active enrollment period.`
  }
  return ''
}

function getTodayInCampusTimezone(now = new Date()) {
  const dateParts = getCampusDateParts(now)
  const year = dateParts.find((part) => part.type === 'year')?.value
  const month = dateParts.find((part) => part.type === 'month')?.value
  const day = dateParts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

function getCampusDate(value) {
  const date = value && typeof value.toDate === 'function' ? value.toDate() : new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const dateParts = getCampusDateParts(date)
  const year = dateParts.find((part) => part.type === 'year')?.value
  const month = dateParts.find((part) => part.type === 'month')?.value
  const day = dateParts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

function getCampusMinutesAfterMidnight(now = new Date()) {
  const timeParts = getCampusTimeParts(now)
  const hour = Number(timeParts.find((part) => part.type === 'hour')?.value)
  const minute = Number(timeParts.find((part) => part.type === 'minute')?.value)
  return hour * 60 + minute
}

function getCampusOfficeStatus(now = new Date()) {
  const minutesAfterMidnight = getCampusMinutesAfterMidnight(now)
  const isOpen =
    minutesAfterMidnight >= CAMPUS_OPEN_MINUTES &&
    minutesAfterMidnight < CAMPUS_CLOSE_MINUTES
  return {
    isOpen,
    label: isOpen ? 'Open' : 'Closed',
    timeLabel: new Intl.DateTimeFormat('en-PH', {
      timeZone: CAMPUS_TIME_ZONE,
      hour: 'numeric',
      minute: '2-digit',
    }).format(now),
  }
}

function hasAppointmentWindowEnded(visitDate, endHour, now = new Date()) {
  return (
    visitDate === getTodayInCampusTimezone(now) &&
    getCampusMinutesAfterMidnight(now) >= endHour * 60
  )
}

function getDateClosureReason(closureConfiguration) {
  if (!closureConfiguration || closureConfiguration.isClosed === false) return ''

  const configuredReason = String(closureConfiguration.reason ?? '').trim().slice(0, 160)
  if (configuredReason) return configuredReason

  const closureType = String(closureConfiguration.closureType ?? '').trim().toUpperCase()
  if (closureType === 'HOLIDAY') return 'Appointments are unavailable because of a campus holiday.'
  if (closureType === 'CAMPUS_CLOSURE') return 'Appointments are unavailable because the campus is closed.'
  return 'This date is unavailable under the configured appointment schedule.'
}

function getSlotClosureReason(slotConfiguration) {
  if (!slotConfiguration || slotConfiguration.isOpen !== false) return ''
  const configuredReason = String(slotConfiguration.unavailableReason ?? '').trim().slice(0, 160)
  return configuredReason || 'This time window is unavailable under the configured appointment schedule.'
}

function getConfiguredSlotCapacity(slotConfiguration, defaultCapacity) {
  if (
    !slotConfiguration ||
    slotConfiguration.capacity === undefined ||
    slotConfiguration.capacity === null
  ) {
    return defaultCapacity
  }

  if (
    (typeof slotConfiguration.capacity !== 'number' &&
      typeof slotConfiguration.capacity !== 'string') ||
    (typeof slotConfiguration.capacity === 'string' && !slotConfiguration.capacity.trim())
  ) {
    throw new HttpError(
      HTTP.SERVER_ERROR,
      'Appointment slot capacity is incorrectly configured.'
    )
  }

  const configuredCapacity = Number(slotConfiguration.capacity)
  if (!Number.isSafeInteger(configuredCapacity) || configuredCapacity < 0) {
    throw new HttpError(
      HTTP.SERVER_ERROR,
      'Appointment slot capacity is incorrectly configured.'
    )
  }
  return configuredCapacity
}

function countActiveAppointmentsForSlot(appointments, visitDate, windowId) {
  return appointments.reduce((activeBookingCount, appointment) => {
    const matchesSlot =
      appointment &&
      appointment.date === visitDate &&
      appointment.windowId === windowId &&
      ['BOOKED', 'PENDING'].includes(appointment.status)
    return activeBookingCount + (matchesSlot ? 1 : 0)
  }, 0)
}

function getRemainingSlotCount(capacity, bookedCount) {
  return Math.max(0, capacity - bookedCount)
}

module.exports = {
  countActiveAppointmentsForSlot,
  getRemainingSlotCount,
  getCampusDate,
  getCampusOfficeStatus,
  getCampusMinutesAfterMidnight,
  getConfiguredSlotCapacity,
  getDateClosureReason,
  getEnrollmentPeriodDateError,
  getSlotClosureReason,
  getTodayInCampusTimezone,
  hasAppointmentWindowEnded,
  isValidAppointmentDate,
}
