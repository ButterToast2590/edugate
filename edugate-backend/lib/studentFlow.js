const MAX_STUDENT_LOAD_UNITS = 26

function isCurriculumItemThroughTerm(item, yearLevel, semester) {
  const itemYear = Number(item?.year)
  const itemSemester = Number(item?.semester)
  return (
    Number.isInteger(itemYear) &&
    Number.isInteger(itemSemester) &&
    itemYear >= 1 &&
    itemSemester >= 1 &&
    itemSemester <= 3 &&
    (itemYear < yearLevel || (itemYear === yearLevel && itemSemester <= semester))
  )
}

function isPriorCurriculumItem(item, yearLevel, semester) {
  const itemYear = Number(item?.year)
  const itemSemester = Number(item?.semester)
  return itemYear < yearLevel || (itemYear === yearLevel && itemSemester < semester)
}

function checklistEntryState(record) {
  if (!record) return 'UNMARKED'
  if (record.status === 'NOT_TAKEN') return 'NOT_TAKEN'
  if (record.status === 'UNVERIFIED' || record.status === 'VERIFIED') return 'GRADE_REPORTED'
  return 'UNMARKED'
}

function isPriorChecklistComplete(curriculumItems, recordsBySubject, yearLevel, semester) {
  return curriculumItems
    .filter((item) => isPriorCurriculumItem(item, yearLevel, semester))
    .every((item) =>
      checklistEntryState(recordsBySubject.get(String(item.subjectCode || '').toUpperCase())) !==
      'UNMARKED'
    )
}

function hasPendingPriorGradeReviews(curriculumItems, recordsBySubject, yearLevel, semester) {
  return curriculumItems.some((item) => {
    if (!isPriorCurriculumItem(item, yearLevel, semester)) return false
    const record = recordsBySubject.get(String(item.subjectCode || '').toUpperCase())
    return record?.status === 'UNVERIFIED' || record?.status === 'REJECTED'
  })
}

function studentTypeFromVerifiedCredits(creditedUnits) {
  return Number(creditedUnits) > 0 ? 'IRREGULAR' : 'REGULAR'
}

module.exports = {
  MAX_STUDENT_LOAD_UNITS,
  isCurriculumItemThroughTerm,
  isPriorCurriculumItem,
  checklistEntryState,
  isPriorChecklistComplete,
  hasPendingPriorGradeReviews,
  studentTypeFromVerifiedCredits,
}
