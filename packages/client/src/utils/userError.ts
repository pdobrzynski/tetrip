// Helpers for throwing errors whose stack points at the user's test code,
// not at moblight internals.  Async methods that reject inside a setTimeout
// or several `await` hops would otherwise lose the original call frames —
// callers should capture `callerStack()` synchronously on entry and pass
// the resulting string to `userError()` when throwing/rejecting.

/**
 * Snapshot of the call stack with moblight's own frames stripped.
 * Call this synchronously at the entry point of a user-facing method.
 */
export function callerStack(): string {
  return new Error().stack!.split('\n').slice(3).join('\n')
}

/**
 * Build an Error whose `.stack` points at the previously-captured user frames.
 */
export function userError(message: string, stack: string): Error {
  const err = new Error(message)
  err.stack = `${message}\n${stack}`
  return err
}
