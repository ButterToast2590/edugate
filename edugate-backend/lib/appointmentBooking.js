const { HttpError } = require('edugate-shared')
const {
  countActiveAppointmentsForSlot,
  getConfiguredSlotCapacity,
  getRemainingSlotCount,
  getSlotClosureReason,
} = require('./appointmentSchedule')

async function reserveAppointmentSlot(transaction, {
  targetSlotRef,
  appointmentsForDateQuery,
  date,
  windowId,
  label,
  defaultCapacity,
  existingAppointment,
  now,
}) {
  const [slotSnapshot, appointmentsSnapshot] = await Promise.all([
    transaction.get(targetSlotRef),
    transaction.get(appointmentsForDateQuery),
  ])
  const slotConfiguration = slotSnapshot.exists ? slotSnapshot.data() : null
  const isSameActiveAppointment =
    existingAppointment &&
    ['BOOKED', 'PENDING'].includes(existingAppointment.status) &&
    existingAppointment.date === date &&
    existingAppointment.windowId === windowId

  if (isSameActiveAppointment) {
    throw new HttpError(
      409,
      'You already have an active appointment for this date and time window. Choose another slot or cancel your current appointment first.'
    )
  }

  const slotClosureReason = getSlotClosureReason(slotConfiguration)
  if (slotClosureReason) {
    throw new HttpError(409, slotClosureReason, 'windowId')
  }

  const currentBooked = countActiveAppointmentsForSlot(
    appointmentsSnapshot.docs.map((appointmentSnapshot) => appointmentSnapshot.data()),
    date,
    windowId
  )
  const capacity = getConfiguredSlotCapacity(slotConfiguration, defaultCapacity)
  const remaining = getRemainingSlotCount(capacity, currentBooked)
  if (remaining === 0) {
    throw new HttpError(
      409,
      'That time slot just reached full capacity. Pick another available date or time window.'
    )
  }

  const nextBooked = currentBooked + 1
  // The slot document is a transaction lock: concurrent bookings for this date/window conflict and retry.
  transaction.set(
    targetSlotRef,
    {
      date,
      windowId,
      label,
      capacity,
      bookedCount: nextBooked,
      updatedAt: now,
    },
    { merge: true }
  )

  return {
    currentBooked,
    nextBooked,
    capacity,
    remaining: getRemainingSlotCount(capacity, nextBooked),
  }
}

module.exports = { reserveAppointmentSlot }
