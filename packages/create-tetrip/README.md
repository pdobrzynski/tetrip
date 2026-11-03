# create-tetrip

Scaffold a new **tetrip** project - event-driven Android UI test automation with Vitest.

```bash
npm create tetrip@latest my-android-tests
```

This creates the folder, installs `tetrip`, `@tetrip/client` and Vitest, and writes a `tetrip.config.ts` plus a starter test.

Then:

```bash
cd my-android-tests
npx tetrip install   # push the daemon APK to a connected device
npx tetrip connect   # start the daemon and open the ADB tunnel
npm test               # run the starter test
```

## Options

| Option | What it does |
|---|---|
| `--examples` | Also copy the bundled example tests |
| `--force` | Scaffold into a non-empty directory |

Works with npm, pnpm, yarn and bun (`pnpm create tetrip my-tests`).

Requirements: **Node ≥ 20.19**, Android SDK Platform-Tools (`adb`), an Android device or emulator with USB debugging enabled.

For the full quickstart, locator API, fixtures, and trace-viewer docs see the **[main README](https://github.com/pdobrzynski/tetrip#readme)**.

## License

MIT
