const { findCourseDocumentByCode } = require('./courseRecordLookup')

const TUITION_FEE_SCHEDULES = 'tuitionFeeSchedules'

function feeScheduleDocumentId(periodKey, programCode) {
  return periodKey + '__' + programCode
}

function matchesFeeSchedule(document, periodKey, programCode) {
  const data = document.data()
  return data.periodKey === periodKey && data.programCode === programCode
}

async function findFeeScheduleForTransaction(transaction, db, periodKey, programCode) {
  const schedules = db.collection(TUITION_FEE_SCHEDULES)
  const directSnapshot = await transaction.get(
    schedules.doc(feeScheduleDocumentId(periodKey, programCode))
  )
  if (directSnapshot.exists && matchesFeeSchedule(directSnapshot, periodKey, programCode)) {
    return directSnapshot
  }

  const periodSchedules = await transaction.get(
    schedules.where('periodKey', '==', periodKey)
  )
  return periodSchedules.docs.find((document) =>
    matchesFeeSchedule(document, periodKey, programCode)
  ) || null
}

async function findProgramForTransaction(transaction, db, programCode) {
  const programs = db.collection('programs')
  const directSnapshot = await transaction.get(programs.doc(programCode))
  const directMatch = findCourseDocumentByCode(
    { docs: directSnapshot.exists ? [directSnapshot] : [] },
    programCode
  )
  if (directMatch) return directMatch

  const programsSnapshot = await transaction.get(programs)
  return findCourseDocumentByCode(programsSnapshot, programCode)
}

module.exports = {
  feeScheduleDocumentId,
  findFeeScheduleForTransaction,
  findProgramForTransaction,
}
