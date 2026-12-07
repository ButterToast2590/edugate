const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const {
  getTargetSubjectCodes,
  assertExpectedTargetSubjectCodes,
  getCurriculumSubjectCodeSet,
  resolveTargetSubjects,
  planOfferings,
  planPeriodReset,
  normalizeSections,
  parseArguments,
  resourceList,
  buildSampleConfig,
  writeSampleConfigFile,
  configSectionsMap,
  roomRecordMap,
  activeInstructorMap,
  configuredOfferingDetails,
  validateSchedulePlan,
  planCleanup,
  enrollmentGuardReason,
  openStatusIssue,
  executionMode,
} = require('./upsertBSITYearOneOfferings')

test('selects only exact Year 1, Semester 1 curriculum subject codes', () => {
  assert.deepEqual(
    getTargetSubjectCodes({
      items: [
        { subjectCode: 'CITE1004', year: 1, semester: 1 },
        { subjectCode: 'GEDC1002', year: '1', semester: '1' },
        { subjectCode: 'CITE1003', year: 1, semester: 2 },
        { subjectCode: 'CITE2001', year: 2, semester: 1 },
      ],
    }),
    ['CITE1004', 'GEDC1002']
  )
})

test('requires the nine expected BSIT Year 1, Semester 1 subject codes', () => {
  const expectedCodes = [
    'CITE1003',
    'CITE1004',
    'GEDC1002',
    'GEDC1008',
    'GEDC1016',
    'GEDC1041',
    'NSTP1008',
    'PHED1005',
    'STIC1002',
  ]
  assert.deepEqual(assertExpectedTargetSubjectCodes(expectedCodes), expectedCodes)
  assert.throws(
    () => assertExpectedTargetSubjectCodes([...expectedCodes.slice(1), 'GE101']),
    /differ from the expected nine/
  )
})

test('rejects duplicate curriculum subject codes after normalization', () => {
  assert.throws(
    () => getTargetSubjectCodes({
      items: [
        { subjectCode: 'CITE1004', year: 1, semester: 1 },
        { subjectCode: 'cite1004', year: 1, semester: 1 },
      ],
    }),
    /duplicate subject code/i
  )
})

test('resolves catalog aliases and requires positive units', () => {
  assert.deepEqual(
    resolveTargetSubjects(['CITE1004'], new Map([
      ['CITE1004', { id: 'legacy-id', code: 'CITE1004', units: 3, status: 'ACTIVE' }],
    ])),
    [{ subjectCode: 'CITE1004', subjectDocumentId: 'legacy-id', units: 3 }]
  )
  assert.throws(() => resolveTargetSubjects(['GE101'], new Map()), /not found/i)
  assert.throws(
    () => resolveTargetSubjects(['GE101'], new Map([
      ['GE101', { id: 'GE101', code: 'GE101', units: 0 }],
    ])),
    /valid positive units/i
  )
})

test('upserts an existing legacy-section offering instead of creating a duplicate', () => {
  const plan = planOfferings('2026-2027-S1', 'BSIT-101', ['CITE1004'], [
    {
      id: 'legacy-offering-id',
      data: { subjectCode: 'cite1004', periodKey: '2026-2027-S1', sectionCode: 'bsit-101' },
    },
  ])

  assert.deepEqual(plan, [{
    subjectCode: 'CITE1004',
    section: 'BSIT-101',
    offeringId: 'legacy-offering-id',
    action: 'update',
  }])
})

test('requires a section for apply upserts and only opens BSIT-101', () => {
  assert.throws(() => parseArguments([], true), /requires --section/i)
  assert.deepEqual(
    parseArguments(['--section', 'bsit-101', '--open-status'], true),
    {
      sections: ['BSIT-101'],
      configPath: '',
      sampleConfigPath: '',
      listResources: false,
      openStatus: true,
      cleanupUnmatched: false,
      resetPeriod: false,
    }
  )
  assert.throws(
    () => parseArguments(['--section', 'BSIT-201', '--open-status'], false),
    /only allowed with --section BSIT-101/
  )
})

