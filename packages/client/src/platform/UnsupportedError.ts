/**
 * Thrown before anything is sent to the device when a feature cannot work on
 * it - an emulator-only call on a real device, going offline over adb Wi-Fi,
 * FCM without Play services. The message says why and how to fix or skip it.
 */
export class UnsupportedError extends Error {
  override name = 'UnsupportedError'
}

/** An {@link UnsupportedError} whose stack points at the user's call (see `callerStack()`). */
export function unsupported(message: string, stack: string): UnsupportedError {
  const err = new UnsupportedError(message)
  err.stack = `UnsupportedError: ${message}\n${stack}`
  return err
}
