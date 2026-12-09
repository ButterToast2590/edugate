export function readSessionValue(storageKey, fallbackValue, isValidValue = () => true) {
  try {
    const storedValue = window.sessionStorage.getItem(storageKey)
    if (storedValue === null) return fallbackValue

    const parsedValue = JSON.parse(storedValue)
    return isValidValue(parsedValue) ? parsedValue : fallbackValue
  } catch {
    return fallbackValue
  }
}

export function writeSessionValue(storageKey, value) {
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function clearSessionValue(storageKey) {
  try {
    window.sessionStorage.removeItem(storageKey)
    return true
  } catch {
    return false
  }
}

export function clearPortalViewState() {
  const portalViewKeys = [
    'edugate_admin_tab_v1',
    'edugate_admin_offerings_period_v1',
    'edugate_admin_enrollment_period_v1',
    'edugate_student_tab_v1',
    'edugate_student_step_one_continued_v1',
    'edugate_student_batch_start_v1',
    'edugate_student_batch_saturday_v1',
    'edugate_student_exclude_saturday_v1',
    'edugate_student_exclude_seven_am_v1',
    'edugate_student_checklist_filter_v1',
  ]

  let allKeysCleared = true
  for (const storageKey of portalViewKeys) {
    if (!clearSessionValue(storageKey)) allKeysCleared = false
  }
  return allKeysCleared
}
