const {
  HttpError,
  normalizeCourseKey,
  findCurriculumByCourseCode,
} = require('edugate-shared')

function findCourseDocumentByCode(snapshot, requestedCode) {
  const requestedKey = normalizeCourseKey(requestedCode)
  if (!requestedKey) return null

  const matches = snapshot.docs.filter((document) => {
    const data = document.data()
    return [document.id, data.code, data.courseCode].some(
      (code) => normalizeCourseKey(code) === requestedKey
    )
  })

  if (matches.length > 1) {
    throw new HttpError(
      409,
      'Multiple course records match this code after capitalization is normalized.'
    )
  }
  return matches[0] || null
}

function findCurriculumDocumentByCode(snapshot, requestedCode) {
  const records = snapshot.docs.map((document) => ({
    ...document.data(),
    id: document.id,
  }))
  const match = findCurriculumByCourseCode(records, requestedCode)
  return match ? snapshot.docs.find((document) => document.id === match.id) || null : null
}

function subjectRecordMap(snapshot) {
  const subjects = new Map()

  for (const document of snapshot.docs) {
    const data = document.data()
    const subject = {
      ...data,
      id: document.id,
      code: data.code || data.subjectCode || document.id,
    }

    for (const code of [document.id, data.code, data.subjectCode]) {
      const key = normalizeCourseKey(code)
      if (!key) continue
      const existing = subjects.get(key)
      if (existing && existing.id !== document.id) {
        throw new HttpError(409, `Multiple subject records match code ${key}.`)
      }
      subjects.set(key, subject)
    }
  }

  return subjects
}

function findSubjectRecordByCode(snapshot, requestedCode) {
  const key = normalizeCourseKey(requestedCode)
  if (!key) return null
  return subjectRecordMap(snapshot).get(key) || null
}

function canonicalSubjectCode(subjects, rawCode) {
  const key = normalizeCourseKey(rawCode)
  const subject = subjects.get(key)
  return normalizeCourseKey(subject?.code || subject?.subjectCode || key)
}

function readSubjectUnits(subject) {
  const sources = [
    subject,
    subject?.subject,
    subject?.course,
    subject?.curriculum,
    subject?.curriculum?.subject,
    subject?.subject?.curriculum,
    subject?.course?.subject,
  ].filter(Boolean)

  for (const source of sources) {
    for (const field of ['units', 'creditUnits', 'credits']) {
      const value = source[field]
      if (value === undefined || value === null || value === '') continue
      const units = Number(value)
      if (Number.isFinite(units) && units > 0) return units
    }

    const hasLectureUnits = source.lecUnits !== undefined && source.lecUnits !== null
    const hasLabUnits = source.labUnits !== undefined && source.labUnits !== null
    if (hasLectureUnits || hasLabUnits) {
      const lectureUnits = hasLectureUnits ? Number(source.lecUnits) : 0
      const labUnits = hasLabUnits ? Number(source.labUnits) : 0
      if (
        Number.isFinite(lectureUnits) &&
        Number.isFinite(labUnits) &&
        lectureUnits >= 0 &&
        labUnits >= 0 &&
        lectureUnits + labUnits > 0
      ) {
        return lectureUnits + labUnits
      }
    }
  }

  return null
}

module.exports = {
  findCourseDocumentByCode,
  findCurriculumDocumentByCode,
  subjectRecordMap,
  findSubjectRecordByCode,
  canonicalSubjectCode,
  readSubjectUnits,
}