test('parses distinct sections from comma, space, and repeated flags', () => {
  assert.deepEqual(normalizeSections(['BSIT-101,BSIT-102', 'bsit-103']), [
    'BSIT-101',
    'BSIT-102',
    'BSIT-103',
  ])
  assert.throws(() => normalizeSections(['BSIT-101,bsit-101']), /only once/i)
  assert.deepEqual(
    parseArguments(['--sections', 'BSIT-101,BSIT-102', '--section', 'BSIT-103'], false),
    {
      sections: ['BSIT-101', 'BSIT-102', 'BSIT-103'],
      configPath: '',
      sampleConfigPath: '',
      listResources: false,
      openStatus: false,
      cleanupUnmatched: false,
      resetPeriod: false,
    }
  )
})

test('requires config mode to target one or more sections', () => {
  assert.deepEqual(
    parseArguments(['--sections', 'BSIT-101,BSIT-102', '--config', 'assignments.json'], false),
    {
      sections: ['BSIT-101', 'BSIT-102'],
      configPath: 'assignments.json',
      sampleConfigPath: '',
      listResources: false,
      openStatus: false,
      cleanupUnmatched: false,
      resetPeriod: false,
    }
  )
  assert.throws(() => parseArguments(['--config', 'assignments.json'], false), /requires one or more/i)
  assert.throws(
    () => parseArguments(['--reset-period', '--config', 'assignments.json', '--section', 'BSIT-101'], false),
    /cannot be combined/
  )
})

test('parses resource-list and sample-config modes without enabling Firestore writes', () => {
  assert.deepEqual(parseArguments(['--list-resources'], true), {
    sections: [],
    configPath: '',
    sampleConfigPath: '',
    listResources: true,
    openStatus: false,
    cleanupUnmatched: false,
    resetPeriod: false,
  })
  assert.deepEqual(
    parseArguments([
      '--write-sample-config',
      'offering-assignments.json',
      '--sections',
      'BSIT-101,BSIT-102',
      '--list-resources',
    ], true),
    {
      sections: ['BSIT-101', 'BSIT-102'],
      configPath: '',
      sampleConfigPath: 'offering-assignments.json',
      listResources: true,
      openStatus: false,
      cleanupUnmatched: false,
      resetPeriod: false,
    }
  )
  assert.throws(
    () => parseArguments(['--write-sample-config'], false),
    /exactly one path/
  )
  assert.throws(
    () => parseArguments(['--list-resources', '--cleanup-unmatched'], false),
    /cannot be combined/
  )
})

test('resource listing returns active faculty UIDs and registered room codes', () => {
  assert.deepEqual(resourceList(
    [
      { id: 'room-1', data: { room_code: 'R101' } },
      { id: 'room-2', data: { room_code: 'R101' } },
      { id: 'R202', data: {} },
    ],
    [
      { id: 'faculty-1', data: { uid: 'uid-1', role: 'faculty', status: 'ACTIVE' } },
      { id: 'faculty-2', data: { uid: 'uid-2', role: 'faculty', status: 'INACTIVE' } },
      { id: 'admin-1', data: { uid: 'uid-3', role: 'admin', status: 'ACTIVE' } },
    ]
  ), {
    activeFacultyUids: ['uid-1'],
    registeredRoomCodes: ['R101', 'R202'],
  })
})

