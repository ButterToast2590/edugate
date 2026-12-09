function looksLikeOpaqueInstructorIdentifier(value) {
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ||
    /^[A-Za-z0-9_-]{20,}$/.test(value)
  )
}

function createOfferingInstructorNameResolver(facultyRecords) {
  const facultyByUid = new Map()
  const facultyByEmail = new Map()

  for (const faculty of facultyRecords) {
    if (faculty.role !== 'faculty') continue
    const uid = String(faculty.uid || faculty.id || '').trim()
    const email = String(faculty.email || '').trim().toLowerCase()
    if (uid) facultyByUid.set(uid, faculty)
    if (email) facultyByEmail.set(email, faculty)
  }

  return function resolveOfferingInstructorName(offering) {
    const instructorUid = String(offering.instructorUid || '').trim()
    const storedInstructor = String(offering.instructor || '').trim()
    const faculty = instructorUid
      ? facultyByUid.get(instructorUid)
      : facultyByEmail.get(storedInstructor.toLowerCase())

    if (faculty) {
      const currentName = [faculty.firstName, faculty.lastName].filter(Boolean).join(' ').trim()
      return currentName.includes('@') || looksLikeOpaqueInstructorIdentifier(currentName)
        ? ''
        : currentName
    }

    if (
      instructorUid ||
      storedInstructor.includes('@') ||
      looksLikeOpaqueInstructorIdentifier(storedInstructor)
    ) {
      return ''
    }
    return storedInstructor
  }
}

module.exports = { createOfferingInstructorNameResolver }
