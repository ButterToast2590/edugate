function getSubjectReferenceCounts(subjectCode, curricula, offerings) {
  const curriculumCount = curricula.filter((curriculum) =>
    (curriculum.items || []).some((item) => item.subjectCode === subjectCode)
  ).length
  const offeringCount = offerings.filter((offering) => offering.subjectCode === subjectCode).length

  return { curriculumCount, offeringCount }
}

function getReferencedSubjectCodes(curricula, offerings) {
  const subjectCodes = new Set()

  for (const curriculum of curricula) {
    for (const item of curriculum.items || []) {
      if (item.subjectCode) subjectCodes.add(item.subjectCode)
    }
  }

  for (const offering of offerings) {
    if (offering.subjectCode) subjectCodes.add(offering.subjectCode)
  }

  return subjectCodes
}

function getPrerequisiteDependents(subjectCode, subjects, referencedSubjectCodes) {
  return [...subjects.entries()]
    .filter(
      ([dependentCode, subject]) =>
        (subject.status !== 'INACTIVE' || referencedSubjectCodes.has(dependentCode)) &&
        (subject.prerequisites || []).some((prerequisite) => prerequisite.code === subjectCode)
    )
    .map(([dependentCode]) => dependentCode)
}

function havePrerequisitesChanged(currentPrerequisites, nextPrerequisites) {
  const currentByCode = new Map(
    (currentPrerequisites || []).map((prerequisite) => [prerequisite.code, prerequisite.minGrade])
  )

  if (currentByCode.size !== nextPrerequisites.length) return true

  return nextPrerequisites.some(
    (prerequisite) => currentByCode.get(prerequisite.code) !== prerequisite.minGrade
  )
}

function findCurriculumPrerequisiteViolation(subjectCode, prerequisites, curricula) {
  const placements = curricula.flatMap((curriculum) => {
    const items = curriculum.items || []
    return items
      .filter((item) => item.subjectCode === subjectCode)
      .map((item) => ({
        courseCode: curriculum.courseCode || curriculum.id || 'this course',
        items,
        subjectItem: item,
      }))
  })

  for (const placement of placements) {
    const subjectTerm = termIndex(placement.subjectItem)
    if (subjectTerm === null) {
      return {
        courseCode: placement.courseCode,
        prerequisiteCode: '',
        invalidPlacement: true,
      }
    }

    for (const prerequisite of prerequisites) {
      const prerequisiteItem = placement.items.find((item) => item.subjectCode === prerequisite.code)
      const prerequisiteTerm = prerequisiteItem ? termIndex(prerequisiteItem) : null
      if (prerequisiteTerm === null || prerequisiteTerm >= subjectTerm) {
        return {
          courseCode: placement.courseCode,
          prerequisiteCode: prerequisite.code,
          invalidPlacement: false,
        }
      }
    }
  }

  return null
}

function termIndex(item) {
  const year = Number(item.year)
  const semester = Number(item.semester)
  if (!Number.isInteger(year) || year < 1 || ![1, 2, 3].includes(semester)) return null
  return (year - 1) * 3 + semester
}

module.exports = {
  getSubjectReferenceCounts,
  getReferencedSubjectCodes,
  getPrerequisiteDependents,
  havePrerequisitesChanged,
  findCurriculumPrerequisiteViolation,
}
