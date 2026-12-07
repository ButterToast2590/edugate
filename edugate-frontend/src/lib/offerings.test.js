import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterBatchGroups,
  findOfferingCourseMapping,
  summarizeBatchSchedule,
} from './offerings.js'

const programs = [{ code: 'BSIT' }, { code: 'BS-IT' }, { code: 'BSBA' }]
const placements = [
  { courseCode: 'BSIT', subjectCode: 'IT101', year: 1, semester: 1 },
  { courseCode: 'BSBA', subjectCode: 'IT101', year: 2, semester: 2 },
]

test('a known section prefix selects its course placement for shared subjects', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-101' },
      programs,
      placements
    ),
    { courseCode: 'BSIT', curriculumPlacement: placements[0] }
  )
})

test('a hyphenated course code is matched as the longest exact section prefix', () => {
  const placement = { courseCode: 'BS-IT', subjectCode: 'IT101', year: 3, semester: 1 }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BS-IT-301' },
      programs,
      [...placements, placement]
    ),
    { courseCode: 'BS-IT', curriculumPlacement: placement }
  )
})

test('an unversioned section prefix matches a unique -26- course code', () => {
  const versionedProgram = { code: 'BSIT-26-01' }
  const versionedPlacement = {
    courseCode: 'BSIT-26-01',
    subjectCode: 'IT101',
    year: 1,
    semester: 1,
  }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-101' },
      [versionedProgram, programs[2]],
      [versionedPlacement, placements[1]]
    ),
    { courseCode: 'BSIT-26-01', curriculumPlacement: versionedPlacement }
  )
})

test('an unversioned section does not guess between multiple -26- course codes', () => {
  const versionedPrograms = [{ code: 'BSIT-26-01' }, { code: 'BSIT-26-02' }]
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-101' },
      versionedPrograms,
      []
    ),
    { courseCode: null, curriculumPlacement: null }
  )
})

test('a versioned section matches its full -26- course code before its base code', () => {
  const versionedProgram = { code: 'BSIT-26-01' }
  const versionedPlacement = {
    courseCode: 'BSIT-26-01',
    subjectCode: 'IT101',
    year: 1,
    semester: 1,
  }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'BSIT-26-01-101' },
      [...programs, versionedProgram],
      [versionedPlacement]
    ),
    { courseCode: 'BSIT-26-01', curriculumPlacement: versionedPlacement }
  )
})

test('a known course remains mapped when its subject has no unique curriculum placement', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT999', section: 'BSIT-101' },
      programs,
      []
    ),
    { courseCode: 'BSIT', curriculumPlacement: null }
  )
})

test('an unrecognized section uses a unique curriculum course', () => {
  const uniquePlacement = { courseCode: 'BSIT', subjectCode: 'IT201', year: 2, semester: 1 }
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT201', section: 'IRREG-01' },
      programs,
      [uniquePlacement]
    ),
    { courseCode: 'BSIT', curriculumPlacement: uniquePlacement }
  )
})

test('offerings with ambiguous courses and no matching section stay unmapped', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT101', section: 'IRREG-01' },
      programs,
      placements
    ),
    { courseCode: null, curriculumPlacement: null }
  )
})

test('section prefix takes precedence when its subject is only placed in another course', () => {
  assert.deepEqual(
    findOfferingCourseMapping(
      { subjectCode: 'IT201', section: 'BSBA-201' },
      programs,
      [{ courseCode: 'BSIT', subjectCode: 'IT201', year: 2, semester: 1 }]
    ),
    { courseCode: 'BSBA', curriculumPlacement: null }
  )
})

test('batch schedule summary derives daily spans, earliest start, and Saturday presence', () => {
  assert.deepEqual(
    summarizeBatchSchedule([
      {
        scheduleSlots: [
          { day: 'Tuesday', startTime: '10:30', endTime: '11:30', room: 'R101' },
          { day: 'Mon', startTime: '8:00 AM', endTime: '10:00 AM', room: 'R102' },
          { day: 'SAT', startTime: '13:00', endTime: '14:00', room: 'R103' },
          { day: '', startTime: '09:00', endTime: '10:00', room: 'R104' },
        ],
      },
    ]),
    {
      earliestStartMinutes: 480,
      earliestStartLabel: '8:00 AM',
      latestEndMinutes: 840,
      hasSaturday: true,
      dailySpans: [
        { day: 'Monday', startMinutes: 480, endMinutes: 600 },
        { day: 'Tuesday', startMinutes: 630, endMinutes: 690 },
        { day: 'Saturday', startMinutes: 780, endMinutes: 840 },
      ],
      dailySpanLabel: 'Mon 8:00 AM–10:00 AM · Tue 10:30 AM–11:30 AM · Sat 1:00 PM–2:00 PM',
    }
  )
})

test('batch filters distinguish morning, afternoon, and Saturday schedules and sort by start', () => {
  const groups = [
    { batchCode: 'BSIT-103', earliestStartMinutes: 13 * 60, hasSaturday: true },
    { batchCode: 'BSIT-101', earliestStartMinutes: 8 * 60, hasSaturday: false },
    { batchCode: 'BSIT-104', earliestStartMinutes: null, hasSaturday: false },
    { batchCode: 'BSIT-102', earliestStartMinutes: 10 * 60, hasSaturday: true },
  ]

  assert.deepEqual(
    filterBatchGroups(groups, 'morning', 'without-saturday').map((group) => group.batchCode),
    ['BSIT-101']
  )
  assert.deepEqual(
    filterBatchGroups(groups, 'afternoon', 'with-saturday').map((group) => group.batchCode),
    ['BSIT-103']
  )
  assert.deepEqual(
    filterBatchGroups(groups).map((group) => group.batchCode),
    ['BSIT-101', 'BSIT-102', 'BSIT-103', 'BSIT-104']
  )
})
