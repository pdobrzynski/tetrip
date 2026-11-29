// Internal entry point - used by the tetrip CLI only.

export { LiveSession } from './LiveSession.js'
export { adbPath, execAdb, ADB_NOT_FOUND_MESSAGE } from './transport/adb.js'
export { checkDaemonAt, DaemonRejectedError } from './transport/handshake.js'
export { generateToken, writeToken, removeToken } from './transport/token.js'
export { replayRestoreFile } from './platform/Restore.js'
export { detectDeviceInfo, describeDevice } from './platform/DeviceInfo.js'
export type { DeviceInfo } from './platform/DeviceInfo.js'
export { FEATURES, unavailableReason } from './platform/Capabilities.js'
export { parseAppInfo } from './platform/appInfo.js'
export { disableAnimations } from './platform/animations.js'
export { CertificateAuthority, CA_FILE_NAME } from './api/CertificateAuthority.js'
export { LiveNetwork } from './api/LiveNetwork.js'
export type { NetworkEvent } from './api/MockServer.js'
export { serialForwardedTo } from './transport/token.js'
export { DEFAULT_API_DEVICE_PORT } from './api/config.js'
export { slug } from './utils/slug.js'
export const RECORD_ACTION: unique symbol = Symbol('tetrip.recordAction')
export const WAIT_FOR_NODE: unique symbol = Symbol('tetrip.waitForNode')
export const WAIT_FOR_CONTROL: unique symbol = Symbol('tetrip.waitForControl')
export const CAPTURE_SCREEN: unique symbol = Symbol('tetrip.captureScreen')
export const CAPTURE_VIEW: unique symbol = Symbol('tetrip.captureView')
export const END_TEST: unique symbol = Symbol('tetrip.endTest')
export const ENABLE_API: unique symbol = Symbol('tetrip.enableApi')
export const CHECK_REQUESTS: unique symbol = Symbol('tetrip.checkRequests')
export const TAKE_LISTENER_ERROR: unique symbol = Symbol('tetrip.takeListenerError')
export const HOLD_REQUESTS: unique symbol = Symbol('tetrip.holdRequests')
export const RECORD_REQUEST: unique symbol = Symbol('tetrip.recordRequest')
export const LOCATOR_NTH: unique symbol = Symbol('tetrip.locatorNth')
export const LOCATOR_NODE: unique symbol = Symbol('tetrip.locatorNode')
export const LOCATOR_DAEMON_QUERY: unique symbol = Symbol('tetrip.locatorDaemonQuery')

const testFilepaths = new WeakMap<object, string>()

/** @internal - used by fixtures to record the test file path for snapshot-dir derivation. */
export function setTestFilepath(target: object, value: string | undefined): void {
  if (value === undefined) testFilepaths.delete(target)
  else testFilepaths.set(target, value)
}

/** @internal - read the test file path set by the trace fixture. */
export function getTestFilepath(target: object): string | undefined {
  return testFilepaths.get(target)
}
