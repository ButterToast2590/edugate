const fs = require('node:fs')
const path = require('node:path')
const { initializeApp, cert } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const {
  findScheduleConflict,
  formatRoomSummary,
  formatScheduleSummary,
  normalizeStatus,
  normalizeCourseKey,
  normalizeOfferingBatchCode,
  readRequiredInstructor,
  readScheduleSlots,
  readSection,
} = require('edugate-shared')
const {
  canonicalSubjectCode,
  readSubjectUnits,
  subjectRecordMap,
} = require('../lib/courseRecordLookup')

const PERIOD_KEY = '2026-2027-S1'
const CURRICULUM_ID = 'BSIT-26-01'
const YEAR = 1
const SEMESTER = 1
const TARGET_SECTION = 'BSIT-101'
const EXPECTED_TARGET_SUBJECT_CODES = [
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

function getTargetSubjectCodes(curriculum) {
  if (!curriculum || !Array.isArray(curriculum.items)) {
    throw new Error(`Curriculum ${CURRICULUM_ID} must contain a top-level items array.`)
  }

  const codes = curriculum.items
    .filter((item) => item && Number(item.year) === YEAR && Number(item.semester) === SEMESTER)
    .map((item) => String(item.subjectCode ?? '').trim())

  if (codes.length === 0) {
    throw new Error(`Curriculum ${CURRICULUM_ID} has no Year ${YEAR}, Semester ${SEMESTER} subjects.`)
  }

  const seen = new Set()
  for (const code of codes) {
    const key = normalizeCourseKey(code)
    if (!key) throw new Error('A target curriculum placement has an empty subjectCode.')
    if (seen.has(key)) throw new Error(`Curriculum contains duplicate subject code ${code}.`)
    seen.add(key)
  }

  return codes
}

function assertExpectedTargetSubjectCodes(subjectCodes) {
  const actual = new Set(subjectCodes.map(normalizeCourseKey))
  const expected = new Set(EXPECTED_TARGET_SUBJECT_CODES.map(normalizeCourseKey))
  const missing = EXPECTED_TARGET_SUBJECT_CODES.filter((code) => !actual.has(normalizeCourseKey(code)))
  const unexpected = subjectCodes.filter((code) => !expected.has(normalizeCourseKey(code)))
  if (missing.length > 0 || unexpected.length > 0 || actual.size !== expected.size) {
    throw new Error(
      `BSIT Year 1, Semester 1 curriculum codes differ from the expected nine. Missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.join(', ') || 'none'}.`
    )
  }
  return subjectCodes
}

function resolveTargetSubjects(subjectCodes, subjects) {
  const targets = []
  const errors = []
  for (const subjectCode of subjectCodes) {
    const record = subjects.get(normalizeCourseKey(subjectCode))
    if (!record) {
      errors.push(`Subject ${subjectCode} was not found by document ID, code, or subjectCode.`)
      continue
    }

    const units = readSubjectUnits(record)
    if (units === null) {
      errors.push(`Subject ${subjectCode} has no valid positive units value.`)
      continue
    }
    if (String(record.status || 'ACTIVE').trim().toUpperCase() === 'INACTIVE') {
      errors.push(`Subject ${subjectCode} is inactive.`)
      continue
    }

    targets.push({
      subjectCode,
      subjectDocumentId: record.id,
      units,
    })
  }
  if (errors.length > 0) throw new Error(errors.join('\n'))
  return targets
}

function getCurriculumSubjectCodeSet(curriculum) {
  if (!curriculum || !Array.isArray(curriculum.items) || curriculum.items.length === 0) {
    throw new Error(`Curriculum ${CURRICULUM_ID} must contain curriculum placements.`)
  }

  const codes = new Set()
  for (const item of curriculum.items) {
    const key = normalizeCourseKey(item?.subjectCode)
    if (!key) throw new Error(`Curriculum ${CURRICULUM_ID} contains a placement without a subjectCode.`)
    codes.add(key)
  }
  return codes
}

function offeringDocumentId(periodKey, subjectCode, section) {
  return `${periodKey}__${subjectCode}__${section}`.replace(/[^A-Za-z0-9_-]/g, '_')
}

function planOfferings(periodKey, section, subjectCodes, existingOfferings) {
  const sections = Array.isArray(section) ? section : [section]
  return sections.flatMap((sectionCode) => subjectCodes.map((subjectCode) => {
    const matching = existingOfferings.filter((offering) =>
      normalizeCourseKey(offering.data.subjectCode) === normalizeCourseKey(subjectCode) &&
      normalizeOfferingBatchCode(offering.data) === normalizeCourseKey(sectionCode)
    )
    if (matching.length > 1) {
      throw new Error(`Multiple existing offerings match ${subjectCode} in section ${sectionCode}.`)
    }

    const expectedId = offeringDocumentId(periodKey, subjectCode, sectionCode)
    const idCollision = existingOfferings.find((offering) => offering.id === expectedId)
    if (idCollision && matching.length === 0) {
      throw new Error(`Offering document ${expectedId} exists but does not match the requested subject and section.`)
    }

    return {
      subjectCode,
      section: sectionCode,
      offeringId: matching[0]?.id || expectedId,
      action: matching.length > 0 ? 'update' : 'create',
    }
  }))
}

function normalizeSections(rawSections) {
  const sectionInputs = rawSections.flatMap((value) => String(value).split(','))
  if (sectionInputs.some((value) => !value.trim())) {
    throw new Error('Provide non-empty section codes separated by commas or spaces.')
  }
  const sections = sectionInputs.map(readSection)
  const unique = new Set(sections.map(normalizeCourseKey))
  if (unique.size !== sections.length) {
    throw new Error('Each section may be provided only once.')
  }
  return sections
}

function parseArguments(argv, requireApplySection) {
  const rawSections = []
  let configPath = ''
  let sampleConfigPath = ''
  let listResources = false
  let openStatus = false
  let cleanupUnmatched = false
  let resetPeriod = false

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--section') {
      if (!argv[index + 1] || argv[index + 1].startsWith('--')) {
        throw new Error('Provide a value for --section.')
      }
      rawSections.push(argv[index + 1])
      index += 1
    } else if (argument === '--sections') {
      let foundSection = false
      while (argv[index + 1] && !argv[index + 1].startsWith('--')) {
        rawSections.push(argv[index + 1])
        index += 1
        foundSection = true
      }
      if (!foundSection) throw new Error('Provide at least one value for --sections.')
    } else if (argument.startsWith('--sections=')) {
      rawSections.push(argument.slice('--sections='.length))
    } else if (argument.startsWith('--section=')) {
      rawSections.push(argument.slice('--section='.length))
    } else if (argument === '--config') {
      if (configPath || !argv[index + 1] || argv[index + 1].startsWith('--')) {
        throw new Error('Provide exactly one path for --config.')
      }
      configPath = argv[index + 1]
      index += 1
    } else if (argument === '--write-sample-config') {
      if (sampleConfigPath || !argv[index + 1] || argv[index + 1].startsWith('--')) {
        throw new Error('Provide exactly one path for --write-sample-config.')
      }
      sampleConfigPath = argv[index + 1]
      index += 1
    } else if (argument === '--list-resources') {
      if (listResources) throw new Error('Provide --list-resources only once.')
      listResources = true
    } else if (argument === '--open-status') {
      if (openStatus) throw new Error('Provide --open-status only once.')
      openStatus = true
    } else if (argument === '--cleanup-unmatched') {
      if (cleanupUnmatched) throw new Error('Provide --cleanup-unmatched only once.')
      cleanupUnmatched = true
    } else if (argument === '--reset-period') {
      if (resetPeriod) throw new Error('Provide --reset-period only once.')
      resetPeriod = true
    } else {
      throw new Error(`Unknown argument: ${argument}`)
    }
  }

  const sections = normalizeSections(rawSections)
  const resourceMode = listResources || Boolean(sampleConfigPath)
  if (resetPeriod && (sections.length > 0 || configPath || openStatus || cleanupUnmatched)) {
    throw new Error('--reset-period cannot be combined with section, config, status, or cleanup options.')
  }
  if (cleanupUnmatched && (openStatus || sections.length > 0 || configPath)) {
    throw new Error('--cleanup-unmatched cannot be combined with section, config, or status options.')
  }

  if (configPath && sections.length === 0) {
    throw new Error('--config requires one or more --section/--sections values.')
  }
  if (resourceMode && (configPath || openStatus || cleanupUnmatched || resetPeriod)) {
    throw new Error('Resource listing and sample-config options cannot be combined with config, status, cleanup, or reset options.')
  }
  if (listResources && !sampleConfigPath && sections.length > 0) {
    throw new Error('--list-resources cannot be combined with section options unless writing a sample config.')
  }
  if (requireApplySection && !cleanupUnmatched && !resetPeriod && !resourceMode && sections.length === 0) {
    throw new Error('APPLY=true requires --section or --sections.')
  }
  if (openStatus && (sections.length !== 1 || sections[0] !== TARGET_SECTION)) {
    throw new Error(`--open-status is only allowed with --section ${TARGET_SECTION}.`)
  }

  return {
    sections,
    configPath,
    sampleConfigPath,
    listResources,
    openStatus,
    cleanupUnmatched,
    resetPeriod,
  }
}

