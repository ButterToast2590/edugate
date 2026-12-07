import assert from 'node:assert/strict'
import shared, {
  filterAndGroupSubjects,
  findScheduleConflict,
  findStudentScheduleConflict,
  findCurriculumByCourseCode,
  normalizeCourseKey,
  normalizeOfferingBatchCode,
  normalizeStatus,
  readCurrencyAmount,
  readFeeName,
  readRequiredInstructor,
  readScheduleSlots,
} from './index.mjs'

assert.strictEqual(typeof normalizeStatus, 'function')
assert.strictEqual(normalizeStatus(' active '), 'ACTIVE')
assert.strictEqual(shared.normalizeStatus('inactive'), 'INACTIVE')
assert.strictEqual(normalizeCourseKey('BSCpE-26-01'), 'BSCPE-26-01')
assert.strictEqual(
  normalizeOfferingBatchCode({ batchCode: '', section: '', sectionCode: 'bsit-101' }),
  'BSIT-101'
)
assert.strictEqual(
  normalizeOfferingBatchCode({
    batchCode: '',
    section: 'OLD-SECTION',
    sectionCode: ' bsit-101 ',
  }),
  'BSIT-101'
)
assert.strictEqual(typeof findCurriculumByCourseCode, 'function')
assert.strictEqual(typeof filterAndGroupSubjects, 'function')
assert.strictEqual(typeof findScheduleConflict, 'function')
assert.strictEqual(typeof findStudentScheduleConflict, 'function')
assert.strictEqual(
  readScheduleSlots([{ day: 'Sat', startTime: '09:00', endTime: '10:00', room: 'COM-101' }])[0].day,
  'Saturday'
)
assert.strictEqual(readRequiredInstructor('Ana Santos'), 'Ana Santos')
assert.strictEqual(readCurrencyAmount('1250.50', 'tuitionRate'), 125050)
assert.strictEqual(readFeeName('Technology fee'), 'Technology fee')

console.log('edugate-shared ESM self-check passed')
