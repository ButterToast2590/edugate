const { HTTP, HttpError } = require('./errors')
const { MESSAGES } = require('./messages')
const { readRoom } = require('./validate')

const SCHEDULE_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

const DAY_ALIASES = new Map([
  ['monday', 'Monday'],
  ['mon', 'Monday'],
  ['tuesday', 'Tuesday'],
  ['tue', 'Tuesday'],
  ['tues', 'Tuesday'],
  ['wednesday', 'Wednesday'],
  ['wed', 'Wednesday'],
  ['thursday', 'Thursday'],
  ['thu', 'Thursday'],
  ['thur', 'Thursday'],
  ['thurs', 'Thursday'],
  ['friday', 'Friday'],
  ['fri', 'Friday'],
  ['saturday', 'Saturday'],
  ['sat', 'Saturday'],
])

function normalizeScheduleDay(value) {
  return DAY_ALIASES.get(String(value ?? '').trim().toLowerCase()) || ''
}

function readScheduleSlots(value, options = {}) {
  const required = Boolean(options.required)
  if (!Array.isArray(value)) {
    throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleSlots, 'scheduleSlots')
  }
  if (required && value.length === 0) {
    throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleRequired, 'scheduleSlots')
  }

  const slots = value.map((slot) => {
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) {
      throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleSlots, 'scheduleSlots')
    }

    const day = normalizeScheduleDay(slot.day)
    if (!day) {
      throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleDay, 'scheduleSlots')
    }

    const startTime = String(slot.startTime ?? '').trim()
    const endTime = String(slot.endTime ?? '').trim()
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/
    if (!validTime.test(startTime) || !validTime.test(endTime) || startTime >= endTime) {
      throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleTime, 'scheduleSlots')
    }
    const startMinutes = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5))
    const endMinutes = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5))
    if (startTime < '07:00' || endTime > '19:00' || endMinutes - startMinutes < 60) {
      throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleTime, 'scheduleSlots')
    }

    const room = readRoom(slot.room)
    if (room.includes('/')) {
      throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.room, 'scheduleSlots')
    }
    if (!room) {
      throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleRoomRequired, 'scheduleSlots')
    }

    return { day, startTime, endTime, room }
  })

  for (let firstSlotIndex = 0; firstSlotIndex < slots.length; firstSlotIndex += 1) {
    for (let secondSlotIndex = firstSlotIndex + 1; secondSlotIndex < slots.length; secondSlotIndex += 1) {
      const firstSlot = slots[firstSlotIndex]
      const secondSlot = slots[secondSlotIndex]
      if (
        firstSlot.day === secondSlot.day &&
        timeRangesOverlap(firstSlot.startTime, firstSlot.endTime, secondSlot.startTime, secondSlot.endTime)
      ) {
        throw new HttpError(HTTP.BAD_REQUEST, MESSAGES.scheduleOverlap, 'scheduleSlots')
      }
    }
  }

  return slots
}

function formatScheduleSummary(scheduleSlots) {
  const dayAbbreviations = {
    Monday: 'Mon',
    Tuesday: 'Tue',
    Wednesday: 'Wed',
    Thursday: 'Thu',
    Friday: 'Fri',
    Saturday: 'Sat',
  }
  return scheduleSlots
    .map((slot) => `${dayAbbreviations[slot.day] || slot.day} ${slot.startTime}-${slot.endTime}`)
    .join('; ')
}

function formatRoomSummary(scheduleSlots) {
  return [...new Set(scheduleSlots.map((slot) => slot.room).filter(Boolean))].join(', ')
}

function timeRangesOverlap(firstStart, firstEnd, secondStart, secondEnd) {
  return firstStart < secondEnd && secondStart < firstEnd
}

function normalizeComparableText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
}

