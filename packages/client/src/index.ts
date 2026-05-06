// Public API for @moblight/client.
//
// End users construct exactly one value type from this package: `Device`
// (via fixtures, normally).  Locators, batches, dialogs and events are
// returned to you by Device — never instantiated directly — so they appear
// here as TYPES only.

export { defineConfig } from './config'
export type { MoblightConfig } from './config'

export { Device } from './Device'
export type { Role, KeyCode, DeviceEventType } from './Device'

export type {
  Locator,
  LocatorQuery,
  BoundsQuery,
  ElementState,
  WaitForOptions,
  ActionOptions,
  ActionEvent,
} from './Locator'

export type { BatchBuilder, BatchResult } from './BatchBuilder'

export type { PermissionDialog, AndroidPermission } from './session/PermissionDialog'
export type { AnrDialog, AnrType } from './session/AnrDialog'

export type { UIEvent } from './session/EventStream'
export type { AccessibilityTree, AccessibilityNode } from './state/StateDetector'

export type { AssertOptions, VisualMatchOptions } from './expect'