test('sample config uses real resources and assigns conflict-free one-hour slots', () => {
  const subjectCodes = [
    'CITE1003',
    'CITE1004',
    'GEDC1002',
    'GEDC1008',
    'GEDC1016',
    'GEDC1041',
    'NSTP1008',
    'PHED1005',
    'STIC1002',
  ]
  const roomMap = roomRecordMap([
    { id: 'room-doc-1', data: { room_code: 'R101' } },
    { id: 'room-doc-2', data: { room_code: 'R102' } },
  ])
  const instructorMap = activeInstructorMap([
    {
      id: 'faculty-1',
      data: { uid: 'faculty-1', role: 'faculty', status: 'ACTIVE', firstName: 'Alex', lastName: 'Staff' },
    },
    {
      id: 'faculty-2',
      data: { uid: 'faculty-2', role: 'faculty', status: 'ACTIVE', firstName: 'Jamie', lastName: 'Staff' },
    },
  ])
  const existingOfferings = [{
    id: 'unrelated-offering',
    data: {
      periodKey: '2026-2027-S1',
      section: 'BSIT-201',
      instructorUid: 'faculty-1',
      scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
    },
  }]

  const config = buildSampleConfig(
    ['BSIT-101', 'BSIT-102'],
    subjectCodes,
    roomMap,
    instructorMap,
    existingOfferings
  )
  const plan = planOfferings('2026-2027-S1', ['BSIT-101', 'BSIT-102'], subjectCodes, existingOfferings)
    .map((item) => {
      const assignment = config.sections[item.section][item.subjectCode]
      return {
        ...item,
        ...assignment,
        instructor: instructorMap.get(assignment.instructorUid).name,
      }
    })

  assert.equal(plan.length, 18)
  assert.deepEqual(validateSchedulePlan(plan, existingOfferings), [])
  for (const section of ['BSIT-101', 'BSIT-102']) {
    assert.deepEqual(Object.keys(config.sections[section]).sort(), [...subjectCodes].sort())
  }
  for (const item of plan) {
    assert.equal(instructorMap.has(item.instructorUid), true)
    assert.equal(roomMap.has(item.room.toUpperCase()), true)
    assert.equal(item.status, 'OPEN')
    assert.equal(item.scheduleSlots[0].endTime.slice(0, 2) - item.scheduleSlots[0].startTime.slice(0, 2), 1)
  }
})

test('sample config writer refuses overwrite and protects the backend env path', () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'edugate-offering-config-'))
  const outputPath = path.join(tempDirectory, 'offering-assignments.json')
  try {
    assert.equal(writeSampleConfigFile({ sections: {} }, outputPath), outputPath)
    assert.deepEqual(JSON.parse(fs.readFileSync(outputPath, 'utf8')), { sections: {} })
    assert.throws(
      () => writeSampleConfigFile({ sections: {} }, outputPath),
      /Refusing to overwrite existing/
    )
    assert.throws(
      () => writeSampleConfigFile({}, path.resolve(__dirname, '..', 'env')),
      /edugate-backend\/env/
    )
  } finally {
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath)
    fs.rmdirSync(tempDirectory)
  }
})

test('requires a section config for every target subject and selected section', () => {
  const subjectCodes = [
    'CITE1003',
    'CITE1004',
    'GEDC1002',
    'GEDC1008',
    'GEDC1016',
    'GEDC1041',
    'NSTP1008',
    'PHED1005',
    'STIC1002',
  ]
  const sectionEntries = Object.fromEntries(subjectCodes.map((code) => [code, {}]))
  const selected = configSectionsMap(
    { sections: { 'bsit-101': sectionEntries } },
    ['BSIT-101'],
    subjectCodes
  )
  assert.equal(selected.get('BSIT-101').size, 9)
  assert.throws(
    () => configSectionsMap({ sections: {} }, ['BSIT-101'], subjectCodes),
    /missing selected section/i
  )
  assert.throws(
    () => configSectionsMap(
      { sections: { 'BSIT-101': { ...sectionEntries, EXTRA: {} } } },
      ['BSIT-101'],
      subjectCodes
    ),
    /exactly the nine target subjects/i
  )
})

test('validates configured instructor, room, and schedule against available records', () => {
  const roomMap = roomRecordMap([
    { id: 'room-doc-1', data: { room_code: 'R101' } },
  ])
  const instructorMap = activeInstructorMap([
    {
      id: 'faculty-1',
      data: {
        uid: 'faculty-1',
        role: 'faculty',
        status: 'ACTIVE',
        firstName: 'Alex',
        lastName: 'Staff',
      },
    },
    {
      id: 'faculty-inactive',
      data: {
        uid: 'faculty-inactive',
        role: 'faculty',
        status: 'INACTIVE',
        firstName: 'Inactive',
        lastName: 'Staff',
      },
    },
  ])
  const details = configuredOfferingDetails({
    instructorUid: 'faculty-1',
    room: 'R101',
    scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00' }],
  }, roomMap, instructorMap, 'CITE1003', 'BSIT-101')

  assert.equal(details.instructor, 'Alex Staff')
  assert.equal(details.instructorUid, 'faculty-1')
  assert.equal(details.room, 'R101')
  assert.equal(details.status, 'OPEN')
  assert.deepEqual(details.scheduleSlots, [
    { day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' },
  ])
  assert.throws(
    () => configuredOfferingDetails({
      instructorUid: 'faculty-inactive',
      room: 'R101',
      scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00' }],
    }, roomMap, instructorMap, 'CITE1003', 'BSIT-101'),
    /active School Personnel/i
  )
  assert.throws(
    () => configuredOfferingDetails({
      instructorUid: 'faculty-1',
      room: 'MISSING',
      scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00' }],
    }, roomMap, instructorMap, 'CITE1003', 'BSIT-101'),
    /rooms collection/i
  )
  assert.throws(
    () => configuredOfferingDetails({
      instructorUid: 'faculty-1',
      room: 'R101',
      scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '07:30' }],
    }, roomMap, instructorMap, 'CITE1003', 'BSIT-101'),
    /at least 1 hour/i
  )
})

