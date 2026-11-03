// Internal entry point - used by the moblight CLI only.

export { LiveSession } from './LiveSession.js'
export { adbPath, execAdb, ADB_NOT_FOUND_MESSAGE } from './transport/adb.js'
export { checkDaemonAt } from './transport/handshake.js'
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
export const RECORD_ACTION: unique symbol = Symbol('moblight.recordAction')
export const WAIT_FOR_NODE: unique symbol = Symbol('moblight.waitForNode')
export const CAPTURE_SCREEN: unique symbol = Symbol('moblight.captureScreen')
export const CAPTURE_VIEW: unique symbol = Symbol('moblight.captureView')
export const END_TEST: unique symbol = Symbol('moblight.endTest')
export const ENABLE_API: unique symbol = Symbol('moblight.enableApi')
export const CHECK_REQUESTS: unique symbol = Symbol('moblight.checkRequests')
export const HOLD_REQUESTS: unique symbol = Symbol('moblight.holdRequests')
export const RECORD_REQUEST: unique symbol = Symbol('moblight.recordRequest')
export const LOCATOR_NTH: unique symbol = Symbol('moblight.locatorNth')
export const LOCATOR_NODE: unique symbol = Symbol('moblight.locatorNode')
export const LOCATOR_DAEMON_QUERY: unique symbol = Symbol('moblight.locatorDaemonQuery')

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
