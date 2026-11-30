# Tetrip

**End-to-end testing for Android apps.**

Write tests in TypeScript. Run them on real devices and emulators. Tetrip waits for the UI for you, so tests do not need sleeps.

```ts
import { test, expect } from '@tetrip/client/fixtures'

test('user can log in', async ({ device }) => {
  await device.launchApp('com.example.app')

  await device.getById('input_email').type('qa@example.com')
  await device.getById('input_password').type('hunter2')
  await device.getById('btn_login').tap()

  await expect(device.getByText('Welcome, QA')).toBeVisible()
})
```

---

## Features

**Auto-wait**
Actions wait until the element is visible, enabled and has stopped moving. Assertions retry until the expected state appears. No sleeps, no manual retries.

**Live UI events**
A daemon inside the device sends every change of the screen to your test as it happens. Waits end the moment the UI is ready.

**One connection**
The test run connects to the device once. There is no proxy server and no reconnect between actions.

**Built on Vitest**
Fixtures, hooks, parallel workers and reporters come from Vitest. Use the tools you already know.

**Many devices**
Run one suite on several devices and emulators in parallel. Write tests that use two devices at once.

**Traces and inspector**
Every failed test saves a trace with steps, screenshots and UI events. The live inspector shows the device screen in your browser and suggests locators.

**Permission dialogs and crashes**
Tetrip detects system permission dialogs, so you can allow or deny them in one line. When the app crashes, the test fails right away with the stack trace.

**Visual comparisons**
Compare the screen with a saved reference image. Mask clocks, avatars and other content that changes.

**API mocking**
Answer the app's HTTP requests from the test. Test errors, slow responses and edge cases without a real backend. Proxy mode works with the app's real URLs.

**API testing**
Call your backend from the same test: create data, check what the app saved, or start the app logged in. API tests need no device and run in milliseconds.

**Real-world conditions**
Rotate the screen, switch to dark mode, go offline, slow down the network, kill the app in the background. Every change is undone after the test.

**Notifications and push**
Open the notification shade, check what the app posted and tap it. Send real push messages through Firebase Cloud Messaging.

**Calls, deep links and updates**
Simulate calls and SMS on the emulator. Open deep links. Install an old build, update it and check that the data survives.

---

## Get started

Create a project:

```bash
npm create tetrip@latest my-android-tests
```

Install the daemon on your device, start it and run the tests:

```bash
cd my-android-tests
npx tetrip install
npx tetrip connect
npx tetrip run
```

Requirements: Node.js 20.19 or later, Android SDK Platform-Tools, and a device or emulator with Android 9 or later.

---

## Open source

Tetrip is open source under the MIT license. Bug reports, ideas and pull requests are welcome on [GitHub](https://github.com/pdobrzynski/tetrip).

---

## Sponsorship

Tetrip is built and maintained by a small team. If it saves you time, consider sponsoring the project. Sponsors fund maintenance, new features and documentation.
