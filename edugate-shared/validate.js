const { HTTP, HttpError } = require('./errors')
const { MESSAGES, personNameMessage } = require('./messages')

const FACULTY_EMAIL_DOMAIN = 'apso.edu.ph'
const NAME = /^\p{L}[\p{L}\p{M}' .-]*$/u
const FACULTY_LOCAL = /^[a-z0-9]+([._-][a-z0-9]+)*$/
const STUDENT_EMAIL =
  /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+(?:[A-Z]{2,63}|XN--[A-Z0-9-]{2,59})$/i

function squash(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ')
}

function normalizeStatus(value, fallback = 'ACTIVE') {
  const status = String(value ?? '').trim().toUpperCase()
  return status || String(fallback).trim().toUpperCase()
}

// Typing helper: capitals, digits, and dashes only.
function cleanCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '')
}

function cleanMobile(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(0, 11)
  if ((digits.length === 1 && digits !== '0') || (digits.length >= 2 && !digits.startsWith('09'))) {
    return ''
  }
  return digits
}

function cleanPersonName(value) {
  return Array.from(String(value ?? '').replace(/[^\p{L}\p{M}' .-]/gu, '')).slice(0, 50).join('')
}

function cleanFacultyLocalPart(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40)
}

function fail(message, field, status) {
  throw new HttpError(status || HTTP.BAD_REQUEST, message, field)
}

function readCourseCode(value, options) {
  const raw = String(value ?? '').trim()
  const code = cleanCode(raw)
  const field = (options && options.field) || 'code'
  if (raw.toUpperCase() !== code || !/^[A-Z0-9-]{2,20}$/.test(code)) {
    fail(MESSAGES.courseCode, field, options && options.status)
  }
  return code
}

function readSubjectCode(value, options) {
  const raw = String(value ?? '').trim()
  const code = cleanCode(raw)
  const field = (options && options.field) || 'code'
  if (raw.toUpperCase() !== code || !/^[A-Z0-9-]{2,15}$/.test(code)) {
    fail(MESSAGES.subjectCode, field, options && options.status)
  }
  return code
}

function readSection(value) {
  const raw = String(value ?? '').trim()
  const section = cleanCode(raw)
  if (raw.toUpperCase() !== section || !/^[A-Z0-9-]{1,20}$/.test(section)) {
    fail(MESSAGES.section, 'section')
  }
  return section
}

function readPersonName(value, label, field, min) {
  const name = squash(value)
  if (name.length < min || name.length > 50 || !NAME.test(name)) {
    fail(personNameMessage(label, min), field)
  }
  return name
}

function readFirstName(value) {
  return readPersonName(value, 'First name', 'firstName', 2)
}

function readLastName(value) {
  return readPersonName(value, 'Last name', 'lastName', 2)
}

function readMiddleName(value) {
  const name = squash(value)
  if (!name) return ''
  return readPersonName(value, 'Middle name', 'middleName', 1)
}

function readCourseName(value) {
  const name = squash(value)
  if (name.length < 3 || name.length > 100) fail(MESSAGES.courseName, 'name')
  return name
}

function readSubjectTitle(value) {
  const title = squash(value)
  if (title.length < 3 || title.length > 120) fail(MESSAGES.subjectTitle, 'title')
  return title
}

function readDepartment(value, options) {
  const department = squash(value)
  if (options && options.required && !department) fail('Choose a department', 'department')
  if (department.length > 80) fail(MESSAGES.department, 'department')
  return department
}

function readCappedText(value, max, message, field) {
  const text = squash(value)
  if (text.length > max) fail(message, field)
  return text
}

function readInstructor(value) {
  return readCappedText(value, 100, MESSAGES.instructor, 'instructor')
}

function readRequiredInstructor(value) {
  const instructor = readInstructor(value)
  if (!instructor) fail(MESSAGES.instructorRequired, 'instructor')
  return instructor
}

function readSchedule(value) {
  return readCappedText(value, 120, MESSAGES.schedule, 'schedule')
}

function readRoom(value) {
  return readCappedText(value, 60, MESSAGES.room, 'room')
}

function readPassword(value) {
  const password = String(value ?? '')
  if (password.length < 8 || password.length > 64) fail(MESSAGES.password, 'password')
  return password
}

function readNotes(value, kind) {
  const notes = squash(value)
  const message = kind === 'review' ? MESSAGES.reviewNotes : MESSAGES.auditNotes
  const field = kind === 'review' ? 'reviewNotes' : 'notes'
  if (notes.length > 400) fail(message, field)
  return notes
}

function readYears(value) {
  const years = value
  if (!Number.isInteger(years) || years < 1 || years > 6) fail(MESSAGES.years, 'years')
  return years
}

function readUnits(value) {
  const units = value
  const doubled = Math.round(units * 2)
  if (!Number.isFinite(units) || Math.abs(units * 2 - doubled) > 1e-9 || units < 0.5 || units > 12) {
    fail(MESSAGES.units, 'units')
  }
  return doubled / 2
}

function readMaxSlots(value) {
  const slots = Number(value)
  if (!Number.isInteger(slots) || slots < 1 || slots > 200) fail(MESSAGES.maxSlots, 'maxSlots')
  return slots
}

function readCurrencyAmount(value, field = 'amount') {
  const amountText =
    typeof value === 'string'
      ? value.trim()
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : ''
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(amountText)) {
    fail(MESSAGES.currencyAmount, field)
  }

  const [wholePesos, fraction = ''] = amountText.split('.')
  const amountCents = Number(wholePesos) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(amountCents) || amountCents < 1) {
    fail(MESSAGES.currencyAmount, field)
  }
  return amountCents
}

