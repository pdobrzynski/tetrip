import { AccessibilityNode } from '../state/StateDetector.js'

/**
 * Android's "This app was built for an older version of Android" warning
 * (AppWarnings' DeprecatedTargetSdkVersionDialog). The system shows it over an
 * app whose targetSdk is below the device's minimum on every launch after its
 * data is cleared, so it would cover the app at the start of each test.
 */
const OLD_SDK_MESSAGE = 'built for an older version of Android'

/** Its OK button - the dialog's positive button - when the warning is on screen, else null. */
export function oldSdkWarningButton(nodes: AccessibilityNode[]): AccessibilityNode | null {
  const message = nodes.find((n) => n.text.includes(OLD_SDK_MESSAGE))
  if (!message) return null
  return (
    nodes.find(
      (n) => n.window_id === message.window_id && n.resource_id === 'android:id/button1' && n.visible && n.enabled
    ) ?? null
  )
}

/**
 * The topmost window in the tree (the tree lists windows topmost first) and
 * the first texts on it - what covers the screen when an app does not appear.
 */
export function describeFrontWindow(nodes: AccessibilityNode[]): string | null {
  const front = nodes[0]
  if (!front) return null
  const texts = nodes
    .filter((n) => n.window_id === front.window_id && n.visible && n.text.trim())
    .slice(0, 3)
    .map((n) => `"${n.text.length > 60 ? `${n.text.slice(0, 60)}…` : n.text}"`)
  return `${front.package_name}${texts.length ? ` - ${texts.join(', ')}` : ''}`
}

/** Where Google Play Protect asks about an app being installed ("Send app for a security check?"). */
const PLAY_PROTECT_PACKAGES = ['com.google.android.gms', 'com.android.vending']

/**
 * The first texts of a Google Play Protect prompt when one is on screen, else
 * null. An install over adb waits until someone answers it.
 */
export function playProtectPrompt(nodes: AccessibilityNode[]): string | null {
  const texts = nodes
    .filter((n) => PLAY_PROTECT_PACKAGES.includes(n.package_name ?? '') && n.visible && n.text.trim())
    .slice(0, 3)
    .map((n) => `"${n.text.length > 60 ? `${n.text.slice(0, 60)}…` : n.text}"`)
  return texts.length ? texts.join(', ') : null
}
