# create-moblight

Scaffold a new **moblight** project - event-driven Android UI test automation with Vitest.

```bash
npm create moblight@latest my-android-tests
```

This creates the folder, installs `moblight`, `@moblight/client` and Vitest, and writes a `moblight.config.ts` plus a starter test.

Then:

```bash
cd my-android-tests
npx moblight install   # push the daemon APK to a connected device
npx moblight connect   # start the daemon and open the ADB tunnel
npm test               # run the starter test
```

## Options

| Option | What it does |
|---|---|
| `--examples` | Also copy the bundled example tests |
| `--force` | Scaffold into a non-empty directory |

Works with npm, pnpm, yarn and bun (`pnpm create moblight my-tests`).

Requirements: **Node ≥ 20.19**, Android SDK Platform-Tools (`adb`), an Android device or emulator with USB debugging enabled.

For the full quickstart, locator API, fixtures, and trace-viewer docs see the **[main README](https://github.com/pdobrzynski/moblight#readme)**.

## License

MIT
