const { normalizeStatus } = require('./validate')

function normalizeCourseKey(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
}

function normalizeOfferingBatchCode(offering) {
  for (const value of [offering?.batchCode, offering?.sectionCode, offering?.section]) {
    const batchCode = normalizeCourseKey(value)
    if (batchCode) return batchCode
  }
  return ''
}

function normalizeCourseFamilyKey(value) {
  return normalizeCourseKey(value).replace(/-\d{2}-\d{2}$/, '')
}

function courseCodesMatch(firstCourseCode, secondCourseCode) {
  const firstKey = normalizeCourseKey(firstCourseCode)
  const secondKey = normalizeCourseKey(secondCourseCode)
  if (!firstKey || !secondKey) return false
  return firstKey === secondKey || normalizeCourseFamilyKey(firstKey) === normalizeCourseFamilyKey(secondKey)
}

function courseCodesForRecord(record) {
  return [record.courseCode, record.code, record.id]
    .filter(Boolean)
    .map((courseCode) => String(courseCode).trim())
}

function findCourseRecordByCode(records, requestedCourseCode) {
  const requestedCode = String(requestedCourseCode ?? '').trim()
  const requestedKey = normalizeCourseKey(requestedCode)
  if (!requestedKey) return null

  const exactCaseMatches = records.filter((record) =>
    courseCodesForRecord(record).includes(requestedCode)
  )
  if (exactCaseMatches.length === 1) return exactCaseMatches[0]
  if (exactCaseMatches.length > 1) return null

  const exactMatches = records.filter((record) =>
    courseCodesForRecord(record).some((courseCode) => normalizeCourseKey(courseCode) === requestedKey)
  )
  if (exactMatches.length === 1) return exactMatches[0]
  if (exactMatches.length > 1) return null

  const requestedFamilyKey = normalizeCourseFamilyKey(requestedKey)
  const familyMatches = records.filter((record) =>
    courseCodesForRecord(record).some(
      (courseCode) => normalizeCourseFamilyKey(courseCode) === requestedFamilyKey
    )
  )
  return familyMatches.length === 1 ? familyMatches[0] : null
}

function findCurriculumByCourseCode(curricula, requestedCourseCode) {
  return findCourseRecordByCode(curricula, requestedCourseCode)
}

function findProgramFromSection(sectionCode, programs) {
  const normalizedSectionCode = normalizeCourseKey(sectionCode)
  const exactMatches = programs
    .filter((program) => {
      const courseCode = normalizeCourseKey(program.code)
      return courseCode && normalizedSectionCode.startsWith(courseCode + '-')
    })
    .sort(
      (first, second) =>
        normalizeCourseKey(second.code).length - normalizeCourseKey(first.code).length
    )

  if (exactMatches.length > 0) return exactMatches[0]

  const familyMatches = programs.filter((program) => {
    const courseCode = normalizeCourseKey(program.code)
    const familyKey = normalizeCourseFamilyKey(courseCode)
    return (
      familyKey !== courseCode &&
      normalizedSectionCode.startsWith(familyKey + '-')
    )
  })

  return familyMatches.length === 1 ? familyMatches[0] : null
}

function findOfferingCourseMapping(offering, programs, curriculumPlacements) {
  const matchingProgram = findProgramFromSection(offering.section, programs)
  const normalizedSubjectCode = normalizeCourseKey(offering.subjectCode)
  const subjectPlacements = curriculumPlacements.filter(
    (placement) => normalizeCourseKey(placement.subjectCode) === normalizedSubjectCode
  )

  if (matchingProgram) {
    const matchingCoursePlacements = subjectPlacements.filter((placement) =>
      courseCodesMatch(placement.courseCode, matchingProgram.code)
    )
    const exactCoursePlacements = matchingCoursePlacements.filter(
      (placement) =>
        normalizeCourseKey(placement.courseCode) === normalizeCourseKey(matchingProgram.code)
    )
    const usablePlacements = exactCoursePlacements.length
      ? exactCoursePlacements
      : matchingCoursePlacements

    return {
      courseCode: matchingProgram.code,
      curriculumPlacement: usablePlacements.length === 1 ? usablePlacements[0] : null,
    }
  }

  const placementCourseFamilies = [
    ...new Set(subjectPlacements.map((placement) => normalizeCourseFamilyKey(placement.courseCode))),
  ]
  if (placementCourseFamilies.length !== 1) {
    return { courseCode: null, curriculumPlacement: null }
  }

  const courseFamilyKey = placementCourseFamilies[0]
  const matchingPrograms = programs.filter(
    (program) => normalizeCourseFamilyKey(program.code) === courseFamilyKey
  )
  const courseCode =
    matchingPrograms.length === 1
      ? matchingPrograms[0].code
      : matchingPrograms.length === 0 && subjectPlacements.length === 1
        ? subjectPlacements[0].courseCode
        : null

  if (!courseCode) return { courseCode: null, curriculumPlacement: null }

  const exactCoursePlacements = subjectPlacements.filter(
    (placement) => normalizeCourseKey(placement.courseCode) === normalizeCourseKey(courseCode)
  )
  const usablePlacements = exactCoursePlacements.length
    ? exactCoursePlacements
    : subjectPlacements.filter((placement) => courseCodesMatch(placement.courseCode, courseCode))

  return {
    courseCode,
    curriculumPlacement: usablePlacements.length === 1 ? usablePlacements[0] : null,
  }
}

