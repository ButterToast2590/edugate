const { HttpError } = require('edugate-shared')
const {
  countActiveAppointmentsForSlot,
  getEnrollmentPeriodDateError,
  getConfiguredSlotCapacity,
  getRemainingSlotCount,
  getSlotClosureReason,
  isValidAppointmentDate,
} = require('./appointmentSchedule')

const APPOINTMENT_CHANGE_LOCK_MESSAGE =
  'This appointment is locked because staff have already reviewed the submitted documents'

function assertAppointmentCanBeChanged(appointment) {
  if (
    appointment &&
    (appointment.phase2Audit ||
      !['BOOKED', 'PENDING', 'CANCELLED'].includes(appointment.status))
  ) {
    throw new HttpError(409, APPOINTMENT_CHANGE_LOCK_MESSAGE)
  }
}

function assertAppointmentCanBeCancelled(appointment) {
  if (!appointment || appointment.status === 'CANCELLED') return false
  assertAppointmentCanBeChanged(appointment)
  return true
}

async function reserveAppointmentSlot(transaction, {
  targetSlotRef,
  appointmentsForDateQuery,
  date,
  windowId,
  label,
  defaultCapacity,
  existingAppointment,
  enrollmentStartDate,
  enrollmentEndDate,
  now,
}) {
  if (
    !isValidAppointmentDate(enrollmentStartDate) ||
    !isValidAppointmentDate(enrollmentEndDate) ||
    enrollmentStartDate > enrollmentEndDate
  ) {
    throw new HttpError(
      503,
      'The active enrollment date range could not be verified. Appointment scheduling is unavailable.'
    )
  }
  if (!isValidAppointmentDate(date)) {
    throw new HttpError(400, 'Please choose a valid appointment date.', 'date')
  }
  const enrollmentPeriodDateError = getEnrollmentPeriodDateError(
    date,
    enrollmentStartDate,
    enrollmentEndDate
  )
  if (enrollmentPeriodDateError) {
    throw new HttpError(400, enrollmentPeriodDateError, 'date')
  }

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

module.exports = {
  assertAppointmentCanBeCancelled,
  assertAppointmentCanBeChanged,
  reserveAppointmentSlot,
}
