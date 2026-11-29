import { describe, it, expect, vi } from 'vitest'
import { detectPermissionDialog, PermissionDialog } from '../session/PermissionDialog.js'
import { DeviceEvents } from '../device/DeviceEvents.js'
import type { EventStream } from '../session/EventStream.js'
import type { Waiter } from '../state/Waiter.js'
import { detectAnrDialog } from '../session/AnrDialog.js'
import { describeFrontWindow, oldSdkWarningButton, playProtectPrompt } from '../session/SystemWarnings.js'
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

  it("reads the permission from the dialog's window, not the app screen added with it", () => {
    // Shape seen on device: the app's window is re-added in the same event as a
    // location dialog, and the app screen has a "Camera" label.
    const ev = event('NAVIGATION', [
      added(
        node({ node_key: 'dialog:w2/0', resource_id: 'com.android.permissioncontroller:id/grant_dialog', window_id: 2 })
      ),
      added(
        node({ node_key: 'msg:w2/1', text: "Allow Tetrip Test App to access this device's location?", window_id: 2 })
      ),
      added(node({ node_key: 'label:w1/0', text: 'Camera', window_id: 1 })),
    ])
    expect(detectPermissionDialog(ev, grpc, cache)!.permission).toBe('location')
  })

  it('ignores unrelated added nodes', () => {
    const ev = event('NODE_APPEARED', [added(node({ node_key: 'btn_login:0/4', resource_id: 'btn_login' }))])
    expect(detectPermissionDialog(ev, grpc, cache)).toBeNull()
  })
})

// ── PermissionDialog taps ─────────────────────────────────────────────────────

describe('PermissionDialog.allow()', () => {
  /** A tree holding `before` until the click, `after` from then on. */
  function dialogWith(result: { success: boolean; error?: string }, after: AccessibilityNode[]) {
    let nodes = [grantButton, cameraMessage]
    const treeCache = {
      get: async () => ({ nodes }),
      query: (q: { resourceId?: string }) => nodes.filter((n) => q.resourceId && n.resource_id.endsWith(q.resourceId)),
    } as unknown as TreeCache
    const interact = vi.fn(async () => {
      nodes = after
      return { error: '', ...result }
    })
    const dialog = new PermissionDialog({ interact } as unknown as GrpcClient, treeCache, 'camera')
    return Object.assign(dialog, { interact })
  }

  it('clicks the button by query, so the daemon finds it where it is after the dialog lays out again', async () => {
    const dialog = dialogWith({ success: true }, [])
    await dialog.allow()
    expect(dialog.interact).toHaveBeenCalledWith(
      expect.objectContaining({ query: { resource_id: 'permission_allow_button' }, click: true })
    )
    expect(dialog.interact.mock.calls[0]![0]).not.toHaveProperty('node_key')
  })

  it('resolves when the click reads as failed but the dialog closed', async () => {
    await expect(dialogWith({ success: false }, []).allow()).resolves.toBeUndefined()
  })

  it("fails with the daemon's reason while the dialog is still up", async () => {
    const dialog = dialogWith({ success: false, error: 'Timed out after 5000ms' }, [grantButton])
    await expect(dialog.allow()).rejects.toThrow(/permission_allow_button.*failed - Timed out after 5000ms/)
  })
})

// ── listener errors ───────────────────────────────────────────────────────────

describe('DeviceEvents listener errors', () => {
  function events() {
    const stream = { on: () => {} } as unknown as EventStream
    return new DeviceEvents(stream, grpc, cache, {} as Waiter, () => true)
  }

  it('keeps a rejected async listener for the test instead of an unhandled rejection', async () => {
    const e = events()
    const other = vi.fn()
    e.on('system', async () => {
      throw new Error('tapping was not delivered')
    })
    e.on('system', other)
    e.emit('system', { action: 'launch' })
    await new Promise((r) => setImmediate(r))
    expect(other).toHaveBeenCalled()
    expect(e.takeListenerError()?.message).toBe("device.on('system') listener failed: tapping was not delivered")
    expect(e.takeListenerError()).toBeUndefined()
  })

  it('keeps a listener that throws, and only the first error', () => {
    const e = events()
    e.on('system', () => {
      throw new Error('first')
    })
    e.emit('system', { action: 'a' })
    e.emit('system', { action: 'b' })
    expect(e.takeListenerError()?.message).toMatch(/first$/)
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

describe('playProtectPrompt()', () => {
  it("returns the texts of Google Play Protect's prompt", () => {
    const nodes = [
      node({ node_key: 'a:w3/0', package_name: 'com.google.android.gms', text: 'Send app for a security check?' }),
      node({ node_key: 'b:w3/1', package_name: 'com.google.android.gms', text: "Don't send" }),
      node({ node_key: 'c:w1/0', package_name: 'com.example.app', text: 'Welcome' }),
    ]
    expect(playProtectPrompt(nodes)).toBe(`"Send app for a security check?", "Don't send"`)
  })

  it('is null without one', () => {
    expect(
      playProtectPrompt([node({ node_key: 'c:w1/0', package_name: 'com.example.app', text: 'Welcome' })])
    ).toBeNull()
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
