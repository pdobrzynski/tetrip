# @tetrip/client

TypeScript test client for **tetrip** - event-driven Android UI test automation.

This package provides the in-test API: `Device`, `Locator`, Vitest fixtures, and assertions. It pairs with the [`tetrip`](https://www.npmjs.com/package/tetrip) CLI, which runs the daemon and the test runner.

## Install

```bash
npm install --save-dev tetrip @tetrip/client
```

## Quick example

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

## Entry points

| Import | What it gives you |
|---|---|
| `@tetrip/client` | `defineConfig`, `Device`, locator/event/assertion types |
| `@tetrip/client/fixtures` | `test`, `expect`, `makeTest`, `configureTest` |
| `@tetrip/client/pool` | Multi-device allocation (`AllocationServer`, `PoolClient`) |

For the full quickstart, locator API, multi-device setup, and trace-viewer docs see the **[main README](https://github.com/pdobrzynski/tetrip#readme)**.

## License

MIT - see [LICENSE](https://github.com/pdobrzynski/tetrip/blob/master/LICENSE).
