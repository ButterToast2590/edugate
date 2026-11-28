const BEST = 1
const LOWEST_PASSING = 3
const STEP = 0.25

const REQUIRED_GRADE_OPTIONS = []
for (let g = BEST; g <= LOWEST_PASSING + 1e-9; g += STEP) {
  REQUIRED_GRADE_OPTIONS.push(Math.round(g * 100) / 100)
}

const DEFAULT_REQUIRED_GRADE = LOWEST_PASSING

const isValidRequiredGrade = (g) => typeof g === 'number' && REQUIRED_GRADE_OPTIONS.includes(g)

module.exports = { REQUIRED_GRADE_OPTIONS, DEFAULT_REQUIRED_GRADE, isValidRequiredGrade }