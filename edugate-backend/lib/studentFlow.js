const { normalizeCourseKey } = require('edugate-shared')

const MAX_STUDENT_LOAD_UNITS = 27
const STUDENT_CHECKLIST_MUTATIONS = new Set(['SAVE_GRADE', 'MARK_NOT_TAKEN'])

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
  return (
    Number.isInteger(itemYear) &&
    Number.isInteger(itemSemester) &&
    itemYear >= 1 &&
    itemSemester >= 1 &&
    itemSemester <= 3 &&
    (itemYear < yearLevel || (itemYear === yearLevel && itemSemester < semester))
  )
}

function priorCurriculumItems(curriculumItems, yearLevel, semester) {
  return curriculumItems.filter((item) => isPriorCurriculumItem(item, yearLevel, semester))
}

function requiredBatchCurriculumItems(
  curriculumItems,
  yearLevel,
  semester,
  activeSubjectCodes = new Set(),
  effectiveGrades = new Map()
) {
  const activeCodes = new Set([...activeSubjectCodes].map(normalizeCourseKey))
  const seenCodes = new Set()

  return curriculumItems.filter((item) => {
    const subjectCode = normalizeCourseKey(item?.subjectCode)
    if (
      !subjectCode ||
      Number(item?.year) !== Number(yearLevel) ||
      Number(item?.semester) !== Number(semester) ||
      activeCodes.has(subjectCode) ||
      seenCodes.has(subjectCode)
    ) {
      return false
    }

    seenCodes.add(subjectCode)
    const grade = Number(effectiveGrades.get(subjectCode)?.grade)
    return !(Number.isFinite(grade) && grade >= 1 && grade <= 3)
  })
}

function isStudentChecklistMutationAllowed(mutation) {
  return STUDENT_CHECKLIST_MUTATIONS.has(mutation)
}

function checklistEntryState(record) {
  if (!record) return 'UNMARKED'
  if (record.status === 'NOT_TAKEN') return 'NOT_TAKEN'
  if (record.status === 'UNVERIFIED' || record.status === 'VERIFIED') return 'GRADE_REPORTED'
  return 'UNMARKED'
}

function isPriorChecklistComplete(curriculumItems, recordsBySubject, yearLevel, semester) {
  return priorCurriculumItems(curriculumItems, yearLevel, semester)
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

function isSubjectActiveForEnrollment(subject) {
  return String(subject?.status || '').toUpperCase() !== 'INACTIVE'
}

module.exports = {
  MAX_STUDENT_LOAD_UNITS,
  isCurriculumItemThroughTerm,
  isPriorCurriculumItem,
  priorCurriculumItems,
  requiredBatchCurriculumItems,
  isStudentChecklistMutationAllowed,
  checklistEntryState,
  isPriorChecklistComplete,
  hasPendingPriorGradeReviews,
  studentTypeFromVerifiedCredits,
  isSubjectActiveForEnrollment,
}
