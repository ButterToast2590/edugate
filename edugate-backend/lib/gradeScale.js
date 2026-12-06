const BEST = 1
const LOWEST_PASSING = 3
const STEP = 0.25

const REQUIRED_GRADE_OPTIONS = []
for (let g = BEST; g <= LOWEST_PASSING + 1e-9; g += STEP) {
  REQUIRED_GRADE_OPTIONS.push(Math.round(g * 100) / 100)
}

const DEFAULT_REQUIRED_GRADE = LOWEST_PASSING

const isValidRequiredGrade = (g) => typeof g === 'number' && REQUIRED_GRADE_OPTIONS.includes(g)

const STUDENT_GRADE_OPTIONS = [
  1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 5,
]

function isValidStudentGrade(grade) {
  return typeof grade === 'number' && STUDENT_GRADE_OPTIONS.includes(grade)
}

function percentageToGradePoint(percentage) {
  if (percentage >= 97.5) return 1
  if (percentage >= 94.5) return 1.25
  if (percentage >= 91.5) return 1.5
  if (percentage >= 88.5) return 1.75
  if (percentage >= 85.5) return 2
  if (percentage >= 81.5) return 2.25
  if (percentage >= 77.5) return 2.5
  if (percentage >= 75.5) return 2.75
  if (percentage >= 74.5) return 3
  return 5
}

function parseStrictNumber(value) {
  const text = String(value ?? '').trim()
  if (!text || text.includes(',')) return NaN
  return Number(text)
}

module.exports = {
  REQUIRED_GRADE_OPTIONS,
  DEFAULT_REQUIRED_GRADE,
  isValidRequiredGrade,
  STUDENT_GRADE_OPTIONS,
  isValidStudentGrade,
  percentageToGradePoint,
  parseStrictNumber,
}