function hasCurriculumTerm(record) {
  const year = Number(record.year)
  const semester = Number(record.semester)
  return Number.isInteger(year) && year > 0 && [1, 2, 3].includes(semester)
}

function groupCurriculumPlacements(placements, requestedCourseCode) {
  let matchingPlacements = placements
  if (requestedCourseCode) {
    const requestedKey = normalizeCourseKey(requestedCourseCode)
    const exactCoursePlacements = placements.filter(
      (placement) => normalizeCourseKey(placement.courseCode) === requestedKey
    )
    matchingPlacements = exactCoursePlacements.length
      ? exactCoursePlacements
      : placements.filter((placement) => courseCodesMatch(placement.courseCode, requestedCourseCode))
  }

  const groups = new Map()
  matchingPlacements.filter(hasCurriculumTerm).forEach((placement) => {
    const courseCode = requestedCourseCode || placement.courseCode
    const year = Number(placement.year)
    const semester = Number(placement.semester)
    const groupKey = [normalizeCourseKey(courseCode), year, semester].join(':')
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        courseCode,
        year,
        semester,
        totalUnits: 0,
        placements: [],
      })
    }
    const group = groups.get(groupKey)
    group.placements.push(placement)
    group.totalUnits += Number(placement.units || 0)
  })

  return [...groups.values()].sort(
    (first, second) =>
      normalizeCourseKey(first.courseCode).localeCompare(normalizeCourseKey(second.courseCode)) ||
      first.year - second.year ||
      first.semester - second.semester
  )
}

function filterAndGroupSubjects(subjects, programs, curriculumPlacements, filters = {}) {
  const selectedCourseCode = filters.selectedCourseCode || 'ALL'
  const normalizedStatusFilter =
    filters.statusFilter === 'ALL' ? 'ALL' : normalizeStatus(filters.statusFilter)
  const searchText = String(filters.search || '').trim().toLowerCase()
  const placementsBySubjectCode = new Map()

  curriculumPlacements.forEach((placement) => {
    const subjectCode = normalizeCourseKey(placement.subjectCode)
    if (!placementsBySubjectCode.has(subjectCode)) placementsBySubjectCode.set(subjectCode, [])
    placementsBySubjectCode.get(subjectCode).push(placement)
  })

  const normalizedSubjects = subjects.map((subject) => ({
    ...subject,
    status: normalizeStatus(subject.status),
  }))
  const filteredSubjects = normalizedSubjects.filter((subject) => {
    const subjectPlacements = placementsBySubjectCode.get(normalizeCourseKey(subject.code)) || []
    const matchesStatus =
      normalizedStatusFilter === 'ALL' || subject.status === normalizedStatusFilter
    const matchesSearch =
      !searchText ||
      normalizeCourseKey(subject.code).toLowerCase().includes(searchText) ||
      String(subject.title || '').toLowerCase().includes(searchText)
    const matchesCourse =
      selectedCourseCode === 'ALL' ||
      (selectedCourseCode === 'UNASSIGNED'
        ? subjectPlacements.length === 0
        : subjectPlacements.some((placement) =>
            courseCodesMatch(placement.courseCode, selectedCourseCode)
          ))
    return matchesStatus && matchesSearch && matchesCourse
  })

  const filteredSubjectsByCode = new Map(
    filteredSubjects.map((subject) => [normalizeCourseKey(subject.code), subject])
  )
  const selectedProgram =
    selectedCourseCode === 'ALL' || selectedCourseCode === 'UNASSIGNED'
      ? null
      : findCourseRecordByCode(programs, selectedCourseCode)
  const coursePrograms =
    selectedCourseCode === 'ALL'
      ? programs
      : selectedCourseCode === 'UNASSIGNED'
        ? []
        : selectedProgram
          ? [selectedProgram]
          : [{ code: selectedCourseCode, name: selectedCourseCode }]

  const groupedCourses = coursePrograms
    .map((program) => {
      const courseCode = program.code || program.id
      const termGroups = groupCurriculumPlacements(curriculumPlacements, courseCode)
      const yearGroups = []

      termGroups.forEach((termGroup) => {
        const subjectsInTerm = [
          ...new Set(
            termGroup.placements.map((placement) => normalizeCourseKey(placement.subjectCode))
          ),
        ]
          .map((subjectCode) => filteredSubjectsByCode.get(subjectCode))
          .filter(Boolean)
        if (subjectsInTerm.length === 0) return

        let yearGroup = yearGroups.find((group) => group.year === termGroup.year)
        if (!yearGroup) {
          yearGroup = { year: termGroup.year, semesterGroups: [] }
          yearGroups.push(yearGroup)
        }
        yearGroup.semesterGroups.push({
          semester: termGroup.semester,
          subjects: subjectsInTerm,
        })
      })

      return {
        courseCode,
        courseName: program.name || courseCode,
        yearGroups,
      }
    })
    .filter((group) => group.yearGroups.length > 0)

  const unassignedSubjects =
    selectedCourseCode === 'ALL' || selectedCourseCode === 'UNASSIGNED'
      ? filteredSubjects.filter(
          (subject) => !placementsBySubjectCode.has(normalizeCourseKey(subject.code))
        )
      : []

  return { filteredSubjects, groupedCourses, unassignedSubjects }
}

