const MAX_TOAST_MESSAGE_LENGTH = 220
const GENERIC_SUCCESS_MESSAGE = 'Operation completed.'
const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.'
const STACK_TRACE_PATTERN = /(?:^|\n)\s*at\s+[^\n]+/i
const RAW_ERROR_PATTERN =
  /\b(?:FirebaseError|FirestoreError|TypeError|ReferenceError|SyntaxError)\b|(?:auth|firestore|functions)\/[a-z0-9-]+|\b(?:cancelled|deadline-exceeded|failed-precondition|invalid-argument|not-found|permission-denied|resource-exhausted|unauthenticated|unavailable)\b/i
const INTERNAL_IDENTIFIER_PATTERN =
  /\b(?:[a-z0-9_-]{20,}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b/i

export function normalizeToastMessage(type, message) {
  const isError = type === 'error'
  const fallbackMessage = isError ? GENERIC_ERROR_MESSAGE : GENERIC_SUCCESS_MESSAGE

  if (typeof message !== 'string') return fallbackMessage
  if (STACK_TRACE_PATTERN.test(message) || RAW_ERROR_PATTERN.test(message)) {
    return fallbackMessage
  }
  if (isError && INTERNAL_IDENTIFIER_PATTERN.test(message)) {
    return GENERIC_ERROR_MESSAGE
  }

  const conciseMessage = message.replace(/\s+/g, ' ').trim()
  if (!conciseMessage) return fallbackMessage
  if (conciseMessage.length <= MAX_TOAST_MESSAGE_LENGTH) return conciseMessage

  return conciseMessage.slice(0, MAX_TOAST_MESSAGE_LENGTH - 1).trimEnd() + '…'
}
