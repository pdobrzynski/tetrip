// Public API for @tetrip/client.
//
// End users construct exactly one value type from this package: `Device`
// (via fixtures, normally).  Locators, batches, dialogs and events are
// returned to you by Device - never instantiated directly - so they appear
// here as TYPES only.

export { defineConfig } from './config.js'
export type { TetripConfig, KeyboardSetting } from './config.js'

export { Device } from './Device.js'
export type { KeyCode, DeviceEventType, SystemEvent } from './Device.js'
export { UnsupportedError } from './platform/UnsupportedError.js'
export type { DeviceInfo, DeviceKind } from './platform/DeviceInfo.js'
export type { Feature } from './platform/Capabilities.js'
export type { ExtraValue } from './platform/launch.js'
export type { Orientation, NetworkProfile } from './platform/system.js'
export type {
  MockResponse,
  RecordedRequest,
  RecordedResponse,
  RouteHandler,
  RouteOptions,
  WaitForRequestOptions,
} from './api/Router.js'
export type { NotificationInfo, NotificationImportance } from './platform/notifications.js'
export type { PushMessage } from './push/Fcm.js'
export type { AppInfo } from './platform/appInfo.js'
export type { NetworkEvent } from './api/MockServer.js'
export type {
  RequestClient,
  RequestConfig,
  RequestOptions,
  ApiResponse,
  SentRequest,
  FilePayload,
} from './api/RequestClient.js'

export type {
  Locator,
  LocatorQuery,
  BoundsQuery,
  ElementState,
  WaitForOptions,
  ActionOptions,
  TypeOptions,
  ActionEvent,
  NodeAttributes,
} from './Locator.js'

export type { BatchBuilder, BatchResult } from './BatchBuilder.js'

export type { PermissionDialog, AndroidPermission } from './session/PermissionDialog.js'
export type { AnrDialog, AnrType } from './session/AnrDialog.js'
export { AppFailureError } from './session/AppFailure.js'
export type { AppFailure } from './session/AppFailure.js'

export type { UIEvent } from './session/EventStream.js'
export type { AccessibilityTree, AccessibilityNode } from './state/StateDetector.js'

export type { AssertOptions, VisualMatchOptions } from './expect.js'

export { Diagnostics } from './diag/Diagnostics.js'
export type {
  DiagSource,
  DiagnosticEvent,
  DiagnosticCategory,
  ActionStarted,
  ActionFinished,
  AccessibilityEventReceived,
  TreeInvalidated,
  DiffProduced,
  WaitStarted,
  WaitResolved,
  LocatorResolved,
  BatchStep,
} from './diag/types.js'
