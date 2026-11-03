import { EventEmitter } from 'events'
import type { EventStream, UIEvent } from '../session/EventStream.js'
import { eventTypes } from '../session/EventStream.js'
import {
  PermissionDialog,
  AndroidPermission,
  detectPermissionDialog,
  isPermissionDialogPresent,
} from '../session/PermissionDialog.js'
import { AnrDialog, detectAnrDialog, isAnrDialogPresent } from '../session/AnrDialog.js'
import type { AppFailure } from '../session/AppFailure.js'
import { StateDetector, AccessibilityTree } from '../state/StateDetector.js'
import type { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { GrpcClient } from '../transport/GrpcClient.js'
import type { NetworkEvent } from '../api/MockServer.js'
import type { ActionEvent } from '../Locator.js'
import { userError } from '../utils/userError.js'
import { DEFAULT_TIMEOUT } from './context.js'

export type NavigationEvent = { from: string; to: string; fromLabel: string; toLabel: string }

/** A device-level operation (lifecycle, settings, network, notifications), recorded in the trace. */
export type SystemEvent = { action: string; detail?: string; durationMs?: number }

export type DeviceEventMap = {
  [K in UIEvent['type']]: (event: UIEvent) => void
} & {
  '*': (event: UIEvent) => void
  permission: (dialog: PermissionDialog) => void
  anr: (dialog: AnrDialog) => void
  /** The app under test crashed or stopped responding (see `Device.on`). */
  appFailure: (failure: AppFailure) => void
  action: (event: ActionEvent) => void
  navigation: (event: NavigationEvent) => void
  system: (event: SystemEvent) => void
  /** The app sent a request to the mock server and got a response (or a simulated failure). */
  request: (event: NetworkEvent) => void
}

export type DeviceEventType = keyof DeviceEventMap

type EventValue<K extends DeviceEventType> = Parameters<DeviceEventMap[K]>[0]

/**
 * Turns the daemon's event stream into the events tests subscribe to with
 * `device.on()`: raw UI events, permission and ANR dialogs, app failures and
 * screen navigation, plus the actions and system operations recorded for the trace.
 */
export class DeviceEvents {
  private readonly emitter = new EventEmitter()
  private readonly detector = new StateDetector()
  private currentLabel: string | null = null
  private currentHash: string | null = null
  private permissionDialogOpen = false
  private anrDialogOpen = false

  readonly emitAction = (e: ActionEvent): void => {
    this.emitter.emit('action', e)
  }

  constructor(
    stream: EventStream,
    private readonly grpc: GrpcClient,
    private readonly treeCache: TreeCache,
    private readonly waiter: Waiter,
    private readonly isAppUnderTest: (packageName: string) => boolean
  ) {
    stream.on('event', (event: UIEvent) => this.handle(event))
  }

  emit<K extends DeviceEventType>(type: K, value: EventValue<K>): void {
    this.emitter.emit(type, value)
  }

  emitSystem(action: string, detail?: string, startedAt?: number): void {
    this.emit('system', {
      action,
      ...(detail !== undefined && { detail }),
      ...(startedAt !== undefined && { durationMs: Date.now() - startedAt }),
    })
  }

  private async handle(event: UIEvent): Promise<void> {
    this.treeCache.applyEvent(event)
    for (const type of eventTypes(event)) this.emitter.emit(type, event)
    this.emitter.emit('*', event)
    if (event.app_failure && this.isAppUnderTest(event.app_failure.package_name)) {
      const f = event.app_failure
      const failure: AppFailure = {
        kind: f.kind === 'CRASH' ? 'crash' : 'anr',
        packageName: f.package_name,
        pid: f.pid,
        reason: f.reason,
        stacktrace: f.stacktrace,
        at: Date.now(),
      }
      this.waiter.recordAppFailure(failure)
      this.emit('appFailure', failure)
      return
    }
    const permDialog = detectPermissionDialog(event, this.grpc, this.treeCache)
    if (permDialog && !this.permissionDialogOpen) {
      this.permissionDialogOpen = true
      this.emit('permission', permDialog)
    }
    const anrDialog = detectAnrDialog(event, this.grpc, this.treeCache)
    if (anrDialog && !this.anrDialogOpen) {
      this.anrDialogOpen = true
      this.emit('anr', anrDialog)
    }

    const prevHash = this.currentHash
    const prevLabel = this.currentLabel
    let tree: AccessibilityTree
    try {
      tree = await this.treeCache.get()
    } catch {
      // Daemon unreachable - waits and actions surface the error to the test.
      return
    }

    if (this.permissionDialogOpen && !isPermissionDialogPresent(tree)) this.permissionDialogOpen = false
    if (this.anrDialogOpen && !isAnrDialogPresent(tree)) this.anrDialogOpen = false

    const hash = this.detector.hash(tree)
    const label = event.destination || this.detector.label(tree)
    this.currentHash = hash
    this.currentLabel = label

    if (prevLabel !== null && label !== prevLabel) {
      this.emit('navigation', { from: prevHash ?? hash, to: hash, fromLabel: prevLabel, toLabel: label })
    }
  }

  on<K extends DeviceEventType>(type: K, handler: DeviceEventMap[K]): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.emitter.on(type, handler as any)
  }

  off<K extends DeviceEventType>(type: K, handler: DeviceEventMap[K]): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.emitter.off(type, handler as any)
  }

  waitForEvent<K extends DeviceEventType>(
    stack: string,
    event: K,
    optionsOrPredicate?:
      | ((value: EventValue<K>) => boolean | Promise<boolean>)
      | { predicate?: (value: EventValue<K>) => boolean | Promise<boolean>; timeout?: number }
  ): Promise<EventValue<K>> {
    const { predicate, timeout = DEFAULT_TIMEOUT } =
      typeof optionsOrPredicate === 'function'
        ? { predicate: optionsOrPredicate, timeout: DEFAULT_TIMEOUT }
        : (optionsOrPredicate ?? {})

    return new Promise<EventValue<K>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.emitter.off(event as string, handler)
        reject(userError(`waitForEvent('${String(event)}') timed out after ${timeout}ms`, stack))
      }, timeout)

      const handler = async (value: EventValue<K>) => {
        try {
          if (!predicate || (await predicate(value))) {
            clearTimeout(timer)
            this.emitter.off(event as string, handler)
            resolve(value)
          }
        } catch (err) {
          clearTimeout(timer)
          this.emitter.off(event as string, handler)
          reject(err)
        }
      }

      this.emitter.on(event as string, handler)
    })
  }

  waitForPermission(
    stack: string,
    permission: AndroidPermission | undefined,
    timeout: number
  ): Promise<PermissionDialog> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.emitter.off('permission', handler)
        const what = permission ? `'${permission}' permission` : 'permission dialog'
        reject(userError(`waitForPermission: no ${what} appeared within ${timeout}ms`, stack))
      }, timeout)
      const handler = (dialog: PermissionDialog) => {
        if (permission && dialog.permission !== permission) return
        clearTimeout(timer)
        this.emitter.off('permission', handler)
        resolve(dialog)
      }
      this.emitter.on('permission', handler)
    })
  }

  waitForNavigation(to: string, timeout: number): Promise<void> {
    if (this.currentLabel === to) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const onNav = (event: NavigationEvent) => {
        if (event.toLabel !== to) return
        clearTimeout(timer)
        this.emitter.off('navigation', onNav)
        resolve()
      }
      const timer = setTimeout(() => {
        this.emitter.off('navigation', onNav)
        reject(new Error(`Timed out after ${timeout}ms waiting for navigation to "${to}"`))
      }, timeout)
      this.emitter.on('navigation', onNav)
    })
  }
}
