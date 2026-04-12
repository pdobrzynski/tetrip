# moblight

Android UI test automation with Playwright-style ergonomics.

A gRPC daemon runs directly inside the Android Instrumentation process. The TypeScript client opens one persistent session at the start of the test run and keeps it open — no proxy, no HTTP server, no reconnect per test.

```
  ┌──────────────────────────────────────────────────────┐
  │  Test process  (TypeScript / Vitest)                 │
  │                                                      │
  │  device.getById('btn_login').tap()                   │
  │  device.batch().typeInto(…).tap(…).waitVisible(…)    │
  │  expect(locator).toBeVisible()                       │
  └───────────────┬──────────────────────────────────────┘
                  │
     ╔════════════╧══════════════════════════════════╗
     ║      one session, open for the whole run      ║
     ║                                               ║
     ║  ──►  commands   tap · type · screenshot  ──► ║
     ║  ◄──  events     tree diffs · focus · text ◄─ ║
     ║                                               ║
     ║       gRPC  ·  adb forward tcp:7777           ║
     ╚════════════╤══════════════════════════════════╝
                  │
  ┌───────────────┴──────────────────────────────────────┐
  │  Daemon  (Kotlin / Android Instrumentation)          │
  │                                                      │
  │  GestureExecutor  ──  UiAutomation API               │
  │  AccessibilityStream  ──  live tree diffs            │
  └──────────────────────────────────────────────────────┘
```

The event stream flows back continuously. The client applies tree diffs locally, so locator auto-wait and assertions react the moment the UI changes — no polling, no round-trip.

## Repo layout

```
proto/              device.proto — RPC contract (source of truth)
packages/
  daemon/           Android Instrumentation app (Kotlin + gRPC)
  client/           TypeScript test client
  cli/              moblight CLI
apps/
  testapp/          Reference Compose app used in examples/
examples/           Runnable test files
```

## Prerequisites

- Android device or emulator with USB debugging enabled
- ADB in PATH
- Node ≥ 20, pnpm ≥ 9
- JDK 17+ (only if building the daemon from source)

## Setup

```bash
# 1. Install Node dependencies and build the TypeScript packages
pnpm install
pnpm build

# 2. Install the daemon APK on the connected device
pnpm mob:install

# 3. Start the daemon and open the ADB tunnel (keep this running)
pnpm mob:connect
```

That's it. The daemon stays running in the background until you call `pnpm mob:disconnect`.

## Running tests

```bash
# Run all examples
pnpm test

# Run a specific test file
pnpm mob:run examples/e2e-flow.test.ts

# Run against a specific device (when multiple are connected)
pnpm mob:run examples/e2e-flow.test.ts -- -s emulator-5554
```

## CLI reference

| Command | Description |
|---|---|
| `pnpm mob:install` | Build and install the daemon APK onto the connected device |
| `pnpm mob:connect` | Open ADB tunnel + start the daemon |
| `pnpm mob:disconnect` | Stop the daemon and remove the port forward |
| `pnpm mob:run <file>` | Execute a test file (wraps `vitest run`) |
| `pnpm mob:explore` | Random-walk the foreground app and dump a state graph |

## Writing tests

### Basic test

```ts
import { test, expect } from '@moblight/client/fixtures'

test('shows dashboard after login', async ({ device }) => {
  const emailInput = device.getById('input_email')
  const passInput  = device.getById('input_password')
  const loginBtn   = device.getById('btn_login')

  await emailInput.type('user@example.com')
  await passInput.type('secret')
  await loginBtn.tap()

  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
})
```

The `test` fixture automatically connects to the device before each test and disconnects after. To share a single connection across all tests in a file (faster for larger suites), use `makeTest`:

```ts
import { makeTest, expect } from '@moblight/client/fixtures'

const test = makeTest({ scope: 'file' })

test('first test', async ({ device }) => { … })
test('second test', async ({ device }) => { … })
```

`makeTest` options:

| Option | Default | Description |
|---|---|---|
| `serial` | first device | ADB serial of the device to connect to |
| `scope` | `'test'` | `'test'` = fresh device per test; `'file'` = shared across the suite |
| `config` | `{}` | `MoblightConfig` or `{ timeout }` passed to `Device.connect()` |
| `traceDir` | `'traces'` | Directory for per-test trace JSON files. Pass `false` to disable |

Every test automatically writes a trace file to `traceDir/<test-name>.json` capturing all UI events, permission dialogs, and actions with timestamps. Set `traceDir: false` to opt out.

### Permission dialogs

Android permission dialogs are detected automatically from the event stream. Listen with `device.on('permission', …)` or await one with `device.waitForPermission()`:

```ts
// Auto-handle every dialog that appears
device.on('permission', dialog => dialog.allow())

// Wait for a specific permission dialog while triggering the action that causes it
const [dialog] = await Promise.all([
  device.waitForPermission('location'),
  device.getById('btn_get_directions').tap(),
])
await dialog.allowWhileUsing()
```

`PermissionDialog` methods:

| Method | Description |
|---|---|
| `.allow()` | Taps the most permissive button available ("Allow all the time" → "Allow") |
| `.allowWhileUsing()` | Taps "Allow only while using the app"; falls back to `allow()` |
| `.allowOnce()` | Taps "Only this time"; falls back to `allowWhileUsing()` |
| `.deny()` | Taps "Don't allow" / "Deny" |