function readFeeName(value) {
  const name = squash(value)
  if (name.length < 1 || name.length > 80) fail(MESSAGES.feeName, 'name')
  return name
}

// Optional unless required is true. Digits only, 11 long, starting with 09.
// +639 is not accepted.
function readMobile(value, options) {
  const required = Boolean(options && options.required)
  const field = (options && options.field) || 'contactNumber'
  const mobile = String(value ?? '')
  if (!mobile) {
    if (required) fail(MESSAGES.mobile, field)
    return ''
  }
  if (!/^09\d{9}$/.test(mobile)) fail(MESSAGES.mobile, field)
  return mobile
}

function readFacultyEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  const parts = email.split('@')
  if (parts.length !== 2 || parts[1] !== FACULTY_EMAIL_DOMAIN || !parts[0]) {
    fail(MESSAGES.facultyEmailDomain, 'email')
  }
  const local = parts[0]
  if (local.length < 3 || local.length > 40 || !FACULTY_LOCAL.test(local)) {
    fail(MESSAGES.facultyEmailLocal, 'email')
  }
  return email
}

function isStudentEmail(value) {
  const email = String(value ?? '')
  const localPart = email.split('@')[0]
  return (
    email.length <= 254 &&
    localPart.length <= 64 &&
    localPart.length > 0 &&
    !localPart.startsWith('.') &&
    !localPart.endsWith('.') &&
    !localPart.includes('..') &&
    STUDENT_EMAIL.test(email)
  )
}

function readStudentEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  if (!isStudentEmail(email)) fail(MESSAGES.studentEmail, 'email')
  return email
}

module.exports = {
  FACULTY_EMAIL_DOMAIN,
  squash,
  normalizeStatus,
  cleanCode,
  cleanMobile,
  cleanPersonName,
  cleanFacultyLocalPart,
  readCourseCode,
  readSubjectCode,
  readSection,
  readFirstName,
  readLastName,
  readMiddleName,
  readCourseName,
  readSubjectTitle,
  readDepartment,
  readInstructor,
  readRequiredInstructor,
  readSchedule,
  readRoom,
  readPassword,
  readNotes,
  readYears,
  readUnits,
  readMaxSlots,
  readCurrencyAmount,
  readFeeName,
  readMobile,
  readFacultyEmail,
  readStudentEmail,
}
