# Tetrip examples

These tests target the **tetrip reference test app** (`com.tetrip.testapp`) - a small Compose app the tetrip team uses to exercise the framework. To run them as-is you need that app installed on your device.

> Get the test app: build it from the tetrip repository and install it on the
> connected device (needs the Android SDK and Gradle 8.6 or later):
>
> ```bash
> git clone https://github.com/pdobrzynski/tetrip && cd tetrip/apps/testapp
> gradle installDebug
> ```
>
> Source: <https://github.com/pdobrzynski/tetrip/tree/master/apps/testapp>

If you'd rather adapt them to your own app, edit the locators (`getById`, `getByText`, …) and the `reset` of each file to match your package id and resource ids. The test structure (fixtures, locators, assertions) carries over unchanged.

## Run

```bash
npx tetrip connect           # once, to start the daemon
npx tetrip run examples      # runs all examples
npx tetrip run examples/login.test.ts
```
