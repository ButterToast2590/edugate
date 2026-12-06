const assert = require('node:assert/strict')
const test = require('node:test')
const {
  isValidStudentGrade,
  parseStrictNumber,
  percentageToGradePoint,
} = require('./gradeScale')

test('student percentages use the same grade boundaries as the dashboard', () => {
  assert.equal(percentageToGradePoint(97.5), 1)
  assert.equal(percentageToGradePoint(74.5), 3)
  assert.equal(percentageToGradePoint(74.49), 5)
})

test('student grade validation accepts only supported grade points', () => {
  assert.equal(isValidStudentGrade(1.25), true)
  assert.equal(isValidStudentGrade(5), true)
  assert.equal(isValidStudentGrade(3.1), false)
})

test('strict grade number parsing rejects grouped or empty input', () => {
  assert.equal(parseStrictNumber('87.5'), 87.5)
  assert.equal(Number.isNaN(parseStrictNumber('1,000')), true)
  assert.equal(Number.isNaN(parseStrictNumber('  ')), true)
})
