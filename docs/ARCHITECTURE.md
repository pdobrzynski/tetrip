# Tetrip architecture

Tetrip tests Android apps from TypeScript. A small daemon runs on the device, inside an Android instrumentation process, and watches the screen through the accessibility service. The test process on your computer keeps one connection open to it for the whole run. The daemon streams every change on the screen to the test process, which keeps its own copy of the screen. Locators and assertions read that copy, so a test waits for the app by reacting to changes, not by polling the device.

The diagrams below follow the C4 model: system context, containers, then the components inside the two main containers.

## Level 1: System context

**People**

- **Test author.** Writes tests in TypeScript, runs them, and opens traces when a test fails.
- **CI.** Runs the same tests without a person, on emulators or connected devices.

**Tetrip**, the system. It runs the tests, drives the device, mocks the app's API, and records a trace of each test.

**External systems**

- **Android device or emulator.** Runs the app under test and the tetrip daemon.
- **App under test.** Any Android app. Tetrip needs no changes to its code.
- **ADB (Android Debug Bridge).** The link between the computer and the device. Tetrip uses it to install, start and configure apps, and to forward ports.
- **The app's backend.** Real servers the app calls. Tetrip can answer for them, or pass requests through to them and record them.
- **Firebase Cloud Messaging.** Delivers the push messages a test sends to the app.

**Relationships**

| From | To | What |
|---|---|---|
| Test author, CI | Tetrip | Write and run tests, open traces (`tetrip run`, `tetrip show-trace`) |
| Tetrip | Android device | Drives the UI and reads the screen, through ADB |
| Tetrip | App's backend | Forwards and records requests the test does not mock |
| Tetrip | Firebase Cloud Messaging | Sends push messages to the app (HTTPS) |
| App under test | Tetrip | Its API requests reach tetrip's mock server when mocking is on |

## Level 2: Containers

| Container | Technology | Runs on | Responsibility |
|---|---|---|---|
| **tetrip CLI** | Node.js, TypeScript | Computer | Sets up and connects devices, starts test runs, serves the trace viewer and the live inspector |
| **Test process** (`@tetrip/client`) | Node.js, Vitest | Computer | Runs the tests; drives devices through the `Device` API |
| **Daemon** | Kotlin, gRPC, Android instrumentation | Device | Performs gestures and streams screen changes and screenshots |
| **Viewer** | React, Vite | Browser | Trace viewer for recorded tests; live inspector for a connected device |
| **Trace files** | Zip archives with JSON and JPEG screenshots | Computer, `results/traces` | One per test: steps, screen changes, screenshots, requests |
| **create-tetrip** | Node.js | Computer | Creates a new tetrip project |

**Relationships**

| From | To | Protocol | What |
|---|---|---|---|
| CLI | Daemon | ADB | `tetrip install` installs it; `tetrip connect` starts it with a fresh session token and forwards port 7777 |
| CLI | Test process | In-process | `tetrip run` finds the devices and starts Vitest, by default with one worker per device |
| Test process | Daemon | gRPC over ADB port forward (`tcp:7777`) | One session per device for the whole run; every call carries the session token |
| Daemon | Test process | gRPC server stream | Screen changes, UI events and diagnostics, as they happen |
| Test process | Device | ADB shell | Install and launch apps, settings, permissions, network conditions |
| Test process | Trace files | File system | Writes a trace when each test ends |
| CLI | Viewer | HTTP | `tetrip show-trace` serves the viewer and the trace files |
| CLI | Viewer | WebSocket | `tetrip serve` streams the live screen, element tree and requests |

## Level 3: Components of the test process

