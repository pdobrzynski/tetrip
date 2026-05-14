// Re-exports of the generated DiagnosticEvent surface, plus a couple of
// client-side aliases. Lets the rest of the client import from
// `./diag/types` without reaching into `generated/device.ts`.

export {
  DiagnosticCategory,
  diagnosticCategoryFromJSON,
  diagnosticCategoryToJSON,
} from '../generated/device.js'

export type {
  ActionStarted,
  ActionFinished,
  AccessibilityEventReceived,
  TreeInvalidated,
  DiffProduced,
  WaitStarted,
  WaitResolved,
  LocatorResolved,
  BatchStep,
  DiagnosticEvent,
  DiagnosticsRequest,
} from '../generated/device.js'

export type DiagSource = 'daemon' | 'client'