test('schedule validation ignores the target record and detects cross-section room conflicts', () => {
  const plan = [{
    subjectCode: 'CITE1003',
    section: 'BSIT-101',
    offeringId: 'target-offering',
    instructor: 'Alex Staff',
    instructorUid: 'faculty-1',
    scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
  }]
  const conflicts = validateSchedulePlan(plan, [
    {
      id: 'target-offering',
      data: {
        periodKey: '2026-2027-S1',
        sectionCode: 'BSIT-101',
        scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
      },
    },
    {
      id: 'other-offering',
      data: {
        periodKey: '2026-2027-S1',
        batchCode: 'BSIT-102',
        subjectCode: 'CITE1004',
        scheduleSlots: [{ day: 'Monday', startTime: '07:30', endTime: '08:30', room: 'R101' }],
      },
    },
  ])
  assert.equal(conflicts.length, 1)
  assert.deepEqual(
    {
      resourceType: conflicts[0].resourceType,
      conflictingOfferingId: conflicts[0].conflictingOfferingId,
    },
    { resourceType: 'room', conflictingOfferingId: 'other-offering' }
  )
})

test('schedule validation ignores old schedules for every offering being replaced', () => {
  const plan = [
    {
      offeringId: 'target-one',
      subjectCode: 'CITE1003',
      section: 'BSIT-101',
      scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
    },
    {
      offeringId: 'target-two',
      subjectCode: 'CITE1004',
      section: 'BSIT-101',
      scheduleSlots: [{ day: 'Monday', startTime: '08:00', endTime: '09:00', room: 'R101' }],
    },
  ]
  const existingOfferings = [
    {
      id: 'target-one',
      data: {
        periodKey: '2026-2027-S1',
        section: 'BSIT-101',
        scheduleSlots: [{ day: 'Monday', startTime: '08:00', endTime: '09:00', room: 'R101' }],
      },
    },
    {
      id: 'target-two',
      data: {
        periodKey: '2026-2027-S1',
        section: 'BSIT-101',
        scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
      },
    },
  ]

  assert.deepEqual(validateSchedulePlan(plan, existingOfferings), [])
})

test('cleanup mode is separate and does not require a section', () => {
  assert.deepEqual(
    parseArguments(['--cleanup-unmatched'], true),
    {
      sections: [],
      configPath: '',
      sampleConfigPath: '',
      listResources: false,
      openStatus: false,
      cleanupUnmatched: true,
      resetPeriod: false,
    }
  )
  assert.throws(
    () => parseArguments(['--cleanup-unmatched', '--section', 'BSIT-101'], false),
    /cannot be combined/
  )
  assert.throws(
    () => parseArguments(['--cleanup-unmatched', '--open-status'], false),
    /cannot be combined/
  )
})

test('period reset is a separate mode with no section or cleanup flags', () => {
  assert.deepEqual(
    parseArguments(['--reset-period'], true),
    {
      sections: [],
      configPath: '',
      sampleConfigPath: '',
      listResources: false,
      openStatus: false,
      cleanupUnmatched: false,
      resetPeriod: true,
    }
  )
  assert.throws(
    () => parseArguments(['--reset-period', '--section', 'BSIT-101'], false),
    /cannot be combined/
  )
})

