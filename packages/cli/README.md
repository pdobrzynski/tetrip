# moblight

Command-line tool for **moblight** - event-driven Android UI test automation.

This package provides the `moblight` CLI: it installs the bundled daemon APK, opens the ADB tunnel, scaffolds new projects, runs your test suite via Vitest, and serves the live device inspector and trace viewer.

## Install

```bash
npm install --save-dev moblight @moblight/client
```

## Usage

```bash
npx moblight install           # push the daemon APK to every connected device
npx moblight connect           # start the daemon and open the ADB tunnel
npx moblight init              # scaffold moblight.config.ts and a starter test
npx moblight run               # run the test suite
```

For the full quickstart, locator API, fixtures, and trace-viewer docs see the **[main README](https://github.com/pdobrzynski/moblight#readme)**.

## License

MIT - see [LICENSE](https://github.com/pdobrzynski/moblight/blob/main/LICENSE).
