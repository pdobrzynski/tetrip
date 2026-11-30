# API reference

This page lists the public API of `@tetrip/client`. For the `tetrip` command line, see the [CLI reference](/cli).

| Import | Contents |
|---|---|
| `@tetrip/client/fixtures` | `test`, `expect`, `makeTest`, `configureTest`, `defaultShouldRetry` |
| `@tetrip/client` | `defineConfig`, `Device`, `AppFailureError`, `UnsupportedError`, `Diagnostics` and types |
| `@tetrip/client/pool` | `AllocationServer`, `PoolClient` |

## Test

### test

Vitest's `test` with two fixtures: `device` and [request](#requestclient). The device connects before a test that uses it and disconnects after it. A test that doesn't use `device` gets no device. It uses the default options of [makeTest](#maketestoptions).

#### Usage

```ts
import { test, expect } from '@tetrip/client/fixtures'

test('home screen', async ({ device }) => {
  await device.launchApp('com.example.app')
  await expect(device.getById('screen_home')).toBeVisible()
})
```

The object also has `test.describe`, `test.beforeEach`, `test.afterEach`, `test.beforeAll`, `test.afterAll`, `test.only`, `test.skip` and `test.makeTest`.

### makeTest(options?)

Creates a `test` function with custom options.

#### Usage

```ts
import { makeTest } from '@tetrip/client/fixtures'

const test = makeTest({
  scope: 'file',
  reset: async (device) => {
    await device.launchApp('com.example.app', { restart: true })
  },
})
```

#### Arguments

| Option | Type | Default | Description |
|---|---|---|---|
| `scope` | `'test' \| 'file' \| 'session'` | `'test'` | One connection per test, per file, or per Vitest worker |
| `serial` | `string` | first device | ADB serial to connect to. Ignored under `tetrip run` |
| `reset` | `(device) => Promise<void>` | | Runs before every test and every retry |
| `skipResetIf` | `(device) => Promise<boolean>` | | Return `true` to skip `reset` |
| `stateCheck` | `(device) => Promise<void>` | | Runs before `reset`. Throw to fail the test with a state leak error |
| `api` | `boolean \| { routes?, proxy? }` | `false` | Start the mock server and pass its address to every cold launch as a launch extra. `proxy: { hosts?, inspect? }` uses proxy mode instead. `routes(device)` adds routes before `reset` |
| `retries` | `number` | `0` | Retries after a transient error |
| `retryOn` | `(err: unknown) => boolean` | [defaultShouldRetry](#defaultshouldretryerr) | Decides which errors are retried |
| `traceDir` | `string \| false` | `'results/traces'` | Folder for traces. `false` turns tracing off |
| `traceMode` | `'off' \| 'on' \| 'on-failure' \| 'on-retry'` | `'on-failure'` | When to save a trace |
| `screenshots` | `'off' \| 'on-failure' \| 'on-action'` | `'on-failure'` | When to take screenshots |
| `verbose` | `boolean` | `false` | Save every field of every changed element in the trace |
| `listeners` | `DeviceListeners` | | Handlers for `'*'`, `navigation`, `action` and `permission`, attached for the life of the connection |
| `beforeSession` | `({ device }) => Promise<void>` | | Runs once when the worker connects. `scope: 'session'` only |
| `afterSession` | `({ device }) => Promise<void>` | | Runs once when the worker exits. `scope: 'session'` only |
| `config` | `TetripConfig` | | Reads `daemon.timeout` and `daemon.port` |
| `devices` | `readonly string[]` | | Names of devices for a multi-device test. Each name becomes a fixture |
| `serials` | `Record<string, string>` | | Serials by device name, when not using `tetrip run` |

With `devices`, the `reset`, `skipResetIf` and `stateCheck` functions receive an object with one device per name.

```ts
const test = makeTest({
  devices: ['sender', 'receiver'] as const,
  reset: async ({ sender, receiver }) => {
    await Promise.all([sender.launchApp('com.example.chat'), receiver.launchApp('com.example.chat')])
  },
})

test('message arrives', async ({ sender, receiver }) => {
  // ...
})
```

#### Returns

- `TetripTest`, or `MultiDeviceTest` when `devices` is set.

### test.makeTest(options?)

Creates a new `test` with the options of the current one, changed by `options`.

#### Usage

```ts
const slowTest = test.makeTest({ retries: 2 })
```

### configureTest(options)

Sets defaults for every `makeTest()` call made after it. Accepts the same options as `makeTest`, except `scope`, `reset`, `skipResetIf`, `beforeSession`, `afterSession`, `devices` and `serials`.

The prebuilt `test` is created when the module loads, so `configureTest` does not change it.

#### Usage

```ts
import { configureTest } from '@tetrip/client/fixtures'

configureTest({ retries: 1, traceMode: 'on-retry' })
```

### defaultShouldRetry(err)

The default `retryOn` function. Returns `true` for connection errors between the test and the daemon (`UNAVAILABLE`, `DEADLINE_EXCEEDED`, "Could not connect"). Returns `false` for assertion failures, timeouts, crashes of the app and errors from `reset`.

#### Usage

```ts
import { makeTest, defaultShouldRetry } from '@tetrip/client/fixtures'

const test = makeTest({
  retries: 2,
  retryOn: (err) => defaultShouldRetry(err) || String(err).includes('SocketTimeout'),
})
```

## Configuration

### defineConfig(config)

Returns the config with types. Use it in `tetrip.config.ts`.

#### Usage

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  devices: [{ serial: 'emulator-5554', name: 'Pixel 8 API 35' }],
  timeout: 30_000,
  trace: { mode: 'on-failure', screenshots: 'on-action' },
  reporter: 'junit',
})
```

#### Arguments

| Option | Type | Default | Description |
|---|---|---|---|
| `devices` | `Array<{ serial: string; name?: string }>` | `adb devices` | Devices to run on |
| `daemon.apkPath` | `string` | bundled APK | Custom daemon APK |
| `daemon.port` | `number` | `7777` | First local port for ADB forwards |
| `daemon.timeout` | `number` | `15000` | Time to wait for the daemon, in ms |
| `animations` | `boolean` | `true` | `false` turns device animations off during `tetrip run` and restores them after |
| `keyboard` | `'hidden' \| 'shown'` | `'hidden'` | Whether the on-screen keyboard may show during tests. A test can switch with [`device.setKeyboard()`](#devicesetkeyboardmode) |
| `retries` | `number` | `0` | Retries after a transient error |
| `defaultTimeout.actionTimeout` | `number` | `5000` | Auto-wait timeout for actions, in ms |
| `defaultTimeout.expectTimeout` | `number` | `5000` | Retry timeout for assertions, in ms |
| `defaultTimeout.visualTimeout` | `number` | `5000` | Screenshot timeout for `toHaveView`, in ms |
| `timeout` | `number` | `5000` | Timeout per test, in ms |
| `hookTimeout` | `number` | `10000` | Timeout for `beforeAll` and `afterAll`, in ms |
| `bail` | `number` | | Stop after this many failures |
| `slowTestThreshold` | `number` | `300` | Slow test threshold, in ms |
| `testMatch` | `string[]` | Vitest default | Glob patterns for test files |
| `reporter` | `'html' \| 'json' \| 'junit'` or an array | | Extra reporters |
| `outputDir` | `string` | `'./results'` | Folder for reports and traces |
| `trace.mode` | `'off' \| 'on' \| 'on-failure' \| 'on-retry'` | `'on-failure'` | When to save a trace |
| `trace.screenshots` | `'off' \| 'on-failure' \| 'on-action'` | `'on-failure'` | When to take screenshots |
| `trace.outputDir` | `string` | `'{outputDir}/traces'` | Folder for traces |
| `trace.verbose` | `boolean` | `false` | Full element data in traces |
| `visualTesting.snapshotDir` | `string` | next to each test file | Folder for reference images |
| `visualTesting.threshold` | `number` | `0.1` | Color threshold, from 0 to 1 |
| `app` | `string` | | Package of the app under test |
| `api.devicePort` | `number` | `8765` | Port the app reaches the mock server on, on the device |
| `api.extra` | `string` | `'baseUrl'` | Name of the launch extra with the mock server address |
| `api.proxy.hosts` | `string[]` | | Hosts the routes answer for in proxy mode. `*.example.com` covers subdomains |
| `api.proxy.inspect` | `string[]` | | Hosts decrypted and forwarded to the real server in proxy mode |
| `api.request.baseUrl` | `string` | | Base URL for relative URLs of the `request` fixture |
| `api.request.headers` | `Record<string, string>` | | Headers sent with every request of the `request` fixture |
| `api.request.timeout` | `number` | `30000` | Timeout for requests of the `request` fixture, in ms |
| `push.fcm.serviceAccount` | `string` | | Path to the Firebase service account key. A secret: keep it out of the repository |

## Device

`Device` is a connection to one Android device. Tests receive it as the `device` fixture.

### Device.connect(serial?, options?)

Opens a connection to a daemon that is already running. Fixtures call this for you. Use it in scripts outside of tests.

#### Usage

```ts
import { Device } from '@tetrip/client'