function readConfigFile(configPath) {
  const resolvedPath = path.resolve(configPath)
  let config
  try {
    config = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'))
  } catch (error) {
    throw new Error(`Could not read JSON configuration at ${resolvedPath}: ${error.message}`)
  }
  if (!config || !config.sections || typeof config.sections !== 'object' || Array.isArray(config.sections)) {
    throw new Error('Config must contain a sections object keyed by section code.')
  }
  return config
}

function configSectionsMap(config, sections, subjectCodes) {
  const configuredSections = new Map()
  for (const [rawSection, subjectEntries] of Object.entries(config.sections)) {
    const section = readSection(rawSection)
    const sectionKey = normalizeCourseKey(section)
    if (configuredSections.has(sectionKey)) {
      throw new Error(`Config contains duplicate section ${section}.`)
    }
    if (!subjectEntries || typeof subjectEntries !== 'object' || Array.isArray(subjectEntries)) {
      throw new Error(`Config section ${section} must be an object keyed by subject code.`)
    }
    const entries = new Map()
    for (const [subjectCode, entry] of Object.entries(subjectEntries)) {
      const key = normalizeCourseKey(subjectCode)
      if (!key || entries.has(key)) {
        throw new Error(`Config section ${section} has an empty or duplicate subject code.`)
      }
      entries.set(key, entry)
    }
    configuredSections.set(sectionKey, entries)
  }

  const expectedCodes = new Set(subjectCodes.map(normalizeCourseKey))
  const selectedSections = new Map()
  for (const section of sections) {
    const key = normalizeCourseKey(section)
    const entries = configuredSections.get(key)
    if (!entries) throw new Error(`Config is missing selected section ${section}.`)
    const missing = subjectCodes.filter((code) => !entries.has(normalizeCourseKey(code)))
    const extra = [...entries.keys()].filter((code) => !expectedCodes.has(code))
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        `Config section ${section} must contain exactly the nine target subjects. Missing: ${missing.join(', ') || 'none'}; unexpected: ${extra.join(', ') || 'none'}.`
      )
    }
    selectedSections.set(key, entries)
  }
  return selectedSections
}

