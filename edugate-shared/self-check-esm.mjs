import assert from 'node:assert/strict'
import shared, {
  filterAndGroupSubjects,
  findScheduleConflict,
  findCurriculumByCourseCode,
  normalizeCourseKey,
  normalizeStatus,
  readRequiredInstructor,
  readScheduleSlots,
} from './index.mjs'

assert.strictEqual(typeof normalizeStatus, 'function')
assert.strictEqual(normalizeStatus(' active '), 'ACTIVE')
assert.strictEqual(shared.normalizeStatus('inactive'), 'INACTIVE')
assert.strictEqual(normalizeCourseKey('BSCpE-26-01'), 'BSCPE-26-01')
assert.strictEqual(typeof findCurriculumByCourseCode, 'function')
assert.strictEqual(typeof filterAndGroupSubjects, 'function')
assert.strictEqual(typeof findScheduleConflict, 'function')
assert.strictEqual(
  readScheduleSlots([{ day: 'Sat', startTime: '09:00', endTime: '10:00', room: 'COM-101' }])[0].day,
  'Saturday'
)
assert.strictEqual(readRequiredInstructor('Ana Santos'), 'Ana Santos')

console.log('edugate-shared ESM self-check passed')
