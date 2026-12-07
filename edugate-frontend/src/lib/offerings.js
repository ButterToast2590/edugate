export {
  filterAndGroupOfferings,
  findOfferingCourseMapping,
} from 'edugate-shared'

const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DAY_NAMES = new Map(DAY_ORDER.map((day) => [day.toLowerCase(), day]))

function normalizeScheduleDay(value) {
  const day = String(value ?? '').trim().toLowerCase()
  if (!day) return ''
  return DAY_NAMES.get(day) ||
    DAY_ORDER.find((knownDay) => knownDay.toLowerCase().startsWith(day)) ||
    String(value).trim()
}

function parseTimeMinutes(value) {
  const match = String(value ?? '').trim().match(/^(\d{1,2}):([0-5]\d)\s*(AM|PM)?$/i)
  if (!match) return null

  let hours = Number(match[1])
  const minutes = Number(match[2])
  if (match[3]) {
    if (hours < 1 || hours > 12) return null
    hours %= 12
    if (match[3].toUpperCase() === 'PM') hours += 12
  } else if (hours > 23) {
    return null
  }
  return hours * 60 + minutes
}

function formatTimeMinutes(value) {
  const hours = Math.floor(value / 60)
  const minutes = value % 60
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

export function summarizeBatchSchedule(offerings) {
  const slots = (offerings || []).flatMap((offering) =>
    Array.isArray(offering.scheduleSlots) ? offering.scheduleSlots : []
  )
  const dailyRanges = new Map()
  let earliestStartMinutes = null
  let latestEndMinutes = null
  const hasSaturday = slots.some((slot) =>
    String(slot?.day ?? '').trim().toLowerCase().startsWith('sat')
  )

  for (const slot of slots) {
    const day = normalizeScheduleDay(slot?.day)
    const startMinutes = parseTimeMinutes(slot?.startTime)
    const endMinutes = parseTimeMinutes(slot?.endTime)
    if (!day || startMinutes === null || endMinutes === null || endMinutes <= startMinutes) continue

    earliestStartMinutes = earliestStartMinutes === null
      ? startMinutes
      : Math.min(earliestStartMinutes, startMinutes)
    latestEndMinutes = latestEndMinutes === null
      ? endMinutes
      : Math.max(latestEndMinutes, endMinutes)

    const current = dailyRanges.get(day)
    dailyRanges.set(day, {
      day,
      startMinutes: current ? Math.min(current.startMinutes, startMinutes) : startMinutes,
      endMinutes: current ? Math.max(current.endMinutes, endMinutes) : endMinutes,
    })
  }

  const dailySpans = [...dailyRanges.values()].sort((first, second) =>
    DAY_ORDER.indexOf(first.day) - DAY_ORDER.indexOf(second.day) ||
    first.day.localeCompare(second.day)
  )
  return {
    earliestStartMinutes,
    earliestStartLabel: earliestStartMinutes === null
      ? 'Structured start time unavailable'
      : formatTimeMinutes(earliestStartMinutes),
    latestEndMinutes,
    hasSaturday,
    dailySpans,
    dailySpanLabel: dailySpans.length
      ? dailySpans.map(({ day, startMinutes, endMinutes }) =>
          `${day.slice(0, 3)} ${formatTimeMinutes(startMinutes)}–${formatTimeMinutes(endMinutes)}`
        ).join(' · ')
      : 'Structured schedule unavailable',
  }
}

export function filterBatchGroups(groups, timePreference = 'all', saturdayPreference = 'all') {
  return groups
    .filter((group) => {
      if (
        timePreference === 'morning' &&
        (typeof group.earliestStartMinutes !== 'number' || group.earliestStartMinutes >= 12 * 60)
      ) {
        return false
      }
      if (
        timePreference === 'afternoon' &&
        (typeof group.earliestStartMinutes !== 'number' || group.earliestStartMinutes < 12 * 60)
      ) {
        return false
      }
      if (saturdayPreference === 'without-saturday' && group.hasSaturday) return false
      if (saturdayPreference === 'with-saturday' && !group.hasSaturday) return false
      return true
    })
    .sort((first, second) => {
      const firstStart = first.earliestStartMinutes ?? Number.POSITIVE_INFINITY
      const secondStart = second.earliestStartMinutes ?? Number.POSITIVE_INFINITY
      return firstStart - secondStart || first.batchCode.localeCompare(second.batchCode)
    })
}
