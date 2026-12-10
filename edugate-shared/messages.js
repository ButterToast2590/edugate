// Exact sentences from the approved message catalog.
// Routes and pages will import these later so the wording cannot drift.

const UNUNDERSTOOD = 'That request was not understood. Refresh the page and try again.'

const MESSAGES = {
  misunderstood: UNUNDERSTOOD,
  courseCode:
    'Course code must be 2 to 20 characters: letters, numbers and dashes only (for example BSIT)',
  subjectCode:
    'Subject code must be 2 to 15 characters: letters, numbers and dashes only (for example IT101)',
  section: 'Section must be 1 to 20 characters (letters, numbers, and dashes)',
  courseName: 'Course name must be 3 to 100 characters',
  subjectTitle: 'Title must be 3 to 120 characters',
  years: 'Years must be a whole number from 1 to 6',
  units: 'Units must be between 0.5 and 12, in steps of 0.5',
  department: 'Department must be 80 characters or fewer',
  instructor: 'Instructor name must be 100 characters or fewer',
  instructorRequired: 'Select a faculty member or enter an instructor name.',
  schedule: 'Schedule must be 120 characters or fewer',
  scheduleSlots: 'Enter schedule slots as a list of days and times.',
  scheduleRequired: 'Add at least one schedule slot before saving an offering.',
  scheduleRoomRequired: 'Choose a room from the available room list for every schedule slot.',
  scheduleDay: 'Choose a schedule day from Monday through Saturday.',
  scheduleTime: 'Class times must be between 7:00 AM and 7:00 PM and last at least 1 hour.',
  scheduleOverlap: 'Schedule slots for the same offering cannot overlap on the same day.',
  room: 'Room must be 60 characters or fewer',
  maxSlots: 'Max slots must be a whole number from 1 to 200',
  currencyAmount: 'Enter a positive amount with no more than 2 decimal places.',
  feeName: 'Fee name must be 1 to 80 characters.',
  password: 'Password must be 8 to 64 characters',
  auditNotes: 'Audit notes must be 400 characters or fewer.',
  reviewNotes: 'Review notes must be 400 characters or fewer.',
  mobile: 'Enter an 11-digit mobile number starting with 09, such as 09171234567',
  facultyEmailDomain: 'Faculty email must end with @apso.edu.ph',
  facultyEmailLocal:
    'The email name must be 3 to 40 characters: letters, numbers, and single dots, dashes or underscores between them',
  studentEmail: 'Enter a valid email address with a properly formatted domain ending',
  emailTakenFaculty: 'That email is already used by another account',
  emailTakenStudent: 'This email is already in use. Please log in or use another email address.',
  emailNotValid: 'That email address is not valid',
  accountMissing: 'This account no longer exists in Firebase Authentication',
  serviceUnavailable: 'The service is temporarily unavailable. Please try again later.',
}

function personNameMessage(label, min) {
  return (
    label +
    ' must be ' +
    min +
    ' to 50 characters and use letters only (spaces, hyphens, apostrophes and periods are fine)'
  )
}

function subjectInUseMessage(action, code, referenceCounts) {
  const references = []
  if (referenceCounts.curriculumCount) {
    references.push(
      referenceCounts.curriculumCount +
        (referenceCounts.curriculumCount === 1 ? ' curriculum' : ' curricula')
    )
  }
  if (referenceCounts.offeringCount) {
    references.push(
      referenceCounts.offeringCount +
        (referenceCounts.offeringCount === 1 ? ' offering' : ' offerings')
    )
  }
  return 'Cannot ' + action + ' ' + code + ': it is still used in ' + references.join(' and ') +
    '. Remove those references first.'
}

function curriculumPrerequisiteOrderMessage(subjectCode, prerequisiteCode, courseCode) {
  return 'Prerequisite ' + prerequisiteCode + ' must be in ' + courseCode +
    ' at an earlier year and semester than ' + subjectCode + '.'
}

function invalidCurriculumPlacementMessage(subjectCode, courseCode) {
  return 'Cannot validate prerequisites for ' + subjectCode + ': its placement in ' +
    courseCode + ' has an invalid year or semester.'
}

// Requests the page should never send. The real text stays in the terminal.
const MALFORMED_REQUEST_MESSAGES = [
  'active must be true or false',
  'open must be true or false',
  'mode must be open, closed or null',
  'Prerequisites must be a list',
  'Invalid prerequisite entry',
  'Student UID is required.',
  'Student and enrollment IDs are required.',
]

module.exports = {
  MESSAGES,
  personNameMessage,
  subjectInUseMessage,
  curriculumPrerequisiteOrderMessage,
  invalidCurriculumPlacementMessage,
  MALFORMED_REQUEST_MESSAGES,
}
