export function findOfferingCurriculumPlacement(offering, programs, curriculumPlacements) {
  const sectionCode = String(offering.section || '').toUpperCase()
  const matchingProgram = [...programs]
    .sort((first, second) => second.code.length - first.code.length)
    .find((program) => sectionCode.startsWith(program.code.toUpperCase() + '-'))
  const subjectPlacements = curriculumPlacements.filter(
    (placement) => placement.subjectCode === offering.subjectCode
  )
  const possiblePlacements = matchingProgram
    ? subjectPlacements.filter((placement) => placement.courseCode === matchingProgram.code)
    : subjectPlacements
  return possiblePlacements.length === 1 ? possiblePlacements[0] : null
}
