# Moblight examples

These tests target the **moblight reference test app** (`com.nova.testapp`) — a small Compose app the moblight team uses to exercise the framework. To run them as-is you need that app installed on your device.

> Get the test app: <https://github.com/pdobrzynski/moblight/tree/main/apps/testapp>

If you'd rather adapt them to your own app, edit the locators (`getById`, `getByText`, …) and `launchActivity` calls to match your package id and resource ids. The test structure (fixtures, locators, assertions) carries over unchanged.

## Run

```bash
npx moblight connect           # once, to start the daemon
npx moblight run examples      # runs all examples
npx moblight run examples/login.test.ts
```