The `dialog.permission` property is an `AndroidPermission` string identifying the group: `'camera'`, `'microphone'`, `'location'`, `'contacts'`, `'phone'`, `'sms'`, `'storage'`, `'calendar'`, `'sensors'`, `'activity'`, `'bluetooth'`, `'notifications'`, `'nearby-devices'`, or `'unknown'` (non-English locales / unrecognised dialogs).

### BatchBuilder — collapse multiple actions into one round-trip

Sequential actions make separate RPCs. Batching collapses them into a single call and moves any waits to the daemon side:

```
Sequential (5 RPCs):                      Batched (1 RPC):

typeInto(input_email, 'user@…') ──→ daemon   batchActions([
typeInto(input_password, '…')   ──→ daemon     typeInto(input_email, 'user@…'),
tap(btn_login)                  ──→ daemon     typeInto(input_password, '…'),
waitVisible(spinner_login)      ──→ daemon     tap(btn_login),
waitHidden(spinner_login)       ──→ daemon     waitVisible(spinner_login, 3s),
                                               waitHidden(spinner_login, 5s),
─── 5 round-trips ───                        ]) ──→ daemon
                                             ─── 1 round-trip ───
```

Use `device.batch()` to build and execute a batch:

```ts
test('login navigates to dashboard', async ({ device }) => {
  const spinner   = device.getById('spinner_login')
  const dashboard = device.getByDescription('Dashboard screen')

  // All resolved in one daemon call — waits run on the device side.
  await device.batch()
    .typeInto(device.getById('input_email'),    'user@example.com')
    .typeInto(device.getById('input_password'), 'secret')
    .tap(device.getById('btn_login'))
    .waitVisible(spinner,   3_000)   // daemon polls until spinner appears
    .waitHidden(spinner,    5_000)   // daemon polls until spinner is gone
    .run()

  await expect(dashboard).toBeVisible()
})
```

Batch builder methods:

| Method | Description |
|---|---|
| `.tap(locator)` | Tap the center of a located element |
| `.longPress(locator)` | Long-press a located element |
| `.typeInto(locator, text)` | Type text into a located input |
| `.typeText(text)` | Type into whichever input currently has focus |
| `.waitVisible(locator, timeoutMs?)` | Pause batch until node becomes visible |
| `.waitHidden(locator, timeoutMs?)` | Pause batch until node disappears |
| `.delay(ms)` | Fixed delay between steps |
| `.goBack()` | Press the system back button |
| `.hideKeyboard()` | Dismiss the soft keyboard |
| `.run(options?)` | Execute the batch; rejects on first failure |

### Locators

```ts
device.getById('btn_submit')            // testTag / resource ID (suffix match)
device.getByText('Welcome')             // visible text label
device.getByDescription('Submit')       // accessibility contentDescription
device.getByRole('textbox')             // button | textbox | checkbox | radio | switch | slider | img
device.getByRole('button', { name: 'Log in' })
device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596 })
```

Locators support `.nth(n)`, `.count()`, and `.all()` for multi-match scenarios.

### Actions

```ts
await locator.tap()
await locator.longPress()
await locator.type('hello')
await locator.dragTo(otherLocator)
```

All actions auto-wait for the element to be attached, visible, and enabled before acting. Auto-scroll kicks in if the element is off-screen.

### Assertions

```ts
await expect(locator).toBeVisible()
await expect(locator).toBeHidden()
await expect(locator).toBeEnabled()
await expect(locator).toBeDisabled()
await expect(locator).toBeChecked()
await expect(locator).toBeChecked({ checked: false })
await expect(locator).toHaveText('Done')
await expect(locator).toContainText(/tick: \d+/i)
await expect(locator).toHaveValue('hello')
```

All assertions auto-retry until the condition is met or the timeout expires (default 5s). Pass `{ timeout: ms }` to override.

### Device-level helpers

```ts
await device.goBack()
await device.hideKeyboard()
await device.idle()                                   // wait for UI to stop changing
await device.waitForNavigation({ to: 'dashboard' })  // waits for screen_dashboard node
const jpeg = await device.screenshot()               // auto-hides keyboard first
```

## Configuration

`moblight.config.ts` at the repo root:

```ts
import { defineConfig } from '@moblight/client'

export default defineConfig({
  daemon: { timeout: 20_000 },  // ms to wait for daemon on connect
})
```

## Proto contract

`proto/device.proto` is the source of truth for the RPC contract. The copy at `packages/daemon/app/src/main/proto/device.proto` must be kept in sync manually (Windows symlinks across drives are unreliable).

After editing the proto:

```bash
pnpm proto:gen           # regenerate TypeScript stubs
cd packages/daemon && ./gradlew build   # regenerate Kotlin stubs + build APK
```

## Building the daemon from source

The pre-built APK bundled with the CLI (`packages/cli/apks/moblight-daemon.apk`) covers most use cases. To rebuild:

```bash
cd packages/daemon
./gradlew assembleDebug assembleDebugAndroidTest

# Copy the outputs to the CLI bundle (replaces the pre-built APK)
cp app/build/outputs/apk/debug/app-debug.apk \
   ../cli/apks/moblight-daemon.apk
```
