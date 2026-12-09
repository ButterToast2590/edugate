export const CASHIER_CONFIRMATION_CODE_LENGTH = 12
export const STUDENT_LOOKUP_CODE_MAX_LENGTH = 128
export const MAX_CREDITED_UNITS = Number.MAX_SAFE_INTEGER

const CASHIER_CONFIRMATION_CODE_PATTERN = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/
const DECIMAL_NUMBER_PATTERN = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/
const PERCENTAGE_GRADE_PATTERN = /^(?:\d{1,3}(?:\.\d{1,2})?|\.\d{1,2})$/
const STUDENT_LOOKUP_CODE_PATTERN = /^(?:ENR-\d{4}-\d{4,}|Q-\d{8}-(?:AM|PM)-\d{3,})$/i

export function getCashierConfirmationCodeError(value) {
  const code = String(value ?? '').trim().toUpperCase()
  return CASHIER_CONFIRMATION_CODE_PATTERN.test(code)
    ? ''
    : 'Enter a valid 12-character Cashier confirmation code using letters A–Z (excluding I and O) and numbers 2–9.'
}

export function containsControlCharacters(value) {
  return Array.from(String(value ?? '')).some((character) => {
    const characterCode = character.charCodeAt(0)
    return characterCode < 32 || characterCode === 127
  })
}

export function getStudentLookupCodeError(value) {
  const code = String(value ?? '').trim()
  if (!code) return 'Enter a student enrollment number or appointment queue code.'
  if (code.length > STUDENT_LOOKUP_CODE_MAX_LENGTH) {
    return `Student reference codes must be ${STUDENT_LOOKUP_CODE_MAX_LENGTH} characters or fewer.`
  }
  if (
    !STUDENT_LOOKUP_CODE_PATTERN.test(code) ||
    /\s/.test(code) ||
    containsControlCharacters(code)
  ) {
    return 'Enter a valid enrollment number (ENR-year-number) or appointment queue code (Q-date-window-number).'
  }
  return ''
}

export function isValidPercentageGrade(value) {
  const grade = String(value ?? '').trim()
  if (!PERCENTAGE_GRADE_PATTERN.test(grade)) return false
  const numericGrade = Number(grade)
  return Number.isFinite(numericGrade) && numericGrade >= 0 && numericGrade <= 100
}

export function getCreditedUnitsError(value) {
  const unitsText = String(value ?? '').trim()
  if (!DECIMAL_NUMBER_PATTERN.test(unitsText)) {
    return 'Enter credited units as a number with up to 2 decimal places.'
  }
  const units = Number(unitsText)
  if (!Number.isFinite(units) || units < 0 || units > MAX_CREDITED_UNITS) {
    return `Credited units must be between 0 and ${MAX_CREDITED_UNITS.toLocaleString('en-US')}.`
  }
  return ''
}
