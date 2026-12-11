export function createExponentialBackoff({ baseDelayMs, maxDelayMs, maxFailures }) {
  if (!Number.isSafeInteger(baseDelayMs) || baseDelayMs < 1) {
    throw new RangeError('baseDelayMs must be a positive safe integer')
  }
  if (!Number.isSafeInteger(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new RangeError('maxDelayMs must be a safe integer greater than or equal to baseDelayMs')
  }
  if (!Number.isSafeInteger(maxFailures) || maxFailures < 1) {
    throw new RangeError('maxFailures must be a positive safe integer')
  }

  let failures = 0
  let paused = false

  return {
    recordFailure() {
      if (paused) return { delayMs: null, failures, paused }

      failures += 1
      if (failures >= maxFailures) {
        paused = true
        return { delayMs: null, failures, paused }
      }

      return {
        delayMs: Math.min(baseDelayMs * (2 ** (failures - 1)), maxDelayMs),
        failures,
        paused,
      }
    },
    reset() {
      failures = 0
      paused = false
    },
    pause() {
      paused = true
    },
    getState() {
      return { failures, paused }
    },
  }
}
