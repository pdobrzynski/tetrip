# moblight

Android UI test automation with Playwright-style ergonomics.

A gRPC daemon runs inside the Android Instrumentation process and exposes the accessibility tree, gesture injection, and event streaming over a forwarded ADB port. The TypeScript client wraps that into auto-retrying locators and assertions.

```
  ┌─────────────────────────────────┐
  │  Test (TypeScript / Vitest)     │
  │  Device → Locator → expect()    │
  └────────────┬────────────────────┘
               │ gRPC :7777 (adb forward)
┌──────────────▼──────────────────────┐
│  Daemon (Kotlin / Instrumentation)  |
│  UiAutomation · AccessibilityService|
│  GestureExecutor · ScreenCapture    │
└─────────────────────────────────────┘
```

## Repo layout

```
proto/              device.proto — single source of truth for the RPC contract
packages/
  daemon/           Android Instrumentation app (Kotlin + gRPC)
  client/           TypeScript test client
  cli/              moblight CLI (connect, run, explore)
apps/
  testapp/          Reference Compose app used in examples/
examples/           Runnable test files
```

## Prerequisites

- Android device or emulator with USB debugging enabled
- ADB in PATH
- Node ≥ 20, pnpm ≥ 9
- JDK 17+ (for Gradle)

## Setup

```bash
pnpm install

# Build and install the daemon onto the connected device
cd packages/daemon
./gradlew installDebug installDebugAndroidTest

# Forward the gRPC port
adb forward tcp:7777 tcp:7777

# Start the daemon (keeps running until killed)
adb shell am instrument -w \
  com.moblight.daemon.test/androidx.test.runner.AndroidJUnitRunner
```

## Running tests

```bash
# Run a specific test file
npx vitest run examples/e2e-flow.test.ts

# Run all examples
npx vitest run examples/
```

## Writing tests

```ts
import { Device, expect } from './packages/client/src'

const device = await Device.connect()

// Locators
const btn   = device.getById('btn_submit')        // testTag / resource ID
const label = device.getByText('Welcome')
const input = device.getByRole('textbox')
const nth   = device.getByRole('checkbox').nth(2)

// Actions — all auto-wait for actionability (attached + visible + enabled)
await btn.tap()
await input.type('hello')
await btn.longPress()
await card.dragTo(dropZone)
await list.scroll({ direction: 'down' })
await row.swipe('left')             // e.g. swipe-to-delete

// Assertions — all auto-retry with configurable timeout
await expect(btn).toBeVisible()
await expect(btn).toBeEnabled()
await expect(btn).not.toBeDisabled()
await expect(label).toHaveText('Done')
await expect(label).toContainText(/tick: \d+/i)
await expect(toggle).toBeChecked({ checked: false })
await expect(input).toHaveValue('hello')

// Device-level
await device.goBack()
await device.hideKeyboard()
await device.waitForNavigation({ to: 'dashboard' })  // waits for screen_dashboard tag
const jpeg = await device.screenshot()               // auto-hides keyboard first

await device.disconnect()
```

Locators support `nth(n)`, `count()`, and `all()` for multi-match scenarios.

Actions auto-scroll the nearest scrollable container if the target is off-screen (mirrors Playwright's scroll-into-view behaviour).

## Proto contract

`proto/device.proto` is the source of truth. The copy at `packages/daemon/app/src/main/proto/device.proto` must be kept in sync manually (Windows can't symlink across drives).

After editing the proto, regenerate stubs:

```bash
pnpm proto:gen
cd packages/daemon && ./gradlew build
```

## Marking elements in your app

```kotlin
// Compose — enable resource IDs from testTags
@OptIn(ExperimentalComposeUiApi::class)
Box(Modifier.semantics { testTagsAsResourceId = true }) {

    Button(
        modifier = Modifier
            .testTag("btn_submit")                          // → getById('btn_submit')
            .semantics { contentDescription = "Submit" }    // → getByDescription('Submit')
    ) { Text("Submit") }
}
```