const device = await Device.connect('emulator-5554')
await device.getByText('Settings').tap()
await device.disconnect()
```

#### Arguments

- `serial` string (optional). ADB serial. Defaults to the first device.
- `options` Object (optional)
  - `timeout` number. Time to wait for the daemon, in ms. Default: `15000`.
  - `port` number. Local port of the ADB forward. Default: `7777`.
  - `keyboard` `'hidden' | 'shown'`. Whether the on-screen keyboard may show. Default: `keyboard` from `tetrip.config.ts`, else `'hidden'`.

#### Returns

- `Promise<Device>`

### device.disconnect()

Closes the connection and the event stream.

#### Returns

- `Promise<void>`

### device.getById(resourceId)

Creates a locator that matches a Compose `testTag` or an Android resource ID. The package prefix is optional.

#### Usage

```ts
await device.getById('btn_login').tap()
```

#### Arguments

- `resourceId` string. Matches `btn_login` and `com.example.app:id/btn_login`.

#### Returns

- [Locator](#locator)

### device.getByText(text)

Creates a locator that matches the visible text of an element. The match is exact and case-sensitive. An input field also matches by its hint, also after text was typed into it.

#### Usage

```ts
await device.getByText('Log in').tap()
```

#### Returns

- [Locator](#locator)

### device.getByContentDesc(contentDesc)

Creates a locator that matches the accessibility `contentDescription`. The match is exact.

#### Usage

```ts
await device.getByContentDesc('Open menu').tap()
```

#### Returns

- [Locator](#locator)

### device.getByBounds(bounds)

Creates a locator that matches an element by its position on screen.

#### Usage

```ts
device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596 })
device.getByBounds({ left: 32, top: 540, width: 411, height: 56, tolerance: 4 })
```

#### Arguments

- `bounds` Object
  - `left`, `top` number
  - `right`, `bottom` number, or `width`, `height` number
  - `tolerance` number (optional). Allowed difference in pixels. Default: `0`.

#### Returns

- [Locator](#locator)

### device.locator(query)

Creates a locator from any combination of fields. An element must match every field.

#### Usage

```ts
device.locator({ className: 'Button', text: 'Submit' })
```

#### Arguments

- `query` Object
  - `text` string. Exact match on the visible text, or on an input field's hint.
  - `contentDesc` string. Exact match on the content description.
  - `resourceId` string. Match on the ID, with or without the package prefix.
  - `className` string. Partial, case-insensitive match on the class name.
  - `bounds` Object. See [device.getByBounds](#devicegetbyboundsbounds).

#### Returns

- [Locator](#locator)

### device.launchApp(packageId, options?)

Starts the app through its launcher activity and waits until it is in the foreground, or a permission dialog is shown.

#### Usage

```ts
await device.launchApp('com.example.app')
await device.launchApp('com.example.app', { restart: true })
await device.launchApp('com.example.app', { extras: { onboarding: false } })
```

#### Arguments

- `packageId` string
- `options` Object (optional)
  - `restart` boolean. Stop the app first for a cold start. Data is kept. Default: `false`.
  - `extras` `Record<string, string | number | boolean | null>`. Values for the launch intent. Implies `restart: true`.
  - `timeout` number. Default: `20000`.

#### Returns

- `Promise<void>`

### device.launchActivity(component, options?)

Starts an activity by its component name and waits until the app is in the foreground.

#### Usage

```ts
await device.launchActivity('com.example.app/.LoginActivity')
```

#### Arguments

- `component` string. In the form `package/activity`.
- `options` Object (optional)
  - `timeout` number. Default: `20000`.

#### Returns

- `Promise<void>`

### device.resetApp(packageId, options?)

Stops the app, clears its data, grants permissions and launches it again.

#### Usage

```ts
await device.resetApp('com.example.app')
await device.resetApp('com.example.app', { clearData: false })
await device.resetApp('com.example.app', { permissions: ['android.permission.CAMERA'] })
```

#### Arguments

- `packageId` string
- `options` Object (optional)
  - `clearData` boolean. Default: `true`.
  - `permissions` string[]. Granted after the data is cleared and before the launch. Permissions that do not exist on the device's API level are skipped. Default: `[]`.
  - `launch` boolean. Set to `false` to leave the app stopped. Default: `true`.
  - `extras` `Record<string, string | number | boolean | null>`. Values for the launch intent.
  - `timeout` number. Default: `20000`.

#### Returns

- `Promise<void>`

### device.stopApp(packageId)

Force-stops the app. Data is kept.

#### Returns

- `Promise<void>`

### device.grantPermission(packageId, permission)

Grants a runtime permission without showing the system dialog.

#### Usage

```ts
await device.grantPermission('com.example.app', 'android.permission.CAMERA')
```

#### Returns

- `Promise<void>`

### device.revokePermission(packageId, permission)

Revokes a runtime permission.

#### Returns

- `Promise<void>`

### device.openDeepLink(url, packageId?, options?)

Opens a deep link with a `VIEW` intent. With `packageId`, sends it to that app only and waits until the app is in the foreground.

#### Usage

```ts
await device.openDeepLink('example://orders/42', 'com.example.app')
```

#### Arguments

- `url` string
- `packageId` string (optional)
- `options` Object (optional)
  - `timeout` number. Default: `20000`.

#### Returns

- `Promise<void>`

### device.background(options?)

Sends the app to the background, like pressing Home. Resolves when no launched app is on screen.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### device.foreground(packageId, options?)

Brings the app's task back to the front, like tapping its launcher icon. The app resumes where it was.

#### Usage

```ts
await device.background()
await device.foreground('com.example.app')
```

#### Arguments

- `packageId` string
- `options` Object (optional)
  - `timeout` number. Default: `20000`.

#### Returns

- `Promise<void>`

### device.simulateProcessDeath(packageId, options?)

Sends the app to the background, kills its process as Android does when it needs memory, and returns to it. The task and its saved state are kept, so the app must restore its screen.

#### Usage

```ts
await device.getById('input_note').type('draft')
await device.simulateProcessDeath('com.example.app')
await expect(device.getById('input_note')).toHaveText('draft')
```

#### Arguments

- `packageId` string
- `options` Object (optional)
  - `timeout` number. Default: `20000`.

#### Returns

- `Promise<void>`

### device.installApp(packageId, apk, options?)

Uninstalls the app with its data, then installs the APK. If Google Play Protect shows a prompt about the APK on the device, it fails at once with the prompt's text: the install would wait until someone answers it.

#### Usage

```ts
await device.installApp('com.example.app', 'builds/app-v1.apk')
await device.installApp('com.example.app', ['base.apk', 'split_config.arm64_v8a.apk'])
```

#### Arguments

- `packageId` string
- `apk` string, or string[] for the base APK and its splits
- `options` Object (optional)
  - `grantPermissions` boolean. Grant every runtime permission of the manifest. Default: `false`.
  - `timeout` number. Default: `120000`.

#### Returns

- `Promise<void>`

### device.updateApp(packageId, apk, options?)

Installs the APK over the installed app and keeps its data, as a store update does. Both builds must be signed with the same key.

#### Usage

```ts
await device.updateApp('com.example.app', 'builds/app-v2.apk')
```

#### Arguments

- `packageId` string
- `apk` string, or string[] for the base APK and its splits
- `options` Object (optional)
  - `downgrade` boolean. Allow a lower `versionCode`. Debuggable builds only. Default: `false`.
  - `grantPermissions` boolean. Default: `false`.
  - `timeout` number. Default: `120000`.

#### Returns

- `Promise<void>`

### device.uninstallApp(packageId)

Uninstalls the app with its data. Does nothing if it is not installed.

#### Returns

- `Promise<void>`

### device.appInfo(packageId)

Reads the version and build flags of an installed app.

#### Usage

```ts
const info = await device.appInfo('com.example.app')
expect(info?.versionCode).toBe(2)
```

#### Returns

- `Promise<`[AppInfo](#appinfo)` | null>`. `null` if the app is not installed.

### device.rotate(orientation, options?)

Rotates the screen and turns auto-rotate off. Resolves when the app has the new orientation. Restored after the test.

#### Usage

```ts
await device.rotate('landscape')
```

#### Arguments

- `orientation` `'portrait' | 'landscape' | 'reverse-portrait' | 'reverse-landscape'`
- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`. Rejects if the display does not rotate, for example when the app locks its orientation.