test('period reset plans every returned offering document with its subject code', () => {
  assert.deepEqual(
    planPeriodReset([
      { id: 'offer-one', data: { subjectCode: 'CITE1003', enrolledCount: 0 } },
      { id: 'offer-two', data: { subjectCode: 'GE101' } },
    ]),
    [
      { offeringId: 'offer-one', subjectCode: 'CITE1003', enrolledCount: 0 },
      { offeringId: 'offer-two', subjectCode: 'GE101', enrolledCount: 0 },
    ]
  )
})

test('cleanup only marks unmatched BSIT offerings and protects valid BSIT-101 offers', () => {
  const subjects = new Map([
    ['CITE1004', { id: 'CITE1004', code: 'CITE1004', units: 3 }],
  ])
  const curriculumCodes = getCurriculumSubjectCodeSet({
    items: [{ subjectCode: 'CITE1004', year: 1, semester: 1 }],
  })
  const result = planCleanup([
    {
      id: 'matching-bsit-101',
      data: { subjectCode: 'CITE1004', sectionCode: 'BSIT-101', enrolledCount: 0 },
    },
    {
      id: 'legacy-bsit-101',
      data: { subjectCode: 'GE101', batchCode: 'BSIT-101', enrolledCount: 0 },
    },
    {
      id: 'other-program',
      data: { subjectCode: 'GE101', section: 'BSBA-101', enrolledCount: 0 },
    },
  ], subjects, curriculumCodes)

  assert.deepEqual(result.candidates.map((item) => item.offeringId), ['legacy-bsit-101'])
  assert.deepEqual(result.candidates[0].reasons, [
    'missing-subject-catalog-record',
    'no-bsit-curriculum-placement',
  ])
  assert.deepEqual(result.protectedMatches.map((item) => item.offeringId), ['matching-bsit-101'])
  assert.equal(result.skippedOutsideBsitSectionScope, 1)
})

test('cleanup skips nonzero counts, invalid counts, and enrollment references', () => {
  assert.equal(enrollmentGuardReason(0, false), '')
  assert.equal(enrollmentGuardReason(1, false), 'enrolled-count-is-nonzero')
  assert.equal(enrollmentGuardReason(0, true), 'enrollment-record-exists')
  assert.equal(enrollmentGuardReason('unknown', false), 'invalid-enrolled-count')
})

test('open status requires an existing offering with an instructor and valid schedule', () => {
  assert.match(
    openStatusIssue({ action: 'create' }, null),
    /create it closed/
  )
  assert.match(
    openStatusIssue({ action: 'update' }, { instructor: '', scheduleSlots: [] }),
    /Assign School Personnel/
  )
  assert.match(
    openStatusIssue(
      { action: 'update' },
      { instructor: 'Alex Staff', scheduleSlots: [] }
    ),
    /valid structured schedule/
  )
  assert.equal(
    openStatusIssue(
      { action: 'update' },
      {
        instructor: 'Alex Staff',
        scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
      }
    ),
    ''
  )
  assert.equal(
    openStatusIssue(
      {
        action: 'create',
        instructor: 'Alex Staff',
        scheduleSlots: [{ day: 'Monday', startTime: '07:00', endTime: '08:00', room: 'R101' }],
      },
      null
    ),
    ''
  )
})

test('defaults to dry-run and requires APPLY=true with DRY_RUN=false to write', () => {
  assert.deepEqual(executionMode({}), { applyRequested: false, dryRun: true })
  assert.deepEqual(executionMode({ DRY_RUN: 'false' }), { applyRequested: false, dryRun: true })
  assert.deepEqual(executionMode({ APPLY: 'true' }), { applyRequested: true, dryRun: true })
  assert.deepEqual(
    executionMode({ APPLY: 'true', DRY_RUN: 'false' }),
    { applyRequested: true, dryRun: false }
  )
  assert.deepEqual(
    executionMode({ APPLY: 'true', DRY_RUN: 'true' }),
    { applyRequested: true, dryRun: true }
  )
  assert.throws(() => executionMode({ APPLY: 'true', DRY_RUN: 'yes' }), /DRY_RUN/)
})
