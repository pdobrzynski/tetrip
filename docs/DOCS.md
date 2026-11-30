# Documentation

## Getting started

### Introduction

Tetrip is an end-to-end test framework for Android apps. You write tests in TypeScript and run them with Vitest on real devices and emulators.

A small daemon runs inside the Android Instrumentation process on the device. Your test run opens one connection to it and keeps it open. The daemon streams changes to the accessibility tree as they happen, and the client keeps a local copy of the screen. Locators, waits and assertions read from that copy, so they react as soon as the UI changes.

**You will learn**

- [How to install Tetrip](#installation)
- [How to write your first test](#writing-tests)
- [How to run tests](#running-tests)
- [How to read a trace](#trace-viewer)
- [How to run tests on CI](#setting-up-ci)

### Installation

Get started by creating a new project with the scaffolding tool, or by adding Tetrip to an existing project.

#### System requirements

- Node.js 20.19 or later.
- Android SDK Platform-Tools. Tetrip finds `adb` through `ANDROID_HOME` or your `PATH`.
- An Android device or emulator running Android 9 (API level 28) or later, with USB debugging enabled.
- Windows, macOS or Linux.

#### Create a new project

Run the command below and follow the output. It creates the folder, installs the packages and writes a config file and a starter test.

```bash
# npm
npm create tetrip@latest my-android-tests

# pnpm
pnpm create tetrip my-android-tests

# yarn
yarn create tetrip my-android-tests
```

Pass `--examples` to also copy the bundled example tests. Pass `--force` to scaffold into a folder that is not empty.

#### Add Tetrip to an existing project

```bash
npm install --save-dev tetrip @tetrip/client vitest
npx tetrip init
```

`tetrip init` writes `tetrip.config.ts` and `tests/example.test.ts`. It does not overwrite files that already exist unless you pass `--force`.

#### What's installed

Tetrip ships as two packages:

| Package | What it contains |
|---|---|
| `tetrip` | The CLI, the daemon APK, the trace viewer and the live inspector |
| `@tetrip/client` | The test API: `test`, `expect`, `Device`, `Locator` and fixtures |

After `npm create tetrip` your project looks like this:

```bash
tetrip.config.ts      # devices, timeouts, traces and reporters
package.json            # "test": "tetrip run"
tests/
  example.test.ts       # a starter test
```

#### Install the daemon on a device

The daemon is an APK. Install it once on every device you test on:

```bash
npx tetrip install
```

With no flags, `tetrip install` installs on the devices listed in `tetrip.config.ts`, or on every device listed by `adb devices` when the config lists none. Use `-s <serial>` to target one device.

#### Start the daemon

```bash
npx tetrip connect
```

This command starts the daemon, opens an ADB port forward and waits until the daemon answers. The daemon keeps running after the command exits, so you only run `connect` again when the device restarts or the daemon stops.

#### Run the example test

Open `tests/example.test.ts`, replace `com.example.app` with the package name of your app and `home_screen` with an ID from its first screen. Then run:

```bash
npx tetrip run
```

#### Updating Tetrip

Update both packages together. The CLI, the client and the daemon check each other's versions when they connect.

```bash
npm install --save-dev tetrip@latest @tetrip/client@latest
npx tetrip install
npx tetrip connect
```

If the daemon on the device is older or newer than the client, the test run stops with a message that tells you which side to update.

### Writing tests

Tetrip tests perform actions on the device and check the result with assertions. Actions wait for their target automatically, and assertions retry until the expected state appears or the timeout expires. You do not need sleeps.

**You will learn**

- [How to write the first test](#first-test)
- [How to perform actions](#actions)
- [How to use assertions](#assertions)
- [How tests run in isolation](#test-isolation)

#### First test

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

Each test receives a `device` fixture. It is connected before the test starts and disconnected after it ends.

#### Actions

Most tests start by launching the app. Then you find elements with [locators](#locators) and act on them.

```ts
await device.launchApp('com.example.app')
await device.getByText('Sign in').tap()
```

The table below lists the most common actions. See [Actions](#actions-1) for the full list.

| Action | Description |
|---|---|
| `locator.tap()` | Tap the element |
| `locator.type(text)` | Type text into an editable field |
| `locator.clearText()` | Clear an editable field |
| `locator.longPress()` | Long-press the element |
| `locator.swipe(direction)` | Swipe from the element's center |
| `locator.scroll({ direction })` | Scroll a list or scrollable container |
| `locator.scrollIntoView()` | Scroll until the element is visible |
| `locator.dragTo(target)` | Drag the element to another element or area |
| `device.goBack()` | Press Back |
| `device.pressKey(key)` | Press a hardware key |

#### Assertions

`expect` from `@tetrip/client/fixtures` accepts a locator, a device or any other value. For locators and devices it returns async assertions that wait until the condition is met. For other values it behaves like Vitest's `expect`.

```ts
await expect(device.getById('label_error')).toHaveText('Invalid credentials')
expect(await device.getById('list_items').count()).toBe(3)
```

| Assertion | Description |
|---|---|
| `toBeVisible()` | Element is on screen |
| `toBeHidden()` | Element is not on screen |
| `toBeEnabled()` | Element is enabled |
| `toBeDisabled()` | Element is disabled |
| `toBeChecked()` | Checkbox or switch is checked |
| `toBeSelected()` | Tab, chip or navigation item is selected |
| `toHaveText(text)` | Element text equals the value |
| `toContainText(text)` | Element text contains a substring or matches a pattern |
| `toHaveDescription(text)` | Element contentDescription equals the value |
| `toHaveView(name)` | Screen matches a saved screenshot |

See [Assertions](#assertions-1) for details.

#### Test isolation

With the default `test`, each test gets its own connection. The app state on the device is shared, though: if one test leaves the app on the settings screen, the next test starts there.

Use `makeTest` with a `reset` function to put the app in a known state before every test:

```ts
import { makeTest, expect } from '@tetrip/client/fixtures'

const test = makeTest({
  reset: async (device) => {
    await device.launchApp('com.example.app', { restart: true })
    await device.getById('input_email').waitFor()
  },
})

test('login button is disabled until both fields are filled', async ({ device }) => {
  await expect(device.getById('btn_login')).toBeDisabled()
  await device.getById('input_email').type('qa@example.com')
  await device.getById('input_password').type('hunter2')
  await expect(device.getById('btn_login')).toBeEnabled()
})
```

`reset` runs before every test and before every retry. See [Fixtures](#fixtures) for the other options.

#### Using test hooks

`test.describe`, `test.beforeEach`, `test.afterEach`, `test.beforeAll` and `test.afterAll` are the Vitest functions with the same names.

```ts
import { test, expect } from '@tetrip/client/fixtures'

test.describe('settings', () => {
  test.beforeEach(async ({ device }) => {
    await device.launchApp('com.example.app', { restart: true })
    await device.getByContentDesc('Open settings').tap()
  })

  test('shows the version', async ({ device }) => {
    await expect(device.getById('label_version')).toContainText(/\d+\.\d+/)
  })
})
```

#### What's next

- [Run single tests, files and devices](#running-tests)
- [Learn more about locators](#locators)
- [Debug a failure with the trace viewer](#trace-viewer)

### Running tests

Run your tests with the `tetrip run` command. It finds your devices, checks that each daemon is reachable and starts Vitest with one worker per device.

**You will learn**

- [How to run tests from the command line](#command-line)
- [How to see test reports](#test-reports)

#### Command line

Run all tests:

```bash
npx tetrip run
```

Run a single test file:

```bash
npx tetrip run tests/login.test.ts
```

Run a set of test files or folders:

```bash
npx tetrip run tests/login tests/settings
```

Run on specific devices:

```bash
npx tetrip run -s emulator-5554
npx tetrip run -s emulator-5554,emulator-5556
```

Start daemons that are not running instead of failing:

```bash
npx tetrip run --auto-connect
```

Run without devices, even if one is connected. Tests that use a device are skipped:

```bash
npx tetrip run --no-device tests/api
```

List every test, not only the files:

```bash
npx tetrip run --reporter verbose
```

Paths after `run` are passed to Vitest as filters. Put options before them. To run a single test inside a file, use `test.only`. To skip one, use `test.skip`.

#### Which devices are used

`tetrip run` picks devices in this order:

1. The serials passed with `-s`.
2. The `devices` list in `tetrip.config.ts`.
3. Every device listed by `adb devices`.

Each device gets its own local port, starting at `7777`. Test files are spread across the devices, and each Vitest worker uses one device at a time. Use `-w <n>` to change the number of workers.

A test gets a device only when it uses the `device` fixture. Tests that only [call your API](#api-testing) take no device. When no device is found, `tetrip run` still runs: tests that need no device pass, and each test that uses one fails with `This test needs a device; none is connected.`

With `--no-device`, `tetrip run` ignores connected devices and their daemons. Tests that use a device are skipped, and the run ends with their list:

```
1 test(s) skipped - needs a device (tetrip run --no-device):
  ↓ a new item shows in the list
```

Use it for a CI job that runs only API tests. Without the flag, a missing device fails the tests, so an emulator that did not start in CI is not mistaken for a skipped suite.

#### Test reports

The default reporter prints results to the terminal. Add more reporters in `tetrip.config.ts`:

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  reporter: ['junit', 'json'],
  outputDir: 'results',
})
```

| Reporter | Output file |
|---|---|
| `junit` | `results/results.xml` |
| `json` | `results/results.json` |
| `html` | `results/index.html` |

> **Note**
> The `html` reporter needs `@vitest/ui` in your project. `npm create tetrip` installs it.

`--reporter` sets the reporters for one run, in place of the config's, for example `--reporter verbose,junit`. When you name only file reporters, the terminal output stays.

In the `json` report, a test skipped by `--no-device` has `meta.skipReason`. The `junit` report marks it as skipped, without a reason.

#### Running with Vitest directly

The fixtures also work without `tetrip run`. Start the daemon with `tetrip connect` and run `npx vitest`. The test connects to the first device on port `7777`. In this mode `tetrip.config.ts` is not read, so set options with [environment variables](#environment-variables) or `makeTest` options.

#### What's next

- [Debug a failure with the trace viewer](#trace-viewer)
- [Run on several devices](#multiple-devices)

### Trace viewer

A trace records what happened during a test: every action, every assertion, every UI event, screen changes and screenshots. Open it after a failure to see the state of the app at each step, without running the test again.

**You will learn**

- [How to record a trace](#recording-a-trace)
- [How to open a trace](#opening-a-trace)
- [What a trace contains](#what-a-trace-contains)

#### Recording a trace

Traces are on by default for failing tests. Set the mode in `tetrip.config.ts`:

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  trace: {
    mode: 'on-failure',
    screenshots: 'on-action',
  },
})
```

| `trace.mode` | When a trace is saved |
|---|---|
| `'off'` | Never |
| `'on'` | For every test |
| `'on-failure'` | For failing tests (default) |
| `'on-retry'` | For every retry attempt |

| `trace.screenshots` | When screenshots are taken |
|---|---|
| `'off'` | Never, including no failure screenshot |
| `'on-failure'` | One screenshot when the test fails (default) |
| `'on-action'` | After every action and on failure |

Traces are written to `results/traces` as one `.zip` file per test and device. The device serial is part of the file name, so the same test on two devices saves two traces. A retry attempt gets its own file with a `_retry1`, `_retry2` suffix.

#### Opening a trace

```bash
npx tetrip show-trace
```

The viewer opens in your browser at `http://localhost:4444` and lists the saved traces. To open one test directly, pass its name:

```bash
npx tetrip show-trace user_can_log_in
```

| Option | Description |
|---|---|
| `-d, --dir <dir>` | Trace folder. Default: `results/traces` |
| `-p, --port <port>` | Viewer port. Default: `4444` |

Click a step, or use the arrow keys, to see the screen at that moment. **Play** steps through the test at its own pace.

![The trace viewer: the steps of a test, the screen at the selected step and the timeline above them](/screenshots/trace-viewer.webp)

The viewer follows the light or dark theme of your system. The button at the bottom of the sidebar switches it.

#### What a trace contains

- **Steps.** Every action and assertion with its target, its result and how long it took on the device.
- **Screenshots.** One per action with `screenshots: 'on-action'`, and one at the moment of failure.
- **UI events.** Every change the daemon reported: elements added, removed and changed.
- **Navigation.** Every screen change, with the screen label before and after.
- **Device changes.** Every change Tetrip made to the device, such as a rotation, going offline, a deep link or an install, with how long it took.
- **Network.** Every request the app sent to the mock server or through the proxy, and every request the test sent with the `request` fixture, with its response. Open the **Network** tab next to Nodes and Events.
- **Element inspector.** The accessibility tree of the screen, with suggested locators for each element.

Text typed into password fields is replaced with `••••••` in traces. Use `type(text, { secret: true })` to hide other values.

To include every field of every changed element, set `trace.verbose: true`. Verbose traces are larger.

The network panel lists the requests in the order they started, with a waterfall of their timing. Click a request to see its headers, body and response, and to copy it as a `device.route()` call. Clicking a request also selects its step, so the screen shows what the app displayed at that moment. Drag the top edge of the panel to resize it.

![The network panel: a login and two pages of a list, with the body of the login request](/screenshots/trace-network.webp)

### Setting up CI

Tetrip tests run on CI the same way they run locally: install the daemon, start it, run the suite. You need an Android emulator or a device connected to the runner.

#### GitHub Actions

The workflow below starts an emulator with `reactivecircus/android-emulator-runner`, installs your app and runs the tests.

```yaml
name: Android tests
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Install dependencies
        run: npm ci
      - name: Enable KVM
        run: |
          echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
          sudo udevadm control --reload-rules
          sudo udevadm trigger --name-match=kvm
      - name: Run tests
        uses: reactivecircus/android-emulator-runner@v2
        with:
          api-level: 34
          arch: x86_64
          profile: pixel_6
          disable-animations: true
          script: |
            adb install -r app/build/outputs/apk/debug/app-debug.apk
            npx tetrip install
            npx tetrip connect --timeout 30000
            npx tetrip run
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: tetrip-results
          path: results/
```

Upload the `results` folder to keep traces and reports from failed runs.

#### Tips for CI

- Emulators start slower than local devices. Use `--timeout 30000` with `tetrip connect`.
- Set `animations: false` in `tetrip.config.ts` to test only your app's features. Tests are faster and screenshots are stable. See [Animations](#animations).
- Use the `junit` reporter to show results in your CI system.
- Run API tests in a job without an emulator: `tetrip run --no-device`. Tests that use a device are skipped. See [API testing](#api-testing).
- Visual references are never written on CI. A missing reference fails the test. Record references locally and commit them. See [Visual comparisons](#visual-comparisons).

## Guides

### Locators

Locators are how you find elements on the screen. A locator describes what to look for. It does not search when you create it. The search runs when you perform an action or an assertion, and it runs against the current screen every time.

```ts
const login = device.getById('btn_login')

await login.tap()
await expect(login).toBeHidden()
```

#### Quick guide

These are the built-in locators:

| Locator | Finds elements by |
|---|---|
| `device.getById(id)` | Compose `testTag` or Android resource ID |
| `device.getByText(text)` | Visible text |
| `device.getByContentDesc(text)` | Accessibility `contentDescription` |
| `device.getByBounds(bounds)` | Position on screen |
| `device.locator(query)` | Any combination of the above, plus class name |

#### Locate by ID

`getById` matches the Compose `Modifier.testTag` value or the Android `android:id`. You can omit the package prefix: `getById('btn_login')` matches `com.example.app:id/btn_login`.

```ts
await device.getById('btn_login').tap()
```

IDs are set by developers and do not change with text or language. Prefer them when your app has them.

> **Note**
> Compose exposes test tags to UiAutomation only when `testTagsAsResourceId = true` is set on a parent `Modifier.semantics`. Set it once on the root of each screen.

#### Locate by text

`getByText` matches the visible text of an element. The match is exact and case-sensitive.

```ts
await device.getByText('Log in').tap()
```

An input field also matches by its hint, the grey text it shows while empty. It keeps matching after you type into it:

```ts
const search = device.getByText('Search emails')
await search.type('invoice')
await expect(search).toHaveText('invoice')
```

#### Locate by content description

`getByContentDesc` matches the accessibility label that screen readers announce. Icons and image buttons usually have one. The match is exact.

```ts
await device.getByContentDesc('Open menu').tap()
```

#### Locate by bounds

`getByBounds` matches an element by its position in pixels. Pass `right` and `bottom`, or `width` and `height`. Add `tolerance` to allow a few pixels of difference.

```ts
device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596 })
device.getByBounds({ left: 32, top: 540, width: 411, height: 56, tolerance: 4 })
```

Bounds change with screen size and layout. Use them only when no other locator works.

#### Locate by class name

Use `device.locator()` with `className` to find elements by type. The match is partial and case-insensitive, so `'EditText'` matches `android.widget.EditText`.

```ts
const fields = device.locator({ className: 'EditText' })
expect(await fields.count()).toBe(2)
```

`device.locator()` accepts any combination of `text`, `contentDesc`, `resourceId`, `className` and `bounds`. An element must match every field.

```ts
device.locator({ className: 'Button', text: 'Submit' })
```

#### Locate inside an element

Call a locator method on another locator to search inside it:

```ts
await device.getById('nav_bar').getByText('Saved').tap()
```

#### Filter by content

`filter({ has })` keeps elements that contain a match of another locator. Use it to find a row or card by something inside it:

```ts
const card = device.getByContentDesc('Card').filter({ has: device.getByText('Item 3') })
await card.getById('btn_bookmark').tap()
```

`filter()` also accepts the same fields as `device.locator()`:

```ts
device.locator({ className: 'TextView' }).filter({ text: 'Log in' })
```

#### Strictness

An action on a locator that matches more than one element fails. The error lists each match with a locator that targets only that element:

```
tap(): locator({ text: 'Delete' }) matched 3 elements:
  1) Button id='btn_delete_1' text='Delete' at (40,300)-(200,360)
     → device.getById('btn_delete_1')
  2) Button id='btn_delete_2' text='Delete' at (40,420)-(200,480)
     → device.getById('btn_delete_2')
  ...
```

Copy a suggested locator, or pick one match with `nth()`, `first()` or `last()`.

Assertions and read methods such as `getText()` do not fail on several matches. They use the first match.

#### Lists

Use `count()` to count matches and `all()` to get one locator per match:

```ts
const items = device.getById('list_item')
expect(await items.count()).toBe(5)

for (const item of await items.all()) {
  await expect(item).toBeVisible()
}
```

Pick a single match by position. Indexes start at 0:

```ts
await device.locator({ className: 'CheckBox' }).nth(1).tap()
await device.getById('list_item').first().tap()
await (await device.getById('list_item').last()).tap()
```

`last()` is async because it counts the matches first.

#### Finding locators

Not sure which locator to use? Run the [live inspector](#live-inspector), click an element on the screenshot and copy one of the suggested locators.

### Actions

Actions perform input on the device. Every action on a locator waits until the element can receive it. See [Auto-waiting](#auto-waiting).

#### Tap

```ts
await device.getById('btn_login').tap()
```

#### Text input

`type()` replaces the text of an editable field. `clearText()` empties it. The text goes straight into the field in one step, so the on-screen keyboard is not needed. See [Keyboard](#keyboard).

```ts
await device.getById('input_email').type('qa@example.com')
await device.getById('input_email').clearText()
```

Pass `append: true` to add the text after what the field holds. Pass `keyDelayMs` to type key by key, as on a hardware keyboard, so the app sees every change. Use it for fields that react to each keystroke, such as search-as-you-type or debounced input:

```ts
await device.getById('input_search').type('dune', { keyDelayMs: 50 })
await device.getById('input_note').type(' and more', { append: true })
```

Characters that have no key, such as emoji and most non-Latin scripts, are set in one step even with `keyDelayMs`.

Text typed into password fields is hidden in traces. To hide other values, pass `secret: true`:

```ts
await device.getById('input_api_key').type(process.env.API_KEY!, { secret: true })
```

#### Long press

```ts
await device.getById('message_1').longPress()
```

#### Swipe

`swipe()` moves a finger from the center of the element in the given direction. The default distance is 300 pixels.

```ts
await device.getById('swipeable_item_0').swipe('left')
await device.getById('container').swipe('down', { distance: 500 })
```

#### Scroll

`scroll()` moves a finger across a scrollable element. The direction is the direction of the finger: `direction: 'up'` moves the finger up, so the content moves up and you see what is below.

```ts
await device.getById('list_items').scroll({ direction: 'up' })
await device.getById('list_items').scroll({ direction: 'up', distance: 800 })
```

#### Scroll into view

`scrollIntoView()` scrolls until the element is fully visible, a quarter of the way into its list, so what is around it is on screen too. Near the end of a list, it goes as far as the list does.

- If the app has already laid the element out off screen, like a field further down a form, Tetrip asks the app to show it. The app scrolls there itself (a View-based screen jumps there at once), and Tetrip then moves it a quarter in.
- If the element is not in the tree yet, like a row a long list has not built yet, Tetrip drags the list one stroke at a time and checks after each stroke. It drags the list the element is in, or the largest list on screen, forward first, then back.

A drag moves the list only as far as the finger and stops with it, so there is no scroll animation to wait for.

For an element inside another one, such as `card.getById('topic_3')`, it first scrolls the list inside the parent, like a row of chips in a card, and then the list around the parent. If the parent scrolls off the screen in both directions and the element never shows up, it fails straight away.

```ts
await device.getById('item_42').scrollIntoView()
await device.getById('item_42').tap()
```

You can also pass `scrollIntoView: true` to `tap()`, `type()`, `clearText()` and `longPress()`:

```ts
await device.getById('btn_terms').tap({ scrollIntoView: true })
```

#### Drag and drop

`dragTo()` drags an element to another element, or to an area of the screen.

```ts
await device.getById('draggable_box').dragTo(device.getById('drop_zone'))
await device.getById('draggable_box').dragTo({ left: 100, top: 400, width: 80, height: 80 })
```

The drag takes 1000 ms by default. Change it with `{ duration: 500 }`.

#### Keys and navigation

```ts
await device.goBack()
await device.pressKey('enter')
await device.pressKey('volume_up')
```

`pressKey` accepts `back`, `home`, `enter`, `delete`, `tab`, `space`, `escape`, `menu`, `volume_up`, `volume_down`, `power`, `dpad_up`, `dpad_down`, `dpad_left`, `dpad_right` and `dpad_center`.

#### Keyboard

By default, the on-screen keyboard stays hidden during tests. Text still reaches fields, and nothing slides in and moves the screen under the next tap. For example, a dialog with a text field that has focus does not jump up when the keyboard opens.

To test the keyboard itself, or how a screen makes room for it, let it show for one test:

```ts
test('the form scrolls above the keyboard', async ({ device }) => {
  await device.setKeyboard('shown')
  await device.getById('input_email').tap()
  await device.waitForKeyboard()
  await device.hideKeyboard()
  await device.waitForKeyboard({ visible: false })
})
```

The next test starts with the keyboard hidden again. To let it show in every test, set `keyboard: 'shown'` in `tetrip.config.ts`.

While the keyboard is kept hidden, `waitForKeyboard()` fails at once and says so, instead of waiting until its timeout.

`device.screenshot()` hides the keyboard before it captures the screen.

> **Note**
> Tetrip hides the keyboard with an accessibility service in the daemon, "Tetrip keyboard hider". The service is turned on while the daemon runs, so it shows as on in the accessibility settings, but it hides the keyboard only while a test session runs. `tetrip disconnect` turns it off. The keyboard selected on the device stays the same. Other accessibility services on the device, such as TalkBack, keep running during tests.

### Auto-waiting

Tetrip checks that an element is ready before it performs an action. If the element is not ready, Tetrip waits until it is, or until the timeout expires. The default timeout is 5000 ms.

```ts
await device.getById('btn_submit').tap({ timeout: 10_000 })
```

#### Actionability checks

| Action | Visible | Enabled | Editable | Stable | Receives input |
|---|---|---|---|---|---|
| `tap()` | Yes | Yes | | Yes | Yes |
| `longPress()` | Yes | Yes | | Yes | Yes |
| `type()` | Yes | Yes | Yes | Yes | |
| `clearText()` | Yes | Yes | Yes | Yes | |
| `swipe()` | Yes | Yes* | | Yes | Yes |
| `scroll()` | Yes | Yes* | | Yes | Yes |
| `dragTo()` | Yes | | | | |

\* Not checked for locators scoped to another element, or for bounds locators.

- **Visible.** The element is in the accessibility tree, Android reports it as visible to the user, and its center is on the screen and not under another window. A screen that is still sliding in from the edge of the display is not visible yet.
- **Enabled.** The element is not disabled.
- **Editable.** The element accepts text input.
- **Stable.** The element is not moving. First, Android has finished opening, closing or switching screens and apps, including the pause some devices make before a new screen slides in. Then the screen has not changed for 150 ms, or the element has kept its position for 150 ms. This covers screen transitions, windows that slide or scale in, and lists that are still scrolling. On Android 11 and older, only the second part applies.
- **Receives input.** The window of the element can take touches. A dialog that is still opening, or a window behind another one, does not.

When an element is cut off at the edge of its list, Tetrip scrolls it into the list before it touches it. After Tetrip scrolls, the element must keep its position: for 150 ms after a drag, and for 250 ms after a scroll the app animates.

When a check does not pass in time, the action fails with the reason. For locators scoped to another element, the error lists each check and whether it passed.

#### No polling

Tetrip does not ask the device for the screen over and over. The daemon sends every change to the client as it happens, and the client checks the condition again when a change arrives. A wait ends as soon as the element is ready.

Device changes work the same way. `rotate()`, `setDarkMode()` and `setFontScale()` resolve when the new configuration reaches the apps on the device. `waitForNotification()` resolves when the system reports a new notification.

#### Animations

By default, tests run with the device's animations on, as your users see the app. The stability check waits until screens and lists stop moving, so taps land where you expect.

To test only your app's features, turn animations off for the whole run:

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  animations: false,
})
```

`tetrip run` sets the window, transition and animator scales to 0 on every device before the run, and puts the old values back after it, also when you stop the run with Ctrl+C. Tests are faster and screenshots are stable.

#### Waiting for an element

Use `waitFor()` when you need an element in a given state but do not want to act on it:

```ts
await device.getById('spinner').waitFor({ state: 'hidden', timeout: 10_000 })
```

| `state` | Waits until the element |
|---|---|
| `'visible'` | Is in the tree and visible (default) |
| `'hidden'` | Is not in the tree, or not visible |
| `'attached'` | Is in the tree |
| `'detached'` | Is not in the tree |

#### Waiting for the UI to settle

`device.idle()` resolves when no UI change has arrived for 300 ms. Use it sparingly. In most cases an assertion on the expected state is faster and more precise.

```ts
await device.getById('list_items').scroll({ direction: 'up' })
await device.waitForScrollIdle()
```

For conditions that no locator covers, pass a function to `device.waitFor()`. It runs against the current tree after every change:

```ts
await device.waitFor((tree) => tree.nodes.filter((n) => n.checked).length === 3)
```

### Assertions

Tetrip assertions wait until the expected condition is met. They check again every time the screen changes, until the condition passes or the timeout expires. The default timeout is 5000 ms.

```ts
await expect(device.getById('status')).toHaveText('Submitted')
await expect(device.getById('status')).toHaveText('Submitted', { timeout: 10_000 })
```

#### Auto-retrying assertions

| Assertion | Passes when |
|---|---|
| `toBeVisible()` | The element is in the tree and visible |
| `toBeHidden()` | The element is not in the tree, or not visible |
| `toBeEnabled()` | The element's control is enabled (see [State of a control](#state-of-a-control)) |
| `toBeDisabled()` | The element's control is disabled |
| `toBeChecked()` | The element's control is checked. Pass `{ checked: false }` for unchecked |
| `toBeSelected()` | The element's control is selected. Pass `{ selected: false }` for not selected |
| `toHaveText(text)` | The element text equals `text` |
| `toContainText(expected)` | The text or contentDescription contains a string, matches a RegExp, or matches every item in an array |
| `toHaveDescription(text)` | The contentDescription equals `text` |
| `toHaveView(name)` | The screen matches a saved screenshot. Use with `expect(device)` |

```ts
await expect(device.getById('screen_title')).toContainText(/Settings/)
await expect(device.getById('screen_title')).toContainText(['Account', /Settings/])
await expect(device.getById('switch_wifi')).toBeChecked({ checked: false })
```

#### State of a control

`toBeEnabled()`, `toBeDisabled()`, `toBeChecked()`, `toBeSelected()`, `isEnabled()` and `isChecked()` read the state of the control the element belongs to: the element a screen reader stops on. The wait before `tap()` and other actions reads enabled the same way.

In Compose, a button's icon, a checkbox row's label and a tab's title are separate nodes from the control around them, and only the control holds the state. So you can locate a control by its label:

```ts
await expect(device.getByText('Dark mode')).toBeChecked()
await expect(device.getByContentDesc('Send')).toBeDisabled()
await expect(device.getByText('Saved')).toBeSelected()
```

When the app marks no such control, as most view-based apps do, the element's own state is used. A label that sits next to its switch, rather than inside it, has no control. `toBeChecked()` fails on anything that is not checkable, including with `{ checked: false }` and `.not`, so a label is never reported as unchecked by mistake. The failure message names the control that was read.

#### Negating assertions

Add `.not` before the assertion:

```ts
await expect(device.getById('label_error')).not.toBeVisible()
```

#### Non-retrying assertions

Any value that is not a locator or a device goes to Vitest's `expect`. These assertions check the value once:

```ts
const count = await device.getById('list_item').count()
expect(count).toBeGreaterThan(0)
```

Snapshot reads such as `isVisible()`, `isChecked()`, `count()` and `getText()` return the current state and do not wait. Prefer an auto-retrying assertion when you check the result of an action.

```ts
// May run before the label updates
expect(await device.getById('label_state').getText()).toBe('Saved')

// Waits for the label to update
await expect(device.getById('label_state')).toHaveText('Saved')
```

#### Failure messages

A failed assertion shows the locator, the assertion, what the element showed when the time ran out, and the line in your test:

```
Timed out after 5000ms

  expect(locator({ resourceId: 'label_state' })).toHaveText("Saved")
  Received: text "Saving…", content description "" (visible, enabled)
```

When no element matched, `Received` says so.

If the app crashes during the wait, the assertion fails right away with the crash reason instead of a timeout. See [Crashes and ANRs](#crashes-and-anrs).

### App lifecycle

`device` has methods to start, stop and reset the app under test. They use ADB, so they work for any installed app.

#### Launch an app

`launchApp` starts the app through its launcher activity and waits until it is in the foreground. You do not need the activity name.

```ts
await device.launchApp('com.example.app')
```

Pass `restart: true` to stop the app first. This gives a cold start and keeps the app data.

```ts
await device.launchApp('com.example.app', { restart: true })
```

The launch waits up to 20 seconds. A permission dialog on launch also counts as the app being in the foreground. If the app does not appear in time, the error says why when it can, for example when the screen is off and the app started behind the lock screen.

Pass `extras` to add values to the launch intent. A test build can read its settings from them, such as the address of its backend. Apps read the intent when they start, so `extras` always give a cold start.

```ts
await device.launchApp('com.example.app', { extras: { onboarding: false, userId: 42 } })
```

Strings, booleans, integers and other numbers are passed with their own types.

#### Launch an activity

```ts
await device.launchActivity('com.example.app/.LoginActivity')
```

#### Open a deep link

`openDeepLink` sends a `VIEW` intent with the URL. Pass the package name to send it to your app only and wait until the app is on screen.

```ts
await device.openDeepLink('example://orders/42', 'com.example.app')
await expect(device.getById('screen_order')).toBeVisible()
```

Deep links are also a fast way to start a test on a given screen, without tapping through the app.

#### Background and foreground

`background()` sends the app to the background, like pressing Home. `foreground()` brings its task back, like tapping its launcher icon. The app resumes where it was.

```ts
await device.background()
await device.foreground('com.example.app')
```

#### Process death

Android kills apps in the background when it needs memory. When the user returns, the app must restore its screen and inputs from its saved state. `simulateProcessDeath` does this in one call: it sends the app to the background, kills its process and returns to it.

```ts
await device.getById('input_note').type('draft')
await device.simulateProcessDeath('com.example.app')
await expect(device.getById('input_note')).toHaveText('draft')
```

Unlike `stopApp()`, the task and its saved state are kept.

#### Reset an app

`resetApp` stops the app, clears its data and launches it again. This is the closest to a fresh install.

```ts
await device.resetApp('com.example.app')
```

| Option | Default | Description |
|---|---|---|
| `clearData` | `true` | Clear the app's storage. Set to `false` to only restart |
| `permissions` | `[]` | Runtime permissions to grant before the app starts |
| `launch` | `true` | Launch the app after the reset |
| `extras` | | Values for the launch intent. See [Launch an app](#launch-an-app) |
| `timeout` | `20000` | How long to wait for the app to reach the foreground |

Grant permissions in the reset to skip the system dialog on the first launch:

```ts
await device.resetApp('com.example.app', {
  permissions: ['android.permission.CAMERA', 'android.permission.ACCESS_FINE_LOCATION'],
})
```

Permissions that do not exist on the device's Android version are skipped. For example, `POST_NOTIFICATIONS` exists from Android 13. Before that, apps can post notifications without it.

#### Stop an app

```ts
await device.stopApp('com.example.app')
```

#### Grant and revoke permissions

```ts
await device.grantPermission('com.example.app', 'android.permission.CAMERA')
await device.revokePermission('com.example.app', 'android.permission.CAMERA')
```

### Permission dialogs

Tetrip detects Android permission dialogs from the event stream. You can handle every dialog with a listener, or wait for a specific one.

#### Handle every dialog

```ts
device.on('permission', (dialog) => dialog.allow())
```

#### Wait for a dialog

Start waiting before the action that opens the dialog, so you do not miss it:

```ts
const [dialog] = await Promise.all([
  device.waitForPermission('location'),
  device.getById('btn_get_directions').tap(),
])
await dialog.allowWhileUsing()
```

`waitForPermission` fails after 10 seconds if no matching dialog appears. Pass a second argument to change the timeout.

#### Choose a button

| Method | Taps |
|---|---|
| `dialog.allow()` | The most permissive option: "Allow all the time", then "Allow", then "While using the app" |
| `dialog.allowWhileUsing()` | "While using the app". Falls back to `allow()` |
| `dialog.allowOnce()` | "Only this time". Falls back to `allowWhileUsing()` |
| `dialog.deny()` | "Don't allow" or "Deny" |

Buttons are found by resource ID first, so the methods work in any language.

#### Permission types

`dialog.permission` names the permission group: `camera`, `microphone`, `location`, `contacts`, `phone`, `sms`, `storage`, `calendar`, `sensors`, `activity`, `bluetooth`, `notifications` or `nearby-devices`. The group is read from the dialog text, which works on English devices only. On other languages it is `unknown`.

> **Note**
> A permission dialog belongs to the system, not to your app. It stays on screen after `stopApp()`. If a test can fail while a dialog is open, close the dialog in your `reset` function.

### Crashes and ANRs

The daemon reports when the app under test crashes or stops responding. Tetrip then fails the current action, wait or assertion right away, with the reason and the stack trace, instead of waiting for a timeout.

```
[tetrip] com.example.app crashed during locator({ resourceId: 'btn_submit' }): java.lang.IllegalStateException: ...

  at com.example.app.SubmitViewModel.submit(SubmitViewModel.kt:42)
  ...
```

The error is an `AppFailureError`. Its `failure` property holds the details:

```ts
import { AppFailureError } from '@tetrip/client'

try {
  await device.getById('btn_submit').tap()
} catch (err) {
  if (err instanceof AppFailureError) console.log(err.failure.kind, err.failure.reason)
  throw err
}
```

The app under test is any app started with `launchApp`, `launchActivity` or `resetApp`, or any app with elements on screen.

To react to a failure in your own code, listen for `appFailure`:

```ts
device.on('appFailure', (failure) => console.log(failure.packageName, failure.stacktrace))
```

#### System dialogs

When Android shows an "isn't responding" or "has stopped" dialog, Tetrip emits an `anr` event. Use it to close dialogs from other apps:

```ts
device.on('anr', async (dialog) => {
  if (dialog.appLabel !== 'My App') await dialog.wait()
})
```

### Device settings

Tests can change device-wide settings to check how the app reacts. Every change is undone after the test, whether it passes or fails.

```ts
await device.rotate('landscape')
await device.setDarkMode(true)
await device.setFontScale(1.3)
```

| Method | Changes |
|---|---|
| `rotate(orientation)` | Screen orientation: `'portrait'`, `'landscape'`, `'reverse-portrait'` or `'reverse-landscape'`. Turns auto-rotate off |
| `setDarkMode(dark)` | Dark or light mode of the system |
| `setFontScale(scale)` | System font size. `1.0` is the default, Android offers up to `2.0` |
| `lock()` | Turns the screen off and locks the device |
| `unlock()` | Wakes the screen and dismisses the lock screen |

Each method resolves when the change reached the app, so the next line sees the new state. `unlock()` resolves once the lock screen is gone, not when the screen turns on, which happens earlier. `rotate()` fails if the display does not rotate, for example when the app locks its orientation.

```ts
test('the form keeps its input after rotation', async ({ device }) => {
  await device.getById('input_name').type('Ada')
  await device.rotate('landscape')
  await expect(device.getById('input_name')).toHaveText('Ada')
})
```

> **Note**
> `unlock()` works only on devices without a secure lock. A PIN, a pattern or a password must be entered by hand. Use devices without a screen lock for testing.

#### How changes are undone

Tetrip records how to undo each change before it makes it, and runs the undo steps after the test. The steps are also saved on the device. If a test run crashes or is stopped, `tetrip connect` and the next test run undo the changes it left behind:

```
emulator-5554  undid changes left by an earlier run: dark mode, network
```

### Calls and SMS

On the Android Emulator, tests can simulate a phone call or a text message. Use them to check that the app pauses, keeps its state and resumes.

```ts
test('a call pauses playback', async ({ device, skip }) => {
  if (!device.isEmulator) skip('needs the Android Emulator')

  await device.simulateIncomingCall('5551234')
  await device.answerCall()
  await expect(device.getById('label_player')).toHaveText('Paused')
  await device.endCall('5551234')
  await expect(device.getById('label_player')).toHaveText('Playing')
})
```

| Method | Description |
|---|---|
| `simulateIncomingCall(number)` | Rings the device. Resolves when the call rings |
| `answerCall()` | Answers the ringing call. Resolves when it is connected |
| `endCall(number)` | Hangs up, as if the caller ended the call |
| `simulateSms(number, text)` | Delivers a text message |

A call that is still active is hung up after the test. On recent Android versions an incoming call shows as a heads-up notification, and the app keeps running until you answer.

These methods use the emulator console. They need a local emulator with an `emulator-<port>` serial. On other devices they throw an `UnsupportedError`. See [Device capabilities](#device-capabilities).

### Network conditions

Test how the app behaves offline or on a slow connection.

```ts
await device.goOffline()
await expect(device.getById('banner_offline')).toBeVisible()

await device.goOnline()
await expect(device.getById('banner_offline')).toBeHidden()
```

`goOffline()` turns Wi-Fi and mobile data off and resolves when the device has no network. `goOnline()` turns them back on and resolves when the device has a network again. The previous state is restored after the test.

`setNetworkProfile` slows the network down:

```ts
await device.setNetworkProfile('edge')
await device.setNetworkProfile({ downKbps: 200, upKbps: 50, latencyMs: 300 })
await device.setNetworkProfile('full')
```

| Profile | Speed down / up | Latency |
|---|---|---|
| `'gsm'` | 14.4 / 14.4 kbit/s | 150 to 550 ms |
| `'edge'` | 473.6 / 473.6 kbit/s | 80 to 400 ms |
| `'umts'` | 384 / 384 kbit/s | 35 to 200 ms |
| `'hsdpa'` | 13980 / 5760 kbit/s | 35 to 200 ms |
| `'lte'` | 173000 / 58000 kbit/s | 20 to 60 ms |
| `'full'` | No limit | None |

#### What each method affects

| Traffic | `goOffline()` | `setNetworkProfile()` |
|---|---|---|
| Real internet traffic | Cut on any device | Slowed down on the emulator only |
| Requests to the [mock server](#mocking-the-api) | Refused on any device | Slowed down on any device |

Requests to the mock server travel over ADB, which stays connected when Wi-Fi is off. Tetrip applies the same conditions to the mock server, so the app sees the same network as for real traffic. With the mock server, `setNetworkProfile()` works on real devices too.

> **Note**
> `goOffline()` does not work on devices connected over Wi-Fi (`adb connect` or wireless debugging). Turning the network off would cut the connection to the test. Connect the device with USB.

### Mocking the API

Tetrip has a mock server for the app's HTTP requests. Each test declares the responses it needs, so you can test errors, slow responses and edge cases without a real backend.

```ts
import { makeTest, expect } from '@tetrip/client/fixtures'

const test = makeTest({
  api: true,
  reset: async (device) => {
    await device.launchApp('com.example.app', { restart: true })
  },
})

test('a 401 shows the invalid-credentials message', async ({ device }) => {
  await device.route('POST /login', { status: 401, json: { error: 'invalid_credentials' } })

  await device.getById('input_email').type('qa@example.com')
  await device.getById('input_password').type('wrong')
  await device.getById('btn_login').tap()

  await expect(device.getById('label_error')).toHaveText('Invalid email or password')
})
```

With `api: true`, every cold launch passes the address of the mock server to the app as the `baseUrl` launch extra. The app must send its requests there. See [Make your app testable](#make-your-app-testable). If the app can't take a URL from the test, use [proxy mode](#proxy-mode) instead.

#### Routes

A route matches a method and a path. Leave out the method to match any method.

| Pattern | Matches |
|---|---|
| `'POST /login'` | `POST` requests to `/login` |
| `'GET /items/:id'` | `GET /items/3`. The value is in `req.params.id` |
| `'GET /files/*'` | `GET` requests to any path under `/files/` |
| `'/health'` | Any method on `/health` |
| `'GET /search?q=dune'` | `GET /search` with `q=dune`. Other query parameters are ignored. `q=*` matches any value |
| `'GET api.example.com/items'` | `GET /items` on that host only. `*.example.com` matches its subdomains |

Without query parameters in the pattern, the query string is not part of the match. Read it from `req.query`. Without a host, the route matches any host.

A response can be an object or a function of the request:

```ts
await device.route('GET /items', { json: [{ id: 1, title: 'First' }] })
await device.route('GET /items', (req) => ({ json: page(Number(req.query.page)) }))
await device.route('GET /avatar', { file: 'fixtures/avatar.png', headers: { 'content-type': 'image/png' } })
```

| Field | Description |
|---|---|
| `status` | Status code. Default: `200` |
| `json` | A body sent as `application/json` |
| `body` | A raw body, as a string or a `Buffer` |
| `file` | A file to send as the body. `.json` files are sent as JSON |
| `headers` | Response headers |
| `delayMs` | Wait this long before answering |
| `fail` | `'disconnect'` closes the connection. `'hang'` never answers |

When several routes match, the one added last answers. Pass `times` to answer only a number of requests. After that, the next matching route answers:

```ts
await device.route('GET /items', { json: items })
await device.route('GET /items', { status: 500 }, { times: 1 })
// The first request gets a 500, the retry gets the items
```

Pass `match` to answer only some requests, for example by body. Other requests go to the next matching route:

```ts
await device.route('POST /login', { json: { token: 't-1' } })
await device.route('POST /login', { status: 401 }, { match: (req) => (req.json() as Login).password === 'wrong' })
```

#### Check the requests

`waitForRequest` resolves with a request that matches. It finds requests that already arrived and requests that arrive later. Each call returns a different request.

```ts
await device.getById('btn_login').tap()
const req = await device.waitForRequest('POST /login')
expect(req.json()).toEqual({ email: 'qa@example.com', password: 'hunter2' })
expect(req.headers['authorization']).toBeUndefined()
```

`waitForRequest` resolves as soon as the request arrives, before it is answered. To check what the app got, use `waitForResponse`. It resolves once the request is answered, or with `null` when no answer was sent, for example for a route with `fail`:

```ts
await device.getById('btn_login').tap()
const res = await device.waitForResponse('POST /login')
expect(res?.status).toBe(401)
expect(res?.request.json()).toEqual({ email: 'qa@example.com', password: 'wrong' })
```

Both take `match` to pick a request, and `timeout`:

```ts
await device.waitForRequest('GET /search', { match: (req) => req.query.q === 'dune' })
```

`device.requests()` returns every request of the test, oldest first.

#### Requests without a route

A request that no route matches gets a `501`, and the test fails at the end with the list of requests:

```
1 request had no matching route:
  GET /profile
  Received in this test:
    POST   /login   200
    GET    /profile   501 (no matching route)
Add a route, e.g.:  await device.route('GET /profile', { json: {} })
```

Routes and recorded requests are cleared after each test. Every request also appears in the trace, with its response.

#### Proxy mode

In proxy mode, the app keeps its real URLs. During each test, Tetrip sets the device's HTTP proxy to the mock server, and sets it back after the test. Requests to the hosts you list are decrypted and answered by your routes. Requests to other hosts reach the internet unchanged.

```ts
const test = makeTest({
  api: { proxy: { hosts: ['api.example.com'] } },
  reset: async (device) => {
    await device.launchApp('com.example.app', { restart: true })
  },
})

test('a 500 shows a server error', async ({ device }) => {
  await device.route('GET /items', { status: 500 })
  // ...
  const res = await device.waitForResponse('GET api.example.com/items')
  expect(res?.request).toMatchObject({ host: 'api.example.com', scheme: 'https' })
})
```

| Option | Description |
|---|---|
| `hosts` | Hosts your routes answer for. A request to them that no route matches fails the test. `*.example.com` covers subdomains. Hosts named in routes are added |
| `inspect` | Hosts that are decrypted and forwarded to the real server. The trace shows their requests and responses in full |

Set `api.proxy` in `tetrip.config.ts` to use proxy mode in every test, or pass it to `makeTest` for one file.

To decrypt HTTPS, the app's debug build must trust the Tetrip certificate authority. See [Trust the Tetrip CA](#trust-the-tetrip-ca). An app that does not trust it fails its requests to those hosts, and the trace marks them as `untrusted`.

### API testing

The `request` fixture sends HTTP requests from the test to your backend. Use it to create test data, to check what the app saved, or to test the API on its own. Requests go straight from Node.js to the backend. Your routes and the mock server do not answer them.

```ts
import { test, expect } from '@tetrip/client/fixtures'

test('a new item shows in the list', async ({ request, device }) => {
  const res = await request.post('/items', { json: { title: 'Dune' } })
  expect(res).toBeOK()

  await device.launchApp('com.example.app', { restart: true })
  await expect(device.getByText('Dune')).toBeVisible()
})
```

**You will learn**

- [How to send requests](#send-requests)
- [How to check responses](#check-responses)
- [How to run API tests without a device](#api-tests-without-a-device)
- [How to start the app logged in](#start-the-app-logged-in)

#### Configure the backend

Set the base URL and shared headers in `tetrip.config.ts`. Use environment variables for each environment:

```ts
export default defineConfig({
  api: {
    request: {
      baseUrl: process.env.API_URL ?? 'https://staging.example.com',
      headers: { 'x-client': 'tetrip' },
      timeout: 10_000,
    },
  },
})
```

A relative URL such as `/items` is added to `baseUrl`. A full URL is used as it is.

#### Send requests

`request` has a method for each HTTP verb: `get`, `post`, `put`, `patch`, `delete` and `head`. Use `fetch(method, url, options)` for any other method.

```ts
await request.get('/items', { query: { page: 2 } })
await request.post('/items', { json: { title: 'Dune' } })
await request.post('/login', { form: { email: 'qa@example.com', password: 'hunter2' } })
await request.post('/avatar', { multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: png } } })
```

| Option | Description |
|---|---|
| `json` | A body sent as `application/json` |
| `form` | A body sent as `application/x-www-form-urlencoded` |
| `multipart` | A body sent as `multipart/form-data`. Each field is a string or a file |
| `body` | A raw body, as a string or a `Buffer` |
| `query` | Query parameters added to the URL |
| `headers` | Headers for this request. They override the configured ones |
| `timeout` | Timeout in ms. Default: `api.request.timeout`, or `30000` |
| `failOnStatus` | Throw when the status is not 2xx, with the body in the message |

`request.with()` returns a client with other defaults, for example an authenticated one:

```ts
const res = await request.post('/login', { json: { email: 'qa@example.com', password: 'hunter2' } })
const { token } = res.json() as { token: string }
const authed = request.with({ headers: { authorization: `Bearer ${token}` } })
await authed.get('/me')
```

When the backend can't be reached, the request fails with the method, the URL and the cause, for example `POST https://staging.example.com/items: connect ECONNREFUSED`.

#### Check responses

A response has `status`, `ok`, `headers` and `url`. Read the body with `json()`, `text()` or `body()`. The body is read once, so you can call them more than once.

```ts
const res = await request.get('/items/3')
expect(res).toHaveStatus(200)
expect(res).toHaveHeader('content-type', /json/)
expect(res).toHaveJSON({ id: 3, title: 'Dune' })
```

| Assertion | Passes when |
|---|---|
| `toBeOK()` | The status is 2xx |
| `toHaveStatus(status)` | The status is `status` |
| `toHaveHeader(name, value?)` | The header is set. With `value`, it equals the string or matches the regular expression |
| `toHaveJSON(expected)` | The body is JSON that contains `expected`. Objects match on the fields `expected` names |

These assertions check the response once. They don't retry, and you don't `await` them. Add `.not` to negate one. A failed assertion prints the method, the URL, the status and the start of the body, which usually says what went wrong:

```
expect(response).toBeOK()

POST https://staging.example.com/items -> 400 Bad Request
Body: {"error":"title_required"}
```

#### API tests without a device

A test that does not use the `device` fixture never connects one. API tests take milliseconds and can run without a device:

```ts
test('the items endpoint pages', async ({ request }) => {
  const res = await request.get('/items', { query: { page: 2 } })
  expect(res).toHaveStatus(200)
})
```

API tests and UI tests can share a file. To run only the tests that need no device, for example in a separate CI job, use `tetrip run --no-device`. See [Which devices are used](#which-devices-are-used).

#### In the trace

Every request the test sends is saved in the trace next to the app's requests, labeled as sent by the test. Authorization and cookie headers are masked. A test without a device gets a trace with only its requests.

#### Start the app logged in

Logging in through the UI before each test is slow. Log in with a request instead, and start the app with the session:

```ts
test('saved items show for a logged-in user', async ({ request, device }) => {
  const res = await request.post('/login', { json: { email: 'qa@example.com', password: 'hunter2' } })
  const { token } = res.json() as { token: string }

  await device.launchApp('com.example.app', { restart: true, extras: { authToken: token } })
  await expect(device.getByText('Saved items')).toBeVisible()
})
```

The app's debug build must accept the token. See [Accept a session from the test](#accept-a-session-from-the-test).

### Notifications

Tests can open the notification shade, read the posted notifications and tap them.

```ts
await device.getById('btn_place_order').tap()
await device.waitForNotification('com.example.app', 'Order placed')

await device.openNotifications()
await device.getByText('Order placed').tap()
await expect(device.getById('screen_order')).toBeVisible()
```

When the shade is open, its notifications are part of the screen, so normal locators find them. The shade is closed after the test if it is still open.

| Method | Description |
|---|---|
| `openNotifications()` | Opens the shade. Resolves when it is on screen |
| `closeNotifications()` | Closes the shade. Resolves when it is gone |
| `listNotifications(packageId?)` | The notifications that are posted now, of one app or of every app |
| `waitForNotification(packageId, match)` | Resolves when the app has a notification that matches |
| `clearNotifications(packageId)` | Removes the app's notifications |

`match` is a title, a RegExp for the title, or a function of the notification:

```ts
const n = await device.waitForNotification('com.example.app', (n) => n.channel === 'orders')
expect(n).toMatchObject({ title: 'Order placed', importance: 'high' })
```

Each notification has a `title`, `text`, `channel`, the channel's `importance`, `id`, `tag` and `ongoing`.

> **Note**
> Heads-up notifications, shown over the app without opening the shade, are not part of the screen. Check them with `waitForNotification()` or open the shade.

> **Note**
> Android lets only the app cancel its notifications. `clearNotifications()` stops the app, which makes the system remove them. Call it before you launch the app.

#### Post a notification from a test

To test what the app does with a notification, let the debug build post its own notifications. Add a broadcast receiver to the debug build and send it a broadcast from the test:

```ts
await device.broadcast('com.example.app', 'com.example.app.debug.POST_NOTIFICATION', {
  title: 'Order shipped',
  deeplink: 'example://orders/42',
})
```

`broadcast` sends the broadcast to that app only, so the receiver gets it even when the app is stopped. It resolves with the receiver's result code and data. See [Make your app testable](#make-your-app-testable).

### Push messages

Tests can send real push messages through Firebase Cloud Messaging (FCM). The message travels through Google's servers to the device, as in production.

```ts
test('a push opens the order', async ({ device, skip }) => {
  if (!device.supports('push.fcm')) skip('FCM is not set up')

  await device.route('POST /push-token', { status: 204 })
  await device.getById('btn_enable_push').tap()
  const token = await device.waitForFcmToken()

  await device.background()
  await device.sendPush({ token, title: 'Order shipped', data: { deeplink: 'example://orders/42' } })

  await device.openNotifications()
  await device.getByText('Order shipped').tap({ timeout: 30_000 })
  await expect(device.getById('screen_order')).toBeVisible()
}, 60_000)
```

#### Set up FCM

1. Create a Firebase project for testing, not your production one, and add your app to it.
2. Create a service account with permission to send FCM messages, and download its key as a JSON file.
3. Tell Tetrip where the key is:

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  push: { fcm: { serviceAccount: process.env.FCM_KEY_FILE } },
})
```

You can also set the `TETRIP_FCM_SERVICE_ACCOUNT` environment variable to the path of the key.

> **Warning**
> The service account key is a secret. Keep it out of your repository. On CI, store it as a secret and write it to a file in the job.

The device needs Google Play services. On an emulator, use an image with Google APIs or the Play Store.

#### Get the device token

`sendPush` needs the FCM token of the app on the device. A real app sends its token to its backend. With the mock server, `waitForFcmToken()` reads it from that request, `POST /push-token` by default:

```ts
await device.route('POST /push-token', { status: 204 })
const token = await device.waitForFcmToken()
const other = await device.waitForFcmToken({ request: 'PUT /devices/me' })
```

For apps that do not use the mock server, read the token from the app's log:

```ts
const token = await device.waitForFcmToken({ logcat: { packageId: 'com.example.app', tag: 'FCM' } })
```

#### Message types

| Message | Send it with | What the app does |
|---|---|---|
| Notification message | `title` and `body`, optional `data` | In the background, the system shows the notification. Check it in the shade |
| Data message | `data` only | The app's `onMessageReceived` runs. Check the app's reaction on screen |

```ts
await device.sendPush({ token, title: 'Order shipped', body: 'On its way' })
await device.sendPush({ token, data: { type: 'sale', discount: 20 } })
```

`sendPush` resolves when FCM accepts the message. Delivery takes from under a second to tens of seconds, so use timeouts of 30 seconds for what follows.

### App updates

Tests can install builds of the app, update one with another and check that data survives the update.

```ts
test('an update keeps the favourites', async ({ device }) => {
  await device.installApp('com.example.app', 'builds/app-v1.apk')
  await device.launchApp('com.example.app')
  // ... add a favourite

  await device.updateApp('com.example.app', 'builds/app-v2.apk')
  expect((await device.appInfo('com.example.app'))?.versionCode).toBe(2)

  await device.launchApp('com.example.app')
  await expect(device.getById('favorite_1')).toBeVisible()
}, 180_000)
```

| Method | Description |
|---|---|
| `installApp(packageId, apk)` | Uninstalls the app with its data, then installs the APK. A fresh install |
| `updateApp(packageId, apk)` | Installs the APK over the app and keeps its data, as a store update does |
| `uninstallApp(packageId)` | Uninstalls the app with its data. Does nothing if it is not installed |
| `appInfo(packageId)` | The installed version, or `null` if the app is not installed |

Pass the base APK and its splits as an array. `grantPermissions: true` grants every runtime permission of the manifest. `updateApp` accepts `downgrade: true` to install a lower version, for debuggable builds only.

Both builds must be signed with the same key, or the update fails. When an install fails, the error explains the Android error code:

```
updateApp(com.example.app, app-v2.apk) failed: INSTALL_FAILED_UPDATE_INCOMPATIBLE
  the APK is signed with a different key than the installed app. Uninstall first (installApp() does), or sign both builds with the same key; ...
```

### Device capabilities

Some features need a particular device or setup. Calls and SMS need the Android Emulator, push needs Google Play services. Check a feature with `device.supports()` and skip the test where it cannot run:

```ts
test('a call pauses playback', async ({ device, skip }) => {
  if (!device.supports('emulator.console')) skip('needs the Android Emulator')
  // ...
})
```

| Feature | Needs | Used by |
|---|---|---|
| `'emulator.console'` | A local emulator with an `emulator-<port>` serial | `simulateIncomingCall()`, `endCall()`, `simulateSms()` |
| `'network.offline'` | A USB or local emulator connection | `goOffline()` |
| `'network.throttle'` | A local emulator | `setNetworkProfile()` for real traffic |
| `'push.fcm'` | Google Play services and an FCM service account key | `sendPush()` |

A call to a feature that is not available throws an `UnsupportedError` before anything is sent to the device. The message says what is missing.

`device.isEmulator` is `true` on a local emulator. `device.info` has the serial, the kind of device, the Android API level, the manufacturer and the model:

```ts
test('notification permission', async ({ device, skip }) => {
  if (device.info.sdkInt < 33) skip('POST_NOTIFICATIONS exists from Android 13')
  // ...
})
```

To see what works on your devices, run [`tetrip doctor`](/cli#tetrip-doctor).

### Make your app testable

Most tests need nothing from the app. A few features need small changes in the debug build. None of them affect your release build.

#### Point the app at the mock server

The [mock server](#mocking-the-api) is reached on the device at `http://localhost:8765`. With `api: true`, Tetrip passes this address to every cold launch as the `baseUrl` launch extra. Read it in the debug build and use it as the base URL of your HTTP client:

```kotlin
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (BuildConfig.DEBUG) {
            intent.getStringExtra("baseUrl")?.let { Backend.baseUrl = it }
        }
        // ...
    }
}
```

Without the extra, the app keeps its normal backend. To use another port or extra name, set `api.devicePort` and `api.extra` in `tetrip.config.ts`. `device.apiBaseUrl` returns the address.

#### Accept a session from the test

A test can log in through the API and start the app with the session, so it skips the login screen. See [Start the app logged in](#start-the-app-logged-in). The test passes the token as the `authToken` launch extra. The debug build reads it on start, keeps it where a login through the UI keeps it, and opens the first screen after the login:

```kotlin
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (BuildConfig.DEBUG) {
            intent.getStringExtra("authToken")?.let { sessionRepository.onLoggedIn(it) }
        }
        // ...
    }
}
```

Call the same code your login screen calls after a successful login. Then the app also does what it normally does next, such as loading the profile or registering for push. If your app starts on the login screen, navigate past it when a session is set, as the login button does. If the app uses refresh tokens, pass the refresh token as well.

> **Warning**
> Read the extra only in debug builds. Any app on the device can start your launcher activity with extras, so a release build that accepts `authToken` would let it log in as any user.

Two other ways in, if they fit your app better:

- **A deep link with a one-time login code.** The test gets a code from the backend and opens `device.openDeepLink('myapp://login?code=...')`. This goes through the app's real login path and works in release builds, if the backend has magic links.
- **A broadcast receiver in `src/debug`.** It saves the session when the test calls `device.broadcast()`, as in [Let tests post notifications](#let-tests-post-notifications). The release build doesn't contain it at all, and the test can switch users without restarting the app.

#### Allow plain HTTP to localhost

The mock server uses HTTP. Android 9 and later block plain HTTP unless the app allows it. Allow it for `localhost` in the debug build only:

```xml
<!-- src/debug/res/xml/network_security_config.xml -->
<network-security-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">127.0.0.1</domain>
    </domain-config>
</network-security-config>
```

```xml
<!-- src/debug/AndroidManifest.xml -->
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:networkSecurityConfig="@xml/network_security_config" />
</manifest>
```

#### Trust the Tetrip CA

[Proxy mode](#proxy-mode) decrypts HTTPS with a certificate authority that Tetrip creates on your machine. Since Android 7, apps don't trust certificate authorities installed by the user, so the debug build has to bundle this one. `tetrip ca` prints where it is. Copy it into the debug resources:

```bash
npx tetrip ca --out app/src/debug/res/raw
```

Then let the debug build trust it:

```xml
<!-- src/debug/res/xml/network_security_config.xml -->
<network-security-config>
    <debug-overrides>
        <trust-anchors>
            <certificates src="system" />
            <certificates src="@raw/tetrip_ca" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>
```

`debug-overrides` apply to debuggable builds only. If the app already has a `network_security_config.xml`, add the `debug-overrides` block to it.

The certificate authority belongs to one machine, and is kept in `~/.tetrip` (or `TETRIP_HOME`). A debug build that bundles it works with tests run on that machine. For CI, build the app on the machine that runs the tests, or set `TETRIP_HOME` to a folder with the same certificate authority.

> **Warning**
> The private key is kept next to the certificate. Anyone who has it can read the test traffic of that machine. Don't commit it.

#### Let tests post notifications

Add a broadcast receiver to the debug build that posts a notification with the app's own code. Put it in `src/debug`, so it is never part of the release build:

```kotlin
// src/debug/kotlin/com/example/app/DebugNotificationReceiver.kt
class DebugNotificationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val posted = Notifications.post(
            context,
            title = intent.getStringExtra("title") ?: "Test notification",
            deeplink = intent.getStringExtra("deeplink"),
        )
        resultCode = if (posted) 1 else 0
    }
}
```

```xml
<!-- src/debug/AndroidManifest.xml -->
<receiver android:name=".DebugNotificationReceiver" android:exported="true">
    <intent-filter>
        <action android:name="com.example.app.debug.POST_NOTIFICATION" />
    </intent-filter>
</receiver>
```

Since Android 8, receivers declared in the manifest get only broadcasts sent to their app. `device.broadcast()` does that for you. On Android 13 and later, the app also needs the `POST_NOTIFICATIONS` permission. Grant it in the reset:

```ts
await device.resetApp('com.example.app', { permissions: ['android.permission.POST_NOTIFICATIONS'] })
```

#### Sign test builds with one key

`updateApp()` needs both builds signed with the same key. Debug builds are signed with a key that differs on every machine. For update tests, commit a test keystore and sign the debug builds with it, so builds from any machine and from CI can update each other.

### Events

The daemon sends a UI event every time the screen changes. You can listen to these events, wait for them, or use the higher-level events that Tetrip builds from them.

#### Listen to events

```ts
const onNavigation = (e) => console.log(`${e.fromLabel} -> ${e.toLabel}`)

device.on('navigation', onNavigation)
await device.getById('btn_login').tap()
device.off('navigation', onNavigation)
```

A listener can be async. If it throws, or its promise rejects, the test fails with that error when its body finishes. The other listeners still run.

#### Wait for an event

Create the promise before the action that causes the event:

```ts
const appeared = device.waitForEvent('NODE_APPEARED')
await device.getById('btn_load').tap()
await appeared
```

Pass a predicate to wait for a specific event:

```ts
const event = device.waitForEvent('TEXT_CHANGED', {
  predicate: (e) => e.text.includes('Done'),
  timeout: 10_000,
})
```

#### Wait for a screen

`waitForNavigation` resolves when the app shows a screen with the given label. It resolves right away if that screen is already showing.

```ts
await device.getById('btn_login').tap()
await device.waitForNavigation({ to: 'screen_dashboard' })
```

The label of a screen is the last resource ID on screen that contains `screen`, `fragment`, `page`, `activity` or `route`. Give the root of each screen an ID such as `screen_dashboard` to get stable labels.

#### Event types

| Event | Fires when |
|---|---|
| `NODE_APPEARED` | One or more elements were added |
| `NODE_DISAPPEARED` | One or more elements were removed |
| `TEXT_CHANGED` | Text of an element changed |
| `FOCUS_CHANGED` | Focus moved to another element |
| `FRAME_STABLE` | The UI stopped changing |
| `NAVIGATION` | A new window or screen opened |
| `APP_FAILURE` | An app on the device crashed or stopped responding |
| `*` | Any of the events above |
| `navigation` | The screen label changed |
| `action` | Tetrip performed an action or an assertion |
| `permission` | A permission dialog appeared |
| `anr` | An "isn't responding" or "has stopped" dialog appeared |
| `appFailure` | The app under test crashed or stopped responding |
| `system` | Tetrip changed the device: a setting, the network, a notification, an install |
| `request` | The app sent a request to the mock server and got a response |

One screen change can fire both `NODE_APPEARED` and `NODE_DISAPPEARED`.

### Batch actions

A batch sends several actions to the device in one call. The daemon runs them in order, so there is no round trip between steps. Use a batch for long sequences of input where speed matters.

```ts
await device.batch()
  .typeInto(device.getById('input_email'), 'qa@example.com')
  .typeInto(device.getById('input_password'), 'hunter2')
  .tap(device.getById('btn_login'))
  .waitVisible(device.getById('spinner_login'), 3_000)
  .waitHidden(device.getById('spinner_login'), 5_000)
  .run()
```

Nothing is sent until you call `run()`.

#### How steps are resolved

Each locator step is resolved on the device when that step runs. A step can target an element that an earlier step brought on screen. Locators scoped to another element and bounds locators are the exception: they are resolved on the client when `run()` is called.

The waits in a batch run on the device. A `waitVisible` right after a `tap` can catch an element that is on screen for only a moment, such as a spinner.

#### Available steps

| Step | Description |
|---|---|
| `tap(locator)` | Tap an element |
| `tapAt(x, y)` | Tap at screen coordinates |
| `longPress(locator)` | Long-press an element |
| `longPressAt(x, y)` | Long-press at screen coordinates |
| `typeInto(locator, text)` | Type into an element |
| `typeText(text)` | Type into the focused element |
| `swipe(x1, y1, x2, y2, ms?)` | Swipe between two points |
| `goBack()` | Press Back |
| `hideKeyboard()` | Hide the keyboard |
| `waitVisible(locator, timeout?)` | Wait until an element is visible |
| `waitHidden(locator, timeout?)` | Wait until an element is hidden |
| `delay(ms)` | Pause |

#### Errors

If a step fails, `run()` throws an error with the index of the failed step and the reason. Steps after it do not run.

```
Batch failed at step 2: <reason>
```

### Visual comparisons

`toHaveView` compares a screenshot of the device with a saved reference image.

```ts
test('login screen', async ({ device }) => {
  await device.launchApp('com.example.app', { restart: true })
  await device.getById('input_email').waitFor()
  await expect(device).toHaveView('login-screen')
})
```

The first time you run this test, there is no reference image. Tetrip saves the screenshot as the reference and the test passes. Later runs compare against it.

Before it compares, Tetrip takes screenshots until two in a row are the same, so a fade or a slide between screens is not caught halfway. A screen that never stops changing, such as one with a spinner, is compared as it was last seen.

#### Where images are saved

Reference images are saved next to the test file, in a folder named after it. Each device model and screen size gets its own image, because the same screen renders differently on another phone:

```bash
tests/
  login.test.ts
  login-test-visual/
    login-screen-pixel_8-1080x2400.png
    login-screen-sm_s918b-1080x2316.png
```

Commit this folder. When a comparison fails, the diff image is saved to `results/visual-diffs` and attached to the trace.

#### Updating references

Set `TETRIP_UPDATE_SNAPSHOTS` to overwrite the reference images with new screenshots:

```bash
TETRIP_UPDATE_SNAPSHOTS=1 npx tetrip run tests/login.test.ts
```

On CI, where the `CI` environment variable is set, a missing reference fails the test. Record references locally and commit them.

#### Options

```ts
await expect(device).toHaveView('dashboard', {
  maxDiffPixelRatio: 0.01,
  mask: [device.getById('label_clock'), device.getById('avatar')],
})
```

| Option | Default | Description |
|---|---|---|
| `threshold` | `0.1` | How different a pixel's color can be before it counts as changed, from 0 to 1 |
| `maxDiffPixels` | `0` | Number of changed pixels allowed |
| `maxDiffPixelRatio` | `0` | Share of changed pixels allowed, from 0 to 1 |
| `mask` | `[]` | Elements to leave out of the comparison. Every match is painted over |
| `includeSystemBars` | `false` | Compare the status bar and the navigation bar too |
| `snapshotDir` | next to the test file | Folder for reference images |

The keyboard is hidden before the screenshot. Masks hide content that changes between runs, such as clocks, dates and avatars.

The status bar and the navigation bar are left out of the comparison by default. They belong to the system, and their clock and icons change all the time. Pass `includeSystemBars: true` to compare them.

#### Tips

- Run visual tests on the same devices or emulator images every time. A device model or screen size without a reference image fails on CI.
- Record references with the device in the state the tests will see it. A change of display resolution can change the height of the status bar on some phones until they restart, and that moves the whole screen.
- Turn off animations with `animations: false` in `tetrip.config.ts`.
- Wait for the screen to be ready before you compare. Use an assertion on an element that appears last.

### Fixtures

The `test` function from `@tetrip/client/fixtures` is Vitest's `test` with two fixtures: `device` and `request`, which sends [API requests](#api-testing). `makeTest` creates a `test` with your own options.

```ts
import { makeTest } from '@tetrip/client/fixtures'

export const test = makeTest({
  scope: 'file',
  reset: async (device) => {
    await device.launchApp('com.example.app', { restart: true })
  },
})
```

#### Connection scope

| `scope` | One connection per | Use when |
|---|---|---|
| `'test'` | Test (default) | You want the most isolation |
| `'file'` | Test file | The file has many short tests |
| `'session'` | Vitest worker | You want one-time setup across files |

The scope controls the connection, not the app. Use `reset` to put the app in a known state.

The connection is made when the first test uses `device`. A test that doesn't use it gets no device, and with `scope: 'file'`, a file whose tests never use it takes no device at all. `reset`, the trace and the undo after the test run for each test that uses `device`, whatever the scope.

Use `device` in `test`, `beforeEach` and `afterEach`. Vitest doesn't allow it in `beforeAll` and `afterAll`. For one-time setup, use `beforeSession`.

#### Setup and checks

| Option | Runs | Description |
|---|---|---|
| `reset(device)` | Before every test and every retry | Put the app in the starting state |
| `skipResetIf(device)` | Before `reset` | Return `true` to skip the reset, for example when the app is already on the right screen |
| `stateCheck(device)` | Before `reset` | Throw if the device is in a bad state. The test fails with a message that the previous test may have left it |
| `api` | Before `reset` | `true` starts the [mock server](#mocking-the-api) and passes its address to every cold launch. `{ proxy }` uses [proxy mode](#proxy-mode). `{ routes(device) }` adds routes before `reset`, for apps that call the API as they start |

After every test, with every scope, Tetrip undoes the device changes the test made and clears the mock server. See [How changes are undone](#how-changes-are-undone).

#### Session setup

With `scope: 'session'`, `beforeSession` runs once when the worker connects and `afterSession` runs when the worker exits:

```ts
const test = makeTest({
  scope: 'session',
  beforeSession: async ({ device }) => {
    await device.resetApp('com.example.app')
  },
})
```

#### Listeners

`listeners` attaches event handlers for the life of the connection:

```ts
const test = makeTest({
  listeners: {
    permission: (dialog) => dialog.allow(),
    navigation: (e) => console.log(e.toLabel),
  },
})
```

#### Shared test files

Export your `test` from one file and import it in every test file:

```ts
// tests/fixtures.ts
import { makeTest } from '@tetrip/client/fixtures'
export { expect } from '@tetrip/client/fixtures'

export const test = makeTest({
  reset: async (device) => {
    await device.launchApp('com.example.app', { restart: true })
  },
})
```

```ts
// tests/login.test.ts
import { test, expect } from './fixtures'
```

Call `test.makeTest({ ... })` to create a variant with some options changed.

### Retries

Tetrip retries a test only when the connection to the device fails. A failed assertion, a missing element or a crash of the app is a real failure and is not retried.

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  retries: 2,
})
```

Before each retry, `reset` runs again. Without a `reset`, the retry starts on the screen the failed attempt left.

To retry other errors, pass `retryOn`:

```ts
const test = makeTest({
  retries: 2,
  retryOn: (err) => err instanceof Error && err.message.includes('Timed out'),
})
```

> **Note**
> Retrying timeouts can hide real bugs. Use `trace.mode: 'on-retry'` to keep a trace of every retry and find out why the first attempt failed.

### Multiple devices

#### Run a suite on several devices

List the devices in `tetrip.config.ts`:

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  devices: [
    { serial: 'emulator-5554', name: 'Pixel 8 API 35' },
    { serial: 'emulator-5556', name: 'Pixel 6 API 33' },
  ],
})
```

Then start the daemons and run the tests:

```bash
npx tetrip install
npx tetrip connect
npx tetrip run
```

Test files are spread across the devices and run in parallel. Each device runs one test file at a time. If you do not list devices, Tetrip uses every device from `adb devices`.

#### Tests that use two devices

Some flows need two devices at once, such as a chat between two users. Name the devices in `makeTest`. Each name becomes a fixture:

```ts
import { makeTest, expect } from '@tetrip/client/fixtures'

const test = makeTest({
  devices: ['sender', 'receiver'] as const,
  reset: async ({ sender, receiver }) => {
    await Promise.all([
      sender.launchApp('com.example.chat', { restart: true }),
      receiver.launchApp('com.example.chat', { restart: true }),
    ])
  },
})

test('message arrives', async ({ sender, receiver }) => {
  await sender.getById('input_message').type('Hello')
  await sender.getById('btn_send').tap()
  await expect(receiver.getByText('Hello')).toBeVisible({ timeout: 10_000 })
})
```

Multi-device tests need `tetrip run` and at least as many connected devices as names. They support `scope: 'test'` only. Traces are saved per device, with the device name and serial in the file name.

### Live inspector

The live inspector shows the screen of a connected device in your browser, with the accessibility tree next to it. Use it to find locators while you write tests.

```bash
npx tetrip serve
```

The inspector opens at `http://localhost:4445`. From there you can:

- Click an element on the screenshot to see its properties.
- Copy a suggested locator for the element.
- Tap, long-press, scroll and type on the device.
- Press Back.
- Watch UI events as they arrive.
- See the app's requests as it sends them. See [`tetrip serve`](/cli#tetrip-serve).

![The live inspector: the device screen with the selected element, its properties and suggested locators, and the app's requests below](/screenshots/live-inspector.webp)

| Option | Description |
|---|---|
| `-p, --port <port>` | Inspector port. Default: `4445` |
| `-g, --grpc-port <port>` | Local port of the device. Default: `7777` |

> **Note**
> The daemon serves one connection at a time. Stop the inspector before you run tests on the same device.

### Configuration

Tetrip reads `tetrip.config.ts` (or `.js`, `.mjs`) from the folder where you run the CLI. All fields are optional.

```ts
import { defineConfig } from '@tetrip/client'

export default defineConfig({
  devices: [{ serial: 'emulator-5554', name: 'Pixel 8 API 35' }],
  daemon: { timeout: 20_000 },
  animations: false,
  timeout: 30_000,
  retries: 1,
  defaultTimeout: {
    actionTimeout: 5_000,
    expectTimeout: 5_000,
  },
  trace: {
    mode: 'on-failure',
    screenshots: 'on-action',
  },
  reporter: ['junit', 'html'],
  outputDir: 'results',
})
```

#### Options

| Option | Default | Description |
|---|---|---|
| `devices` | all devices from `adb devices` | Devices to run on, as `{ serial, name? }` |
| `daemon.apkPath` | bundled APK | Path to a custom daemon APK |
| `daemon.port` | `7777` | First local port. Each further device uses the next port |
| `daemon.timeout` | `15000` | How long to wait for the daemon to start, in ms |
| `animations` | `true` | `false` turns device animations off for the run. See [Animations](#animations) |
| `keyboard` | `'hidden'` | `'shown'` lets the on-screen keyboard show during tests. See [Keyboard](#keyboard) |
| `timeout` | `5000` | Timeout for each test, in ms |
| `hookTimeout` | `10000` | Timeout for `beforeAll` and `afterAll`, in ms |
| `retries` | `0` | Retries after a connection failure |
| `defaultTimeout.actionTimeout` | `5000` | Auto-wait timeout for actions and `waitFor` |
| `defaultTimeout.expectTimeout` | `5000` | Retry timeout for assertions |
| `defaultTimeout.visualTimeout` | `5000` | Screenshot timeout for `toHaveView` |
| `bail` | none | Stop after this many failed tests |
| `slowTestThreshold` | `300` | Report tests slower than this as slow, in ms |
| `testMatch` | Vitest default | Glob patterns for test files |
| `reporter` | none | `'junit'`, `'json'`, `'html'`, or an array |
| `outputDir` | `'./results'` | Folder for reports, traces and diffs |
| `trace.mode` | `'on-failure'` | When to save a trace |
| `trace.screenshots` | `'on-failure'` | When to take screenshots |
| `trace.outputDir` | `'{outputDir}/traces'` | Folder for traces |
| `trace.verbose` | `false` | Save every field of every changed element |
| `visualTesting.snapshotDir` | next to each test file | Folder for reference images |
| `visualTesting.threshold` | `0.1` | Color threshold for visual comparisons |
| `app` | none | Package of the app under test. Its crashes fail a test even before the test launches it, and the live inspector shows its requests first |
| `api.devicePort` | `8765` | Port the app reaches the mock server on, on the device |
| `api.extra` | `'baseUrl'` | Name of the launch extra with the mock server address |
| `api.proxy.hosts` | none | Hosts the routes answer for in [proxy mode](#proxy-mode) |
| `api.proxy.inspect` | none | Hosts decrypted and forwarded to the real server in proxy mode |
| `api.request.baseUrl` | none | Base URL for [requests the test sends](#api-testing) |
| `api.request.headers` | none | Headers sent with every request the test sends |
| `api.request.timeout` | `30000` | Timeout for requests the test sends, in ms |
| `push.fcm.serviceAccount` | none | Path to the Firebase service account key for `sendPush()` |

> **Note**
> The default test timeout of 5 seconds is short for tests that launch an app. A cold start on an emulator can take 10 seconds. Set `timeout: 30_000` or pass a timeout as the third argument of `test()`.

#### Environment variables

`tetrip run` passes the config to the test workers through environment variables. You can also set them yourself, for example when you run Vitest directly.

| Variable | Description |
|---|---|
| `TETRIP_ACTION_TIMEOUT` | Auto-wait timeout for actions, in ms |
| `TETRIP_EXPECT_TIMEOUT` | Retry timeout for assertions, in ms |
| `TETRIP_VISUAL_TIMEOUT` | Screenshot timeout for `toHaveView`, in ms |
| `TETRIP_VISUAL_THRESHOLD` | Color threshold for visual comparisons |
| `TETRIP_SNAPSHOT_DIR` | Folder for reference images |
| `TETRIP_UPDATE_SNAPSHOTS` | Set to any value to overwrite reference images |
| `TETRIP_TRACE_MODE` | `off`, `on`, `on-failure` or `on-retry` |
| `TETRIP_SCREENSHOTS` | `off`, `on-failure` or `on-action` |
| `TETRIP_TRACE_DIR` | Folder for traces |
| `TETRIP_VERBOSE` | `true` for verbose traces |
| `TETRIP_RETRIES` | Number of retries |
| `TETRIP_API_PORT` | Port of the mock server on the device |
| `TETRIP_API_EXTRA` | Name of the launch extra with the mock server address |
| `TETRIP_API_PROXY` | Proxy mode settings, as JSON: `{"hosts":["api.example.com"]}` |
| `TETRIP_API_REQUEST` | Settings for requests the test sends, as JSON: `{"baseUrl":"https://staging.example.com"}` |
| `TETRIP_APP` | Package of the app under test. Takes priority over `app` |
| `TETRIP_KEYBOARD` | `hidden` or `shown`: whether the on-screen keyboard may show |
| `TETRIP_HOME` | Folder with the certificate authority for proxy mode. Default: `~/.tetrip` |
| `TETRIP_FCM_SERVICE_ACCOUNT` | Path to the Firebase service account key. Takes priority over `push.fcm.serviceAccount` |
| `TETRIP_TOKEN` | Session token, when the daemon was started on another machine |
| `TETRIP_ADB_TIMEOUT` | How long one `adb` command may take before it fails, in ms. Default: `60000` |
| `TETRIP_DIAG` | Set to `1` to record timing diagnostics into traces |
| `CI` | When set, missing visual references fail the test |

Options passed to `makeTest` take priority over `configureTest`, which takes priority over environment variables.

### Timeouts

| Timeout | Default | Change it with |
|---|---|---|
| Test | 5000 ms | `timeout` in config, or `test(name, fn, ms)` |
| Action | 5000 ms | `defaultTimeout.actionTimeout`, or `{ timeout }` on the action |
| Assertion | 5000 ms | `defaultTimeout.expectTimeout`, or `{ timeout }` on the assertion |
| `toHaveView` screenshot | 5000 ms | `defaultTimeout.visualTimeout` |
| `launchApp`, `resetApp`, `launchActivity`, `foreground`, `openDeepLink`, `simulateProcessDeath` | 20000 ms | `{ timeout }` option |
| `setDarkMode`, `setFontScale` | 15000 ms | `{ timeout }` option |
| `goOffline`, `goOnline` | 15000 ms | `{ timeout }` option |
| `rotate`, `lock`, `unlock`, `background`, notifications, `waitForRequest` | 5000 ms | `{ timeout }` option |
| `waitForFcmToken` | 30000 ms | `{ timeout }` option |
| `installApp`, `updateApp` | 120000 ms | `{ timeout }` option |
| `waitForPermission` | 10000 ms | Second argument |
| Daemon start | 15000 ms | `daemon.timeout`, or `tetrip connect --timeout` |

```ts
test('slow sync', async ({ device }) => {
  await device.getById('btn_sync').tap()
  await expect(device.getById('label_synced')).toBeVisible({ timeout: 30_000 })
}, 60_000)
```

### Troubleshooting

#### `adb not found`

Install Android SDK Platform-Tools. Add its `platform-tools` folder to your `PATH`, or set `ANDROID_HOME` to your SDK folder.

#### `adb: no devices/emulators found`

USB debugging is off, or the device is not authorized. Turn on USB debugging and run `adb devices` to show the authorization prompt again.

#### `tetrip connect` times out

Another accessibility service may be in use. Turn off other services in **Settings > Accessibility** and try again. On slow emulators, use `--timeout 30000`.

#### Port already in use, or a stale port forward

Run `tetrip disconnect` to stop the daemon and remove the forward, then `tetrip connect`. `adb forward --list` shows the forwards that are still open.

#### "The daemon stopped"

The daemon process ended. The device may have disconnected, run out of memory or gone to sleep, or the app under test took the device down with it. The test it happened in fails, and `tetrip run` starts the daemon again for the next test. Outside `tetrip run`, run `tetrip connect` and run the tests again.

#### "Another client is connected to the daemon's event stream"

The daemon serves one connection at a time. Close the other one, usually a running `tetrip serve`.

#### "The daemon rejected this session"

Each `tetrip connect` starts the daemon with a new session token and saves it in `~/.tetrip/tokens`. Tests started on another machine or user account do not have it. Run `tetrip connect` where the tests run, or pass the token in `TETRIP_TOKEN`.

#### "The daemon on the device is older than @tetrip/client"

The APK on the device is from another version. Run `tetrip install`, then `tetrip connect`.

#### `toHaveView` fails on CI with "no baseline"

Reference images are written only outside CI, one per device model and screen size. Run the test locally on the same kind of device or emulator image, or with `TETRIP_UPDATE_SNAPSHOTS=1`, and commit the `*-visual` folder.

#### `installApp()` fails with "Google Play Protect holds the install"

Play Protect asks on the device whether to scan the APK, and the install waits until someone answers. Answer the prompt, or turn off "Verify apps over USB" in Developer options. `tetrip doctor` shows the setting.

#### "waitForKeyboard(): tetrip keeps the soft keyboard hidden"

The keyboard is hidden by default during tests. Call `device.setKeyboard('shown')` at the start of a test that needs it. See [Keyboard](#keyboard).

#### "Request had no matching route"

The app sent a request to the mock server that no `device.route()` answers. Add a route for it. The error lists every request of the test and suggests the route.

#### "Received in this test: none"

`waitForRequest` timed out and the app sent no request to the mock server. Check that the test uses `api: true` and that the debug build reads the `baseUrl` launch extra. See [Make your app testable](#make-your-app-testable).

#### `UnsupportedError`

The feature does not work on this device or machine, for example a call on a real device. The message says what is missing. Skip the test with `if (!device.supports(feature)) skip()`, or run `tetrip doctor` to see what works where.

#### The app does not reach the foreground and the screen is off

The device went to sleep, and the app started behind the lock screen. Keep the screen on while the device is charging with `adb shell svc power stayon true`, or call `device.unlock()`.

#### `INSTALL_FAILED_UPDATE_INCOMPATIBLE` from `tetrip install`

The daemon on the device was built with another key. `tetrip install` uninstalls it and installs it again. The daemon keeps no data.

#### "This test needs a device; none is connected."

`tetrip run` found no device, and the test uses `device`. Connect a device, or run with `--no-device` to skip the tests that need one. See [Which devices are used](#which-devices-are-used).

#### Requests marked `untrusted` in proxy mode

The app rejected the certificate the mock server showed for that host. Its debug build doesn't trust the Tetrip certificate authority, or bundles one from another machine. See [Trust the Tetrip CA](#trust-the-tetrip-ca).

## How it works

### Architecture

```
Test (Vitest worker)
  └─ Device / Locator / expect          @tetrip/client
       └─ gRPC session (one per connection)
            └─ ADB port forward (tcp:7777)
                 └─ Daemon (Android Instrumentation)
                      └─ UiAutomation: accessibility tree, gestures, screenshots
```

- **Daemon.** An Android Instrumentation app. It reads the accessibility tree through UiAutomation, performs gestures and takes screenshots. It serves a gRPC API on port 7777 of the device.
- **Event stream.** The daemon sends every change of the accessibility tree as a list of added, removed and changed elements.
- **Tree cache.** The client applies the changes to a local copy of the tree. Locators and assertions read from this copy, so a check does not need a call to the device.
- **Actions.** For plain locators, the daemon finds the element and performs the action in one call. For scoped locators, the client finds the element and the daemon acts on it where it is once it has settled. For bounds locators, the client sends the position.
- **Readiness signals.** The daemon also reports configuration changes, such as rotation, dark mode and font size, and new notifications as they happen. Waits for them do not poll. Before each touch, it asks Android to wait until screen and app transitions have finished, which the accessibility tree cannot show.
- **Device control.** Settings, the network, notifications and installs go through ADB. Calls, SMS and network speed on the emulator go through the emulator console.
- **Mock server.** It runs in the test process. The device reaches it at `localhost` through an ADB reverse port forward.

### Security

- `tetrip connect` starts each daemon with a random session token. Every call to the daemon must carry it, so other apps on the device cannot control it through its port.
- The daemon listens on the loopback address of the device only. The test machine reaches it through the ADB port forward.
- The trace viewer and the live inspector accept connections from `localhost` only. The inspector also requires a token that is part of the URL it opens.
- The mock server listens on `127.0.0.1` of the test machine only, on a random port.
- The daemon turns on its own notification listener when it starts, to report new notifications. `tetrip disconnect` turns it off again.
- The daemon also turns on its own accessibility service, "Tetrip keyboard hider", which only keeps the on-screen keyboard hidden and reads nothing. It hides the keyboard only while a test session runs. If the daemon stops, the keyboard shows again; `tetrip disconnect` makes Android turn the service off.
- `tetrip connect` starts the daemon with `--no-hidden-api-checks`, so it can call the UiAutomation test API that waits for window transitions. This applies to the daemon's process only.
- While the daemon runs, other accessibility services on the device keep running. UiAutomation would otherwise pause them, and the keyboard hider with them.
- The FCM service account key is read from the path you give. Errors name the file, never its contents.
