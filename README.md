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

Start a new test project:

```bash
npm create moblight@latest my-android-tests
```

Or add moblight to an existing one:

```bash
npm install --save-dev moblight @moblight/client
```

Requirements: **Node ≥ 20.19**, Android SDK Platform-Tools (`adb`, found via `ANDROID_HOME` or `PATH`), an Android device or emulator with USB debugging enabled.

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
device.getByBounds({ left, top, right, bottom })
```

Locators are lazy: they hold a query, not a node. The action (`.tap()`, `.type()`, `.scroll()`) is what triggers the resolve + auto-wait against the live tree cache.

Find elements inside other elements:

```ts
const card = device.getByContentDesc('Card').filter({ has: device.getByText('Item 3') })
await card.getById('btn_bookmark').tap()
await device.getById('nav_bar').getByText('Saved').tap()
```

An action on a locator that matches more than one element fails and lists each match with a locator that targets only it.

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

## API testing

Call your backend from the same test that drives the app: set up data, check what the app saved, or test the API on its own. Every request shows up in the trace next to the app's.

```ts
test('a new item shows in the list', async ({ request, device }) => {
  const res = await request.post('/items', { json: { title: 'Dune' } })
  expect(res).toBeOK()

  await device.launchApp('com.example.app')
  await expect(device.getByText('Dune')).toBeVisible()
})
```

Set the base URL and shared headers once in `moblight.config.ts`:

```ts
api: {
  request: { baseUrl: process.env.API_URL ?? 'https://staging.example.com' },
}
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
| `moblight run [path] [-t <name>]` | Run tests via Vitest (`-t` runs only tests whose name matches) |
| `moblight ca [--out <dir>]` | Print (or copy) the CA an app's debug build trusts for proxy-mode API mocking (`api.proxy`) |
| `moblight serve [--app <package>] [--inspect <hosts>] [--no-network]` | Start a live device inspector in your browser, with a live network panel (`--app` or `MOBLIGHT_APP` shows that app's requests first; `--inspect` decrypts those hosts; `--no-network` leaves the device proxy alone) |
| `moblight show-trace <file>` | Open a recorded trace in the viewer |

## Troubleshooting

- **`adb not found`** - install Android SDK Platform-Tools and add its `platform-tools` folder to `PATH`, or set `ANDROID_HOME` to your SDK location.
- **`adb: no devices/emulators found`** - USB debugging is not enabled, or the device is not authorised. Toggle USB debugging on the device and run `adb devices` to re-prompt the authorization dialog.
- **`moblight connect` hangs or times out** - another accessibility service may be holding the slot. Disable competing services in Settings → Accessibility, then retry.
- **`error: listen EADDRINUSE`** or stale port forward - run `moblight disconnect` to remove the forward and stop a previous daemon, then `moblight connect` again. `adb forward --list` shows what is still bound.
- **"The daemon stopped responding"** or gRPC `UNAVAILABLE` mid-run - the daemon was killed (low memory, device disconnected, screen off with the device sleeping). Run `moblight connect` again and re-run the suite.
- **"Another client is connected to the daemon's event stream"** - the daemon serves one session at a time. Close the other one (usually a running `moblight serve`) and re-run.
- **"The daemon rejected this session"** - every `moblight connect` starts the daemon with a new session token, stored in `~/.moblight/tokens`. Tests started from another machine or user account (or after a `connect` elsewhere) don't have it. Run `moblight connect` again where the tests run, or pass the token in `MOBLIGHT_TOKEN`.
- **`toHaveView` fails on CI with "no baseline"** - baselines are only recorded outside CI. Run the test locally (or with `MOBLIGHT_UPDATE_SNAPSHOTS=1`) and commit the `*-visual/` folder.

## License

MIT - see [LICENSE](./LICENSE).

## Links

- Issues: <https://github.com/pdobrzynski/moblight/issues>
- Source: <https://github.com/pdobrzynski/moblight>