function roomRecordMap(records) {
  const rooms = new Map()
  for (const record of records) {
    const roomCode = String(record.data.room_code ?? '').trim() || record.id
    const room = { id: record.id, roomCode }
    for (const alias of [record.id, roomCode]) {
      const key = String(alias).trim().toUpperCase()
      if (!key) continue
      const existing = rooms.get(key)
      if (existing && existing.id !== record.id) {
        throw new Error(`Multiple room records match ${alias}.`)
      }
      rooms.set(key, room)
    }
  }
  return rooms
}

function activeInstructorMap(records) {
  const instructors = new Map()
  for (const record of records) {
    const data = record.data
    if (data.role !== 'faculty' || normalizeStatus(data.status) !== 'ACTIVE') continue
    const uid = String(data.uid || record.id).trim()
    if (!uid) continue
    const name = [data.firstName, data.lastName].filter(Boolean).join(' ').trim()
    instructors.set(uid, {
      uid,
      name: name || String(data.email || '').trim(),
      email: String(data.email || '').trim(),
    })
  }
  return instructors
}

function resourceList(roomRecords, facultyRecords) {
  const instructors = activeInstructorMap(facultyRecords)
  const roomCodes = new Set(roomRecords.map((record) =>
    String(record.data.room_code ?? '').trim() || record.id
  ))
  return {
    activeFacultyUids: [...instructors.keys()].sort((first, second) => first.localeCompare(second)),
    registeredRoomCodes: [...roomCodes].filter(Boolean).sort((first, second) =>
      first.localeCompare(second)
    ),
  }
}

function buildSampleConfig(sections, subjectCodes, roomMap, instructorMap, existingOfferings) {
  if (roomMap.size === 0) {
    throw new Error('Cannot create a sample config because there are no registered rooms.')
  }
  if (instructorMap.size === 0) {
    throw new Error('Cannot create a sample config because there are no active faculty accounts.')
  }

  const rooms = [...new Map([...roomMap.values()].map((room) => [room.id, room])).values()]
    .sort((first, second) => first.roomCode.localeCompare(second.roomCode))
  const instructors = [...instructorMap.values()]
    .sort((first, second) => first.uid.localeCompare(second.uid))
  const offeringPlan = planOfferings(PERIOD_KEY, sections, subjectCodes, existingOfferings)
  const targetIds = new Set(offeringPlan.map((item) => item.offeringId))
  const scheduled = existingOfferings
    .filter((offering) => !targetIds.has(offering.id))
    .map((offering) => ({
      ...offering.data,
      id: offering.id,
      section: normalizeOfferingBatchCode(offering.data),
    }))
  const candidateSlots = []
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
    for (let hour = 7; hour < 19; hour += 1) {
      candidateSlots.push({
        day,
        startTime: `${String(hour).padStart(2, '0')}:00`,
        endTime: `${String(hour + 1).padStart(2, '0')}:00`,
      })
    }
  }

  const config = { sections: {} }
  for (const item of offeringPlan) {
    let assignment = null
    for (const slot of candidateSlots) {
      for (const room of rooms) {
        for (const instructor of instructors) {
          const candidate = {
            ...item,
            periodKey: PERIOD_KEY,
            id: item.offeringId,
            instructor: instructor.name,
            instructorUid: instructor.uid,
            scheduleSlots: [{ ...slot, room: room.roomCode }],
          }
          if (findScheduleConflict(candidate, scheduled)) continue
          assignment = {
            instructorUid: instructor.uid,
            room: room.roomCode,
            scheduleSlots: [{ ...slot, room: room.roomCode }],
            status: 'OPEN',
          }
          scheduled.push(candidate)
          break
        }
        if (assignment) break
      }
      if (assignment) break
    }

    if (!assignment) {
      throw new Error(
        `Could not find a conflict-free one-hour slot, room, and instructor for ${item.subjectCode} in ${item.section}.`
      )
    }
    if (!config.sections[item.section]) config.sections[item.section] = {}
    config.sections[item.section][item.subjectCode] = assignment
  }
  return config
}

