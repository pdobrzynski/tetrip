/** A crash or ANR of the app under test, reported by the daemon. */
export interface AppFailure {
  kind: 'crash' | 'anr'
  packageName: string
  pid: number
  /** Exception line for a crash, the system's reason for an ANR. */
  reason: string
  /** Java stack trace, for crashes. */
  stacktrace: string
  /** Client wall-clock time the failure was received. */
  at: number
}

/** Thrown in place of a timeout when the app under test crashed or stopped responding. */
export class AppFailureError extends Error {
  override name = 'AppFailureError'

  constructor(
    readonly failure: AppFailure,
    context?: string
  ) {
    super(describeAppFailure(failure, context))
  }
}

export function describeAppFailure(f: AppFailure, context?: string): string {
  const what = f.kind === 'crash' ? 'crashed' : 'stopped responding (ANR)'
  const lines = [`[moblight] ${f.packageName} ${what}${context ? ` during ${context}` : ''}: ${f.reason}`]
  if (f.stacktrace) lines.push('', f.stacktrace)
  return lines.join('\n')
}