function usableScheduleSlots(scheduleSlots) {
  if (!Array.isArray(scheduleSlots)) return []
  return scheduleSlots
    .map((slot) => {
      const day = normalizeScheduleDay(slot?.day)
      const startTime = String(slot?.startTime ?? '').trim()
      const endTime = String(slot?.endTime ?? '').trim()
      if (
        !day ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) ||
        startTime >= endTime
      ) {
        return null
      }
      return { day, startTime, endTime, room: String(slot?.room ?? '').trim() }
    })
    .filter(Boolean)
}

function sameInstructor(firstOffering, secondOffering) {
  if (firstOffering.instructorUid && secondOffering.instructorUid) {
    return firstOffering.instructorUid === secondOffering.instructorUid
  }
  const firstInstructorName = normalizeComparableText(firstOffering.instructor)
  return firstInstructorName !== '' &&
    firstInstructorName === normalizeComparableText(secondOffering.instructor)
}

function findScheduleConflict(candidateOffering, existingOfferings) {
  const candidateSlots = usableScheduleSlots(candidateOffering.scheduleSlots)
  const candidateSection = normalizeComparableText(candidateOffering.section)

  for (const existingOffering of existingOfferings) {
    if (
      existingOffering.id === candidateOffering.id ||
      existingOffering.periodKey !== candidateOffering.periodKey
    ) {
      continue
    }

    const sameSection = candidateSection !== '' &&
      candidateSection === normalizeComparableText(existingOffering.section)
    const sharesInstructor = sameInstructor(candidateOffering, existingOffering)
    const existingSlots = usableScheduleSlots(existingOffering.scheduleSlots)

    for (const candidateSlot of candidateSlots) {
      for (const existingSlot of existingSlots) {
        if (
          candidateSlot.day !== existingSlot.day ||
          !timeRangesOverlap(
            candidateSlot.startTime,
            candidateSlot.endTime,
            existingSlot.startTime,
            existingSlot.endTime
          )
        ) {
          continue
        }

        if (candidateSlot.room && normalizeComparableText(candidateSlot.room) === normalizeComparableText(existingSlot.room)) {
          return {
            resourceType: 'room',
            resourceLabel: candidateSlot.room,
            day: candidateSlot.day,
            startTime: existingSlot.startTime,
            endTime: existingSlot.endTime,
            conflictingOffering: existingOffering,
          }
        }
        if (sharesInstructor) {
          return {
            resourceType: 'instructor',
            resourceLabel: candidateOffering.instructor,
            day: candidateSlot.day,
            startTime: existingSlot.startTime,
            endTime: existingSlot.endTime,
            conflictingOffering: existingOffering,
          }
        }
        if (sameSection) {
          return {
            resourceType: 'section',
            resourceLabel: candidateOffering.section,
            day: candidateSlot.day,
            startTime: existingSlot.startTime,
            endTime: existingSlot.endTime,
            conflictingOffering: existingOffering,
          }
        }
      }
    }
  }

  return null
}

function findStudentScheduleConflict(candidateOffering, selectedOfferings) {
  const candidateSlots = usableScheduleSlots(candidateOffering.scheduleSlots)

  for (const selectedOffering of selectedOfferings) {
    if (selectedOffering.id === candidateOffering.id) continue
    const selectedSlots = usableScheduleSlots(selectedOffering.scheduleSlots)

    for (const candidateSlot of candidateSlots) {
      for (const selectedSlot of selectedSlots) {
        if (
          candidateSlot.day === selectedSlot.day &&
          timeRangesOverlap(
            candidateSlot.startTime,
            candidateSlot.endTime,
            selectedSlot.startTime,
            selectedSlot.endTime
          )
        ) {
          return {
            candidateOffering,
            selectedOffering,
            day: candidateSlot.day,
            candidateSlot,
            selectedSlot,
          }
        }
      }
    }
  }

  return null
}

module.exports = {
  SCHEDULE_DAYS,
  normalizeScheduleDay,
  readScheduleSlots,
  formatScheduleSummary,
  formatRoomSummary,
  findScheduleConflict,
  findStudentScheduleConflict,
}
