function findProgram(programs, code) {
  const normalizedCode = String(code || '').trim()
  return programs.find((program) => program.code === normalizedCode)
}

export function getAssignedProgramCode(studentProfile) {
  const profileProgramCode = String(studentProfile?.programCode || '').trim()
  if (profileProgramCode) return profileProgramCode

  const enrollmentProgramCodes = new Set(
    (Array.isArray(studentProfile?.currentEnrollments) ? studentProfile.currentEnrollments : [])
      .filter(
        (enrollment) =>
          !['DROPPED', 'REJECTED'].includes(String(enrollment.status || '').toUpperCase())
      )
      .map((enrollment) => String(enrollment.programCode || '').trim())
      .filter(Boolean)
  )

  return enrollmentProgramCodes.size === 1 ? [...enrollmentProgramCodes][0] : ''
}

export function resolveRegistrationProgramDefault(
  programs,
  { assignedProgramCode = '', draftProgramCode = '', studentProfileStatus = 'unavailable' } = {}
) {
  const availableDraftProgram = findProgram(programs, draftProgramCode)

  if (studentProfileStatus === 'available') {
    const assignedCode = String(assignedProgramCode || '').trim()
    if (assignedCode) {
      const assignedProgram = findProgram(programs, assignedCode)
      return assignedProgram
        ? { programCode: assignedProgram.code, notice: '' }
        : {
            programCode: '',
            notice: 'Your assigned program is not currently available in the program list.',
          }
    }

    return {
      programCode: availableDraftProgram?.code || '',
      notice: 'No assigned program could be confirmed from your student profile or current enrollment records.',
    }
  }

  if (studentProfileStatus === 'unknown') {
    return {
      programCode: availableDraftProgram?.code || '',
      notice: 'We could not verify your assigned program. Choose a program only after confirming it is correct.',
    }
  }

  return {
    programCode: availableDraftProgram?.code || programs[0]?.code || '',
    notice: '',
  }
}
