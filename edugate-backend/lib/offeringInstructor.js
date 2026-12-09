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
      return [faculty.firstName, faculty.lastName].filter(Boolean).join(' ').trim()
    }

    if (instructorUid || storedInstructor.includes('@')) return ''
    return storedInstructor
  }
}

module.exports = { createOfferingInstructorNameResolver }
