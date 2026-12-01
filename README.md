# tetrip

**Event-driven Android UI test automation for TypeScript.**

A gRPC daemon runs *inside* the Android Instrumentation process and streams accessibility events back to your test in real time. No polling, no flake-prone sleeps, no proxy server.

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

## Why tetrip

- **No polling.** The daemon streams accessibility tree diffs continuously. Locators resolve against a local cache, so `expect(...).toBeVisible()` and auto-wait react the *moment* the UI changes.
- **On top of Vitest.** Fixtures, parallelism, watch mode, snapshots.
- **One session per run.** No HTTP proxy, no reconnect per test. Just `tetrip connect` once.
- **Multi-device parallel.** Run a suite across devices and an emulator from a single command.
- **Live inspector + trace viewer.** Drive the device from your browser while you write tests, then replay every action and screenshot from a saved run.

## Install

Start a new test project:

```bash
npm create tetrip@latest my-android-tests
```

Or add tetrip to an existing one:

```bash
npm install --save-dev tetrip @tetrip/client
```

Requirements: **Node ≥ 20.19**, Android SDK Platform-Tools (`adb`, found via `ANDROID_HOME` or `PATH`), an Android device or emulator with USB debugging enabled.

## Quickstart

```bash
# 1. Push the daemon APK to every connected device
npx tetrip install

# 2. Start the daemon and open the ADB tunnel
npx tetrip connect

# 3. Scaffold a config + a starter test
npx tetrip init

# 4. Run it
npx tetrip run
```

Want sample tests too? Use `npx tetrip init --examples`.

## Locators

```ts
device.getById('btn_login')                       // testTag or resource ID
device.getByText('Welcome')                       // visible label, or an input's hint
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

A test that doesn't ask for `device` never connects one, so API tests run in milliseconds and need no device at all - in CI too:

```ts
test('the items endpoint pages', async ({ request }) => {
  const res = await request.get('/items', { query: { page: '2' } })
  expect(res).toHaveStatus(200)
})
```

With no device connected, a test that uses one fails. To run only the tests that need none - API or contract tests in CI, say - use `tetrip run --no-device`: it ignores connected devices and their daemons, and skips the tests that use one. The run ends with the list of skipped tests; in the JSON report each has `meta.skipReason`.

Set the base URL and shared headers once in `tetrip.config.ts`:

```ts
api: {
  request: { baseUrl: process.env.API_URL ?? 'https://staging.example.com' },
}
```

### Start the app logged in

Logging in through the UI before every test is slow. Log in with a request instead and start the app with the session:

```ts
test('saved items show for a logged-in user', async ({ request, device }) => {
  const res = await request.post('/login', { json: { email: 'qa@example.com', password: 'secret' } })
  const { token } = res.json() as { token: string }

  await device.launchApp('com.example.app', { restart: true, extras: { authToken: token } })
  await expect(device.getByText('Saved items')).toBeVisible()
})
```

The app has to accept it: its debug build reads the extra on start and keeps the token where a login through the UI would, then skips the login screen.

```kotlin
// MainActivity.onCreate - debug builds only, so no other app can log in this way
if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
    intent.getStringExtra("authToken")?.let { sessionRepository.onLoggedIn(it) }
}
```

Call what your login screen calls after a successful login, so the app does everything it normally does next (load the profile, register for push). Two other ways in, if they fit the app better: a deep link carrying a one-time login code (`device.openDeepLink(...)`), which also works in release builds when the backend has magic links, or a receiver in the app's `src/debug` source set (`device.broadcast(...)`), which keeps the hook out of release code entirely.

## Multi-device

```ts
// tetrip.config.ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  devices: [
    { serial: 'emulator-5554', name: 'Pixel 8 API 35' },
    { serial: 'emulator-5556', name: 'Pixel 6 API 33' },
  ],
})
```

```bash
npx tetrip run            # runs the suite in parallel across both devices
```

## CLI reference

| Command | What it does |
|---|---|
| `tetrip install` | Install the bundled daemon APK on connected devices (all by default; `-s <serial>` for a specific one) |
| `tetrip connect` | Start the daemon and open the ADB tunnel |
| `tetrip disconnect` | Stop the daemon and remove the port forward |
| `tetrip init [--examples]` | Scaffold `tetrip.config.ts` and a starter test |
| `tetrip run [path] [-t <name>] [--reporter <names>] [--no-device]` | Run tests via Vitest (`-t` runs only tests whose name matches; `--reporter verbose` lists every test, in place of the config's reporters; `--no-device` runs without devices even if one is connected, skipping the tests that use one) |
| `tetrip ca [--out <dir>]` | Print (or copy) the CA an app's debug build trusts for proxy-mode API mocking (`api.proxy`) |
| `tetrip serve [--app <package>] [--inspect <hosts>] [--no-network]` | Start a live device inspector in your browser, with a live network panel (`--app` or `TETRIP_APP` shows that app's requests first; `--inspect` decrypts those hosts; `--no-network` leaves the device proxy alone) |
| `tetrip show-trace <file>` | Open a recorded trace in the viewer |

## Troubleshooting

- **`adb not found`** - install Android SDK Platform-Tools and add its `platform-tools` folder to `PATH`, or set `ANDROID_HOME` to your SDK location.
- **`adb: no devices/emulators found`** - USB debugging is not enabled, or the device is not authorised. Toggle USB debugging on the device and run `adb devices` to re-prompt the authorization dialog.
- **`tetrip connect` hangs or times out** - another accessibility service may be holding the slot. Disable competing services in Settings → Accessibility, then retry.
- **`error: listen EADDRINUSE`** or stale port forward - run `tetrip disconnect` to remove the forward and stop a previous daemon, then `tetrip connect` again. `adb forward --list` shows what is still bound.
- **"The daemon stopped"** or gRPC `UNAVAILABLE` mid-run - the daemon was killed (low memory, device disconnected, screen off with the device sleeping). The test it happened in fails; `tetrip run` starts the daemon again for the next one. Outside `tetrip run`, run `tetrip connect` again.
- **"Another client is connected to the daemon's event stream"** - the daemon serves one session at a time. Close the other one (usually a running `tetrip serve`) and re-run.
- **"The daemon rejected this session"** - every `tetrip connect` starts the daemon with a new session token, stored in `~/.tetrip/tokens`. Tests started from another machine or user account (or after a `connect` elsewhere) don't have it. Run `tetrip connect` again where the tests run, or pass the token in `TETRIP_TOKEN`.
- **`toHaveView` fails on CI with "no baseline"** - baselines are only recorded outside CI, one per device model and screen size. Run the test locally on the same kind of device (or with `TETRIP_UPDATE_SNAPSHOTS=1`) and commit the `*-visual/` folder.
- **`installApp()` fails with "Google Play Protect holds the install"** - Play Protect asks on the device whether to scan the APK, and the install waits for the answer. Answer it, or turn off "Verify apps over USB" in Developer options; `tetrip doctor` shows the setting.

## License

MIT - see [LICENSE](./LICENSE).

## Links

- Changelog: [CHANGELOG.md](./CHANGELOG.md)
- Issues: <https://github.com/pdobrzynski/tetrip/issues>
- Source: <https://github.com/pdobrzynski/tetrip>
