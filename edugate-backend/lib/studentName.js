const crypto = require('crypto')

function normalizeStudentNamePart(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFKC')
    .toLowerCase()
}

function normalizeStudentName(firstName, middleName, lastName) {
  return JSON.stringify([
    normalizeStudentNamePart(firstName),
    normalizeStudentNamePart(middleName),
    normalizeStudentNamePart(lastName),
  ])
}

function studentNameKey(firstName, middleName, lastName) {
  return crypto.createHash('sha256').update(normalizeStudentName(firstName, middleName, lastName)).digest('hex')
}

module.exports = { normalizeStudentName, studentNameKey }
