const CAMPUS_TIME_ZONE = 'Asia/Manila'
const WINDOW_END_HOURS = {
  AM_08_12: 12,
  PM_01_05: 17,
}

function getCampusDateParts(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CAMPUS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
}

function getCampusTimeParts(now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: CAMPUS_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
}

export function getTodayInCampusTimezone(now = new Date()) {
  const dateParts = getCampusDateParts(now)
  const year = dateParts.find((part) => part.type === 'year')?.value
  const month = dateParts.find((part) => part.type === 'month')?.value
  const day = dateParts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

export function getCampusDate(value) {
  const date = value && typeof value.toDate === 'function' ? value.toDate() : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const dateParts = getCampusDateParts(date)
  const year = dateParts.find((part) => part.type === 'year')?.value
  const month = dateParts.find((part) => part.type === 'month')?.value
  const day = dateParts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

export function getCampusOfficeStatus(now = new Date()) {
  const timeParts = getCampusTimeParts(now)
  const hour = Number(timeParts.find((part) => part.type === 'hour')?.value)
  const minute = Number(timeParts.find((part) => part.type === 'minute')?.value)
  const minutesAfterMidnight = hour * 60 + minute
  const isOpen = minutesAfterMidnight >= 7 * 60 && minutesAfterMidnight < 19 * 60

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

export function isAppointmentWindowEnded(visitDate, windowId, now = new Date()) {
  if (visitDate !== getTodayInCampusTimezone(now)) return false
  const endHour = WINDOW_END_HOURS[windowId]
  if (!endHour) return false
  const timeParts = getCampusTimeParts(now)
  const hour = Number(timeParts.find((part) => part.type === 'hour')?.value)
  const minute = Number(timeParts.find((part) => part.type === 'minute')?.value)
  return hour * 60 + minute >= endHour * 60
}

export function getAppointmentDateError(
  visitDate,
  today = getTodayInCampusTimezone(),
  maximumDate = '',
  enrollmentStartDate = ''
) {
  if (!isValidCalendarDate(visitDate)) {
    return 'Choose a valid visit date.'
  }
  if (!isValidCalendarDate(today)) {
    return 'Today’s date could not be verified. Refresh the page and try again.'
  }
  if (visitDate < today) {
    return 'This visit date is in the past. Choose today or a future date.'
  }
  if (maximumDate && !isValidCalendarDate(maximumDate)) {
    return 'The enrollment closing date could not be verified. Refresh the page and try again.'
  }
  if (enrollmentStartDate && !isValidCalendarDate(enrollmentStartDate)) {
    return 'The enrollment opening date could not be verified. Refresh the page and try again.'
  }
  if (enrollmentStartDate && maximumDate && enrollmentStartDate > maximumDate) {
    return 'The enrollment date range could not be verified. Refresh the page and try again.'
  }
  if (
    enrollmentStartDate &&
    maximumDate &&
    (visitDate < enrollmentStartDate || visitDate > maximumDate)
  ) {
    return `Choose a visit date between ${enrollmentStartDate} and ${maximumDate}, within the active enrollment period.`
  }
  if (maximumDate && visitDate > maximumDate) {
    return `Choose a visit date on or before ${maximumDate}, the enrollment closing date.`
  }
  return ''
}

export function isValidCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function formatRemainingSlotLabel(remaining) {
  if (!Number.isSafeInteger(remaining) || remaining < 0) {
    return 'Availability unavailable'
  }
  return remaining === 0 ? 'Full' : `${remaining} remaining`
}
