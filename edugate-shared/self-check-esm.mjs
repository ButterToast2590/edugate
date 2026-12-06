import assert from 'node:assert/strict'
import shared, {
  filterAndGroupSubjects,
  findCurriculumByCourseCode,
  normalizeCourseKey,
  normalizeStatus,
} from './index.mjs'

assert.strictEqual(typeof normalizeStatus, 'function')
assert.strictEqual(normalizeStatus(' active '), 'ACTIVE')
assert.strictEqual(shared.normalizeStatus('inactive'), 'INACTIVE')
assert.strictEqual(normalizeCourseKey('BSCpE-26-01'), 'BSCPE-26-01')
assert.strictEqual(typeof findCurriculumByCourseCode, 'function')
assert.strictEqual(typeof filterAndGroupSubjects, 'function')

console.log('edugate-shared ESM self-check passed')
