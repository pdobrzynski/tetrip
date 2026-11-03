import { describe, it, expect } from 'vitest'
import { detectPermissionDialog } from '../session/PermissionDialog.js'
import { detectAnrDialog } from '../session/AnrDialog.js'
import { describeFrontWindow, oldSdkWarningButton } from '../session/SystemWarnings.js'
import type { UIEvent, NodeDiff } from '../session/EventStream.js'
import type { AccessibilityNode } from '../state/StateDetector.js'
import type { GrpcClient } from '../transport/GrpcClient.js'
import type { TreeCache } from '../state/TreeCache.js'

// ── helpers ───────────────────────────────────────────────────────────────────

function node(overrides: Partial<AccessibilityNode> & { node_key: string }): AccessibilityNode {
  return {
    resource_id: '',
    class_name: '',
    text: '',
    content_desc: '',
    clickable: false,
    focused: false,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    children: [],
    visible: true,
    enabled: true,
    checked: false,
    editable: false,
    scrollable: false,
    content_hash: 0,
    ...overrides,
  }
}

function added(n: AccessibilityNode): NodeDiff {
  return { kind: 'ADDED', key: n.node_key, node: n }
}

function removed(key: string): NodeDiff {
  return { kind: 'REMOVED', key, node: node({ node_key: key }) }
}

function event(type: UIEvent['type'], diffs: NodeDiff[], extra: Partial<UIEvent> = {}): UIEvent {
  return { type, source_id: '', text: '', timestamp: '0', diffs, base_version: 1, tree_version: 2, ...extra }
}

const grpc = {} as GrpcClient
const cache = {} as TreeCache

const grantButton = node({
  node_key: 'com.android.permissioncontroller:id/permission_allow_button:0/0/1',
  resource_id: 'com.android.permissioncontroller:id/permission_allow_button',
})
const cameraMessage = node({
  node_key: 'com.android.permissioncontroller:id/permission_message:0/0/0',
  resource_id: 'com.android.permissioncontroller:id/permission_message',
  text: 'Allow Tetrip Test App to take pictures and record video?',
})

// ── detectPermissionDialog ────────────────────────────────────────────────────

describe('detectPermissionDialog()', () => {
  it('detects a dialog whose event also removed nodes (typed NODE_DISAPPEARED)', () => {
    // Shape seen on device: the app screen's nodes are removed and the dialog's
    // nodes are added in the same diff batch, so the daemon types it NODE_DISAPPEARED.
    const ev = event('NODE_DISAPPEARED', [
      removed('screen_permissions:0/0/0'),
      added(grantButton),
      added(cameraMessage),
    ])
    const dialog = detectPermissionDialog(ev, grpc, cache)
    expect(dialog).not.toBeNull()
    expect(dialog!.permission).toBe('camera')
  })

  it('detects a dialog on NODE_APPEARED and NAVIGATION events', () => {
    expect(detectPermissionDialog(event('NODE_APPEARED', [added(grantButton)]), grpc, cache)).not.toBeNull()
    expect(detectPermissionDialog(event('NAVIGATION', [added(grantButton)]), grpc, cache)).not.toBeNull()
  })

  it('detects a dialog from the window package alone', () => {
    const ev = event('NAVIGATION', [], { event_package: 'com.android.permissioncontroller' })
    expect(detectPermissionDialog(ev, grpc, cache)).not.toBeNull()
  })

  it('ignores events that only change or remove permission-controller nodes', () => {
    const changed: NodeDiff = { kind: 'CHANGED', key: grantButton.node_key, node: grantButton }
    expect(detectPermissionDialog(event('TEXT_CHANGED', [changed]), grpc, cache)).toBeNull()
    expect(detectPermissionDialog(event('NODE_DISAPPEARED', [removed(grantButton.node_key)]), grpc, cache)).toBeNull()
  })

  it('ignores unrelated added nodes', () => {
    const ev = event('NODE_APPEARED', [added(node({ node_key: 'btn_login:0/4', resource_id: 'btn_login' }))])
    expect(detectPermissionDialog(ev, grpc, cache)).toBeNull()
  })
})

// ── detectAnrDialog ───────────────────────────────────────────────────────────

describe('detectAnrDialog()', () => {
  const close = node({ node_key: 'android:id/aerr_close:0/1', resource_id: 'android:id/aerr_close' })
  const title = node({ node_key: 'android:id/alertTitle:0/0', text: 'Tetrip Test App has stopped' })

  it('detects a crash dialog whose event also removed nodes (typed NODE_DISAPPEARED)', () => {
    const ev = event('NODE_DISAPPEARED', [removed('screen_title:0/0'), added(title), added(close)])
    const dialog = detectAnrDialog(ev, grpc, cache)
    expect(dialog).not.toBeNull()
    expect(dialog!.type).toBe('crash')
    expect(dialog!.appLabel).toBe('Tetrip Test App')
  })

  it('ignores events without added nodes', () => {
    const changed: NodeDiff = { kind: 'CHANGED', key: close.node_key, node: close }
    expect(detectAnrDialog(event('TEXT_CHANGED', [changed]), grpc, cache)).toBeNull()
  })
})

// ── system warnings ───────────────────────────────────────────────────────────

describe('oldSdkWarningButton()', () => {
  const message = node({
    node_key: 'android:id/message:w9/0/1',
    resource_id: 'android:id/message',
    text: 'This app was built for an older version of Android and may not work properly.',
    package_name: 'android',
    window_id: 9,
  })
  const ok = node({
    node_key: 'android:id/button1:w9/0/2',
    resource_id: 'android:id/button1',
    text: 'OK',
    window_id: 9,
  })
  const appOk = node({
    node_key: 'android:id/button1:w4/0/2',
    resource_id: 'android:id/button1',
    text: 'OK',
    window_id: 4,
  })

  it("finds the warning's OK button", () => {
    expect(oldSdkWarningButton([message, appOk, ok])).toBe(ok)
  })

  it("ignores the app's own dialogs", () => {
    expect(oldSdkWarningButton([appOk])).toBeNull()
  })
})

describe('describeFrontWindow()', () => {
  it('names the topmost window by its package and first texts', () => {
    const nodes = [
      node({ node_key: 'a:w9/0', package_name: 'android', window_id: 9, text: 'ListCase' }),
      node({ node_key: 'b:w9/1', package_name: 'android', window_id: 9, text: 'x'.repeat(80) }),
      node({ node_key: 'c:w4/0', package_name: 'com.app', window_id: 4, text: 'Behind' }),
    ]
    expect(describeFrontWindow(nodes)).toBe(`android - "ListCase", "${'x'.repeat(60)}…"`)
  })
})
