# moblight

**Event-driven Android UI test automation for TypeScript.**

A gRPC daemon runs *inside* the Android Instrumentation process and streams accessibility events back to your test in real time. No polling, no flake-prone sleeps, no proxy server.

```ts
import { test, expect } from '@moblight/client/fixtures'

test('user can log in', async ({ device }) => {
  await device.launchApp('com.example.app')

  await device.getById('input_email').type('qa@example.com')
  await device.getById('input_password').type('hunter2')
  await device.getById('btn_login').tap()

  await expect(device.getByText('Welcome, QA')).toBeVisible()
})
```

## Why moblight

- **No polling.** The daemon streams accessibility tree diffs continuously. Locators resolve against a local cache, so `expect(...).toBeVisible()` and auto-wait react the *moment* the UI changes.
- **On top of Vitest.** Fixtures, parallelism, watch mode, snapshots.
- **One session per run.** No HTTP proxy, no reconnect per test. Just `moblight connect` once.
- **Multi-device parallel.** Run a suite across devices and an emulator from a single command.
- **Live inspector + trace viewer.** Drive the device from your browser while you write tests, then replay every action and screenshot from a saved run.

## Install

```bash
npm install --save-dev moblight @moblight/client
```

Requirements: **Node ≥ 20**, ADB in `PATH`, an Android device or emulator with USB debugging enabled.

## Quickstart

```bash
# 1. Push the daemon APK to every connected device
npx moblight install

# 2. Start the daemon and open the ADB tunnel
npx moblight connect

# 3. Scaffold a config + a starter test
npx moblight init

# 4. Run it
npx moblight run
```

Want sample tests too? Use `npx moblight init --examples`.

## Locators

```ts
device.getById('btn_login')                       // testTag or resource ID
device.getByText('Welcome')                       // visible label
device.getByContentDesc('Submit')                 // contentDescription
device.getByRole('button', { name: 'Log in' })
device.getByBounds({ left, top, right, bottom })
```

Locators are lazy: they hold a query, not a node. The action (`.tap()`, `.type()`, `.scroll()`) is what triggers the resolve + auto-wait against the live tree cache.

## Permission dialogs

Detected automatically from the event stream - no polling loops:

```ts
// auto-accept any dialog
device.on('permission', dialog => dialog.allow())

// or wait for a specific one
const [dialog] = await Promise.all([
  device.waitForPermission('location'),
  device.getById('btn_get_directions').tap(),
])
await dialog.allow()
```

## Multi-device

```ts
// moblight.config.ts
import { defineConfig } from '@moblight/client'

export default defineConfig({
  devices: [
    { serial: 'emulator-5554', name: 'Pixel 8 API 35' },
    { serial: 'emulator-5556', name: 'Pixel 6 API 33' },
  ],
})
```

```bash
npx moblight run            # runs the suite in parallel across both devices
```

## CLI reference

| Command | What it does |
|---|---|
| `moblight install` | Install the bundled daemon APK on connected devices (all by default; `-s <serial>` for a specific one) |
| `moblight connect` | Start the daemon and open the ADB tunnel |
| `moblight disconnect` | Stop the daemon and remove the port forward |
| `moblight init [--examples]` | Scaffold `moblight.config.ts` and a starter test |
| `moblight run [path]` | Run tests via Vitest |
| `moblight serve` | Start a live device inspector in your browser |
| `moblight show-trace <file>` | Open a recorded trace in the viewer |

## Troubleshooting

- **`adb: no devices/emulators found`** - USB debugging is not enabled, or the device is not authorised. Toggle USB debugging on the device and run `adb devices` to re-prompt the authorization dialog.
- **`INSTALL_FAILED_TEST_ONLY`** (Android 14+) - the bundled daemon APK is built with `android:testOnly`. Reinstall with `adb install -r -t apks/moblight-daemon.apk`, or set `daemon.apkPath` to a release-signed APK in `moblight.config.ts`.
- **`moblight connect` hangs or times out** - another accessibility service may be holding the slot. Disable competing services in Settings → Accessibility, then retry. On some OEM builds you also need `pm grant com.moblight.daemon android.permission.WRITE_SECURE_SETTINGS` manually.
- **`error: listen EADDRINUSE`** or stale port forward - run `moblight disconnect` to remove the forward and stop a previous daemon, then `moblight connect` again. `adb forward --list` shows what is still bound.
- **gRPC `UNAVAILABLE`** mid-run - the daemon was killed (low-memory, app crash, screen off with the device sleeping). Re-run `moblight connect`; the test process will reconnect on next call.

## License

MIT - see [LICENSE](./LICENSE).

## Links

- Issues: <https://github.com/pdobrzynski/moblight/issues>
- Source: <https://github.com/pdobrzynski/moblight>