function writeSampleConfigFile(config, outputPath) {
  const resolvedPath = path.resolve(outputPath)
  const protectedEnvPath = path.resolve(__dirname, '..', 'env')
  if (resolvedPath.toLowerCase() === protectedEnvPath.toLowerCase()) {
    throw new Error('Refusing to write the sample config to edugate-backend/env.')
  }
  try {
    fs.writeFileSync(resolvedPath, `${JSON.stringify(config, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    })
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(`Refusing to overwrite existing sample config: ${resolvedPath}`)
    }
    throw new Error(`Could not write sample config to ${resolvedPath}: ${error.message}`)
  }
  return resolvedPath
}

function configuredOfferingDetails(entry, roomMap, instructorMap, subjectCode, section) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`Config for ${subjectCode} in ${section} must be an object.`)
  }
  const instructorUid = String(entry.instructorUid ?? '').trim()
  const instructor = instructorMap.get(instructorUid)
  if (!instructor) {
    throw new Error(`Config instructorUid for ${subjectCode} in ${section} must identify active School Personnel.`)
  }
  const instructorName = readRequiredInstructor(instructor.name)
  if (!Array.isArray(entry.scheduleSlots) || entry.scheduleSlots.length === 0) {
    throw new Error(`Config for ${subjectCode} in ${section} must include scheduleSlots.`)
  }

  const defaultRoom = String(entry.room ?? '').trim()
  const slotsWithRoom = entry.scheduleSlots.map((slot) => ({
    ...slot,
    room: String(slot?.room ?? '').trim() || defaultRoom,
  }))
  const validatedSlots = readScheduleSlots(slotsWithRoom, { required: true })
  const scheduleSlots = validatedSlots.map((slot) => {
    const room = roomMap.get(String(slot.room).trim().toUpperCase())
    if (!room) {
      throw new Error(`Room ${slot.room} for ${subjectCode} in ${section} was not found in the rooms collection.`)
    }
    return { ...slot, room: room.roomCode }
  })

  const status = normalizeStatus(entry.status, 'OPEN')
  if (!['OPEN', 'CLOSED'].includes(status)) {
    throw new Error(`Config status for ${subjectCode} in ${section} must be OPEN or CLOSED.`)
  }

  return {
    instructor: instructorName,
    instructorUid,
    scheduleSlots: readScheduleSlots(scheduleSlots, { required: true }),
    schedule: formatScheduleSummary(scheduleSlots),
    room: formatRoomSummary(scheduleSlots),
    status,
  }
}

function validateSchedulePlan(plan, existingOfferings) {
  const targetIds = new Set(plan.map((item) => item.offeringId))
  const scheduled = existingOfferings
    .filter((offering) => !targetIds.has(offering.id))
    .map((offering) => ({
      ...offering.data,
      id: offering.id,
      section: normalizeOfferingBatchCode(offering.data),
    }))
  const conflicts = []
  for (const item of plan) {
    if (!Array.isArray(item.scheduleSlots)) continue
    const candidate = {
      ...item,
      periodKey: PERIOD_KEY,
      id: item.offeringId,
      section: item.section,
    }
    const conflict = findScheduleConflict(candidate, scheduled)
    if (conflict) {
      conflicts.push({
        subjectCode: item.subjectCode,
        section: item.section,
        resourceType: conflict.resourceType,
        resourceLabel: conflict.resourceLabel,
        day: conflict.day,
        startTime: conflict.startTime,
        endTime: conflict.endTime,
        conflictingOfferingId: conflict.conflictingOffering.id,
        conflictingSubjectCode: conflict.conflictingOffering.subjectCode || '',
      })
    }
    scheduled.push(candidate)
  }
  return conflicts
}

function isBsitSection(offering) {
  return normalizeOfferingBatchCode(offering).startsWith('BSIT-')
}

function cleanupReasonCodes(offering, subjectMap, curriculumCodes) {
  const rawCode = String(offering.subjectCode ?? '').trim()
  const key = normalizeCourseKey(rawCode)
  const subject = subjectMap.get(key)
  const canonicalCode = subject
    ? canonicalSubjectCode(subjectMap, rawCode)
    : key
  const reasons = []
  if (!subject) reasons.push('missing-subject-catalog-record')
  if (!curriculumCodes.has(canonicalCode)) reasons.push('no-bsit-curriculum-placement')
  return reasons
}

function planCleanup(periodOfferings, subjectMap, curriculumCodes) {
  const candidates = []
  const protectedMatches = []
  let skippedOutsideBsitSectionScope = 0

  for (const offering of periodOfferings) {
    const section = normalizeOfferingBatchCode(offering.data)
    if (!section.startsWith('BSIT-')) {
      skippedOutsideBsitSectionScope += 1
      continue
    }

    const reasons = cleanupReasonCodes(offering.data, subjectMap, curriculumCodes)
    const item = {
      offeringId: offering.id,
      subjectCode: String(offering.data.subjectCode ?? ''),
      section,
      enrolledCount: offering.data.enrolledCount ?? 0,
      reasons,
    }
    if (reasons.length > 0) {
      candidates.push(item)
    } else {
      protectedMatches.push(item)
    }
  }

  return { candidates, protectedMatches, skippedOutsideBsitSectionScope }
}

function planPeriodReset(periodOfferings) {
  return periodOfferings.map((offering) => ({
    offeringId: offering.id,
    subjectCode: String(offering.data.subjectCode ?? ''),
    enrolledCount: offering.data.enrolledCount ?? 0,
  }))
}

function enrollmentGuardReason(enrolledCount, enrollmentRecordsFound) {
  const count = enrolledCount === undefined || enrolledCount === null ? 0 : Number(enrolledCount)
  if (!Number.isFinite(count) || count < 0) return 'invalid-enrolled-count'
  if (count > 0) return 'enrolled-count-is-nonzero'
  if (enrollmentRecordsFound) return 'enrollment-record-exists'
  return ''
}

function openStatusIssue(planItem, offering) {
  if (
    planItem.action === 'create' &&
    !Array.isArray(planItem.scheduleSlots)
  ) {
    return 'No existing offering is available to open; create it closed and complete it in Admin first.'
  }
  const details = offering || planItem
  if (!details) {
    return 'No existing offering is available to open; create it closed and complete it in Admin first.'
  }
  if (!String(details.instructor ?? '').trim()) {
    return 'Assign School Personnel before opening this offering.'
  }
  try {
    readScheduleSlots(details.scheduleSlots, { required: true })
  } catch (error) {
    return `Add a valid structured schedule before opening this offering: ${error.message}`
  }
  return ''
}

function periodLabelOf(period) {
  const semesterName = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
  return `${period.academicYear}, ${semesterName[Number(period.semester)] || `semester ${period.semester}`}`
}

function executionMode(environment) {
  const applyRequested = environment.APPLY === 'true'
  const dryRunSetting = environment.DRY_RUN
  if (dryRunSetting !== undefined && !['true', 'false'].includes(dryRunSetting)) {
    throw new Error('DRY_RUN must be either true or false.')
  }
  return {
    applyRequested,
    dryRun: !applyRequested || dryRunSetting !== 'false',
  }
}

async function main() {
  const { applyRequested, dryRun } = executionMode(process.env)
  const {
    sections,
    configPath,
    sampleConfigPath,
    listResources,
    openStatus,
    cleanupUnmatched,
    resetPeriod,
  } = parseArguments(
    process.argv.slice(2),
    applyRequested && !dryRun
  )

  const serviceAccount = require('../serviceAccountKey.json')
  initializeApp({ credential: cert(serviceAccount) })
  const db = getFirestore()

  let roomRecords = []
  let facultyRecords = []
  if (listResources || sampleConfigPath) {
    const [roomsSnapshot, facultySnapshot] = await Promise.all([
      db.collection('rooms').get(),
      db.collection('users').where('role', '==', 'faculty').get(),
    ])
    roomRecords = roomsSnapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }))
    facultyRecords = facultySnapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }))
    if (listResources) {
      console.log(JSON.stringify({
        operation: 'list-resources',
        ...resourceList(roomRecords, facultyRecords),
      }, null, 2))
    }
    if (!sampleConfigPath) return
  }

  const periodSnapshot = await db.collection('academicPeriods').doc(PERIOD_KEY).get()
  if (!periodSnapshot.exists) throw new Error(`Academic period ${PERIOD_KEY} was not found.`)

  const period = periodSnapshot.data()
  if (String(period.academicYear || '').trim() !== '2026-2027' || Number(period.semester) !== 1) {
    throw new Error(`Academic period ${PERIOD_KEY} has unexpected academicYear or semester values.`)
  }

  if (resetPeriod) {
    const periodOfferings = (await db
      .collection('offerings')
      .where('periodKey', '==', PERIOD_KEY)
      .get()).docs.map((doc) => ({ id: doc.id, data: doc.data() }))
    const candidates = await Promise.all(planPeriodReset(periodOfferings).map(async (candidate) => {
      const enrollmentSnapshot = await db
        .collection('enrollments')
        .where('offeringId', '==', candidate.offeringId)
        .limit(1)
        .get()
      const skipReason = enrollmentGuardReason(
        candidate.enrolledCount,
        !enrollmentSnapshot.empty
      )
      return {
        ...candidate,
        enrollmentRecordsFound: !enrollmentSnapshot.empty,
        action: skipReason ? 'skip' : 'would-delete',
        skipReason: skipReason || null,
      }
    }))

    console.log(JSON.stringify({
      mode: dryRun ? 'DRY_RUN' : 'APPLY',
      operation: 'reset-period-offerings',
      periodKey: PERIOD_KEY,
      offeringCollectionOnly: true,
      wouldDelete: candidates
        .filter((candidate) => candidate.action === 'would-delete')
        .map(({ offeringId, subjectCode }) => ({ offeringId, subjectCode })),
      skipped: candidates
        .filter((candidate) => candidate.action === 'skip')
        .map(({ offeringId, subjectCode, enrolledCount, enrollmentRecordsFound, skipReason }) => ({
          offeringId,
          subjectCode,
          enrolledCount,
          enrollmentRecordsFound,
          skipReason,
        })),
    }, null, 2))

    if (dryRun) return

    const outcomes = []
    for (const candidate of candidates) {
      if (candidate.action !== 'would-delete') continue
      const outcome = await db.runTransaction(async (transaction) => {
        const offeringRef = db.collection('offerings').doc(candidate.offeringId)
        const [offeringSnapshot, enrollmentSnapshot] = await Promise.all([
          transaction.get(offeringRef),
          transaction.get(
            db.collection('enrollments')
              .where('offeringId', '==', candidate.offeringId)
              .limit(1)
          ),
        ])
        if (!offeringSnapshot.exists) return 'already-missing'
        if (offeringSnapshot.data().periodKey !== PERIOD_KEY) return 'period-changed; skipped'

        const skipReason = enrollmentGuardReason(
          offeringSnapshot.data().enrolledCount,
          !enrollmentSnapshot.empty
        )
        if (skipReason) return `${skipReason}; skipped`

        transaction.delete(offeringRef)
        return 'deleted'
      })
      outcomes.push({ offeringId: candidate.offeringId, subjectCode: candidate.subjectCode, outcome })
    }
    console.log(JSON.stringify({ resetOutcomes: outcomes }, null, 2))
    return
  }

  const [curriculumSnapshot, subjectsSnapshot] = await Promise.all([
    db.collection('curricula').doc(CURRICULUM_ID).get(),
    db.collection('subjects').get(),
  ])
  if (!curriculumSnapshot.exists) throw new Error(`Curriculum ${CURRICULUM_ID} was not found.`)

  const curriculum = curriculumSnapshot.data()
  const subjectMap = subjectRecordMap(subjectsSnapshot)
  if (sampleConfigPath) {
    const subjectCodes = assertExpectedTargetSubjectCodes(getTargetSubjectCodes(curriculum))
    resolveTargetSubjects(subjectCodes, subjectMap)
    const sampleSections = sections.length > 0 ? sections : [TARGET_SECTION]
    const existingOfferings = (await db
      .collection('offerings')
      .where('periodKey', '==', PERIOD_KEY)
      .get()).docs.map((doc) => ({ id: doc.id, data: doc.data() }))
    const config = buildSampleConfig(
      sampleSections,
      subjectCodes,
      roomRecordMap(roomRecords),
      activeInstructorMap(facultyRecords),
      existingOfferings
    )
    const outputPath = writeSampleConfigFile(config, sampleConfigPath)
    console.log(JSON.stringify({
      operation: 'write-sample-config',
      firestoreWrites: false,
      periodKey: PERIOD_KEY,
      sections: sampleSections,
      outputPath,
      config,
    }, null, 2))
    return
  }

  if (cleanupUnmatched) {
    const curriculumCodes = getCurriculumSubjectCodeSet(curriculum)
    const periodOfferings = (await db
      .collection('offerings')
      .where('periodKey', '==', PERIOD_KEY)
      .get()).docs.map((doc) => ({ id: doc.id, data: doc.data() }))
    const cleanupPlan = planCleanup(periodOfferings, subjectMap, curriculumCodes)
    const candidates = await Promise.all(cleanupPlan.candidates.map(async (candidate) => {
      const enrollmentSnapshot = await db
        .collection('enrollments')
        .where('offeringId', '==', candidate.offeringId)
        .limit(1)
        .get()
      const skipReason = enrollmentGuardReason(
        candidate.enrolledCount,
        !enrollmentSnapshot.empty
      )
      return {
        ...candidate,
        enrollmentRecordsFound: !enrollmentSnapshot.empty,
        action: skipReason ? 'skip' : 'would-delete',
        skipReason: skipReason || null,
      }
    }))

    console.log(JSON.stringify({
      mode: dryRun ? 'DRY_RUN' : 'APPLY',
      operation: 'cleanup-unmatched',
      periodKey: PERIOD_KEY,
      curriculumId: CURRICULUM_ID,
      sectionScope: 'BSIT-*',
      candidateCount: candidates.length,
      candidates,
      protectedMatchingBsit101: cleanupPlan.protectedMatches.filter(
        (item) => item.section === TARGET_SECTION
      ),
      protectedMatchingOtherBsitSections: cleanupPlan.protectedMatches.filter(
        (item) => item.section !== TARGET_SECTION
      ),
      skippedOutsideBsitSectionScope: cleanupPlan.skippedOutsideBsitSectionScope,
    }, null, 2))

    if (dryRun) return

    const outcomes = []
    for (const candidate of candidates) {
      if (candidate.action !== 'would-delete') continue
      const outcome = await db.runTransaction(async (transaction) => {
        const offeringRef = db.collection('offerings').doc(candidate.offeringId)
        const [offeringSnapshot, enrollmentSnapshot] = await Promise.all([
          transaction.get(offeringRef),
          transaction.get(
            db.collection('enrollments')
              .where('offeringId', '==', candidate.offeringId)
              .limit(1)
          ),
        ])
        if (!offeringSnapshot.exists) return 'already-missing'

        const current = offeringSnapshot.data()
        if (current.periodKey !== PERIOD_KEY || !isBsitSection(current)) {
          return 'scope-changed; skipped'
        }
        const currentReasons = cleanupReasonCodes(current, subjectMap, curriculumCodes)
        if (currentReasons.length === 0) return 'now-matches-curriculum; skipped'
        const guardReason = enrollmentGuardReason(
          current.enrolledCount,
          !enrollmentSnapshot.empty
        )
        if (guardReason) return `${guardReason}; skipped`

        transaction.delete(offeringRef)
        return 'deleted'
      })
      outcomes.push({ offeringId: candidate.offeringId, subjectCode: candidate.subjectCode, outcome })
    }
    console.log(JSON.stringify({ cleanupOutcomes: outcomes }, null, 2))
    return
  }

  const subjectCodes = assertExpectedTargetSubjectCodes(getTargetSubjectCodes(curriculum))
  const targets = resolveTargetSubjects(subjectCodes, subjectMap)
  const config = configPath ? readConfigFile(configPath) : null
  const existingOfferings = sections.length > 0
    ? (await db.collection('offerings').where('periodKey', '==', PERIOD_KEY).get()).docs.map((doc) => ({
        id: doc.id,
        data: doc.data(),
      }))
    : []
  const plan = sections.length > 0
    ? planOfferings(PERIOD_KEY, sections, subjectCodes, existingOfferings)
    : targets.map((target) => ({
        subjectCode: target.subjectCode,
        subjectDocumentId: target.subjectDocumentId,
        units: target.units,
        action: 'inspect-only; pass --section/--sections to preview offering documents',
      }))

  if (sections.length > 0) {
    const targetByCode = new Map(
      targets.map((target) => [normalizeCourseKey(target.subjectCode), target])
    )
    let selectedConfig = null
    let roomMap = new Map()
    let instructorMap = new Map()
    if (config) {
      const [roomsSnapshot, facultySnapshot] = await Promise.all([
        db.collection('rooms').get(),
        db.collection('users').where('role', '==', 'faculty').get(),
      ])
      selectedConfig = configSectionsMap(config, sections, subjectCodes)
      roomMap = roomRecordMap(
        roomsSnapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }))
      )
      instructorMap = activeInstructorMap(
        facultySnapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }))
      )
    }

    for (const item of plan) {
      Object.assign(item, targetByCode.get(normalizeCourseKey(item.subjectCode)))
      if (config) {
        const sectionEntries = selectedConfig.get(normalizeCourseKey(item.section))
        const entry = sectionEntries.get(normalizeCourseKey(item.subjectCode))
        Object.assign(
          item,
          configuredOfferingDetails(entry, roomMap, instructorMap, item.subjectCode, item.section)
        )
      }
      if (openStatus) item.statusToSet = 'OPEN'
    }
  }

  const existingById = new Map(existingOfferings.map((offering) => [offering.id, offering.data]))
  const enrollmentIssues = config
    ? (await Promise.all(plan
        .filter((item) => item.action === 'update')
        .map(async (item) => {
          const current = existingById.get(item.offeringId)
          const enrollmentSnapshot = await db
            .collection('enrollments')
            .where('offeringId', '==', item.offeringId)
            .limit(1)
            .get()
          const reason = enrollmentGuardReason(
            current?.enrolledCount,
            !enrollmentSnapshot.empty
          )
          if (!reason) return null
          item.blockedByEnrollment = reason
          return {
            offeringId: item.offeringId,
            subjectCode: item.subjectCode,
            section: item.section,
            reason,
          }
        }))).filter(Boolean)
    : []
  const openStatusIssues = openStatus
    ? plan.map((item) => {
        const existing = existingById.get(item.offeringId)
        const issue = openStatusIssue(item, Array.isArray(item.scheduleSlots) ? item : existing)
        if (issue) item.openStatusBlocked = issue
        return issue ? { offeringId: item.offeringId, subjectCode: item.subjectCode, issue } : null
      }).filter(Boolean)
    : []
  const scheduleConflicts = config
    ? validateSchedulePlan(plan, existingOfferings)
    : []

  const createTargets = plan.filter((item) => item.action === 'create')
  const targetSnapshots = await Promise.all(
    createTargets.map((item) => db.collection('offerings').doc(item.offeringId).get())
  )
  const existingTarget = targetSnapshots.find((snapshot) => snapshot.exists)
  if (existingTarget) {
    throw new Error(
      `Offering document ${existingTarget.id} already exists outside the period query; no writes were performed.`
    )
  }

  console.log(JSON.stringify({
    mode: dryRun ? 'DRY_RUN' : 'APPLY',
    operation: 'upsert-bsit-y1-s1',
    periodKey: PERIOD_KEY,
    periodLabel: periodLabelOf(period),
    curriculumId: CURRICULUM_ID,
    year: YEAR,
    semester: SEMESTER,
    sections,
    configPath: configPath || null,
    scheduleConflicts,
    enrollmentIssues,
    openStatusRequested: openStatus,
    openStatusIssues,
    plan,
  }, null, 2))

  if (dryRun) return
  if (openStatusIssues.length > 0) {
    throw new Error('Refusing to open offerings until all target offerings have an assigned instructor and valid structured schedule.')
  }
  if (scheduleConflicts.length > 0) {
    throw new Error('Refusing to apply the schedule config while resource or section conflicts exist.')
  }
  if (enrollmentIssues.length > 0) {
    throw new Error('Refusing to change populated offerings with active or historical enrollments.')
  }
  if (plan.length > 500) {
    throw new Error('Firestore batch limit exceeded; no writes were performed.')
  }

  const batch = db.batch()
  const now = new Date()
  for (const item of plan) {
    const ref = db.collection('offerings').doc(item.offeringId)
    const data = {
      periodKey: PERIOD_KEY,
      periodLabel: periodLabelOf(period),
      subjectCode: item.subjectCode,
      section: item.section,
      batchCode: item.section,
      sectionCode: item.section,
      updatedAt: now,
    }
    if (item.action === 'create') {
      Object.assign(data, {
        instructor: '',
        instructorUid: '',
        schedule: '',
        room: '',
        scheduleSlots: [],
        maxSlots: 40,
        enrolledCount: 0,
        status: 'CLOSED',
        createdAt: now,
      })
    }
    if (Array.isArray(item.scheduleSlots)) {
      Object.assign(data, {
        instructor: item.instructor,
        instructorUid: item.instructorUid,
        scheduleSlots: item.scheduleSlots,
        schedule: item.schedule,
        room: item.room,
        status: item.status,
      })
    }
    if (openStatus) data.status = 'OPEN'
    batch.set(ref, data, { merge: true })
  }
  await batch.commit()
  console.log(`Applied ${plan.length} offering upsert(s). Configured records include their validated schedule, room, instructor, and status.`)
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Offering upsert stopped:', error.message)
    process.exitCode = 1
  })
}

module.exports = {
  getTargetSubjectCodes,
  assertExpectedTargetSubjectCodes,
  getCurriculumSubjectCodeSet,
  resolveTargetSubjects,
  offeringDocumentId,
  planOfferings,
  normalizeSections,
  resourceList,
  buildSampleConfig,
  writeSampleConfigFile,
  configSectionsMap,
  roomRecordMap,
  activeInstructorMap,
  configuredOfferingDetails,
  validateSchedulePlan,
  planPeriodReset,
  parseArguments,
  cleanupReasonCodes,
  planCleanup,
  enrollmentGuardReason,
  openStatusIssue,
  executionMode,
}