| Component | Responsibility |
|---|---|
| **Device** | The public API. Each method delegates to a feature module: apps, API mocking, network, notifications, push, settings, telephony, permissions, events. |
| **Locator** | Describes an element (by id, text, content description, or inside another element). It finds the element only when an action or assertion runs, which is what makes waiting automatic. |
| **BatchBuilder** | Sends several actions, and the waits between them, to the daemon in one call. |
| **GrpcClient** | The connection to the daemon. Checks the protocol version when it connects and adds the session token to every call. |
| **Event stream and TreeCache** | Receive screen changes from the daemon and apply them to a local copy of the element tree. Locators and assertions read this copy. |
| **Waiter** | Settles waiting assertions (`toBeVisible`, `toHaveText` and the rest) as soon as a tree change satisfies them. |
| **Session watchers** | Detect permission dialogs, ANRs and app crashes from the event stream, so tests can react to them. |
| **Mock server** | An HTTP server, and HTTPS proxy, that answers `device.route()` calls and records every request. The app reaches it through `adb reverse`, by a launch parameter or the device's proxy setting. |
| **Request client** | The `request` fixture: calls the backend directly from the test and records those requests in the trace. |
| **Push** | Sends Firebase Cloud Messaging messages to the app's registration token. |
| **Platform** | ADB shell commands, and the emulator console for calls and SMS. Undoes every device change after the test. |
| **Pool** | Gives each Vitest worker its own device when tests run on several devices. |
| **Fixtures and trace recorder** | `test` connects a device for each test, records the trace and saves it when the test ends. |

## Level 3: Components of the daemon

| Component | Responsibility |
|---|---|
| **GrpcServer and DeviceService** | The gRPC API on the device. Rejects calls without the session token. |
| **UiAutomationBridge** | Access to the screen and to input through Android's UiAutomation. |
| **AccessibilityStream and TreeCache** | Turn accessibility events into changes to the element tree and stream them to the client. A watchdog catches changes the events miss. |
| **GestureExecutor** | Taps, long presses, swipes, drags and scrolls. Waits for window transitions to finish before it sends input. |
| **QueryMatcher** | Finds the elements that a locator describes. |
| **ScreenCapture** | Screenshots for traces and for the live inspector. |
| **Watchers** | Report app crashes and ANRs, configuration changes (rotation, dark mode, font size), notifications and the keyboard. |
| **Diagnostics** | Streams device diagnostics for the trace. |

## How a test runs

1. `tetrip install` puts the daemon on the device, once. `tetrip connect` forwards port 7777 to the device and starts the daemon with a new session token.
2. `tetrip run` starts Vitest. Each worker connects to its device once, and the daemon starts streaming screen changes.
3. `await device.getById('btn_login').tap()` is a single gRPC call. The daemon finds the element, waits for it to be ready, taps it, and answers.
4. `await expect(device.getByText('Welcome')).toBeVisible()` makes no call to the device. It is settled by the next tree change that shows the text, or it fails at the timeout.
5. When the test ends, the trace recorder writes the steps, screen changes, screenshots and requests to `results/traces`. `tetrip show-trace` opens them in the viewer.

## Diagram sketch

The containers view as Mermaid C4 code, for a starting point. Adjust the layout in your diagram tool.

```mermaid
C4Container
  title Tetrip - containers

  Person(author, "Test author / CI", "Writes and runs tests")

  System_Boundary(computer, "Developer computer or CI machine") {
    Container(cli, "tetrip CLI", "Node.js", "connect, run, serve, show-trace")
    Container(client, "Test process", "Node.js, Vitest, @tetrip/client", "Runs tests, mock server, trace recorder")
    Container(viewer, "Viewer", "React", "Trace viewer and live inspector")
    ContainerDb(traces, "Trace files", "Zip: JSON + JPEG", "results/traces")
  }

  System_Boundary(device, "Android device or emulator") {
    Container(daemon, "Daemon", "Kotlin, gRPC, instrumentation", "Gestures, screen changes, screenshots")
    System(app, "App under test")
  }

  System_Ext(backend, "App's backend")
  System_Ext(fcm, "Firebase Cloud Messaging")

  Rel(author, cli, "Runs tests, opens traces")
  Rel(cli, client, "Starts Vitest")
  Rel(cli, daemon, "Installs and starts", "ADB")
  Rel(client, daemon, "Actions; streams screen changes", "gRPC over ADB port forward")
  Rel(daemon, app, "Reads the screen, sends input", "UiAutomation")
  Rel(app, client, "API requests when mocked", "HTTP via adb reverse")
  Rel(client, backend, "Forwards unmocked requests", "HTTPS")
  Rel(client, fcm, "Sends push messages", "HTTPS")
  Rel(client, traces, "Writes")
  Rel(cli, viewer, "Serves traces and live data", "HTTP, WebSocket")
```
