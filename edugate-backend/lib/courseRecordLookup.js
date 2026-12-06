const { HttpError, normalizeCourseKey } = require('edugate-shared')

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

module.exports = { findCourseDocumentByCode }