### device.setDarkMode(dark, options?)

Switches the system to dark or light mode. Resolves when the app has the new mode. Restored after the test.

#### Arguments

- `dark` boolean
- `options` Object (optional)
  - `timeout` number. Default: `15000`.

#### Returns

- `Promise<void>`

### device.setFontScale(scale, options?)

Sets the system font size. `1.0` is the default, Android offers up to `2.0`. Resolves when the app has the new size. Restored after the test.

#### Arguments

- `scale` number
- `options` Object (optional)
  - `timeout` number. Default: `15000`.

#### Returns

- `Promise<void>`

### device.lock(options?)

Turns the screen off and locks the device. Resolves when the app is paused. Unlocked after the test.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### device.unlock(options?)

Wakes the screen and dismisses the lock screen. Resolves once the lock screen is gone. Works only without a secure lock: PIN, pattern or password. With one, it fails and says so.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### device.simulateIncomingCall(number)

Rings the device with a call from `number`. Resolves when the call rings. Emulator only. Hung up after the test if still active.

#### Usage

```ts
await device.simulateIncomingCall('5551234')
await device.answerCall()
await device.endCall('5551234')
```

#### Returns

- `Promise<void>`. Throws an [UnsupportedError](#unsupportederror) on other devices.

### device.answerCall()

Answers the ringing call, like pressing the call button. Resolves when the call is connected.

#### Returns

- `Promise<void>`

### device.endCall(number)

Ends the call from `number`, ringing or answered, as if the caller hung up. Emulator only.

#### Returns

- `Promise<void>`

### device.simulateSms(number, text)

Delivers a text message from `number`. Emulator only.

#### Returns

- `Promise<void>`

### device.goOffline(options?)

Turns Wi-Fi and mobile data off and resolves when the device has no network. The mock server refuses requests too. Restored after the test. Not available over adb over Wi-Fi.

#### Usage

```ts
await device.goOffline()
await expect(device.getById('banner_offline')).toBeVisible()
await device.goOnline()
```

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `15000`.

#### Returns

- `Promise<void>`

### device.goOnline(options?)

Turns Wi-Fi and mobile data back on and resolves when the device has a network.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `15000`.

#### Returns

- `Promise<void>`

### device.setNetworkProfile(profile)

Slows the network down. Real traffic is slowed on the emulator. Mock server responses are slowed on any device. Restored after the test.

#### Usage

```ts
await device.setNetworkProfile('edge')
await device.setNetworkProfile({ downKbps: 200, upKbps: 50, latencyMs: 300 })
```

#### Arguments

- `profile` `'gsm' | 'edge' | 'umts' | 'hsdpa' | 'lte' | 'full'`, or Object
  - `downKbps` number (optional)
  - `upKbps` number (optional)
  - `latencyMs` number (optional)

#### Returns

- `Promise<void>`

### device.route(spec, response, options?)

Answers the app's requests to the mock server that match `spec`. The route added last wins. Routes are cleared after each test.

#### Usage

```ts
await device.route('POST /login', { status: 401, json: { error: 'invalid_credentials' } })
await device.route('GET /items/:id', (req) => ({ json: { id: req.params.id } }))
await device.route('GET /items', { status: 500 }, { times: 1 })
```

#### Arguments

- `spec` string. `'METHOD /path'`, or `'/path'` for any method. `:name` matches one segment, a trailing `*` matches the rest. Add a host to match only that host: `'GET api.example.com/items'`, or `'*.example.com'` for subdomains. Query parameters in the pattern must be in the request: `'GET /search?q=dune'`, or `q=*` for any value.
- `response` [MockResponse](#mockresponse), or a function `(request: RecordedRequest) => MockResponse | Promise<MockResponse>`
- `options` Object (optional)
  - `times` number. Answer only this many requests, then let the next matching route answer.
  - `match` `(request: RecordedRequest) => boolean`. Answer only requests it returns `true` for. Others go to the next matching route.

#### Returns

- `Promise<void>`

### device.waitForRequest(spec, options?)

Resolves with the first request matching `spec` that an earlier call has not returned. It can be a request that already arrived or the next one to arrive.

#### Usage

```ts
const req = await device.waitForRequest('POST /login')
expect(req.json()).toEqual({ email: 'qa@example.com', password: 'hunter2' })
```

#### Arguments

- `spec` string. Same patterns as [device.route](#deviceroutespec-response-options).
- `options` Object (optional)
  - `timeout` number. Default: `5000`.
  - `match` `(request: RecordedRequest) => boolean`. Only requests it returns `true` for.

#### Returns

- `Promise<`[RecordedRequest](#recordedrequest)`>`. Rejects after the timeout with the list of requests that did arrive. It resolves before the request is answered.

### device.waitForResponse(spec, options?)

Like [device.waitForRequest](#devicewaitforrequestspec-options), but resolves once the request is answered: by a route, or by the real server for an inspected host.

#### Usage

```ts
await device.getById('btn_login').tap()
const res = await device.waitForResponse('POST /login')
expect(res?.status).toBe(401)
expect(res?.request.json()).toEqual({ email: 'qa@example.com', password: 'wrong' })
```

#### Arguments

- `spec` string. Same patterns as [device.route](#deviceroutespec-response-options).
- `options` Object (optional)
  - `timeout` number. Covers both the request and its answer. Default: `5000`.
  - `match` `(request: RecordedRequest) => boolean`. Only requests it returns `true` for.

#### Returns

- `Promise<`[RecordedResponse](#recordedresponse)` | null>`. `null` when no answer was sent, for example for a route with `fail`, or when an inspected host's server could not be reached.

### device.requests()

Every request the app sent to the mock server during this test, oldest first.

#### Returns

- [RecordedRequest](#recordedrequest)[]

### device.apiBaseUrl

The address the app reaches the mock server on, for example `http://localhost:8765`.

### device.broadcast(packageId, action, extras?)

Sends a broadcast to one app. Manifest receivers get it even when the app is stopped.

#### Usage

```ts
await device.broadcast('com.example.app', 'com.example.app.debug.POST_NOTIFICATION', { title: 'Order shipped' })
```

#### Arguments

- `packageId` string
- `action` string
- `extras` `Record<string, string | number | boolean | null>` (optional)

#### Returns

- `Promise<{ code: number; data: string | null }>`. The receiver's result. Code `0` and no data usually mean that no receiver handled it.

### device.openNotifications(options?)

Opens the notification shade. Resolves when it is on screen. Its notifications are then found by normal locators. Closed after the test if still open.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### device.closeNotifications(options?)

Closes the notification shade. Resolves when it is gone.

#### Returns

- `Promise<void>`

### device.listNotifications(packageId?)

The notifications that are posted now, of one app or of every app. Snoozed notifications and group summaries added by the system are left out.

#### Usage

```ts
const [n] = await device.listNotifications('com.example.app')
expect(n).toMatchObject({ title: 'Order shipped', channel: 'orders', importance: 'high' })
```

#### Returns

- `Promise<`[NotificationInfo](#notificationinfo)`[]>`

### device.waitForNotification(packageId, match, options?)

Resolves when the app has a notification that matches.

#### Usage

```ts
await device.waitForNotification('com.example.app', 'Order shipped')
await device.waitForNotification('com.example.app', /shipped/)
await device.waitForNotification('com.example.app', (n) => n.channel === 'orders')
```

#### Arguments

- `packageId` string
- `match` string, RegExp or `(n: NotificationInfo) => boolean`. A string must equal the title.
- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<`[NotificationInfo](#notificationinfo)`>`. Rejects after the timeout with the list of the app's notifications.

### device.clearNotifications(packageId, options?)

Removes the app's notifications. Android lets only the app cancel them, so this **stops the app**. Call it before you launch the app.

#### Arguments

- `packageId` string
- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### device.sendPush(message)

Sends a real push message through Firebase Cloud Messaging. Needs Google Play services on the device and a service account key. Resolves when FCM accepted the message.

#### Usage

```ts
await device.sendPush({ token, title: 'Order shipped', data: { deeplink: 'example://orders/42' } })
await device.sendPush({ token, data: { type: 'sale' } })
```

#### Arguments

- `message` [PushMessage](#pushmessage)

#### Returns

- `Promise<string>`. The message name FCM returned.

### device.waitForFcmToken(options?)

Resolves with the app's FCM registration token. By default, it reads the token from the request the app sends to its backend, the mock server.

#### Usage

```ts
await device.route('POST /push-token', { status: 204 })
const token = await device.waitForFcmToken()
```

#### Arguments

- `options` Object (optional)
  - `request` string. The request that carries the token. Default: `'POST /push-token'`.
  - `logcat` `{ packageId: string; tag: string }`. Read the token from the app's log instead.
  - `timeout` number. Default: `30000`.

#### Returns

- `Promise<string>`

### device.goBack()

Presses Back.

#### Returns

- `Promise<void>`

### device.pressKey(key)

Presses a hardware key.

#### Usage

```ts
await device.pressKey('enter')
```

#### Arguments

- `key` `'back' | 'home' | 'enter' | 'delete' | 'tab' | 'space' | 'escape' | 'menu' | 'volume_up' | 'volume_down' | 'power' | 'dpad_up' | 'dpad_down' | 'dpad_left' | 'dpad_right' | 'dpad_center'`

#### Returns

- `Promise<void>`

### device.isKeyboardVisible()

Returns whether the soft keyboard is shown right now. Does not wait.

#### Returns

- `Promise<boolean>`

### device.waitForKeyboard(options?)

Waits until the soft keyboard is shown, or hidden. While Tetrip keeps the keyboard hidden, waiting for it to show fails at once. See [device.setKeyboard](#devicesetkeyboardmode).

#### Usage

```ts
await device.setKeyboard('shown')
await device.getById('input_email').tap()
await device.waitForKeyboard()
```

#### Arguments

- `options` Object (optional)
  - `visible` boolean. Wait for hidden with `false`. Default: `true`.
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### device.hideKeyboard()

Hides the soft keyboard. Throws if it is still shown afterwards.

#### Returns

- `Promise<void>`

### device.setKeyboard(mode)

Lets the on-screen keyboard show, or keeps it from showing, for the rest of the test. The next test starts with `keyboard` from `tetrip.config.ts` again, `'hidden'` by default. While it is hidden, text still reaches fields.

#### Usage

```ts
await device.setKeyboard('shown')
await device.getById('input_email').tap()
await device.waitForKeyboard()
```

#### Arguments

- `mode` `'hidden' | 'shown'`

#### Returns

- `Promise<void>`

### device.screenshot(timeout?)

Takes a JPEG screenshot. Hides the keyboard first.

#### Usage

```ts
const jpeg = await device.screenshot()
fs.writeFileSync('screen.jpg', jpeg)
```

#### Returns

- `Promise<Buffer>`

### device.waitFor(predicate, timeout?)

Waits until `predicate` returns `true` for the current accessibility tree. The predicate runs again after every UI change.

`tree.nodes` is a flat list in tree order. To find a node's parents, use its `node_key` (see [AccessibilityNode](#accessibilitynode)).

#### Usage

```ts
await device.waitFor((tree) => tree.nodes.some((n) => n.text === 'Done'))
```

#### Arguments

- `predicate` `(tree: AccessibilityTree) => boolean`
- `timeout` number (optional). Default: `5000`.

#### Returns

- `Promise<void>`

### device.waitForNavigation(options)

Waits until the screen label equals `to`. Resolves right away if it already does.

#### Usage

```ts
await device.waitForNavigation({ to: 'screen_dashboard' })
```

#### Arguments

- `options` Object
  - `to` string. Screen label.
  - `timeout` number (optional). Default: `5000`.

#### Returns

- `Promise<void>`

### device.idle(quietMs?, timeout?)

Waits until no UI event has arrived for `quietMs`.

#### Arguments

- `quietMs` number (optional). Default: `300`.
- `timeout` number (optional). Default: `5000`.

#### Returns

- `Promise<void>`

### device.waitForScrollIdle(timeout?)

Waits until no UI event has arrived for 100 ms. Use it after a scroll.

#### Arguments

- `timeout` number (optional). Default: `3000`.

#### Returns

- `Promise<void>`

### device.on(event, handler)

Adds an event listener. See [Events](#events). The listener can be async. If it throws or its promise rejects, the test fails with that error when its body finishes.

#### Usage

```ts
device.on('permission', (dialog) => dialog.allow())
device.on('NODE_APPEARED', (event) => console.log(event.diffs.length))
```

### device.off(event, handler)

Removes a listener added with `device.on()`.

### device.waitForEvent(event, optionsOrPredicate?)

Waits for an event and returns its value. Create the promise before the action that causes the event.

#### Usage

```ts
const stable = device.waitForEvent('FRAME_STABLE')
await device.getById('btn_submit').tap()
await stable
```

#### Arguments

- `event` string. Any event name from [Events](#events).
- `optionsOrPredicate` function or Object (optional)
  - `predicate` `(value) => boolean | Promise<boolean>`
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise` of the event value.

### device.waitForPermission(permission?, timeout?)

Waits for a permission dialog. Pass a permission group to wait for a specific one.

#### Usage

```ts
const [dialog] = await Promise.all([
  device.waitForPermission('camera'),
  device.getById('btn_open_camera').tap(),
])
await dialog.allowWhileUsing()
```

#### Arguments

- `permission` [AndroidPermission](#androidpermission) (optional)
- `timeout` number (optional). Default: `10000`.

#### Returns

- `Promise<`[PermissionDialog](#permissiondialog)`>`

### device.batch()

Creates a [BatchBuilder](#batchbuilder).

#### Returns

- [BatchBuilder](#batchbuilder)

### device.crashed

`true` once the daemon's event stream has closed unexpectedly.

### device.streamFailure

A message that explains why the event stream stopped, or `null` while it is healthy.

### device.info

What Tetrip detected about the device when it connected, as a [DeviceInfo](#deviceinfo).

```ts
if (device.info.sdkInt < 33) skip('needs Android 13')
```

### device.isEmulator

`true` on the Android Emulator with its console reachable from this machine, where calls and SMS work.

### device.supports(feature)

Returns `true` when the feature works on this device and machine. Use it to skip tests. A call to an unavailable feature throws an [UnsupportedError](#unsupportederror).

#### Usage

```ts
test('push opens the order', async ({ device, skip }) => {
  if (!device.supports('push.fcm')) skip('FCM is not set up')
  // ...
})
```

#### Arguments

- `feature` [Feature](#feature)

#### Returns

- `boolean`

## Locator

A locator describes how to find an element. It searches the current screen every time you use it. Create locators with the `device.getBy*` methods.

### locator.tap(options?)

Taps the center of the element. Waits until the element is visible and enabled. Enabled is read from the control the element belongs to (see [`toBeChecked`](#expectlocatortobecheckedoptions)), so a tap on a disabled button's icon waits for the button.

#### Usage

```ts
await device.getById('btn_login').tap()
await device.getById('btn_terms').tap({ scrollIntoView: true })
```

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.
  - `scrollIntoView` boolean. Scroll until the element is visible first. Default: `false`.

#### Returns

- `Promise<void>`

### locator.type(text, options?)

Replaces the text of the element. Waits until the element is visible, enabled and editable.

#### Usage

```ts
await device.getById('input_email').type('qa@example.com')
await device.getById('input_token').type(token, { secret: true })
```

#### Arguments

- `text` string
- `options` Object (optional)
  - `timeout` number. Default: `5000`.
  - `scrollIntoView` boolean. Default: `false`.
  - `secret` boolean. Hide the text in traces. Password fields are always hidden. Default: `false`.
  - `append` boolean. Add the text after what the field holds instead of replacing it. Default: `false`.
  - `keyDelayMs` number. Type key by key, this many ms apart, so the app sees every change. Without it, the text is set in one step.

#### Returns

- `Promise<void>`

### locator.clearText(options?)

Clears the text of an editable element.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.
  - `scrollIntoView` boolean. Default: `false`.

#### Returns

- `Promise<void>`

### locator.longPress(options?)

Long-presses the center of the element.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.
  - `scrollIntoView` boolean. Default: `false`.

#### Returns

- `Promise<void>`

### locator.swipe(direction, options?)

Swipes from the center of the element. `direction` is the direction the finger moves.

#### Usage

```ts
await device.getById('swipeable_item_0').swipe('left')
await device.getById('container').swipe('down', { distance: 300 })
```

#### Arguments

- `direction` `'up' | 'down' | 'left' | 'right'`
- `options` Object (optional)
  - `distance` number. In pixels. Default: `300`.
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### locator.scroll(options)

Scrolls the element. `direction` is the direction the finger moves: `'up'` reveals the content below.

#### Usage

```ts
await device.getById('list_items').scroll({ direction: 'up' })
await device.getById('list_items').scroll({ direction: 'up', distance: 800 })
```

#### Arguments

- `options` Object
  - `direction` `'up' | 'down' | 'left' | 'right'`
  - `distance` number (optional). In pixels.
  - `timeout` number (optional). Default: `5000`.

#### Returns

- `Promise<void>`

### locator.scrollIntoView(options?)

Scrolls until the element is fully visible, a quarter of the way into its list, or as far as the list goes near its end. An element the app has already laid out off screen is scrolled to by the app itself, then moved a quarter in. An element not in the tree yet is found by dragging the list that holds it, or the largest list on screen, one stroke at a time: forward first, then back.

For an element inside another locator, while the element is not in the tree yet, it scrolls the list inside the parent first and then the list around the parent. It fails once the parent has scrolled off the screen in both directions without the element.

#### Usage

```ts
await device.getById('item_42').scrollIntoView()
```

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### locator.dragTo(target, options?)

Drags the element to another element or to an area of the screen.

#### Usage

```ts
await device.getById('card').dragTo(device.getById('drop_zone'))
await device.getById('card').dragTo({ left: 100, top: 400, width: 80, height: 80 })
```

#### Arguments

- `target` [Locator](#locator) or bounds Object
- `options` Object (optional)
  - `duration` number. Length of the drag, in ms. Default: `1000`.
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### locator.waitFor(options?)

Waits until the element reaches a state.

#### Usage

```ts
await device.getById('spinner').waitFor({ state: 'hidden' })
```

#### Arguments

- `options` Object (optional)
  - `state` `'visible' | 'hidden' | 'attached' | 'detached'`. Default: `'visible'`.
  - `timeout` number. Default: `5000`.

#### Returns

- `Promise<void>`

### locator.getById(resourceId)

Creates a locator that searches inside this element by ID.

#### Usage

```ts
await device.getById('nav_bar').getById('tab_saved').tap()
```

#### Returns

- [Locator](#locator)

### locator.getByText(text)

Creates a locator that searches inside this element by text: a label, or an input field's hint.

#### Returns

- [Locator](#locator)

### locator.getByContentDesc(contentDesc)

Creates a locator that searches inside this element by content description.

#### Returns

- [Locator](#locator)

### locator.locator(query)

Creates a locator that searches inside this element with any query.

#### Returns

- [Locator](#locator)

### locator.filter(options)

Narrows the locator. Accepts the fields of [device.locator](#devicelocatorquery) and `has`.

#### Usage

```ts
device.locator({ className: 'TextView' }).filter({ text: 'Log in' })
device.getByContentDesc('Card').filter({ has: device.getByText('Item 3') })
```

#### Arguments

- `options` Object
  - `has` [Locator](#locator) (optional). Keep elements that contain a match of this locator.
  - `text`, `contentDesc`, `resourceId`, `className`, `bounds` (optional)

#### Returns

- [Locator](#locator)

### locator.nth(index)

Returns a locator for the match at `index`. Indexes start at 0.

#### Usage

```ts
await device.locator({ className: 'CheckBox' }).nth(1).tap()
```

#### Returns

- [Locator](#locator)

### locator.first()

Returns a locator for the first match. Same as `nth(0)`.

#### Returns

- [Locator](#locator)

### locator.last()

Returns a locator for the last match. Throws if there are no matches.

#### Usage

```ts
const last = await device.getById('list_item').last()
```

#### Returns

- `Promise<`[Locator](#locator)`>`

### locator.count()

Returns the number of matching elements. Does not wait.

#### Returns

- `Promise<number>`

### locator.all()

Returns one locator per matching element. Does not wait.

#### Usage

```ts
for (const item of await device.getById('list_item').all()) {
  await expect(item).toBeVisible()
}
```

#### Returns

- `Promise<Locator[]>`

### locator.getText()

Returns the text of the element, or its content description if it has no text. Returns `undefined` if there is no match. Does not wait.

#### Returns

- `Promise<string | undefined>`

### locator.getAttribute(name)

Returns an attribute of the element, or `undefined` if there is no match. Does not wait.

#### Usage

```ts
const bounds = await device.getById('drop_zone').getAttribute('bounds')
```

#### Arguments

- `name` One of `text`, `contentDesc`, `resourceId`, `className`, `bounds`, `enabled`, `visible`, `checked`, `editable`, `clickable`, `focused`, `scrollable`, `hint`, `packageName`, `selected`, `focusable`, `checkable`, `longClickable`, `password`, `roleDescription`.

#### Returns

- `Promise` of the attribute value.

### locator.isVisible()

Returns whether the element exists and is visible. Does not wait.

#### Returns

- `Promise<boolean>`

### locator.isEnabled()

Returns whether the element exists and the control it belongs to is enabled (see [`toBeChecked`](#expectlocatortobecheckedoptions)). Does not wait.

#### Returns

- `Promise<boolean>`

### locator.isChecked()

Returns whether the element exists and the control it belongs to is checked (see [`toBeChecked`](#expectlocatortobecheckedoptions)). Does not wait.

#### Returns

- `Promise<boolean>`

### locator.isEditable()

Returns whether the element exists and is editable. Does not wait.

#### Returns

- `Promise<boolean>`

### locator.isClickable()

Returns whether the element exists and is clickable. Does not wait.

#### Returns

- `Promise<boolean>`

### locator.description

A readable form of the locator, used in errors and traces.

## LocatorAssertions

Assertions for locators. Create them with `expect(locator)`. Each assertion waits until it passes or the timeout expires.

### expect(locator).toBeVisible(options?)

Passes when the element is in the tree and visible.

#### Usage

```ts
await expect(device.getByText('Welcome')).toBeVisible()
```

#### Arguments

- `options` Object (optional)
  - `timeout` number. Default: `5000`.

### expect(locator).toBeHidden(options?)

Passes when the element is not in the tree, or not visible.

### expect(locator).toBeEnabled(options?)

Passes when the control the element belongs to is enabled (see `toBeChecked`).

### expect(locator).toBeDisabled(options?)

Passes when the control the element belongs to is disabled (see `toBeChecked`).

### expect(locator).toBeChecked(options?)

Passes when the control the element belongs to is checked.

The control is the element a screen reader stops on: the element itself, or the nearest element around it that the app marks as one. In Compose, a checkbox row's label, a button's icon and a tab's title are separate nodes, and the state is on the control around them, so a label can be the locator. When the app marks no such element, as most view-based apps do, the element itself is the control. `toBeEnabled`, `toBeDisabled`, `toBeSelected`, `isEnabled()` and `isChecked()` read the control the same way.

The control must be checkable. On anything else, `toBeChecked` fails in every form, including `{ checked: false }` and `.not`. The failure message names the control that was read.

#### Usage

```ts
await expect(device.getById('switch_wifi')).toBeChecked()
await expect(device.getById('switch_wifi')).toBeChecked({ checked: false })
await expect(device.getByText('Dark mode')).toBeChecked()
```

#### Arguments

- `options` Object (optional)
  - `checked` boolean. Default: `true`.
  - `timeout` number. Default: `5000`.

### expect(locator).toBeSelected(options?)

Passes when the control the element belongs to is selected (see `toBeChecked`). Use it for tabs, chips and navigation items.

#### Arguments

- `options` Object (optional)
  - `selected` boolean. Default: `true`.
  - `timeout` number. Default: `5000`.

### expect(locator).toHaveText(expected, options?)

Passes when the text of the element equals `expected`.

#### Usage

```ts
await expect(device.getById('label_status')).toHaveText('Saved')
```

### expect(locator).toContainText(expected, options?)

Passes when the text or content description contains `expected`.

#### Usage

```ts
await expect(device.getById('label_title')).toContainText('Welcome')
await expect(device.getById('label_counter')).toContainText(/tick: \d+/i)
await expect(device.getById('label_title')).toContainText(['Account', /Settings/])
```

#### Arguments

- `expected` string, RegExp, or an array of both. With an array, every item must match.
- `options` Object (optional)
  - `timeout` number. Default: `5000`.

### expect(locator).toHaveDescription(expected, options?)

Passes when the content description equals `expected`.

### expect(locator).not

Negates the assertion that follows.

#### Usage

```ts
await expect(device.getById('label_error')).not.toBeVisible()
```

## DeviceAssertions

Assertions for a device. Create them with `expect(device)`.

### expect(device).toHaveView(name, options?)

Compares a screenshot with the reference image for this device: `name-<model>-<width>x<height>.png`, one per device model and screen size. If there is no reference, it saves one and passes, except on CI. It compares once two screenshots in a row are the same, so a screen that is still fading or sliding in is not caught halfway.

#### Usage

```ts
await expect(device).toHaveView('login-screen')
await expect(device).toHaveView('dashboard', { mask: [device.getById('label_clock')] })
```

#### Arguments

- `name` string. Name of the reference image. Tetrip adds the device model and screen size, and `.png`.
- `options` Object (optional)
  - `threshold` number. Color tolerance per pixel, from 0 to 1. Default: `0.1`.
  - `maxDiffPixels` number. Changed pixels allowed. Default: `0`.
  - `maxDiffPixelRatio` number. Share of changed pixels allowed, from 0 to 1. Default: `0`.
  - `mask` Locator[]. Elements to paint over before the comparison.
  - `includeSystemBars` boolean. Compare the status bar and the navigation bar too. Default: `false`.
  - `snapshotDir` string. Folder for reference images.

#### Returns

- `Promise<void>`

## RequestClient

The `request` fixture. It sends HTTP requests from the test to your backend and records them in the trace. Requests go straight to the backend, never through the mock server. See [API testing](/docs#api-testing).

#### Usage

```ts
test('creates an item', async ({ request }) => {
  const res = await request.post('/items', { json: { title: 'Dune' } })
  expect(res).toHaveStatus(201)
})
```

### request.get(url, options?)

Also `request.post`, `request.put`, `request.patch`, `request.delete` and `request.head`, with the same arguments.

#### Arguments

- `url` string. A relative URL is added to `api.request.baseUrl`.
- `options` [RequestOptions](#requestoptions) (optional)

#### Returns

- `Promise<`[ApiResponse](#apiresponse)`>`. Rejects when the backend can't be reached or the timeout passes, and with `failOnStatus` when the status is not 2xx.

### request.fetch(method, url, options?)

Sends a request with any method.

#### Usage

```ts
await request.fetch('OPTIONS', '/items')
```

#### Returns

- `Promise<`[ApiResponse](#apiresponse)`>`

### request.with(config)

Returns a client with other defaults. Headers are merged with the client's headers.

#### Usage

```ts
const authed = request.with({ headers: { authorization: `Bearer ${token}` } })
const staging = request.with({ baseUrl: 'https://staging.example.com' })
```

#### Arguments

- `config` Object
  - `baseUrl` string (optional)
  - `headers` `Record<string, string>` (optional)
  - `timeout` number (optional). In ms.

#### Returns

- `RequestClient`

### RequestOptions

| Field | Type | Description |
|---|---|---|
| `json` | `unknown` | Sent as `application/json` |
| `form` | `Record<string, string \| number \| boolean>` | Sent as `application/x-www-form-urlencoded` |
| `multipart` | `Record<string, string \| FilePayload>` | Sent as `multipart/form-data`. A file is `{ name, mimeType?, buffer }` |
| `body` | `string \| Buffer \| Uint8Array` | Sent as it is |
| `query` | `Record<string, string \| number \| boolean>` | Added to the query string |
| `headers` | `Record<string, string>` | Override the client's headers |
| `timeout` | `number` | In ms. Default: `api.request.timeout`, or `30000` |
| `failOnStatus` | `boolean` | Throw when the status is not 2xx, with the body in the message. Default: `false` |

### ApiResponse

| Member | Type | Description |
|---|---|---|
| `status` | `number` | Status code |
| `statusText` | `string` | Status text |
| `ok` | `boolean` | `true` for 2xx |
| `url` | `string` | The final URL, after redirects |
| `headers` | `Record<string, string>` | Header names are lower-case |
| `request` | `{ method, url, headers, body? }` | What was sent |
| `json()` | `() => unknown` | The body parsed as JSON. Throws if it is not JSON |
| `text()` | `() => string` | The body as text |
| `body()` | `() => Buffer` | The body as bytes |

## ResponseAssertions

Assertions for an [ApiResponse](#apiresponse). They check the response once: they don't retry and return nothing, so don't `await` them. A failed assertion prints the method, the URL, the status and the start of the body.

### expect(response).toBeOK()

The status is 2xx.

### expect(response).toHaveStatus(status)

The status is `status`.

### expect(response).toHaveHeader(name, value?)

The header is set. With `value`, it equals the string or matches the regular expression. The name is not case-sensitive.

#### Usage

```ts
expect(res).toHaveHeader('location', /^\/items\/\d+$/)
```

### expect(response).toHaveJSON(expected)

The body is JSON that contains `expected`. Objects match on the fields `expected` names, arrays element by element.

#### Usage

```ts
expect(res).toHaveJSON({ title: 'Dune', author: { name: 'Frank Herbert' } })
```

### expect(response).not

Negates the assertion that follows.

#### Usage

```ts
expect(res).not.toBeOK()
```

## BatchBuilder

Collects actions and sends them to the device in one call. Create it with `device.batch()`. Every method except `run()` returns the builder.

#### Usage

```ts
await device.batch()
  .typeInto(device.getById('input_email'), 'qa@example.com')
  .tap(device.getById('btn_login'))
  .waitVisible(device.getById('screen_home'), 5_000)
  .run()
```

### batch.tap(locator)

Taps an element.

### batch.tapAt(x, y)

Taps at screen coordinates.

### batch.longPress(locator)

Long-presses an element.

### batch.longPressAt(x, y)

Long-presses at screen coordinates.

### batch.typeInto(locator, text, options?)

Types into an element.

#### Arguments

- `locator` [Locator](#locator)
- `text` string
- `options` Object (optional)
  - `secret` boolean. Hide the text in traces. Default: `false`.

### batch.typeText(text, options?)

Types into the focused element.

#### Arguments

- `text` string
- `options` Object (optional)
  - `secret` boolean. Default: `false`.

### batch.swipe(x1, y1, x2, y2, ms?)

Swipes from one point to another.

#### Arguments

- `x1`, `y1`, `x2`, `y2` number
- `ms` number (optional). Length of the swipe. Default: `300`.

### batch.goBack()

Presses Back.

### batch.hideKeyboard()

Hides the soft keyboard.

### batch.waitVisible(locator, timeout?)

Waits on the device until the element is visible.

#### Arguments

- `locator` [Locator](#locator)
- `timeout` number (optional). Default: `5000`.

### batch.waitHidden(locator, timeout?)

Waits on the device until the element is hidden or gone.

#### Arguments

- `locator` [Locator](#locator)
- `timeout` number (optional). Default: `5000`.

### batch.delay(ms)

Pauses on the device.

### batch.run(options?)

Sends the batch. Throws if a step fails, with the index of that step.

#### Arguments

- `options` Object (optional)
  - `timeout` number. Time each locator step waits for its element. Default: `5000`.

#### Returns

- `Promise<BatchResult>`

| Field | Type | Description |
|---|---|---|
| `success` | `boolean` | `true` when every step passed |
| `failedAt` | `number` | Index of the failed step, or `-1` |
| `error` | `string` | Reason of the failure |
| `results` | `Array<{ success, error }>` | Result of each step |

## PermissionDialog

A system permission dialog. You get it from `device.on('permission')` or `device.waitForPermission()`.

### dialog.permission

The permission group, as an [AndroidPermission](#androidpermission).

### dialog.allow()

Taps the most permissive option: "Allow all the time", then "Allow", then "While using the app".

#### Returns

- `Promise<void>`

### dialog.allowWhileUsing()

Taps "While using the app". Falls back to `allow()` when the dialog has no such button.

#### Returns

- `Promise<void>`

### dialog.allowOnce()

Taps "Only this time". Falls back to `allowWhileUsing()`.

#### Returns

- `Promise<void>`

### dialog.deny()

Taps "Don't allow" or "Deny".

#### Returns

- `Promise<void>`

## AnrDialog

A system "isn't responding" or "has stopped" dialog. You get it from `device.on('anr')`.

### dialog.appLabel

The app name shown in the dialog title.

### dialog.type

`'anr'` for "isn't responding", `'crash'` for "has stopped".

### dialog.wait()

Taps "Wait". ANR dialogs only.

#### Returns

- `Promise<void>`

### dialog.close()

Taps "Close app".

#### Returns

- `Promise<void>`

## AppFailureError

Thrown in place of a timeout when the app under test crashes or stops responding.

#### Usage

```ts
import { AppFailureError } from '@tetrip/client'

if (err instanceof AppFailureError) {
  console.log(err.failure.reason)
}
```

### error.failure

| Field | Type | Description |
|---|---|---|
| `kind` | `'crash' \| 'anr'` | Type of failure |
| `packageName` | `string` | App that failed |
| `pid` | `number` | Process ID |
| `reason` | `string` | Exception line for a crash, reason for an ANR |
| `stacktrace` | `string` | Java stack trace, for crashes |
| `at` | `number` | Time the failure was received, in ms since epoch |

## UnsupportedError

Thrown before anything is sent to the device when a feature cannot work there. Examples are a call on a real device, going offline over adb over Wi-Fi, or FCM without Google Play services. The message says what is missing and how to skip the test.

#### Usage

```ts
import { UnsupportedError } from '@tetrip/client'

if (err instanceof UnsupportedError) {
  console.log(err.message)
}
```

Check a feature in advance with [device.supports](#devicesupportsfeature).

## Events

Events you can pass to `device.on()`, `device.off()` and `device.waitForEvent()`.

| Event | Handler argument | Fires when |
|---|---|---|
| `'NODE_APPEARED'` | `UIEvent` | Elements were added |
| `'NODE_DISAPPEARED'` | `UIEvent` | Elements were removed |
| `'TEXT_CHANGED'` | `UIEvent` | Text changed |
| `'FOCUS_CHANGED'` | `UIEvent` | Focus moved |
| `'FRAME_STABLE'` | `UIEvent` | The UI stopped changing |
| `'NAVIGATION'` | `UIEvent` | A window or screen opened |
| `'APP_FAILURE'` | `UIEvent` | An app crashed or stopped responding |
| `'*'` | `UIEvent` | Any UI event |
| `'navigation'` | `{ from, to, fromLabel, toLabel }` | The screen label changed |
| `'action'` | `ActionEvent` | An action or assertion ran |
| `'permission'` | [PermissionDialog](#permissiondialog) | A permission dialog appeared |
| `'anr'` | [AnrDialog](#anrdialog) | An ANR or crash dialog appeared |
| `'appFailure'` | `AppFailure` | The app under test crashed or stopped responding |
| `'system'` | [SystemEvent](#systemevent) | Tetrip changed the device |
| `'request'` | [NetworkEvent](#networkevent) | The app sent a request through the mock server and got a response, or the test sent one with `request` |

### UIEvent

| Field | Type | Description |
|---|---|---|
| `type` | `string` | One of the UI event names above |
| `diffs` | `Array<{ kind, key, node }>` | Changed elements. `kind` is `'ADDED'`, `'REMOVED'` or `'CHANGED'` |
| `text` | `string` | Text of the event source |
| `source_id` | `string` | Resource ID of the event source |
| `timestamp` | `string` | Time on the device |
| `event_package` | `string` | Package of the window |
| `destination` | `string` | Screen ID, on `NAVIGATION` events |

### SystemEvent

| Field | Type | Description |
|---|---|---|
| `action` | `string` | The method, for example `'rotate'` or `'goOffline'` |
| `detail` | `string` | The argument, for example `'landscape'` |
| `durationMs` | `number` | How long the change took |

### NetworkEvent

| Field | Type | Description |
|---|---|---|
| `method` | `string` | Request method |
| `host` | `string` | Host the request was sent to |
| `path` | `string` | Request path |
| `query` | `string` | Query string, such as `?page=2`. Missing without one |
| `traffic` | `string` | `'mocked'` answered by a route, `'inspected'` forwarded to the real server, `'passthrough'` another host in proxy mode (only the host is known), `'test'` sent by the test with `request` |
| `status` | `number` | Response status. Missing when no response was sent |
| `matched` | `boolean` | `false` when no route matched |
| `durationMs` | `number` | Time from the request to the response |
| `requestBody` | `string` | Request body |
| `responseBody` | `string` | Response body |
| `failure` | `string` | `'disconnect'`, `'hang'` or `'offline'` when no response was sent. `'untrusted'` when the app rejected the proxy's certificate |

## Types

### AndroidPermission

`'camera' | 'microphone' | 'location' | 'contacts' | 'phone' | 'sms' | 'storage' | 'calendar' | 'sensors' | 'activity' | 'bluetooth' | 'notifications' | 'nearby-devices' | 'unknown'`

### AccessibilityNode

An element in the accessibility tree, as passed to `device.waitFor()` predicates.

The tree is a flat list. `node_key` is `<resource_id or class_name>:<tree path>`, for example `android.widget.Button:w12/0/3`. A node's parents are the nodes whose path, the part after the last `:`, followed by `/`, starts its own path.

| Field | Type |
|---|---|
| `node_key` | `string` |
| `resource_id` | `string` |
| `class_name` | `string` |
| `text` | `string` |
| `content_desc` | `string` |
| `bounds` | `{ left, top, right, bottom }` |
| `visible`, `enabled`, `clickable`, `focused`, `checked`, `editable`, `scrollable` | `boolean` |
| `checkable`, `selected`, `screen_reader_focusable` | `boolean` |

### DeviceInfo

| Field | Type | Description |
|---|---|---|
| `serial` | `string` | ADB serial |
| `kind` | `'emulator' \| 'virtual' \| 'physical'` | `'virtual'` is a virtual device without a reachable emulator console, such as a cloud device or Genymotion |
| `transport` | `'usb' \| 'tcp'` | `'tcp'` for adb over the network |
| `sdkInt` | `number` | Android API level |
| `manufacturer` | `string` | |
| `model` | `string` | |
| `hasPlayServices` | `boolean` | Google Play services is installed |

### Feature

| Value | Needs |
|---|---|
| `'emulator.console'` | A local emulator with an `emulator-<port>` serial |
| `'network.offline'` | A USB or local emulator connection |
| `'network.throttle'` | A local emulator |
| `'push.fcm'` | Google Play services and an FCM service account key |

### MockResponse

| Field | Type | Description |
|---|---|---|
| `status` | `number` | Default: `200` |
| `json` | `unknown` | Sent as `application/json` |
| `body` | `string \| Buffer` | Raw body |
| `file` | `string` | File to send as the body, relative to the working folder. `.json` files are sent as JSON |
| `headers` | `Record<string, string>` | Response headers |
| `delayMs` | `number` | Wait this long before answering |
| `fail` | `'disconnect' \| 'hang'` | Close the connection, or never answer |

### RecordedRequest

| Field | Type | Description |
|---|---|---|
| `method` | `string` | |
| `host` | `string` | Host the app addressed: the real host in proxy mode, `localhost:8765` with the launch extra |
| `scheme` | `'http' \| 'https'` | `https` for a request the proxy decrypted |
| `path` | `string` | Path without the query string |
| `query` | `Record<string, string>` | Query parameters |
| `params` | `Record<string, string>` | Values of `:name` segments of the matched route |
| `headers` | `Record<string, string>` | Header names are lower-case |
| `body` | `string` | |
| `json()` | `() => unknown` | The body parsed as JSON. Throws if it is not JSON |
| `status` | `number` | The status the mock server answered with. `501` when no route matched. Set once the answer is sent |
| `matched` | `boolean` | `false` when no route matched |
| `at` | `number` | When the request arrived, in ms since epoch |
| `response` | `Promise<RecordedResponse \| null>` | Resolves once the answer is sent. `null` when no answer was sent |

### RecordedResponse

| Field | Type | Description |
|---|---|---|
| `status` | `number` | Status code |
| `body` | `string` | Response body |
| `json()` | `() => unknown` | The body parsed as JSON. Throws if it is not JSON |
| `request` | [RecordedRequest](#recordedrequest) | The request it answers |

### NotificationInfo

| Field | Type | Description |
|---|---|---|
| `key` | `string` | The system's key of the notification |
| `packageName` | `string` | |
| `id` | `number` | |
| `tag` | `string \| null` | |
| `channel` | `string \| null` | Notification channel |
| `importance` | `'none' \| 'min' \| 'low' \| 'default' \| 'high' \| 'max' \| 'unspecified'` | The channel's importance. `'high'` and `'max'` show as heads-up |
| `title` | `string \| null` | |
| `text` | `string \| null` | |
| `ongoing` | `boolean` | Ongoing notifications cannot be swiped away |

### PushMessage

| Field | Type | Description |
|---|---|---|
| `token` | `string` | The app's FCM registration token |
| `title` | `string` | Notification title. With `title` or `body`, it is a notification message |
| `body` | `string` | Notification text |
| `data` | `Record<string, string \| number \| boolean>` | Payload. Values are sent as strings. Without `title` and `body`, it is a data message |
| `channel` | `string` | Android notification channel |
| `priority` | `'high' \| 'normal'` | `'high'` (default) delivers at once. `'normal'` may wait while the device dozes |

### AppInfo

| Field | Type | Description |
|---|---|---|
| `packageName` | `string` | |
| `versionCode` | `number` | |
| `versionName` | `string` | |
| `debuggable` | `boolean` | Built as debuggable |
| `installer` | `string \| null` | `'com.android.vending'` for Google Play, `null` for adb installs |
| `lastUpdateTime` | `string` | As printed by the device |

## Pool

`tetrip run` uses these classes to share devices between Vitest workers. You need them only for a custom runner.

### AllocationServer

Hands out devices to workers.

#### Usage

```ts
import { AllocationServer } from '@tetrip/client/pool'

const server = new AllocationServer()
await server.start([{ serial: 'emulator-5554', port: 7777 }])
process.env.TETRIP_POOL_PORT = String(server.port)
// run tests
await server.stop()
```

### PoolClient

Claims and releases devices from an `AllocationServer`. Fixtures use it when `TETRIP_POOL_PORT` is set.

| Method | Description |
|---|---|
| `claim(timeout?)` | Claim one free device |
| `claimBatch(count, timeout?)` | Claim several devices at once |
| `release(serial)` | Return a device to the pool |
| `status()` | List devices and whether they are claimed |