function filterAndGroupOfferings(offerings, programs, curriculumPlacements, filters = {}) {
  const selectedCourseCode = filters.selectedCourseCode || 'ALL'
  const searchText = String(filters.search || '').trim().toLowerCase()
  const placementsBySubjectCode = new Map()

  curriculumPlacements.forEach((placement) => {
    const subjectCode = normalizeCourseKey(placement.subjectCode)
    if (!placementsBySubjectCode.has(subjectCode)) placementsBySubjectCode.set(subjectCode, [])
    placementsBySubjectCode.get(subjectCode).push(placement)
  })

  const classifiedOfferings = offerings.map((offering) => ({
    ...offering,
    status: normalizeStatus(offering.status, 'OPEN'),
    ...findOfferingCourseMapping(
      offering,
      programs,
      placementsBySubjectCode.get(normalizeCourseKey(offering.subjectCode)) || []
    ),
  }))
  const filteredOfferings = classifiedOfferings.filter((offering) => {
    const matchesSearch =
      !searchText ||
      normalizeCourseKey(offering.subjectCode).toLowerCase().includes(searchText) ||
      String(offering.subjectTitle || '').toLowerCase().includes(searchText) ||
      normalizeCourseKey(offering.section || offering.batchCode).toLowerCase().includes(searchText) ||
      String(offering.instructor || '').toLowerCase().includes(searchText)
    const matchesCourse =
      selectedCourseCode === 'ALL' ||
      (selectedCourseCode === 'UNMAPPED'
        ? !offering.courseCode
        : courseCodesMatch(offering.courseCode, selectedCourseCode))
    return matchesSearch && matchesCourse
  })

  const selectedProgram =
    selectedCourseCode === 'ALL' || selectedCourseCode === 'UNMAPPED'
      ? null
      : findCourseRecordByCode(programs, selectedCourseCode)
  const coursePrograms =
    selectedCourseCode === 'ALL'
      ? programs
      : selectedCourseCode === 'UNMAPPED'
        ? []
        : [selectedProgram || { code: selectedCourseCode, name: selectedCourseCode }]

  const groupedCourses = coursePrograms
    .map((program) => {
      const courseCode = program.code || program.id
      const courseOfferings = filteredOfferings.filter((offering) =>
        courseCodesMatch(offering.courseCode, courseCode)
      )
      const unplacedOfferings = courseOfferings.filter(
        (offering) => !offering.curriculumPlacement || !hasCurriculumTerm(offering.curriculumPlacement)
      )
      const placedOfferings = courseOfferings.filter(
        (offering) => offering.curriculumPlacement && hasCurriculumTerm(offering.curriculumPlacement)
      )
      const placementRecords = placedOfferings.map((offering) => ({
        ...offering.curriculumPlacement,
        offering,
      }))
      const termGroups = groupCurriculumPlacements(placementRecords, courseCode)
      const yearGroups = []

      termGroups.forEach((termGroup) => {
        let yearGroup = yearGroups.find((group) => group.year === termGroup.year)
        if (!yearGroup) {
          yearGroup = { year: termGroup.year, semesterGroups: [] }
          yearGroups.push(yearGroup)
        }
        yearGroup.semesterGroups.push({
          semester: termGroup.semester,
          offerings: termGroup.placements.map((placement) => placement.offering),
        })
      })

      return {
        courseCode,
        courseName: program.name || courseCode,
        yearGroups,
        unplacedOfferings,
      }
    })
    .filter((group) => group.yearGroups.length > 0 || group.unplacedOfferings.length > 0)

  const unmappedOfferings =
    selectedCourseCode === 'ALL' || selectedCourseCode === 'UNMAPPED'
      ? filteredOfferings.filter((offering) => !offering.courseCode)
      : []

  return { filteredOfferings, groupedCourses, unmappedOfferings }
}

module.exports = {
  normalizeCourseKey,
  normalizeOfferingBatchCode,
  normalizeCourseFamilyKey,
  courseCodesMatch,
  findCourseRecordByCode,
  findCurriculumByCourseCode,
  findOfferingCourseMapping,
  groupCurriculumPlacements,
  filterAndGroupSubjects,
  filterAndGroupOfferings,
}
