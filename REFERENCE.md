# moblight reference

## makeTest()

```ts
import { makeTest } from '@moblight/client/fixtures'

export const test = makeTest({
  serial?: string           // omit = first detected device (or pool assigns)
  scope?:  'test' | 'file' // 'test' = fresh connect per test (default), 'file' = shared
  config?: { timeout?: number; daemon?: { timeout?: number; port?: number } }
  traceDir?: string | false // default 'traces/', false = off
  verbose?: boolean         // full node fields in trace (default false)

  reset?: async (device) => void   // runs before every test (and before every retry)
  retries?: number                  // retry attempts on flaky errors (default 0)
  retryOn?: (err) => boolean        // default: retries on timeouts + gRPC transport errors
                                    //          never retries on AssertionError
})
```

**Retry behaviour:** catches the error, checks `retryOn`, calls `reset`, reruns test body.
Vitest sees one result — passes if any attempt passes, fails only after all attempts fail.

---

## Device

### Finding elements

| Method | Matches on |
|---|---|
| `device.getById(id)` | resource ID suffix or Compose testTag |
| `device.getByText(text)` | exact visible label |
| `device.getByDescription(desc)` | accessibility contentDescription |
| `device.getByRole(role, { name? })` | class name; `name` matches text or contentDesc |
| `device.getByBounds({ left, top, right, bottom, tolerance? })` | screen coordinates |
| `device.locator({ text?, contentDesc?, resourceId?, className?, name?, bounds? })` | raw query |

`role` values: `'button' 'textbox' 'checkbox' 'radio' 'switch' 'slider' 'img'`

### Actions

```ts
await device.goBack()
await device.pressKey(key)   // 'back' 'home' 'enter' 'delete' 'tab' 'space' 'escape'
                              // 'menu' 'volume_up' 'volume_down' 'power'
                              // 'dpad_up/down/left/right/center'
await device.hideKeyboard()
await device.batch()         // → BatchBuilder (see below)
```

### Waiting

```ts
await device.waitFor(tree => boolean, timeout?)
await device.waitForNavigation({ to: 'screen_id', timeout? })
await device.waitForScrollIdle(timeout?)   // quiet for 100ms after scroll
await device.idle(quietMs?, timeout?)      // quiet for quietMs (default 300ms)
```

### Events

```ts
await device.waitForEvent('NODE_APPEARED', predicate?, { timeout? })
await device.waitForPermission('camera')   // returns PermissionDialog

device.on('*', event => ...)        // all UI events (tracing)
device.on('action', event => ...)   // tap / type / scroll etc.
device.on('navigation', ({ from, to }) => ...)
device.on('permission', dialog => dialog.allow())
device.off(type, handler)
```

### Other

```ts
const jpeg: Buffer = await device.screenshot()
const visible: boolean = await device.isKeyboardVisible()
await device.disconnect()
```

---

## Locator

All locators are lazy — they resolve from the tree cache when an action or assertion runs.

### Multi-match

```ts
const locator2 = locator.nth(1)         // 0-indexed
const n        = await locator.count()
const all      = await locator.all()    // Locator[]
const narrow   = locator.filter({ text: 'Submit' })  // AND with existing query
```

### Waiting

```ts
await locator.waitFor({ state: 'visible', timeout? })
// state: 'attached' | 'detached' | 'visible' | 'hidden'
```

### Actions

```ts
await locator.tap({ timeout? })
await locator.type('text', { timeout? })
await locator.clearText({ timeout? })                      // clears field via ACTION_SET_TEXT
await locator.longPress({ timeout? })
await locator.dragTo(targetLocator | BoundsQuery, { timeout?, duration? })
await locator.scroll({ direction: 'down', distance?, timeout? })  // content direction
await locator.swipe('left', { distance?, timeout? })              // finger direction
```

### State reads (snapshot, no retry)

```ts
await locator.isVisible()    // → boolean
await locator.isEnabled()    // → boolean
await locator.isEditable()   // → boolean
await locator.isClickable()  // → boolean
await locator.isChecked()    // → boolean  (CheckBox / Switch / RadioButton)
await locator.getText()      // → string | undefined
await locator.getAttribute('node_key' | 'bounds' | 'content_hash' | ...)  // → typed value
```

---

## BatchBuilder

Queues actions into a single round-trip. Resolves node positions at execution time.

```ts
await device.batch()
  .tap(device.getById('btn'))
  .typeText('hello')
  .goBack()
  .waitVisible(device.getById('screen_home'))
  .waitHidden(device.getById('spinner'))
  .delay(300)
  .run()
```

---

## CLI

```bash
moblight install-daemon [-s serial]   # install APK (once per device)
moblight connect [-s serial]          # start daemon on all devices (or one)
moblight disconnect [-s serial]

moblight run [patterns...] [-s serials] [-w workers] [--skip-check]
moblight explore [-s serial] [-d duration] [-o output]
```

`moblight run` auto-detects devices from `moblight.config.ts` → `adb devices`, sets
`MOBLIGHT_WORKERS` (maxWorkers) and `MOBLIGHT_POOL_PORT` before spawning Vitest.

---

## moblight.config.ts

```ts
import { defineConfig } from '@moblight/client'

export default defineConfig({
  devices: [
    { serial: 'emulator-5554', name: 'Pixel 8' },
    { serial: 'emulator-5556', name: 'Pixel 6' },
  ],
  daemon:    { timeout: 20000 },
  runner:    'vitest',
  testMatch: ['tests/**/*.test.ts'],
  reporter:  ['html', 'json'],
  outputDir: './moblight-report',
})
```
